#!/usr/bin/env bash
# Compares the Magoris server's own setup files with their sources in this repo and prints, per file,
# "same" or "different". Read-only: it reads the server over ssh and changes nothing there or here.
#
#   magoris/deploy/magoris-server-files-check.sh
#
# Run it on forge, from any checkout of this repo. Exits 0 when every file is the same, 1 otherwise.
# Only checksums cross the wire, never a file's text, so a settings file can be checked safely.
#
# It checks:
#   - every unit file of ours in /etc/systemd/system, and the Caddy config;
#   - the settings and wrapper files that the deploy scripts put there from this repo (a settings file
#     is a link into the running release; the check reads what it points at).
# It also lists any other file in /etc/systemd/system, which has no source here (a new unit to bring in),
# and the release.conf drop-ins, which magoris-deploy.sh writes on each deploy (not compared).
#
# Settings, optional:
#   MAGORIS_HOST   the server, as ssh knows it (default root@159.195.35.169)
set -euo pipefail

host=${MAGORIS_HOST:-root@159.195.35.169}
repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)

# Server path, then its source in this repo.
files=(
  /etc/systemd/system/magoris-app.service      magoris/deploy/magoris-app.service
  /etc/systemd/system/magoris-worker.service   magoris/deploy/magoris-worker.service
  /etc/systemd/system/botons.service           services/botons-server/botons.service
  /etc/systemd/system/botons-backup.service    services/botons-server/botons-backup.service
  /etc/systemd/system/botons-backup.timer      services/botons-server/botons-backup.timer
  /etc/systemd/system/hook-relay.service       services/hook-relay/server/hook-relay.service
  /etc/systemd/system/t3-fleet-gateway.service services/t3-fleet-gateway/t3-fleet-gateway.service
  /etc/caddy/Caddyfile                         magoris/deploy/Caddyfile
  /etc/botons/env                              services/botons-server/botons.env
  /usr/local/lib/botons/botons-claude          services/botons-server/botons-claude
  /etc/hook-relay/hook-relay.toml              services/hook-relay/server/hook-relay.toml
  /usr/local/lib/hook-relay/hook-relay-claude  services/hook-relay/server/hook-relay-claude
  /etc/t3-fleet-gateway/config.json            services/t3-fleet-gateway/config.json
  /usr/local/bin/t3-fleet-gateway              services/t3-fleet-gateway/t3-fleet-gateway
)
# Written by magoris-deploy.sh on every deploy, so they have no file of their own here.
made_by_deploy=(
  /etc/systemd/system/magoris-app.service.d/release.conf
  /etc/systemd/system/magoris-worker.service.d/release.conf
)

server_paths=()
for ((i = 0; i < ${#files[@]}; i += 2)); do server_paths+=("${files[i]}"); done

# One ssh call: a checksum per known path ("missing" when absent), then every regular file in /etc/systemd/system.
remote=$(ssh -o BatchMode=yes "$host" bash -s -- "${server_paths[@]}" <<'REMOTE'
set -o pipefail
for p in "$@"; do
  if [ -f "$p" ]; then printf 'sum %s %s\n' "$(sha256sum "$p" | cut -d' ' -f1)" "$p"; else printf 'sum missing %s\n' "$p"; fi
done
# A find that could not read a folder gives a short list; the check must not pass on one.
find /etc/systemd/system -type f | sort | sed 's/^/unit /' || { echo "could not list /etc/systemd/system" >&2; exit 1; }
REMOTE
)

bad=0
printf '%-11s %-58s %s\n' RESULT "ON THE SERVER" "IN THIS REPO"
for ((i = 0; i < ${#files[@]}; i += 2)); do
  path=${files[i]} src=${files[i + 1]}
  theirs=$(awk -v p="$path" '$1 == "sum" && $3 == p { print $2 }' <<<"$remote")
  if [[ ! -f $repo/$src ]]; then
    result="no source"; bad=1
  elif [[ $theirs == missing || -z $theirs ]]; then
    result="missing"; bad=1
  elif [[ $theirs == "$(sha256sum "$repo/$src" | cut -d' ' -f1)" ]]; then
    result="same"
  else
    result="different"; bad=1
  fi
  printf '%-11s %-58s %s\n' "$result" "$path" "$src"
done

# Anything else in /etc/systemd/system is a unit of ours with no source here, or a drop-in the deploy writes.
while read -r path; do
  [[ -n $path ]] || continue
  known=0
  for ((i = 0; i < ${#files[@]}; i += 2)); do [[ ${files[i]} == "$path" ]] && known=1; done
  ((known)) && continue
  for d in "${made_by_deploy[@]}"; do [[ $d == "$path" ]] && known=2; done
  if ((known == 2)); then
    printf '%-11s %-58s %s\n' "deploy" "$path" "written by magoris/deploy/magoris-deploy.sh"
  else
    printf '%-11s %-58s %s\n' "no source" "$path" "-"; bad=1
  fi
done < <(sed -n 's/^unit //p' <<<"$remote")

if ((bad)); then
  echo
  echo "Not all the same. To see how a unit or the Caddy config differs:"
  echo "  ssh $host cat <path on the server> | diff <file in this repo> -"
  exit 1
fi
echo
echo "Every file is the same."
