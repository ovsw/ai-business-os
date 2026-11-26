#!/usr/bin/env bash
# Deploy the fleet gateway (boundsj/t3-fleet-gateway) to the Magoris server, from a checkout on forge:
#
#   services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh [--dry-run] [<commit>]
#
# <commit> must be a commit of main on GitHub (default: main as it is there now); the script
# fetches origin first. --dry-run says what would happen, reads the server, and changes nothing.
#
# Makes /srv/t3-fleet-gateway/releases/<time>-<commit>: the gateway at the commit FLEET_GATEWAY_COMMIT
# in versions.env at <commit> (from a mirror of its public repo kept on the server), with its npm
# dependencies, plus this folder at <commit> in its ai-business-os/ subfolder (git archive over
# ssh: our repo is private). Node is installed beside the releases when versions.env asks for
# another. Then it stops the gateway, copies its data to /var/lib/t3-fleet-gateway/backups/<time>,
# switches /srv/t3-fleet-gateway/current, starts it and waits until it answers from the new release.
# When it does not, the data copy is put back, current goes back to the release that ran before and
# that one is started again.
#
# Settings come from the release, so they go back with it: /etc/t3-fleet-gateway/config.json is a
# link to /srv/t3-fleet-gateway/current/ai-business-os/config.json.
#
# The first deploy also moves the old layout over, once: the code in /srv/t3-fleet-gateway/app
# becomes the release /srv/t3-fleet-gateway/releases/<time>-app (with the settings file it ran
# with), and the settings file becomes the link. The data in /var/lib/t3-fleet-gateway/data
# (gateway.db, gateway.key) is never moved; it is only copied to backups/ before each switch.
#
# The line to go back by hand is printed at the end of every deploy.
set -euo pipefail

COMMIT=main DRY=0
for arg in "$@"; do
  case $arg in
    --dry-run) DRY=1 ;;
    -*) echo "usage: t3-fleet-gateway-deploy.sh [--dry-run] [<commit>]" >&2; exit 2 ;;
    *) COMMIT=$arg ;;
  esac
done
SERVER="${SERVER:-root@159.195.35.169}"

here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
git -C "$repo" fetch --quiet origin
[[ $COMMIT == main ]] && COMMIT=refs/remotes/origin/main
sha=$(git -C "$repo" rev-parse --verify --quiet "$COMMIT^{commit}") ||
  { echo "fleet gateway: no commit '$COMMIT' here or on GitHub" >&2; exit 1; }
git -C "$repo" merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
  { echo "fleet gateway: ${sha:0:7} is not a commit of main on GitHub; deploys take commits of main only" >&2; exit 1; }
git -C "$repo" cat-file -e "$sha:services/t3-fleet-gateway/config.json" 2>/dev/null ||
  { echo "fleet gateway: ${sha:0:7} has no services/t3-fleet-gateway/config.json" >&2; exit 1; }
pin() {
  local v
  v=$(git -C "$repo" show "$sha:versions.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -n 1)
  [[ -n $v ]] || { echo "fleet gateway: ${sha:0:7} has no $1 in versions.env (older than that file?)" >&2; exit 1; }
  printf '%s' "$v"
}
GATEWAY_COMMIT=$(pin FLEET_GATEWAY_COMMIT)
NODE_VERSION=$(pin NODE_VERSION)
release="$(date -u +%Y%m%d-%H%M%S)-${sha:0:7}"

if [[ $DRY == 1 ]]; then
  echo "fleet gateway: dry run, nothing is changed"
  echo "  would deploy ${sha:0:7} to $SERVER as release $release: gateway ${GATEWAY_COMMIT:0:7}, Node $NODE_VERSION"
  config_sum=$(git -C "$repo" show "$sha:services/t3-fleet-gateway/config.json" | sha256sum | cut -d' ' -f1)
  # shellcheck disable=SC2016 # expanded on the server
  ssh -o BatchMode=yes "$SERVER" bash -s -- "$config_sum" <<'REMOTE'
base=/srv/t3-fleet-gateway
if [ -L $base/current ]; then
  code=$(readlink -f $base/current)
  gw=$(sed -n 's/^FLEET_GATEWAY_COMMIT=//p' "$code/release.env" 2>/dev/null)
else
  code=$base/app
  echo "  old layout: the deploy moves $code to $base/releases/<time>-app first (once)"
fi
[ -n "${gw:-}" ] || gw=$(git -C "$code" rev-parse HEAD 2>/dev/null)
echo "  running now: $code ($(systemctl is-active t3-fleet-gateway)), gateway ${gw:0:7}, Node $($base/node/bin/node --version 2>/dev/null)"
c=/etc/t3-fleet-gateway/config.json
if [ -L $c ]; then
  echo "  settings: $c links to $(readlink $c)"
elif [ ! -e $c ]; then
  echo "  settings: no $c yet; the deploy makes it a link into the release"
elif [ "$(sha256sum < $c | cut -d' ' -f1)" = "$1" ]; then
  echo "  settings: $c is the same as the repo's; the deploy makes it a link into the release"
else
  echo "  settings: $c differs from the repo's; the deploy replaces it with a link to the repo's (the old file is kept in the release that runs now)"
fi
[ -f /var/lib/t3-fleet-gateway/data/gateway.db ] && echo "  data: /var/lib/t3-fleet-gateway/data stays; copied to /var/lib/t3-fleet-gateway/backups/<time> before the switch"
echo "  free space: $(df -h --output=avail /srv | tail -n 1 | tr -d ' ')"
REMOTE
  exit 0
fi
echo "fleet gateway: deploying ${sha:0:7} to $SERVER as release $release"

git -C "$repo" archive --format=tar "$sha" services/t3-fleet-gateway \
  | ssh "$SERVER" "set -e; mkdir -p /srv/t3-fleet-gateway/releases/$release.tmp/ai-business-os; tar -x -C /srv/t3-fleet-gateway/releases/$release.tmp/ai-business-os --strip-components=2"

ssh "$SERVER" bash -s -- "$release" "$sha" "$GATEWAY_COMMIT" "$NODE_VERSION" "$SERVER" <<'REMOTE'
set -euo pipefail
umask 022
release=$1 commit=$2 gateway_commit=$3 node_version=$4 server=$5
base=/srv/t3-fleet-gateway
new=$base/releases/$release
home=/var/lib/t3-fleet-gateway
config=/etc/t3-fleet-gateway/config.json
exec 9>"$base/.deploy.lock"
flock -n 9 || { echo "fleet gateway: another deploy is running"; rm -rf "$new.tmp"; exit 1; }
mv "$new.tmp" "$new"

# The service user: no login shell; its home holds the data and the ssh known_hosts for pairing.
id t3-fleet-gateway >/dev/null 2>&1 || useradd --system --home-dir "$home" --create-home --shell /usr/sbin/nologin t3-fleet-gateway
install -d -m 700 -o t3-fleet-gateway -g t3-fleet-gateway "$home" "$home/data" "$home/.ssh" "$home/backups"
install -d -m 750 -o root -g t3-fleet-gateway /etc/t3-fleet-gateway

# Node sits beside the releases and is replaced only when versions.env names another version,
# checked against nodejs.org's published SHA-256.
changed=""
if [ "$("$base/node/bin/node" --version 2>/dev/null || true)" != "$node_version" ]; then
  tmp=$(mktemp -d)
  file="node-$node_version-linux-x64.tar.xz"
  curl -fsSL -o "$tmp/$file" "https://nodejs.org/dist/$node_version/$file"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$node_version/SHASUMS256.txt"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c --quiet -)
  rm -rf "$base/node.new" && mkdir "$base/node.new"
  tar -xJf "$tmp/$file" -C "$base/node.new" --strip-components=1
  rm -rf "$base/node" && mv "$base/node.new" "$base/node"
  rm -rf "$tmp"
  changed=" Node"
fi

# The gateway's code at its commit, from a mirror of its repo, with its dependencies.
mirror=$base/mirror.git
[ -d "$mirror" ] || git clone --quiet --bare https://github.com/boundsj/t3-fleet-gateway.git "$mirror"
git -C "$mirror" fetch --quiet origin '+refs/heads/*:refs/heads/*' '+refs/tags/*:refs/tags/*'
git -C "$mirror" cat-file -e "$gateway_commit^{commit}" 2>/dev/null ||
  { echo "fleet gateway: no commit $gateway_commit in boundsj/t3-fleet-gateway; nothing switched"; rm -rf "$new"; exit 1; }
git -C "$mirror" archive --format=tar "$gateway_commit" | tar -x -C "$new"
(cd "$new" && PATH="$base/node/bin:$PATH" npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
printf 'COMMIT=%s\nFLEET_GATEWAY_COMMIT=%s\n' "$commit" "$gateway_commit" >"$new/release.env"
chown -R root:root "$new"
chmod -R go-w,a+rX "$new"
"$base/node/bin/node" "$new/bin/t3-fleet-gateway.js" --help >/dev/null 2>&1 ||
  { echo "fleet gateway: the new release does not run (node bin/t3-fleet-gateway.js --help); nothing switched"; rm -rf "$new"; exit 1; }

# Stop the gateway and copy its data; the copy is what a go-back puts back.
systemctl stop t3-fleet-gateway 2>/dev/null || true
# The gateway is stopped from here until it is started below. If a step in between fails (the data
# copy, the move from the old layout), do not leave it stopped: point current back at the release
# that ran and start that one. The data was not touched, so no copy is put back.
recover() {
  echo "fleet gateway: the deploy failed midway; starting what ran before again; look now: systemctl status t3-fleet-gateway"
  # This run moved the old code out of app: the unit that is loaded may still run from app, so
  # make app a link to where the code is now. The next deploy that succeeds removes the link.
  if [ -n "${moved:-}" ] && [ -d "$moved" ] && [ ! -e "$base/app" ]; then
    ln -s "$moved" "$base/app" || true
  fi
  [ -z "${old:-}" ] || { ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"; }
  systemctl reset-failed t3-fleet-gateway 2>/dev/null || true
  systemctl start t3-fleet-gateway || true
}
trap recover ERR
stamp=$(date -u +%Y%m%dT%H%M%SZ)
saved=$home/backups/$stamp
if [ -f "$home/data/gateway.db" ]; then
  install -d -m 700 -o t3-fleet-gateway -g t3-fleet-gateway "$saved"
  cp -p "$home"/data/gateway.* "$saved/"
  echo "fleet gateway: data copied to $saved"
fi
put_back() {
  [ -f "$saved/gateway.db" ] || return 0
  rm -f "$home/data/gateway.db-wal" "$home/data/gateway.db-shm"
  cp -p "$saved"/gateway.* "$home/data/"
}

# Once, from the old layout (code in $base/app, no current): that code becomes a release of its
# own, with the settings file it ran with, and current points at it. Safe to run again: once
# current is a link, this is skipped.
if [ ! -L "$base/current" ] && [ -L "$base/app" ]; then
  # An earlier deploy failed right after moving the old code: app is a link to it. Carry on from there.
  ln -sfn "$(readlink -f "$base/app")" "$base/current"
fi
if [ ! -L "$base/current" ] && [ -d "$base/app" ]; then
  if [ -f "$config" ] && [ ! -L "$config" ]; then
    install -d -m 755 "$base/app/ai-business-os"
    install -m 644 "$config" "$base/app/ai-business-os/config.json"
  fi
  moved=$base/releases/$(date -u +%Y%m%d-%H%M%S)-app
  mv "$base/app" "$moved"
  ln -sfn "$moved" "$base/current"
  echo "fleet gateway: the old code in $base/app is now the release $(basename "$moved")"
fi
old=$(readlink -f "$base/current" 2>/dev/null || true)
[ -d "$old" ] || old=""
if [ ! -L "$config" ]; then
  if [ -f "$config" ] && [ -n "$old" ] && [ ! -e "$old/ai-business-os/config.json" ]; then
    install -d -m 755 "$old/ai-business-os"
    install -m 644 "$config" "$old/ai-business-os/config.json"
  fi
  ln -sfn "$base/current/ai-business-os/config.json" "$config.new" && mv -T "$config.new" "$config"
  echo "fleet gateway: $config is now a link to $base/current/ai-business-os/config.json"
fi

install -m 755 "$new/ai-business-os/t3-fleet-gateway" /usr/local/bin/t3-fleet-gateway
install -m 644 "$new/ai-business-os/t3-fleet-gateway.service" /etc/systemd/system/t3-fleet-gateway.service
ln -sfn "$new" "$base/current.new" && mv -T "$base/current.new" "$base/current"
systemctl daemon-reload
systemctl enable --quiet t3-fleet-gateway
# A failed start must not end the script here (set -e): the check below fails and switches back.
systemctl start t3-fleet-gateway || echo "fleet gateway: start of $release failed"
trap - ERR

# Healthy: the service runs from the release named and answers on its port.
healthy() {
  local pid port
  port=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["listen"]["port"])' "$1/ai-business-os/config.json" 2>/dev/null || echo 3790)
  for _ in $(seq 1 30); do
    sleep 1
    pid=$(systemctl show -p MainPID --value t3-fleet-gateway)
    if [ "$pid" = 0 ] || [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" != "$1" ]; then continue; fi
    curl -fsS -m 3 -o /dev/null "http://127.0.0.1:$port/.well-known/oauth-protected-resource" 2>/dev/null && return 0
  done
  return 1
}

if healthy "$new"; then
  [ ! -L "$base/app" ] || rm -f "$base/app"  # left by a deploy that failed midway
  echo "fleet gateway: $release runs gateway ${gateway_commit:0:7} and answers"
  ls -1dt "$base"/releases/*/ | tail -n +6 | while read -r d; do  # keep the five newest releases
    d=${d%/}; [ "$d" = "$new" ] || [ "$d" = "$old" ] || rm -rf "$d"
  done
  { ls -1dt "$home"/backups/*/ 2>/dev/null || true; } | tail -n +11 | xargs -r rm -rf  # and the ten newest data copies
  # doctor checks the hosts and the public URL too; its answer is shown, it does not decide.
  /usr/local/bin/t3-fleet-gateway doctor || echo "fleet gateway: doctor reported failures (above); the gateway itself runs"
  if [ -n "$old" ]; then
    echo "fleet gateway: to go back to $(basename "$old") by hand (its settings come back with it):"
    echo "  ssh $server 'ln -sfn $old $base/current && systemctl restart t3-fleet-gateway'"
    if [ -f "$saved/gateway.db" ]; then
      echo "  if that one then does not start because $release changed the database, also put back the copy from before (what changed since is lost):"
      echo "  ssh $server 'systemctl stop t3-fleet-gateway && rm -f $home/data/gateway.db-wal $home/data/gateway.db-shm && cp -p $saved/gateway.* $home/data/ && systemctl start t3-fleet-gateway'"
    fi
    [ -z "$changed" ] || echo "  (this deploy also changed:$changed; going back keeps the new one)"
  fi
  exit 0
fi
echo "fleet gateway: $release did not answer within 30 s"
journalctl -u t3-fleet-gateway -n 15 --no-pager | cut -c1-200
if [ -n "$old" ]; then
  systemctl stop t3-fleet-gateway 2>/dev/null || true
  put_back
  ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"
  # A release that kept failing may have used up the unit's starts; clear that count first.
  systemctl reset-failed t3-fleet-gateway 2>/dev/null || true
  systemctl start t3-fleet-gateway || true
  if healthy "$old"; then
    echo "fleet gateway: went back to $(basename "$old") with the data copied before the switch; it answers"
  else
    echo "fleet gateway: went back to $(basename "$old"), but it does not answer either; look now: systemctl status t3-fleet-gateway"
  fi
else
  echo "fleet gateway: no earlier release to go back to; the service is left on $release"
fi
exit 1
REMOTE
