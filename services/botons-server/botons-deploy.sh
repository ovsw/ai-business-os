#!/usr/bin/env bash
# Deploy Botons (npm package getbotons) to the Magoris server, from a checkout on forge:
#
#   services/botons-server/botons-deploy.sh [--dry-run] [<commit>]
#
# <commit> must be a commit of main on GitHub (default: main as it is there now); the script
# fetches origin first. --dry-run says what would happen, reads the server, and changes nothing.
#
# Makes /srv/botons/releases/<time>-<commit>: the Botons version in versions.env at <commit>, from
# npm, plus this folder at <commit> in its ai-business-os/ subfolder (git archive over ssh: the repo
# is private, the server never clones it). Node and Claude Code are installed beside the releases
# when versions.env asks for others. Then it stops Botons, lets Botons back itself up, switches
# /srv/botons/current, starts Botons and waits until it answers healthy from the new release. When
# it does not, current goes back to the release that ran before and that one is started again.
#
# Settings come from the release, so they go back with it: /etc/botons/env is a link to
# /srv/botons/current/ai-business-os/botons.env. The first deploy turns the file that was there into
# that link, after copying it into the release that ran before.
#
# Made once by hand, never touched here (the script stops before switching if one is missing; on a
# new server it puts the release in place and stops before starting):
#   /etc/botons/claude-oauth-token   0400 botons   the server's Claude token (README, "Deploy")
#   /var/lib/botons/.botons          Botons' data, with botons.db (README, "Backup and restore")
#
# The line to go back by hand is printed at the end of every deploy.
set -euo pipefail

COMMIT=main DRY=0
for arg in "$@"; do
  case $arg in
    --dry-run) DRY=1 ;;
    -*) echo "usage: botons-deploy.sh [--dry-run] [<commit>]" >&2; exit 2 ;;
    *) COMMIT=$arg ;;
  esac
done
SERVER="${SERVER:-root@159.195.35.169}"

here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
git -C "$repo" fetch --quiet origin
[[ $COMMIT == main ]] && COMMIT=refs/remotes/origin/main
sha=$(git -C "$repo" rev-parse --verify --quiet "$COMMIT^{commit}") ||
  { echo "botons: no commit '$COMMIT' here or on GitHub" >&2; exit 1; }
git -C "$repo" merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
  { echo "botons: ${sha:0:7} is not a commit of main on GitHub; deploys take commits of main only" >&2; exit 1; }
git -C "$repo" cat-file -e "$sha:services/botons-server/botons.env" 2>/dev/null ||
  { echo "botons: ${sha:0:7} has no services/botons-server/botons.env" >&2; exit 1; }
pin() {
  local v
  v=$(git -C "$repo" show "$sha:versions.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -n 1)
  [[ -n $v ]] || { echo "botons: ${sha:0:7} has no $1 in versions.env (older than that file?)" >&2; exit 1; }
  printf '%s' "$v"
}
BOTONS_VERSION=$(pin BOTONS_VERSION)
CLAUDE_VERSION=$(pin CLAUDE_CODE_VERSION)
NODE_VERSION=$(pin NODE_VERSION)
release="$(date -u +%Y%m%d-%H%M%S)-${sha:0:7}"

if [[ $DRY == 1 ]]; then
  echo "botons: dry run, nothing is changed"
  echo "  would deploy ${sha:0:7} to $SERVER as release $release: Botons $BOTONS_VERSION, Claude Code $CLAUDE_VERSION, Node $NODE_VERSION"
  env_sum=$(git -C "$repo" show "$sha:services/botons-server/botons.env" | sha256sum | cut -d' ' -f1)
  # shellcheck disable=SC2016 # expanded on the server
  ssh -o BatchMode=yes "$SERVER" bash -s -- "$env_sum" <<'REMOTE'
base=/srv/botons
echo "  running now: $(basename "$(readlink -f $base/current)") ($(systemctl is-active botons)), Botons $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' $base/current/package.json | head -n 1), Claude Code $($base/claude/bin/claude --version 2>/dev/null | cut -d' ' -f1), Node $($base/node/bin/node --version 2>/dev/null)"
if [ -L /etc/botons/env ]; then
  echo "  settings: /etc/botons/env links to $(readlink /etc/botons/env)"
elif [ ! -e /etc/botons/env ]; then
  echo "  settings: no /etc/botons/env yet; the deploy makes it a link into the release"
elif [ "$(sha256sum < /etc/botons/env | cut -d' ' -f1)" = "$1" ]; then
  echo "  settings: /etc/botons/env is the same as the repo's; the deploy makes it a link into the release"
else
  echo "  settings: /etc/botons/env differs from the repo's; the deploy replaces it with a link to the repo's (the old file is kept in the release that runs now)"
fi
[ -s /etc/botons/claude-oauth-token ] || echo "  missing: /etc/botons/claude-oauth-token (the deploy would stop before switching)"
[ -f /var/lib/botons/.botons/botons.db ] || echo "  missing: /var/lib/botons/.botons/botons.db (the deploy would stop before switching)"
echo "  free space: $(df -h --output=avail $base | tail -n 1 | tr -d ' ')"
REMOTE
  exit 0
fi
echo "botons: deploying ${sha:0:7} to $SERVER as release $release"

git -C "$repo" archive --format=tar "$sha" services/botons-server \
  | ssh "$SERVER" "set -e; mkdir -p /srv/botons/releases/$release.tmp/ai-business-os; tar -x -C /srv/botons/releases/$release.tmp/ai-business-os --strip-components=2"

ssh "$SERVER" bash -s -- "$release" "$sha" "$BOTONS_VERSION" "$CLAUDE_VERSION" "$NODE_VERSION" "$SERVER" <<'REMOTE'
set -euo pipefail
# The service user must be able to read and run what root puts in /srv/botons, whatever root's umask is.
umask 022
release=$1 commit=$2 version=$3 claude_version=$4 node_version=$5 server=$6
base=/srv/botons
new=$base/releases/$release
home=/var/lib/botons
data=$home/.botons
exec 9>"$base/.deploy.lock"
flock -n 9 || { echo "botons: another deploy is running"; rm -rf "$new.tmp"; exit 1; }
mv "$new.tmp" "$new"

# bubblewrap and socat: Claude Code's sandbox for the agents' own commands (Botons checks for both).
for pkg in bubblewrap socat; do
  dpkg -s "$pkg" >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq "$pkg"; }
done
id botons >/dev/null 2>&1 || useradd --system --home-dir "$home" --create-home --shell /usr/sbin/nologin botons
install -d -m 700 -o botons -g botons "$home" "$data"
install -d -m 750 -o root -g botons /etc/botons
install -d -m 755 /usr/local/lib/botons

# Node and Claude Code sit beside the releases, shared by them; each is replaced only when
# versions.env names another version. Node is checked against nodejs.org's published SHA-256.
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
  changed="$changed Node"
fi
export PATH="$base/node/bin:$PATH"
if [ "$("$base/claude/bin/claude" --version 2>/dev/null | cut -d' ' -f1)" != "$claude_version" ]; then
  rm -rf "$base/claude.new"
  npm install --global --prefix "$base/claude.new" --no-audit --no-fund --loglevel=error "@anthropic-ai/claude-code@$claude_version"
  chown -R root:root "$base/claude.new"
  chmod -R go-w "$base/claude.new"
  rm -rf "$base/claude" && mv "$base/claude.new" "$base/claude"
  changed="$changed Claude-Code"
fi

# Botons from npm (npm checks the tarball against the registry's integrity hash). The package is
# Botons' installer; the app itself is its payload/ folder, which becomes the release's root.
tmp=$(mktemp -d)
(cd "$tmp" && npm pack --silent "getbotons@$version" >/dev/null)
tar -xzf "$tmp"/getbotons-*.tgz -C "$new" --strip-components=2 package/payload
rm -rf "$tmp"
(cd "$new" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
printf 'COMMIT=%s\nBOTONS_VERSION=%s\n' "$commit" "$version" >"$new/release.env"
chown -R root:root "$new"
chmod -R go-w,a+rX "$new"
[ -f "$new/server/src/index.ts" ] || { echo "botons: the package has no server/src/index.ts; nothing switched"; rm -rf "$new"; exit 1; }

old=$(readlink -f "$base/current" 2>/dev/null || true)
[ -d "$old" ] || old=""
missing=""
[ -s /etc/botons/claude-oauth-token ] || missing="$missing /etc/botons/claude-oauth-token"
[ -f "$data/botons.db" ] || missing="$missing $data/botons.db"
if [ -n "$missing" ] && [ -n "$old" ]; then echo "botons: missing:$missing; nothing switched (README: Deploy)"; rm -rf "$new"; exit 1; fi
# Once (a new server, or the old layout): the settings file becomes a link into the release, and
# the release that runs now keeps the file it ran with, so going back to it brings that file back.
if [ ! -L /etc/botons/env ]; then
  if [ -f /etc/botons/env ] && [ -n "$old" ] && [ ! -e "$old/ai-business-os/botons.env" ]; then
    install -d -m 755 "$old/ai-business-os"
    install -m 644 /etc/botons/env "$old/ai-business-os/botons.env"
  fi
  ln -sfn "$base/current/ai-business-os/botons.env" /etc/botons/env.new && mv -T /etc/botons/env.new /etc/botons/env
  echo "botons: /etc/botons/env is now a link to $base/current/ai-business-os/botons.env"
fi

# Stop, let Botons back itself up with the code that ran, switch.
echo "botons: stopping (running turns get up to 2 minutes to finish)"
systemctl stop botons 2>/dev/null || true
# Botons is stopped from here until it is started below. If a step in between fails, do not leave
# it stopped: point current back at the release that ran and start that one.
recover() {
  echo "botons: the deploy failed midway; starting $(basename "${old:-$new}") again; look now: systemctl status botons"
  [ -z "${old:-}" ] || { ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"; }
  systemctl reset-failed botons 2>/dev/null || true
  systemctl start botons || true
}
trap recover ERR
if [ -n "$old" ] && ! runuser -u botons -- env HOME="$home" BOTONS_HOME="$data" "$base/node/bin/node" "$old/scripts/backup.ts" >/dev/null; then
  systemctl start botons || true
  echo "botons: Botons' backup failed; nothing switched, $(basename "$old") is started again"
  rm -rf "$new"
  exit 1
fi
install -m 755 "$new/ai-business-os/botons-claude" /usr/local/lib/botons/botons-claude
for unit in botons.service botons-backup.service botons-backup.timer; do
  install -m 644 "$new/ai-business-os/$unit" "/etc/systemd/system/$unit"
done
ln -sfn "$new" "$base/current.new" && mv -T "$base/current.new" "$base/current"
systemctl daemon-reload
# A new server: the release is in place (the restore in the README runs from it), but there is
# nothing to start yet.
if [ -n "$missing" ]; then
  echo "botons: $release is in place but not started; missing:$missing (README: Deploy); then run this deploy again"
  exit 1
fi
systemctl enable --quiet botons botons-backup.timer
systemctl start botons-backup.timer
# A failed start must not end the script here (set -e): the check below fails and switches back.
systemctl start botons || echo "botons: start of $release failed"
trap - ERR

# Healthy: the service runs from the release named and /api/health answers ok.
healthy() {
  local pid
  for _ in $(seq 1 60); do
    sleep 1
    pid=$(systemctl show -p MainPID --value botons)
    if [ "$pid" = 0 ] || [ "$(readlink -f "/proc/$pid/cwd" 2>/dev/null)" != "$1" ]; then continue; fi
    curl -fsS -m 3 http://127.0.0.1:7777/api/health 2>/dev/null | grep -q '"ok":true' && return 0
  done
  return 1
}

if healthy "$new"; then
  echo "botons: $release runs Botons $version and answers healthy"
  ls -1dt "$base"/releases/*/ | tail -n +6 | while read -r d; do  # keep the five newest releases
    d=${d%/}; [ "$d" = "$new" ] || [ "$d" = "$old" ] || rm -rf "$d"
  done
  if [ -n "$old" ]; then
    echo "botons: to go back to $(basename "$old") by hand (its settings come back with it):"
    echo "  ssh $server 'ln -sfn $old $base/current && systemctl restart botons'"
    [ -z "$changed" ] || echo "  (this deploy also changed:$changed; going back keeps the new ones)"
  fi
  exit 0
fi
echo "botons: $release did not answer healthy within 60 s"
journalctl -u botons -n 15 --no-pager | cut -c1-200
if [ -n "$old" ]; then
  ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"
  # A release that kept failing may have used up the unit's starts; clear that count first.
  systemctl reset-failed botons 2>/dev/null || true
  systemctl restart botons || true
  if healthy "$old"; then
    echo "botons: went back to $(basename "$old"), which answers healthy"
  else
    echo "botons: went back to $(basename "$old"), but it does not answer healthy either; look now: systemctl status botons"
    echo "  Botons' backup from before this deploy is the newest in $data/backups (README: Backup and restore)"
  fi
else
  echo "botons: no earlier release to go back to; the service is left on $release"
fi
exit 1
REMOTE
