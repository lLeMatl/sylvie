#!/usr/bin/env bash
set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
root=$(cd -- "$here/../.." && pwd -P)
agent="$root/hermes-agent"
home=$(cd -- "$HOME" && pwd -P)
user=$(id -un)

if [[ $(id -u) == 0 ]]; then
  echo 'Run as a dedicated non-root user with sudo privileges, not as root.' >&2
  exit 1
fi
if [[ ! $root =~ ^/[a-zA-Z0-9._/-]+$ || ! $home =~ ^/[a-zA-Z0-9._/-]+$ || ! $user =~ ^[a-zA-Z0-9_.-]+$ ]]; then
  echo 'Repository path, home path and username must not contain spaces or special characters.' >&2
  exit 1
fi
command -v systemctl >/dev/null || { echo 'systemd is required.' >&2; exit 1; }

case "${1:-}" in
  prepare)
    sudo apt-get update
    sudo apt-get install -y git curl ca-certificates python3 python3-venv gnupg build-essential libffi-dev libssl-dev pkg-config
    (cd "$agent" && bash ./setup-hermes.sh)
    python3 -m venv "$home/.local/share/hermes-vps-backup"
    "$home/.local/share/hermes-vps-backup/bin/pip" install 'huggingface-hub==1.33.0'
    install -d -m 700 "$home/.config/hermes-vps"
    echo 'Preparation complete. Configure Hermes and Telegram as described in README.md before starting the service.'
    ;;
  install-service|install-backup-timer)
    temp=$(mktemp -d)
    trap 'rm -rf -- "$temp"' EXIT
    if [[ $1 == install-service ]]; then
      [[ -x "$agent/scripts/run-in-hermes-env" ]] || { echo 'Hermes source not found.' >&2; exit 1; }
      if [[ -e /etc/systemd/system/hermes-vps.service ]]; then
        echo 'hermes-vps.service already exists; refusing to overwrite it.' >&2; exit 1
      fi
      cat > "$temp/hermes-vps.service" <<EOF
[Unit]
Description=Hermes Telegram Gateway
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=$user
Environment=HOME=$home
WorkingDirectory=$agent
ExecStart=$agent/scripts/run-in-hermes-env $agent/hermes gateway run
Restart=always
RestartSec=10
KillMode=mixed
TimeoutStopSec=120
UMask=0077

[Install]
WantedBy=multi-user.target
EOF
      sudo install -m 644 "$temp/hermes-vps.service" /etc/systemd/system/hermes-vps.service
      sudo systemctl daemon-reload
      sudo systemctl enable --now hermes-vps.service
    else
      [[ -x "$home/.local/share/hermes-vps-backup/bin/python" ]] || { echo 'Run prepare first.' >&2; exit 1; }
      if [[ -e /etc/systemd/system/hermes-vps-backup.service || -e /etc/systemd/system/hermes-vps-backup.timer ]]; then
        echo 'Backup systemd units already exist; refusing to overwrite them.' >&2; exit 1
      fi
      for file in settings.json hf-token backup-passphrase; do
        [[ -f "$home/.config/hermes-vps/$file" ]] || { echo "Missing $file; see README.md" >&2; exit 1; }
      done
      cat > "$temp/hermes-vps-backup.service" <<EOF
[Unit]
Description=Encrypted Hermes backup to Hugging Face
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$user
Environment=HOME=$home
WorkingDirectory=$agent
ExecStart=$home/.local/share/hermes-vps-backup/bin/python $here/hf_backup.py backup
UMask=0077
EOF
      cat > "$temp/hermes-vps-backup.timer" <<'EOF'
[Unit]
Description=Daily encrypted Hermes backup

[Timer]
OnCalendar=*-*-* 03:00:00 UTC
Persistent=true
RandomizedDelaySec=15m

[Install]
WantedBy=timers.target
EOF
      sudo install -m 644 "$temp/hermes-vps-backup.service" /etc/systemd/system/hermes-vps-backup.service
      sudo install -m 644 "$temp/hermes-vps-backup.timer" /etc/systemd/system/hermes-vps-backup.timer
      sudo systemctl daemon-reload
      sudo systemctl enable --now hermes-vps-backup.timer
      echo 'Timer enabled. Run the backup once manually and inspect its status as described in README.md.'
    fi
    ;;
  *)
    echo "Usage: bash $0 {prepare|install-service|install-backup-timer}" >&2
    exit 2
    ;;
esac
