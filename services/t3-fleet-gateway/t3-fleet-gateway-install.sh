#!/bin/sh
# Install or update boundsj/t3-fleet-gateway on the Magoris server (Debian 13), run as root there.
#
#   t3-fleet-gateway-install.sh [--dry-run]
#
# The commit and the Node version come from versions.env at the root of the repo, copied from main
# together with this folder (README: Install or update). --dry-run prints them beside what is
# installed now, and changes nothing.
#
# Idempotent: the first run sets everything up, later runs move the code to the pinned commit.
# What goes where:
#   /srv/t3-fleet-gateway/node        Node 24 (the gateway refuses Node 22, which the server runs)
#   /srv/t3-fleet-gateway/app         the gateway's git checkout, detached at the commit, owned by root
#   /srv/t3-fleet-gateway/app.old     the code that ran before the last update
#   /etc/t3-fleet-gateway/config.json settings (written by hand once; never touched here)
#   /var/lib/t3-fleet-gateway/data    state: gateway.db, gateway.key (mode 700/600)
#   /usr/local/bin/t3-fleet-gateway   operator CLI, runs as the service user with the right paths
#   t3-fleet-gateway.service          systemd unit, user t3-fleet-gateway
# The new code and its dependencies are prepared beside the running code first; only then is the
# service stopped, the data backed up and the code swapped in, and doctor runs on the new code (it
# applies any database migration) before the service starts again.
set -eu

case "${1:-}" in
  "") DRY=0 ;;
  --dry-run) DRY=1 ;;
  *) echo "usage: t3-fleet-gateway-install.sh [--dry-run]" >&2; exit 2 ;;
esac
HERE=$(cd "$(dirname "$0")" && pwd)
VERSIONS="$HERE/../../versions.env"
pin() {
  v=$(sed -n "s/^$1=//p" "$VERSIONS" 2>/dev/null | tail -n 1)
  [ -n "$v" ] || { echo "no $1 in $VERSIONS (copy it from main with this folder: README, Install or update)" >&2; exit 1; }
  printf '%s' "$v"
}
COMMIT=$(pin FLEET_GATEWAY_COMMIT)
NODE_VERSION=$(pin NODE_VERSION)
REPO=https://github.com/boundsj/t3-fleet-gateway.git
ROOT=/srv/t3-fleet-gateway
USER_NAME=t3-fleet-gateway
HOME_DIR=/var/lib/t3-fleet-gateway

if [ "$DRY" = 1 ]; then
  echo "dry run: nothing is changed"
  echo "  gateway: pinned $COMMIT, running $(git -C "$ROOT/app" rev-parse HEAD 2>/dev/null || echo none) ($(systemctl is-active t3-fleet-gateway || true))"
  echo "  node:    pinned $NODE_VERSION, installed $("$ROOT/node/bin/node" --version 2>/dev/null || echo none)"
  exit 0
fi

# The service user: no login shell, home holds the data and the ssh known_hosts for the pairing command.
if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$USER_NAME"
fi
install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR" "$HOME_DIR/data" "$HOME_DIR/.ssh" "$HOME_DIR/backups"
install -d -m 750 -o root -g "$USER_NAME" /etc/t3-fleet-gateway
install -d -m 755 "$ROOT"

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

# The code, pinned to one commit, prepared in app.new while the running code stays untouched: if a
# download fails here, the service keeps running the old code.
rm -rf "$ROOT/app.new"
if [ -d "$ROOT/app/.git" ]; then
  cp -a "$ROOT/app" "$ROOT/app.new"
else
  git clone --quiet "$REPO" "$ROOT/app.new"
fi
git -C "$ROOT/app.new" fetch --quiet origin
git -C "$ROOT/app.new" -c advice.detachedHead=false checkout --quiet --force "$COMMIT"
git -C "$ROOT/app.new" clean -fdq -e node_modules
(cd "$ROOT/app.new" && PATH="$ROOT/node/bin:$PATH" npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
chown -R root:root "$ROOT/app.new"
chmod -R go-w "$ROOT/app.new"

# Stop the service, back up its data, and swap the code in. The previous code stays in app.old.
systemctl stop t3-fleet-gateway 2>/dev/null || true
if [ -f "$HOME_DIR/data/gateway.db" ]; then
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  install -d -m 700 -o "$USER_NAME" -g "$USER_NAME" "$HOME_DIR/backups/$stamp"
  cp -p "$HOME_DIR"/data/gateway.* "$HOME_DIR/backups/$stamp/"
  echo "data backed up to $HOME_DIR/backups/$stamp"
fi
rm -rf "$ROOT/app.old"
if [ -d "$ROOT/app" ]; then mv "$ROOT/app" "$ROOT/app.old"; fi
mv "$ROOT/app.new" "$ROOT/app"

# The operator CLI and the unit.
install -m 755 "$HERE/t3-fleet-gateway" /usr/local/bin/t3-fleet-gateway
install -m 644 "$HERE/t3-fleet-gateway.service" /etc/systemd/system/t3-fleet-gateway.service
systemctl daemon-reload

echo "code at $(git -C "$ROOT/app" rev-parse HEAD)"
if [ -f /etc/t3-fleet-gateway/config.json ]; then
  # A first doctor run while the service is stopped applies any database migration; its network checks
  # (the listener, the public URL) cannot pass yet, so its answer is not shown.
  /usr/local/bin/t3-fleet-gateway doctor >/dev/null 2>&1 || true
  systemctl enable --quiet t3-fleet-gateway
  systemctl start t3-fleet-gateway
  systemctl --no-pager --lines=0 status t3-fleet-gateway | head -3
  # The full check once the service answers (up to about 20 seconds), shown in full.
  i=0
  until /usr/local/bin/t3-fleet-gateway doctor >/dev/null 2>&1 || [ "$i" -ge 10 ]; do i=$((i + 1)); sleep 2; done
  /usr/local/bin/t3-fleet-gateway doctor || echo "doctor reported failures: fix them before trusting the gateway"
else
  echo "no /etc/t3-fleet-gateway/config.json yet: write it (see README), then run this again"
fi
