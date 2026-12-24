#!/usr/bin/env bash
# Runs over SSH as the existing service account. Never sources repo-controlled shell config.
set -Eeuo pipefail
umask 077
sha=${1:-}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || { echo 'Expected an exact lowercase commit SHA' >&2; exit 2; }
exec 9>"$HOME/.hermes-deploy.lock"
flock -n 9 || { echo 'Another deployment is running' >&2; exit 1; }

# Only use a service already running under this account; never create a gateway.
service=''
for candidate in hermes-vps.service hermes-gateway.service; do
  if systemctl is-active --quiet "$candidate"; then
    [[ -z "$service" ]] || { echo 'Multiple gateway services are active; refusing deployment' >&2; exit 1; }
    service=$candidate
  fi
done
[[ -n $service ]] || { echo 'No recognized active system service; configure deployment manually' >&2; exit 1; }
[[ $(systemctl show "$service" -p User --value) == "$(id -un)" ]] || { echo 'Gateway runs under a different account' >&2; exit 1; }
workdir=$(systemctl show "$service" -p WorkingDirectory --value)
[[ -n $workdir && -d $workdir ]] || { echo 'Cannot determine service WorkingDirectory' >&2; exit 1; }
agent=$(cd "$workdir" && pwd -P)
[[ -f "$agent/hermes" && -x "$agent/scripts/run-in-hermes-env" ]] || { echo 'Service working directory is not a Hermes source checkout' >&2; exit 1; }
repo=$(git -C "$agent" rev-parse --show-toplevel)
[[ $agent == "$repo/hermes-agent" ]] || { echo 'Unexpected repository layout' >&2; exit 1; }
cd "$repo"
origin=$(git remote get-url origin)
case "$origin" in
  https://github.com/lLeMatl/sylvie.git|https://github.com/lLeMatl/sylvie|git@github.com:lLeMatl/sylvie.git|git@github.com:lLeMatl/sylvie) ;;
  *) echo 'Unexpected repository origin' >&2; exit 1 ;;
esac
[[ -z $(git status --porcelain --untracked-files=all) ]] || { echo 'Checkout has uncommitted or untracked files; refusing deployment' >&2; exit 1; }
[[ $(git symbolic-ref --quiet --short HEAD) == main ]] || { echo 'VPS checkout must already be on main' >&2; exit 1; }
git fetch --no-tags origin main
git merge-base --is-ancestor "$sha" FETCH_HEAD || { echo 'Target is not in origin/main' >&2; exit 1; }
old=$(git rev-parse HEAD)
git merge-base --is-ancestor "$old" "$sha" || { echo 'Not a fast-forward deployment; use the manual rollback procedure' >&2; exit 1; }
[[ $old != "$sha" ]] || { echo 'Already deployed'; exit 0; }

backup_dir="$HOME/.local/share/hermes-deploy/backups"
install -d -m 700 "$backup_dir"
backup="$backup_dir/pre-${old:0:12}-$(date -u +%Y%m%dT%H%M%SZ).zip"
[[ ! -e $backup ]] || { echo 'Backup already exists' >&2; exit 1; }
runner="$agent/scripts/run-in-hermes-env"
hermes="$agent/hermes"
phase=before-start
recover() {
  status=$?
  trap - ERR
  echo "Deployment failed during $phase (exit $status)" >&2
  if [[ $phase == before-start ]]; then
    if [[ $(git rev-parse HEAD) != "$old" ]]; then
      # Never start newly deployed code when rollback cannot be done safely.
      if [[ -n $(git status --porcelain --untracked-files=all) ]]; then
        echo 'Checkout became dirty; leaving service stopped for manual recovery' >&2
        exit "$status"
      fi
      if ! git reset --hard "$old"; then
        echo 'Code rollback failed; leaving service stopped for manual recovery' >&2
        exit "$status"
      fi
    fi
    sudo -n systemctl start "$service" || echo 'Could not restart the previous service; manual action required' >&2
  else
    echo "New code may have migrated state; leaving the service stopped. Manual recovery backup: $backup" >&2
    sudo -n systemctl stop "$service" || true
  fi
  exit "$status"
}
trap recover ERR
sudo -n systemctl stop "$service"
"$runner" "$hermes" backup --output "$backup" --keep 0
[[ -s $backup ]] || { echo 'Hermes did not produce a backup' >&2; false; }
git merge --ff-only "$sha"
# PM performs the lockfile-managed dependency preparation. No separate schema
# command exists for this checkout: Hermes migrates relevant stores on open.
(cd "$agent" && bash ./setup-hermes.sh --runtime-only)
phase=after-start
sudo -n systemctl start "$service"
sleep 15
systemctl is-active --quiet "$service"
trap - ERR
printf 'Deployed %s; local pre-deploy backup: %s\n' "$sha" "$backup"
echo 'systemd active is a process check, not a Telegram delivery test.'
