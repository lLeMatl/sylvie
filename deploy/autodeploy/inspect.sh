#!/usr/bin/env bash
# Read-only, deliberately sanitized VPS discovery. Runs over SSH as the service user.
set -u
export LC_ALL=C
# Avoid refreshing the index and avoid running repository-configured fsmonitor hooks.
export GIT_OPTIONAL_LOCKS=0
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0=false
safe_field() {
  local label=$1 value=$2
  if [[ "$value" =~ ^[a-zA-Z0-9_./-]{1,512}$ ]]; then
    printf '%s=%s\n' "$label" "$value"
  else
    printf '%s=unavailable\n' "$label"
  fi
}
for unit in hermes-vps.service hermes-gateway.service; do
  key=${unit%.service}
  key=${key//-/_}
  if systemctl is-active --quiet "$unit" 2>/dev/null; then
    printf '%s_active=yes\n' "$key"
    owner=$(systemctl show "$unit" -p User --value 2>/dev/null || true)
    workdir=$(systemctl show "$unit" -p WorkingDirectory --value 2>/dev/null || true)
    safe_field "${key}_user" "$owner"
    safe_field "${key}_working_directory" "$workdir"
    if [[ "$workdir" =~ ^/[a-zA-Z0-9_./-]{1,511}$ && -d "$workdir" ]]; then
      repo=$(timeout 8 git -C "$workdir" rev-parse --show-toplevel 2>/dev/null || true)
      if [[ -n "$repo" ]]; then
        safe_field "${key}_repository" "$repo"
        head=$(timeout 8 git -C "$workdir" rev-parse HEAD 2>/dev/null || true)
        if [[ "$head" =~ ^[a-f0-9]{40}$ ]]; then printf '%s_head=%s\n' "$key" "$head"; fi
        branch=$(timeout 8 git -C "$workdir" symbolic-ref --quiet --short HEAD 2>/dev/null || true)
        safe_field "${key}_branch" "$branch"
        remote=$(timeout 8 git -C "$workdir" remote get-url origin 2>/dev/null || true)
        case "$remote" in
          https://github.com/lLeMatl/sylvie.git|https://github.com/lLeMatl/sylvie|git@github.com:lLeMatl/sylvie.git|git@github.com:lLeMatl/sylvie)
            printf '%s_expected_origin=yes\n' "$key" ;;
          *) printf '%s_expected_origin=no\n' "$key" ;;
        esac
        if status=$(timeout 8 git -C "$workdir" status --porcelain --untracked-files=all 2>/dev/null); then
          [[ -z "$status" ]] && printf '%s_checkout_clean=yes\n' "$key" || printf '%s_checkout_clean=no\n' "$key"
        else
          printf '%s_checkout_clean=unknown\n' "$key"
        fi
      else
        printf '%s_git_repository=no\n' "$key"
      fi
    fi
  else
    printf '%s_active=no\n' "$key"
  fi
done
# Check only the default Hermes home, without printing any .env values. Other
# homes, systemd EnvironmentFile directives and secret managers may be in use.
/usr/bin/python3 - <<'PY'
import os
from pathlib import Path
p = Path.home() / '.hermes' / '.env'
try:
    if not p.is_file():
        print('default_home_telegram_token=unknown')
    elif p.stat().st_size > 2_000_000:
        print('default_home_telegram_token=unknown')
    else:
        result = 'absent'
        for line in p.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if line.startswith('export '):
                line = line[7:].lstrip()
            key, sep, value = line.partition('=')
            if sep and key.strip() == 'TELEGRAM_BOT_TOKEN':
                value = value.strip().strip('\"\'')
                result = 'placeholder' if value == '0:relay' else ('present' if value else 'absent')
        print('default_home_telegram_token=' + result)
except (OSError, UnicodeError):
    print('default_home_telegram_token=unknown')

# Report only whether there is an unambiguous positive private-chat target;
# never print or transmit the chat ID in this discovery step.
try:
    if p.stat().st_size > 2_000_000:
        raise ValueError('environment too large')
    values = {}
    for line in p.read_text(encoding='utf-8').splitlines():
        match = __import__('re').match(r'^\s*(?:export\s+)?(TELEGRAM_HOME_CHANNEL|TELEGRAM_ALLOWED_USERS)\s*=\s*(.*?)\s*$', line)
        if match:
            value = match.group(2).strip().strip('\"\'')
            values.setdefault(match.group(1), []).append(value)
    home = values.get('TELEGRAM_HOME_CHANNEL', [])
    allowed = values.get('TELEGRAM_ALLOWED_USERS', [])
    ids = {x.strip() for x in allowed[0].split(',') if x.strip().isdigit() and int(x.strip()) > 0} if len(allowed) == 1 else set()
    if len(home) == 1 and home[0].isdigit() and home[0] in ids:
        target = 'present'
    elif not home and len(ids) == 1:
        target = 'present'
    else:
        target = 'absent'
    print('default_home_private_test_target=' + target)
except (OSError, UnicodeError, ValueError):
    print('default_home_private_test_target=unknown')
PY
# Inspect only sanitized systemd unit names and process working directories;
# never print process command lines, environment variables, or unit contents.
/usr/bin/python3 - <<'PY'
import os, re, shlex, subprocess
from pathlib import Path

safe = re.compile(r'^[A-Za-z0-9_./@-]{1,512}$')
unit_pattern = re.compile(r'^[A-Za-z0-9_.@-]{1,150}\.service$')
env = os.environ.copy()
runtime = f'/run/user/{os.getuid()}'
if os.path.exists(runtime + '/bus'):
    env.setdefault('XDG_RUNTIME_DIR', runtime)
    env.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=' + runtime + '/bus')

def systemctl(scope, *args):
    command = ['systemctl'] + (['--user'] if scope == 'user' else []) + list(args)
    try:
        return subprocess.run(command, env=env, capture_output=True, text=True, timeout=12)
    except (OSError, subprocess.TimeoutExpired):
        return None

for scope in ('system', 'user'):
    listing = systemctl(scope, 'list-unit-files', '--type=service', '--no-legend', '--no-pager')
    if listing is None or listing.returncode != 0:
        print('unit_' + scope + '_count=unknown')
        continue
    names = sorted({line.split()[0] for line in listing.stdout.splitlines() if line.split()
                    and unit_pattern.fullmatch(line.split()[0])
                    and re.search(r'hermes|gateway', line.split()[0], re.I)})[:12]
    print(f'unit_{scope}_count={len(names)}')
    for i, name in enumerate(names):
        print(f'unit_{scope}_{i}={name}')
        active = systemctl(scope, 'is-active', '--quiet', name)
        is_active = active is not None and active.returncode == 0
        print(f'unit_{scope}_{i}_active=' + ('yes' if is_active else 'no'))
        if is_active:
            wd = systemctl(scope, 'show', name, '-p', 'WorkingDirectory', '--value')
            value = wd.stdout.strip() if wd and wd.returncode == 0 else ''
            print(f'unit_{scope}_{i}_workdir=' + (value if safe.fullmatch(value) else 'unavailable'))
            fragment = systemctl(scope, 'show', name, '-p', 'FragmentPath', '--value')
            value = fragment.stdout.strip() if fragment and fragment.returncode == 0 else ''
            print(f'unit_{scope}_{i}_fragment=' + (value if safe.fullmatch(value) else 'unavailable'))
            pid_result = systemctl(scope, 'show', name, '-p', 'MainPID', '--value')
            pid = pid_result.stdout.strip() if pid_result and pid_result.returncode == 0 else ''
            candidates, args = [], []
            executable = ''
            if pid.isdigit() and int(pid) > 0:
                try:
                    proc = Path('/proc') / pid
                    raw = (proc / 'cmdline').read_bytes()[:65536]
                    args = [x.decode('utf-8', 'replace') for x in raw.split(b'\0') if x]
                    executable = os.readlink(proc / 'exe')
                except OSError:
                    pass
            print(f'unit_{scope}_{i}_main_exe=' + (executable if safe.fullmatch(executable) else 'unavailable'))
            print(f'unit_{scope}_{i}_module_gateway=' + ('yes' if 'gateway.run' in args else 'no'))
            start = systemctl(scope, 'show', name, '-p', 'ExecStart', '--value')
            raw_start = start.stdout if start and start.returncode == 0 else ''
            match = re.search(r'argv\[\]=(.*?)\s*;', raw_start)
            try:
                start_args = shlex.split(match.group(1)) if match else []
            except ValueError:
                start_args = []
            supported_start = (len(start_args) == 3 and start_args[1:] == ['gateway', 'run']
                               and start_args[0].startswith(str(Path.home()) + '/')
                               and Path(start_args[0]).is_file())
            print(f'unit_{scope}_{i}_start_supported=' + ('yes' if supported_start else 'no'))
            # Extract only paths of actual Hermes/gateway executables under the
            # user's home; command lines and environment values are never printed.
            possible = args + re.findall(r'(?<![A-Za-z0-9_./-])(/[A-Za-z0-9_./-]+)', raw_start)
            for arg in possible:
                if (safe.fullmatch(arg) and arg.startswith(str(Path.home()) + '/')
                        and re.search(r'hermes|gateway', Path(arg).name, re.I)
                        and Path(arg).is_file()):
                    candidates.append(arg)
            candidates = list(dict.fromkeys(candidates))[:4]
            print(f'unit_{scope}_{i}_candidate_count={len(candidates)}')
            for j, path in enumerate(candidates):
                print(f'unit_{scope}_{i}_candidate_{j}={path}')
                resolved = str(Path(path).resolve())
                print(f'unit_{scope}_{i}_resolved_{j}=' + (resolved if safe.fullmatch(resolved) else 'unavailable'))
                try:
                    result = subprocess.run(['git', '-C', str(Path(resolved).parent), 'rev-parse', '--show-toplevel'],
                                            env=env, capture_output=True, text=True, timeout=8)
                    root = result.stdout.strip() if result.returncode == 0 else ''
                except (OSError, subprocess.TimeoutExpired):
                    root = ''
                print(f'unit_{scope}_{i}_repo_{j}=' + (root if safe.fullmatch(root) else 'unavailable'))
                if root:
                    try:
                        origin = subprocess.run(['git', '-C', root, 'remote', 'get-url', 'origin'], env=env,
                                                capture_output=True, text=True, timeout=8)
                        valid = origin.returncode == 0 and origin.stdout.strip() in (
                            'https://github.com/lLeMatl/sylvie.git', 'https://github.com/lLeMatl/sylvie',
                            'git@github.com:lLeMatl/sylvie.git', 'git@github.com:lLeMatl/sylvie')
                    except (OSError, subprocess.TimeoutExpired):
                        valid = False
                    print(f'unit_{scope}_{i}_repo_{j}_expected_origin=' + ('yes' if valid else 'no'))
                    try:
                        def git(*args):
                            return subprocess.run(['git', '-C', root, *args], env=env, capture_output=True, text=True, timeout=10)
                        head = git('rev-parse', 'HEAD')
                        value = head.stdout.strip() if head.returncode == 0 else ''
                        print(f'unit_{scope}_{i}_repo_{j}_head=' + (value if re.fullmatch(r'[a-f0-9]{40}', value) else 'unavailable'))
                        branch = git('symbolic-ref', '--quiet', '--short', 'HEAD')
                        print(f'unit_{scope}_{i}_repo_{j}_main=' + ('yes' if branch.returncode == 0 and branch.stdout.strip() == 'main' else 'no'))
                        status = git('status', '--porcelain', '--untracked-files=all')
                        cleanliness = 'unknown' if status.returncode else ('yes' if not status.stdout else 'no')
                        print(f'unit_{scope}_{i}_repo_{j}_clean=' + cleanliness)
                        # Only aggregated counts leave the VPS. Filenames may themselves
                        # contain secrets; NUL-delimited output also handles newlines and
                        # rename records without ever printing them. Ignored files are
                        # intentionally not inspected, so clean does not imply disposable.
                        details = git('status', '--porcelain=v1', '-z', '--untracked-files=all')
                        counts = {'tracked': 0, 'untracked': 0, 'staged': 0, 'agent': 0}
                        try:
                            if details.returncode or (details.stdout and not details.stdout.endswith('\0')):
                                raise ValueError('status unavailable')
                            entries = iter(details.stdout.split('\0')[:-1])
                            for entry in entries:
                                if len(entry) < 4 or entry[2] != ' ':
                                    raise ValueError('unexpected status')
                                xy, filename = entry[:2], entry[3:]
                                if xy == '??':
                                    counts['untracked'] += 1
                                elif '?' not in xy and '!' not in xy:
                                    counts['tracked'] += 1
                                    counts['staged'] += int(xy[0] != ' ')
                                else:
                                    raise ValueError('unexpected status')
                                is_agent = filename.startswith('hermes-agent/')
                                if 'R' in xy or 'C' in xy:
                                    is_agent |= next(entries).startswith('hermes-agent/')
                                counts['agent'] += int(is_agent)
                            for kind, count in counts.items():
                                print(f'unit_{scope}_{i}_repo_{j}_changes_{kind}={count}')
                        except (ValueError, StopIteration):
                            for kind in counts:
                                print(f'unit_{scope}_{i}_repo_{j}_changes_{kind}=unknown')
                        try:
                            relative = Path(path).relative_to(root)
                            layout = str(relative) == 'hermes-agent/.hermes/bin/hermes'
                        except ValueError:
                            layout = False
                        print(f'unit_{scope}_{i}_repo_{j}_launcher_layout=' + ('yes' if layout else 'no'))
                    except (OSError, subprocess.TimeoutExpired):
                        print(f'unit_{scope}_{i}_repo_{j}_status=unknown')

processes = []
for proc in Path('/proc').iterdir():
    if not proc.name.isdigit():
        continue
    try:
        if proc.stat().st_uid != os.getuid():
            continue
        cmd = (proc / 'cmdline').read_bytes()[:65536].lower()
        if b'hermes' not in cmd or b'gateway' not in cmd:
            continue
        cwd = os.readlink(proc / 'cwd')
        processes.append(cwd if safe.fullmatch(cwd) else 'unavailable')
    except (OSError, PermissionError):
        continue
print('gateway_process_count=' + str(len(processes)))
for i, cwd in enumerate(processes[:12]):
    print(f'gateway_process_{i}_cwd={cwd}')
PY
