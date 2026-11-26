#!/usr/bin/env bash
# Deploy the hook relay to the Magoris server, from a checkout on forge:
#
#   services/hook-relay/hook-relay-deploy.sh [<commit>] [--dry-run]
#
# <commit> must be a commit of main on GitHub (default: main as it is there now); the script
# fetches origin first. --dry-run says what would happen, reads the server, and changes nothing.
#
# Copies services/hook-relay at <commit> to the server (git archive over ssh: the repo is private,
# the server never clones it), makes /srv/hook-relay/releases/<time>-<commit> with its own venv
# (uv from uv.lock, on CPython; both versions from versions.env at <commit>), installs the unit and
# the Claude wrapper, switches /srv/hook-relay/current, restarts and checks /health. When the check
# fails it switches back to the release that ran before and restarts that one.
#
# Made once by hand, never overwritten here (the script stops before switching if one is missing):
#   /etc/hook-relay/secrets.env           0600 root      the relay's keys (README, "On the server")
#   /etc/hook-relay/claude-oauth-token    0400 hook-relay the server's Claude token
#   /etc/hook-relay/tuff-claude-mcp.json  0400 hook-relay Claude's Magoris connector
# /etc/hook-relay/hook-relay.toml is installed from server/hook-relay.toml only when there is none.
#
# Go back to a release still on the server, by hand (ls /srv/hook-relay/releases for the names):
#   ssh root@159.195.35.169 'ln -sfn /srv/hook-relay/releases/<older> /srv/hook-relay/current && systemctl restart hook-relay'
set -euo pipefail

COMMIT=main DRY=0
for arg in "$@"; do
  case $arg in
    --dry-run) DRY=1 ;;
    -*) echo "usage: hook-relay-deploy.sh [<commit>] [--dry-run]" >&2; exit 2 ;;
    *) COMMIT=$arg ;;
  esac
done
SERVER="${SERVER:-root@159.195.35.169}"

here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
git -C "$repo" fetch --quiet origin
[[ $COMMIT == main ]] && COMMIT=refs/remotes/origin/main
sha=$(git -C "$repo" rev-parse --verify --quiet "$COMMIT^{commit}") ||
  { echo "hook relay: no commit '$COMMIT' here or on GitHub" >&2; exit 1; }
git -C "$repo" merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
  { echo "hook relay: ${sha:0:7} is not a commit of main on GitHub; deploys take commits of main only" >&2; exit 1; }
pin() {
  local v
  v=$(git -C "$repo" show "$sha:versions.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -n 1)
  [[ -n $v ]] || { echo "hook relay: ${sha:0:7} has no $1 in versions.env (older than that file?); go back by hand instead, see the top of this script" >&2; exit 1; }
  printf '%s' "$v"
}
UV_VERSION=$(pin UV_VERSION)
UV_SHA256=$(pin UV_SHA256)
PYTHON_VERSION=$(pin PYTHON_VERSION)
release="$(date -u +%Y%m%d-%H%M%S)-${sha:0:7}"

if [[ $DRY == 1 ]]; then
  echo "hook relay: dry run, nothing is changed"
  echo "  would deploy ${sha:0:7} to $SERVER as release $release, with uv $UV_VERSION and Python $PYTHON_VERSION"
  # shellcheck disable=SC2016 # expanded on the server
  ssh -o BatchMode=yes "$SERVER" '
    echo "  running now: $(basename "$(readlink -f /srv/hook-relay/current)") ($(systemctl is-active hook-relay)), $(sed -n "s/^uv = /uv /p; s/^version_info = /Python /p" /srv/hook-relay/current/.venv/pyvenv.cfg | paste -sd " ")"
    for f in secrets.env claude-oauth-token tuff-claude-mcp.json; do [ -s "/etc/hook-relay/$f" ] || echo "  missing: /etc/hook-relay/$f (the deploy would stop before switching)"; done'
  exit 0
fi
echo "hook relay: deploying ${sha:0:7} to $SERVER as release $release"

git -C "$repo" archive --format=tar "$sha" services/hook-relay \
  | ssh "$SERVER" "set -e; mkdir -p /srv/hook-relay/releases/$release.tmp; tar -x -C /srv/hook-relay/releases/$release.tmp --strip-components=2"

ssh "$SERVER" bash -s -- "$release" "$UV_VERSION" "$UV_SHA256" "$PYTHON_VERSION" <<'REMOTE'
set -euo pipefail
release=$1 uv_version=$2 uv_sha=$3 py=$4
base=/srv/hook-relay
new=$base/releases/$release
mv "$new.tmp" "$new"

id hook-relay >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/hook-relay --shell /usr/sbin/nologin hook-relay
install -d -m 0750 -o hook-relay -g hook-relay /var/lib/hook-relay
install -d -m 0700 -o hook-relay -g hook-relay /var/lib/hook-relay/state /var/lib/hook-relay/answer
install -d -m 0750 -o root -g hook-relay /etc/hook-relay
install -d -m 0755 /usr/local/lib/hook-relay

uv=$base/uv/$uv_version/uv
if [ ! -x "$uv" ]; then
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/uv.tar.gz" "https://github.com/astral-sh/uv/releases/download/$uv_version/uv-x86_64-unknown-linux-musl.tar.gz"
  echo "$uv_sha  $tmp/uv.tar.gz" | sha256sum -c --quiet -
  tar -xzf "$tmp/uv.tar.gz" -C "$tmp"
  install -D -m 0755 "$tmp/uv-x86_64-unknown-linux-musl/uv" "$uv"
  rm -rf "$tmp"
fi
export UV_PYTHON_INSTALL_DIR=$base/python UV_CACHE_DIR=$base/cache UV_NO_PROGRESS=1
"$uv" python install --quiet "$py"
(cd "$new" && "$uv" sync --quiet --frozen --no-dev --no-editable --managed-python --python "$py")
chmod -R a+rX "$new" "$base/python"
"$new/.venv/bin/python" -I -c "import hook_relay.app" || { echo "hook relay: the new release does not import; nothing switched"; exit 1; }

install -m 0755 "$new/server/hook-relay-claude" /usr/local/lib/hook-relay/hook-relay-claude
install -m 0644 "$new/server/hook-relay.service" /etc/systemd/system/hook-relay.service
[ -e /etc/hook-relay/hook-relay.toml ] || install -m 0640 -o root -g hook-relay "$new/server/hook-relay.toml" /etc/hook-relay/hook-relay.toml
missing=""
for f in secrets.env claude-oauth-token tuff-claude-mcp.json; do [ -s "/etc/hook-relay/$f" ] || missing="$missing $f"; done
if [ -n "$missing" ]; then echo "hook relay: missing in /etc/hook-relay:$missing; nothing switched"; exit 1; fi

old=$(readlink "$base/current" 2>/dev/null || true)
ln -sfn "$new" "$base/current.new" && mv -T "$base/current.new" "$base/current"
systemctl daemon-reload
systemctl enable --quiet hook-relay
# A failed restart must not end the script here (set -e): the health check below fails and switches back.
systemctl restart hook-relay || echo "hook relay: restart of $release failed"

healthy() {
  local token
  token=$(sed -n 's/^HOOK_RELAY_HEALTH_TOKEN=//p' /etc/hook-relay/secrets.env | tail -n1)
  for _ in $(seq 1 30); do
    if curl -fsS -m 3 -H "Authorization: Bearer $token" http://127.0.0.1:8767/health 2>/dev/null \
        | python3 -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["sources"]["tuff"]["configured"] is True else 1)' 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  return 1
}

if healthy; then
  echo "hook relay: $release runs and reports the Magoris source configured"
  ls -1dt "$base"/releases/*/ | tail -n +6 | xargs -r rm -rf  # keep the five newest releases
  exit 0
fi
echo "hook relay: $release did not report healthy within 30 s"
journalctl -u hook-relay -n 15 --no-pager | cut -c1-200
if [ -n "$old" ] && [ -d "$old" ]; then
  ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"
  systemctl restart hook-relay
  echo "hook relay: went back to $(basename "$old")"
else
  echo "hook relay: no earlier release to go back to; the service is left on $release"
fi
exit 1
REMOTE
