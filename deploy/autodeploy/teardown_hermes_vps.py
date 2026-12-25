#!/usr/bin/env python3
"""Remove the Hermes deployment from the VPS. Runs as root via `sudo -n python3 -`.

Scope is exact and Hermes-only: the hermes-* user units, the hermes account's ~/.hermes and ~/sylvie,
and the hermes-full-access sudoers grant (removed LAST). Anything whose name contains "aop" is never
touched, and nothing outside these paths is modified.
"""
import glob
import os
import re
import shutil
import subprocess

HOME = "/home/hermes"
UNITS = ["hermes-gateway.service", "hermes-model-chunk.service", "hermes-model-compression.service"]
SUDOERS = "/etc/sudoers.d/hermes-full-access"
HERMES_UNIT = re.compile(r"^hermes-[\w.@-]+\.(?:service|timer|socket|path)$")


def sh(args, check=False):
    return subprocess.run(args, capture_output=True, text=True, timeout=120, check=check)


def report(key, value):
    print(f"{key}={value}")


def user_systemctl(*args):
    return sh(["systemctl", "--machine=hermes@.host", "--user", *args])


def main():
    report("teardown_started", "yes")
    report("aop_units_before", len(sh(["systemctl", "list-units", "--all", "--no-legend", "--plain"]).stdout.count("aop-")))

    for unit in UNITS:
        result = user_systemctl("disable", "--now", unit)
        report(f"stop_{unit}", "ok" if result.returncode == 0 else "not-running-or-absent")
    for unit_file in glob.glob(os.path.join(HOME, ".config/systemd/user/hermes-*")):
        if HERMES_UNIT.match(os.path.basename(unit_file)) or os.path.islink(unit_file):
            if os.path.islink(unit_file) or os.path.isfile(unit_file):
                os.remove(unit_file)
                report("removed_unit_file", os.path.basename(unit_file))
    for wants in glob.glob(os.path.join(HOME, ".config/systemd/user/*.wants/hermes-*")):
        os.remove(wants)
    user_systemctl("daemon-reload")
    sh(["loginctl", "disable-linger", "hermes"])
    report("linger_disabled", "yes")

    for path in (os.path.join(HOME, ".hermes"), os.path.join(HOME, "sylvie")):
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
            report("removed_dir", os.path.basename(path))
        else:
            report("absent_dir", os.path.basename(path))

    remaining = sh(["systemctl", "list-unit-files", "--no-legend", "--no-pager"]).stdout
    report("hermes_system_units_left", sum(1 for line in remaining.splitlines() if "hermes" in line.lower()))

    if os.path.exists(SUDOERS):
        os.remove(SUDOERS)
        report("removed_sudoers_grant", "yes")
    report("aop_root_still_present", "yes" if os.path.isdir("/opt/aop") else "no")
    report("aop_units_after", len(sh(["systemctl", "list-units", "--all", "--no-legend", "--plain"]).stdout.count("aop-")))
    report("teardown_finished", "yes")


if __name__ == "__main__":
    main()
