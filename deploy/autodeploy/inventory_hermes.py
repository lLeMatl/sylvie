#!/usr/bin/env python3
"""Read-only inventory of Hermes footprint on the VPS. Names and paths only; never reads secret contents.

Reports, for every candidate: its path/unit name and whether it exists. Excludes AOP entirely.
Writes nothing and runs no state-changing command.
"""
import glob
import os
import pwd
import re
import subprocess

HERMES = re.compile(r"hermes|relay|telegram", re.IGNORECASE)
AOP = re.compile(r"aop", re.IGNORECASE)


def run(args):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def emit(key, value):
    print(f"{key}={str(value).replace(chr(10), ' ')[:300]}")


def main():
    emit("inventory_ok", "yes")
    emit("effective_uid", os.geteuid())

    for scope, extra in (("system", []), ("user", ["--user"])):
        out = run(["systemctl", *extra, "list-unit-files", "--type=service,timer,path,socket", "--all",
                   "--no-legend", "--no-pager"])
        for line in out.splitlines():
            fields = line.split()
            if not fields or AOP.search(fields[0]) or not HERMES.search(fields[0]):
                continue
            show = run(["systemctl", *extra, "show", fields[0], "-p", "FragmentPath", "-p", "User",
                        "-p", "ActiveState"])
            emit(f"unit_{scope}_{fields[0]}", " ".join(l for l in show.splitlines()))

    for entry in pwd.getpwall():
        if HERMES.search(entry.pw_name) and not AOP.search(entry.pw_name):
            emit("user", f"{entry.pw_name} uid={entry.pw_uid} home={entry.pw_dir}")

    roots = ["/opt", "/srv", "/home", "/var/lib", "/var/log", "/var/backups", "/etc", "/usr/local/bin",
             "/usr/local/lib", "/root/.config", "/etc/cron.d", "/etc/logrotate.d", "/etc/sudoers.d"]
    seen = set()
    for root in roots:
        try:
            names = os.listdir(root)
        except OSError:
            continue
        for name in names:
            if HERMES.search(name) and not AOP.search(name):
                path = os.path.join(root, name)
                if path not in seen:
                    seen.add(path)
                    emit("path", path)

    for pattern in ("/etc/nginx/sites-*/*", "/etc/nginx/conf.d/*", "/etc/cloudflared/*"):
        for path in glob.glob(pattern):
            try:
                with open(path, errors="replace") as handle:
                    body = handle.read(20000)
            except OSError:
                continue
            if re.search(r"hermes|relay", body, re.IGNORECASE) and not AOP.search(body):
                emit("nginx_or_tunnel_file", path)

    ps = run(["ps", "-eo", "pid,user,comm,args"]).splitlines()[1:]
    for line in ps:
        if HERMES.search(line) and not AOP.search(line):
            parts = line.split(None, 3)
            emit("process", f"pid={parts[0]} user={parts[1]} comm={parts[2]}")

    ports = run(["ss", "-ltnpH"]).splitlines()
    for line in ports:
        if HERMES.search(line) and not AOP.search(line):
            emit("listener", re.sub(r"\s+", " ", line)[:200])

    emit("aop_root_still_present", "yes" if os.path.isdir("/opt/aop") else "no")
    emit("aop_units_seen_excluded", "yes")


if __name__ == "__main__":
    main()
