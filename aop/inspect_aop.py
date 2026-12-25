#!/usr/bin/env python3
"""Read-only, bounded inspection for a project named AOP.

Only names and sanitized identifiers are emitted. Project contents, environment
values, command lines, credentials and unsanitized remote URLs are never printed.
"""
import os
import pwd
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

NAME_RE = re.compile(r"aop", re.IGNORECASE)
MAX_ENTRIES = 200000
MAX_SECONDS = 30.0
MAX_DEPTH = 9
MAX_REPOS = 200
SKIP_DIRS = {
    "__pycache__", ".cache", ".mypy_cache", ".pytest_cache", ".ruff_cache",
    ".npm", ".venv", "venv", "node_modules", "target", "build", "dist",
}


def safe(value):
    text = str(value).replace("\x00", "")
    return quote(text[:500], safe="/._@:+-=")


def emit(key, value):
    print(f"{key}={safe(value)}")


def run(args, timeout=8):
    try:
        return subprocess.run(
            args, capture_output=True, text=True, timeout=timeout,
            env=os.environ.copy(), check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None


def current_user():
    try:
        return pwd.getpwuid(os.geteuid()).pw_name
    except KeyError:
        return str(os.geteuid())


def login_user():
    name = os.environ.get("SUDO_USER")
    if name and re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", name):
        return name
    return current_user()


def remote_identifier(url):
    if not url:
        return "", ""
    if "://" in url:
        parsed = urlsplit(url)
        host = parsed.hostname or ""
        path = parsed.path
    else:
        # scp-style [user@]host:path; discard user and every query/fragment.
        tail = url.rsplit("@", 1)[-1]
        host, separator, path = tail.partition(":")
        if not separator:
            host, path = "", tail
    path = unquote(path).split("?", 1)[0].split("#", 1)[0].strip("/")
    if path.endswith(".git"):
        path = path[:-4]
    if not NAME_RE.search(path):
        return "", ""
    # Only hostname and path components, never userinfo, query or fragment.
    return host, path


def git_remote_matches(repo):
    result = run(["git", "-C", str(repo), "config", "--get", "remote.origin.url"], timeout=3)
    if result is None or result.returncode != 0:
        return None
    host, path = remote_identifier(result.stdout.strip())
    if not path:
        return None
    return (f"{host}/{path}" if host else path)


def systemctl_matches(scope):
    args = ["systemctl"]
    env = os.environ.copy()
    if scope == "user":
        args.append("--user")
        runtime = "/run/user/" + str(os.getuid())
        if Path(runtime, "bus").exists():
            env.setdefault("XDG_RUNTIME_DIR", runtime)
            env.setdefault("DBUS_SESSION_BUS_ADDRESS", "unix:path=" + runtime + "/bus")
    args.extend(["list-unit-files", "--type=service", "--all", "--no-legend", "--no-pager"])
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=8, env=env, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    names = set()
    for line in result.stdout.splitlines():
        fields = line.split()
        if fields and NAME_RE.search(fields[0]):
            names.add(scope + ":" + fields[0])
    return sorted(names)


def process_matches():
    matches = []
    try:
        self_pid = os.getpid()
        ancestors = {self_pid}
        pid = self_pid
        for _ in range(20):
            try:
                stat = Path(f"/proc/{pid}/stat").read_text(errors="replace")
                parent = int(stat.rsplit(")", 1)[1].split()[1])
            except (OSError, ValueError, IndexError):
                break
            if parent <= 1 or parent in ancestors:
                break
            ancestors.add(parent)
            pid = parent
        for entry in Path("/proc").iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            if pid in ancestors:
                continue
            try:
                comm = (entry / "comm").read_text(errors="replace").strip()
                cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode(errors="replace")
                if NAME_RE.search(comm) or NAME_RE.search(cmdline):
                    matches.append(f"{pid}:{comm or 'unknown'}")
            except OSError:
                continue
            if len(matches) >= 30:
                break
    except OSError:
        return None
    return sorted(matches)


def container_matches():
    matches = []
    available = False
    for tool in ("docker", "podman"):
        if shutil.which(tool) is None:
            continue
        available = True
        result = run([tool, "ps", "-a", "--format", "{{.Names}}\t{{.Image}}"], timeout=8)
        if result is None or result.returncode != 0:
            continue
        for line in result.stdout.splitlines():
            name, _, image = line.partition("\t")
            if NAME_RE.search(name) or NAME_RE.search(image):
                image_name = image.rsplit("/", 1)[-1] if image else "unknown"
                matches.append(f"{tool}:{name}:{image_name}")
            if len(matches) >= 30:
                break
    return matches, available


def main():
    started = time.monotonic()
    user = login_user()
    effective = current_user()
    home = Path(pwd.getpwuid(os.geteuid()).pw_dir)
    login_home = None
    try:
        login_home = Path(pwd.getpwnam(user).pw_dir)
    except KeyError:
        pass

    emit("diagnostic_ok", "yes")
    emit("login_user", user)
    emit("effective_user", effective)
    emit("effective_uid", os.geteuid())
    emit("effective_root", "yes" if os.geteuid() == 0 else "no")
    emit("login_home_readable", "yes" if login_home is not None and os.access(login_home, os.R_OK | os.X_OK) else "no")
    emit("root_home_readable", "yes" if os.access("/root", os.R_OK | os.X_OK) else "no")
    emit("filesystem_root_readable", "yes" if os.access("/", os.R_OK | os.X_OK) else "no")

    path_matches = []
    path_seen = set()
    git_matches = []
    git_seen = set()
    exact_directory = False
    permission_denied_roots = 0
    entries_scanned = 0
    repos_scanned = 0
    search_complete = True

    def walk_error(_error):
        nonlocal permission_denied_roots
        permission_denied_roots += 1

    for dirpath, dirnames, filenames in os.walk("/", topdown=True, followlinks=False, onerror=walk_error):
        if time.monotonic() - started >= MAX_SECONDS or entries_scanned >= MAX_ENTRIES:
            search_complete = False
            break
        try:
            depth = 0 if dirpath == "/" else dirpath.strip("/").count("/") + 1
        except Exception:
            continue

        if dirpath == "/":
            dirnames[:] = [name for name in dirnames if name not in {"proc", "sys", "dev", "run", "boot", "snap", "lost+found"}]
        elif dirpath == "/usr":
            dirnames[:] = [name for name in dirnames if name in {"local", "src"} or NAME_RE.search(name)]
        elif dirpath == "/var":
            dirnames[:] = [name for name in dirnames if name in {"www", "lib", "local", "opt", "srv", "backups"} or NAME_RE.search(name)]
        elif dirpath == "/var/lib":
            # Container volumes can hold deployed projects; other package databases
            # are noisy and not needed for a project-name search.
            dirnames[:] = [name for name in dirnames if name in {"docker", "containers", "containerd"} or NAME_RE.search(name)]

        if depth >= MAX_DEPTH:
            dirnames[:] = []
        else:
            dirnames[:] = [name for name in dirnames if name not in SKIP_DIRS]

        # Inspect the repository here, then avoid walking its internal object store.
        if ".git" in dirnames or ".git" in filenames:
            if repos_scanned < MAX_REPOS:
                repos_scanned += 1
                remote = git_remote_matches(dirpath)
                if remote and (dirpath, remote) not in git_seen:
                    git_seen.add((dirpath, remote))
                    git_matches.append((dirpath, remote))
            dirnames[:] = [name for name in dirnames if name != ".git"]

        entries_scanned += 1
        for name in list(dirnames) + list(filenames):
            if time.monotonic() - started >= MAX_SECONDS or entries_scanned >= MAX_ENTRIES:
                search_complete = False
                break
            entries_scanned += 1
            if not NAME_RE.search(name):
                continue
            path = os.path.join(dirpath, name)
            kind = "directory" if name in dirnames else "file"
            if kind == "directory" and name.lower() == "aop":
                exact_directory = True
            if path not in path_seen and len(path_matches) < 60:
                path_seen.add(path)
                path_matches.append((kind, path))

        if not search_complete:
            break

    system_units = systemctl_matches("system")
    user_units = systemctl_matches("user")
    service_matches = sorted(set((system_units or []) + (user_units or [])))
    process_found = process_matches()
    containers, containers_available = container_matches()
    process_found = process_found or []

    name_match_count = len(path_matches)
    git_match_count = len(git_matches)
    service_match_count = len(service_matches)
    process_match_count = len(process_found)
    container_match_count = len(containers)
    found = bool(exact_directory or name_match_count or git_match_count or service_match_count or process_match_count or container_match_count)

    emit("project_aop_found", "yes" if found else "no")
    emit("aop_exact_directory_found", "yes" if exact_directory else "no")
    emit("aop_name_match_count", name_match_count)
    emit("aop_git_remote_match_count", git_match_count)
    emit("aop_systemd_match_count", service_match_count)
    emit("aop_process_match_count", process_match_count)
    emit("aop_container_match_count", container_match_count)
    emit("aop_systemd_check", "available" if system_units is not None else "unavailable")
    emit("aop_container_check", "available" if containers_available else "unavailable")
    emit("search_complete", "yes" if search_complete else "no")
    emit("entries_scanned", entries_scanned)
    emit("git_repositories_scanned", repos_scanned)
    emit("permission_denied_roots", permission_denied_roots)

    for index, (kind, path) in enumerate(path_matches[:30], 1):
        emit(f"aop_path_{index}", path)
        emit(f"aop_path_{index}_kind", kind)
    for index, (repo, remote) in enumerate(git_matches[:20], 1):
        emit(f"aop_git_repo_{index}", repo)
        emit(f"aop_git_remote_{index}", remote)
    for index, unit in enumerate(service_matches[:20], 1):
        emit(f"aop_service_{index}", unit)
    for index, process in enumerate(process_found[:20], 1):
        emit(f"aop_process_{index}", process)
    for index, container in enumerate(containers[:20], 1):
        emit(f"aop_container_{index}", container)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("diagnostic_ok=no")
        raise SystemExit(1)
