#!/usr/bin/env bash
# Installs Sylvie on Ubuntu 24.04. Run from the project directory: sudo bash deploy/install.sh
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
SRC="$(cd "$(dirname "$0")/.." && pwd)"

apt-get update
apt-get install -y python3 git openssl bubblewrap ca-certificates

# Ubuntu 24.04 restricts unprivileged user namespaces; allow them for bwrap only.
if [[ -d /etc/apparmor.d && ! -f /etc/apparmor.d/bwrap ]]; then
  printf 'abi <abi/4.0>,\ninclude <tunables/global>\nprofile bwrap /usr/bin/bwrap flags=(unconfined) {\n  userns,\n}\n' > /etc/apparmor.d/bwrap
  apparmor_parser -r /etc/apparmor.d/bwrap || true
fi

id sylvie &>/dev/null || useradd --system --home /var/lib/sylvie --shell /usr/sbin/nologin sylvie
install -d -o root -g root /opt/sylvie
cp -r "$SRC/sylvie" "$SRC/tests" /opt/sylvie/
chmod -R o+rX /opt/sylvie
install -d -o sylvie -g sylvie -m 700 /var/lib/sylvie
install -d -o root -g sylvie -m 750 /etc/sylvie
if [[ ! -f /etc/sylvie/sylvie.env ]]; then
  TOKEN="$(python3 -c 'import secrets;print(secrets.token_urlsafe(32))')"
  PASS="$(python3 -c 'import secrets;print(secrets.token_urlsafe(32))')"
  sed -e "s|^SYLVIE_API_TOKENS=.*|SYLVIE_API_TOKENS=$TOKEN:owner:owner|" \
      -e "s|^SYLVIE_BACKUP_PASSPHRASE=.*|SYLVIE_BACKUP_PASSPHRASE=$PASS|" \
      -e "/^SYLVIE_DATA_DIR=/d" "$SRC/.env.example" > /etc/sylvie/sylvie.env
  chown root:sylvie /etc/sylvie/sylvie.env; chmod 640 /etc/sylvie/sylvie.env
  echo "Generated API token and backup passphrase in /etc/sylvie/sylvie.env (keep a copy off this server)."
fi
install -m 644 "$SRC/deploy/sylvie.service" /etc/systemd/system/sylvie.service
systemctl daemon-reload
systemctl enable sylvie
systemctl restart sylvie || systemctl start sylvie || true
echo "Next: edit /etc/sylvie/sylvie.env (API keys, Telegram), then: sudo systemctl start sylvie"
