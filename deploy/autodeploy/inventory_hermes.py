#!/usr/bin/env python3
"""Read-only inventory of the Hermes footprint on the VPS. Names, paths and states only.

Never reads secret contents, never prints command lines, and never writes. AOP is excluded.
"""
import os
import pwd
import re
import subprocess

HERMES = re.compile(r"hermes|relay|telegram", re.IGNORECASE)
AOP = re.compile(r"aop", re.IGNORECASE)


def run(args, env=None, timeout=20):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env).stdout
    except (OSError, subprocess.TimeoutExpired):
        return ""


def emit(key, value):
    print(f"{key}={str(value).replace(chr(10), ' ')[:300]}")


def main():
    emit("inventory_ok", "yes")
    emit("effective_uid", os.geteuid())

    system_units = run(["systemctl", "list-unit-files", "--type=service,timer,path,socket", "--all",
                        "--no-legend", "--no-pager"])
    emit("system_unit_count", len(system_units.splitlines()))
    for line in system_units.splitlines():
        fields = line.split()
        if fields and HERMES.search(fields[0]) and not AOP.search(fields[0]):
            emit(f"unit_system_{fields[0]}", fields[1] if len(fields) > 1 else "")

    hermes_users = []
    for entry in pwd.getpwall():
        if HERMES.search(entry.pw_name) and not AOP.search(entry.pw_name):
            hermes_users.append(entry)
            emit(f"user_{entry.pw_uid}", f"home_exists={os.path.isdir(entry.pw_dir)} shell={entry.pw_shell}")

    for entry in hermes_users:
        env = {"PATH": "/usr/bin:/bin", "XDG_RUNTIME_DIR": f"/run/user/{entry.pw_uid}",
               "DBUS_SESSION_BUS_ADDRESS": f"unix:path=/run/user/{entry.pw_uid}/bus"}
        user_units = run(["runuser", "-u", entry.pw_name, "--", "systemctl", "--user",
                          "list-unit-files", "--all", "--no-legend", "--no-pager"], env=env)
        emit(f"user_units_{entry.pw_uid}_count", len(user_units.splitlines()))
        for line in user_units.splitlines():
            fields = line.split()
            if fields and HERMES.search(fields[0]) and not AOP.search(fields[0]):
                emit(f"unit_user_{entry.pw_uid}_{fields[0]}", fields[1] if len(fields) > 1 else "")
        unit_dir = os.path.join(entry.pw_dir, ".config", "systemd", "user")
        try:
            for name in sorted(os.listdir(unit_dir)):
                if HERMES.search(name) and not AOP.search(name):
                    emit(f"user_unit_file_{entry.pw_uid}", name)
        except OSError:
            emit(f"user_unit_dir_{entry.pw_uid}", "absent")
        try:
            hermes_home = sorted(os.listdir(os.path.join(entry.pw_dir, ".hermes")))[:80]
            emit(f"dot_hermes_entries_{entry.pw_uid}", " ".join(hermes_home))
        except OSError:
            emit(f"dot_hermes_entries_{entry.pw_uid}", "absent")
        emit(f"sylvie_checkout_{entry.pw_uid}", os.path.isdir(os.path.join(entry.pw_dir, "sylvie")))
        linger = run(["loginctl", "show-user", entry.pw_name, "-p", "Linger", "--value"]).strip()
        emit(f"linger_{entry.pw_uid}", linger or "unknown")
        try:
            top = sorted(os.listdir(entry.pw_dir))[:80]
        except OSError:
            top = []
        emit(f"home_entries_{entry.pw_uid}", " ".join(name for name in top if not AOP.search(name)))
        crontab = run(["crontab", "-u", entry.pw_name, "-l"], timeout=10)
        emit(f"crontab_lines_{entry.pw_uid}", len([l for l in crontab.splitlines() if l.strip()]))

    for root in ("/opt", "/srv", "/var/lib", "/var/log", "/var/backups", "/usr/local/bin", "/etc/cron.d",
                 "/etc/logrotate.d", "/etc/sudoers.d", "/etc/systemd/system", "/etc/nginx/sites-enabled"):
        try:
            names = os.listdir(root)
        except OSError:
            continue
        for name in names:
            if HERMES.search(name) and not AOP.search(name):
                emit("path", os.path.join(root, name))

    seen_units = set()
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{pid}/cgroup") as handle:
                cgroup = handle.read()
            comm = open(f"/proc/{pid}/comm").read().strip()
            uid = os.stat(f"/proc/{pid}").st_uid
        except OSError:
            continue
        units = re.findall(r"([\w@.-]+\.(?:service|scope|socket|timer))", cgroup)
        unit_name = units[-1] if units else ""  # innermost unit, not the enclosing user@ manager
        if (HERMES.search(unit_name) or HERMES.search(comm)) and not AOP.search(unit_name + comm):
            key = (unit_name, uid)
            if key not in seen_units:
                seen_units.add(key)
                emit("process", f"unit={unit_name or '-'} comm={comm} uid={uid}")

    sudoers = [name for name in os.listdir("/etc/sudoers.d") if HERMES.search(name)] \
        if os.path.isdir("/etc/sudoers.d") else []
    emit("sudoers_files", " ".join(sudoers) or "none")
    emit("aop_root_still_present", "yes" if os.path.isdir("/opt/aop") else "no")


if __name__ == "__main__":
    main()
