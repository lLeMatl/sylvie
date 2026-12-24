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
PY
