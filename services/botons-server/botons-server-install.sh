#!/bin/sh
# Install or update Botons (npm package getbotons) on the Magoris server (Debian 13), run as root there.
#
#   botons-server-install.sh [--dry-run]
#
# The versions (Botons, Claude Code, Node) come from versions.env at the root of the repo, copied
# from main together with this folder (README: Install or update). --dry-run prints them beside what
# is installed now, and changes nothing.
#
# Idempotent: the first run sets everything up, later runs move to the pinned versions.
# What goes where:
#   /srv/botons/node                   Node 24 (Botons needs >= 24; the server's own Node is 22)
#   /srv/botons/releases/<version>     the package from npm, root-owned; /srv/botons/current -> it
#   /srv/botons/claude                 Claude Code, pinned, root-owned (the agents cannot change it)
#   /usr/local/lib/botons/botons-claude  wrapper that signs Claude Code in with the server's token
#   /etc/botons/env                    settings (copied from botons.env once; never overwritten)
#   /etc/botons/claude-oauth-token     the server's Claude token (botons 0400; put there by hand)
#   /var/lib/botons/.botons            Botons' data (BOTONS_HOME), same layout as ~/.botons on forge
#   botons.service, botons-backup.service/.timer   systemd units, user botons
# On an update the service is stopped and Botons backs itself up before the code changes.
set -eu
# The service user must be able to read and run what root puts in /srv/botons, whatever root's umask is.
umask 022

case "${1:-}" in
  "") DRY=0 ;;
  --dry-run) DRY=1 ;;
  *) echo "usage: botons-server-install.sh [--dry-run]" >&2; exit 2 ;;
esac
HERE=$(cd "$(dirname "$0")" && pwd)
VERSIONS="$HERE/../../versions.env"
pin() {
  v=$(sed -n "s/^$1=//p" "$VERSIONS" 2>/dev/null | tail -n 1)
  [ -n "$v" ] || { echo "no $1 in $VERSIONS (copy it from main with this folder: README, Install or update)" >&2; exit 1; }
  printf '%s' "$v"
}
VERSION=$(pin BOTONS_VERSION)
CLAUDE_VERSION=$(pin CLAUDE_CODE_VERSION)
NODE_VERSION=$(pin NODE_VERSION)
ROOT=/srv/botons
USER_NAME=botons
HOME_DIR=/var/lib/botons
DATA="$HOME_DIR/.botons"
NPM="$ROOT/node/bin/npm"

if [ "$DRY" = 1 ]; then
  echo "dry run: nothing is changed"
  echo "  botons: pinned $VERSION, running $(basename "$(readlink -f "$ROOT/current" || echo none)") ($(systemctl is-active botons || true))"
  claude=$("$ROOT/claude/bin/claude" --version 2>/dev/null | cut -d' ' -f1)
  echo "  claude: pinned $CLAUDE_VERSION, installed ${claude:-none}"
  echo "  node:   pinned $NODE_VERSION, installed $("$ROOT/node/bin/node" --version 2>/dev/null || echo none)"
  exit 0
fi

# bubblewrap and socat: Claude Code's sandbox for the agents' own commands (Botons checks for both).
for pkg in bubblewrap socat; do
  dpkg -s "$pkg" >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq "$pkg"; }
done

# The service user: no login shell; its home holds Botons' data.
if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$USER_NAME"
fi
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR" "$DATA"
install -d -m 750 -o root -g "$USER_NAME" /etc/botons
install -d -m 755 "$ROOT" "$ROOT/releases" /usr/local/lib/botons

# Node, checked against nodejs.org's published SHA-256.
if [ "$("$ROOT/node/bin/node" --version 2>/dev/null || true)" != "$NODE_VERSION" ]; then
  tmp=$(mktemp -d)
  file="node-$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL -o "$tmp/$file" "https://nodejs.org/dist/$NODE_VERSION/$file"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "$ROOT/node.new" && mkdir "$ROOT/node.new"
  tar -xJf "$tmp/$file" -C "$ROOT/node.new" --strip-components=1
  rm -rf "$ROOT/node" && mv "$ROOT/node.new" "$ROOT/node"
  rm -rf "$tmp"
fi
export PATH="$ROOT/node/bin:$PATH"

# Botons from npm (npm checks the tarball against the registry's integrity hash). The package is
# Botons' installer; the app itself is its payload/ folder, which is what the installer puts in a release.
if [ ! -f "$ROOT/releases/$VERSION/package.json" ]; then
  tmp=$(mktemp -d)
  (cd "$tmp" && "$NPM" pack --silent "getbotons@$VERSION" >/dev/null)
  rm -rf "$ROOT/releases/$VERSION.new" && mkdir "$ROOT/releases/$VERSION.new"
  tar -xzf "$tmp"/getbotons-*.tgz -C "$ROOT/releases/$VERSION.new" --strip-components=2 package/payload
  (cd "$ROOT/releases/$VERSION.new" && "$NPM" ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
  chown -R root:root "$ROOT/releases/$VERSION.new"
  chmod -R go-w "$ROOT/releases/$VERSION.new"
  mv "$ROOT/releases/$VERSION.new" "$ROOT/releases/$VERSION"
  rm -rf "$tmp"
fi

# Claude Code, pinned.
if [ "$("$ROOT/claude/bin/claude" --version 2>/dev/null | cut -d' ' -f1)" != "$CLAUDE_VERSION" ]; then
  rm -rf "$ROOT/claude.new"
  "$NPM" install --global --prefix "$ROOT/claude.new" --no-audit --no-fund --loglevel=error "@anthropic-ai/claude-code@$CLAUDE_VERSION"
  chown -R root:root "$ROOT/claude.new"
  chmod -R go-w "$ROOT/claude.new"
  rm -rf "$ROOT/claude" && mv "$ROOT/claude.new" "$ROOT/claude"
fi

# Stop, back up (an existing install only), switch the code.
was_active=no
if systemctl is-active --quiet botons; then was_active=yes; fi
systemctl stop botons 2>/dev/null || true
if [ -f "$DATA/botons.db" ] && [ -e "$ROOT/current" ]; then
  if ! runuser -u "$USER_NAME" -- env HOME="$HOME_DIR" BOTONS_HOME="$DATA" "$ROOT/node/bin/node" "$ROOT/current/scripts/backup.ts"; then
    # Nothing has changed yet: put the running version back and stop here.
    if [ "$was_active" = yes ]; then systemctl start botons; fi
    echo "Botons' backup failed; nothing switched (the service is as it was)" >&2
    exit 1
  fi
fi
ln -sfn "$ROOT/releases/$VERSION" "$ROOT/current.new" && mv -T "$ROOT/current.new" "$ROOT/current"

# Wrapper, settings (once), units.
install -m 755 "$HERE/botons-claude" /usr/local/lib/botons/botons-claude
if [ ! -f /etc/botons/env ]; then
  install -m 640 -o root -g "$USER_NAME" "$HERE/botons.env" /etc/botons/env
fi
for unit in botons.service botons-backup.service botons-backup.timer; do
  install -m 644 "$HERE/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload

echo "botons $(cat "$ROOT/current/package.json" | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p'), claude $("$ROOT/claude/bin/claude" --version)"
missing=""
[ -s /etc/botons/claude-oauth-token ] || missing="$missing /etc/botons/claude-oauth-token"
[ -f "$DATA/botons.db" ] || missing="$missing $DATA/botons.db"
if [ -n "$missing" ]; then
  echo "not started; missing:$missing (see README: Install, Move)"
  exit 0
fi
systemctl enable --quiet botons botons-backup.timer
systemctl start botons-backup.timer
if [ "$was_active" = yes ] || [ "${START:-no}" = yes ]; then
  systemctl start botons
  systemctl --no-pager --lines=0 status botons | head -3
else
  echo "enabled; start it with: systemctl start botons"
fi
