#!/usr/bin/env bash
# Deploy Becky's file service to the Magoris server, from a checkout on forge:
#
#   services/becky-files/becky-files-deploy.sh [--dry-run] [<commit>]
#
# <commit> must be a commit of main on GitHub (default: main as it is there now); the script fetches
# origin first. --dry-run says what would happen, reads the server, and changes nothing.
#
# Copies services/becky-files at <commit> to the server (git archive over ssh), makes
# /srv/becky-files/releases/<time>-<commit> with its own venv (uv and CPython from versions.env at
# <commit>), installs Proton's CLI (PROTON_DRIVE_VERSION, checked against PROTON_DRIVE_SHA512) and the
# packages it needs (pass, poppler-utils), gives the service's user a GPG key without a passphrase and a
# password store for the Proton session the first time, installs the units (the service, and the copier
# of Becky's chat files: becky-chat-inbox.path/.service), switches
# /srv/becky-files/current, restarts and checks /health. When the check fails it switches back to the
# release that ran before and restarts that one.
#
# The keys are made by Ovi's wizard (scripts/becky-wizard.sh), never here:
#   /etc/becky-files/secrets.env   0600 root   BECKY_FILES_TOKEN, BECKY_GMAIL_*, BECKY_STRIPE_KEY
# Until it exists the release is installed and switched to, but the service is not started (so the
# first deploy can come before the wizard, which needs Proton's CLI on the server for its sign-in).
#
# The line to go back by hand is printed at the end of every deploy.
set -euo pipefail

COMMIT=main DRY=0
for arg in "$@"; do
  case $arg in
    --dry-run) DRY=1 ;;
    -*) echo "usage: becky-files-deploy.sh [--dry-run] [<commit>]" >&2; exit 2 ;;
    *) COMMIT=$arg ;;
  esac
done
SERVER="${SERVER:-root@159.195.35.169}"

here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)
git -C "$repo" fetch --quiet origin
[[ $COMMIT == main ]] && COMMIT=refs/remotes/origin/main
sha=$(git -C "$repo" rev-parse --verify --quiet "$COMMIT^{commit}") ||
  { echo "becky-files: no commit '$COMMIT' here or on GitHub" >&2; exit 1; }
git -C "$repo" merge-base --is-ancestor "$sha" refs/remotes/origin/main ||
  { echo "becky-files: ${sha:0:7} is not a commit of main on GitHub; deploys take commits of main only" >&2; exit 1; }
pin() {
  local v
  v=$(git -C "$repo" show "$sha:versions.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -n 1)
  [[ -n $v ]] || { echo "becky-files: ${sha:0:7} has no $1 in versions.env" >&2; exit 1; }
  printf '%s' "$v"
}
UV_VERSION=$(pin UV_VERSION)
UV_SHA256=$(pin UV_SHA256)
PYTHON_VERSION=$(pin PYTHON_VERSION)
PD_VERSION=$(pin PROTON_DRIVE_VERSION)
PD_SHA512=$(pin PROTON_DRIVE_SHA512)
release="$(date -u +%Y%m%d-%H%M%S)-${sha:0:7}"

if [[ $DRY == 1 ]]; then
  echo "becky-files: dry run, nothing is changed"
  echo "  would deploy ${sha:0:7} to $SERVER as release $release, with uv $UV_VERSION, Python $PYTHON_VERSION and proton-drive $PD_VERSION"
  # shellcheck disable=SC2016 # expanded on the server
  ssh -o BatchMode=yes "$SERVER" bash -s <<'REMOTE'
if [ -e /srv/becky-files/current ]; then
  echo "  running now: $(basename "$(readlink -f /srv/becky-files/current)") ($(systemctl is-active becky-files 2>/dev/null))"
else
  echo "  running now: nothing (first deploy)"
fi
echo "  proton-drive now: $(basename "$(readlink -f /srv/becky-files/proton-drive/current 2>/dev/null)" 2>/dev/null || echo none)"
[ -s /etc/becky-files/secrets.env ] || echo "  missing: /etc/becky-files/secrets.env (installed but not started until Ovi's wizard makes it)"
for p in pass poppler-utils; do dpkg -s "$p" >/dev/null 2>&1 || echo "  would install the package $p"; done
REMOTE
  exit 0
fi
echo "becky-files: deploying ${sha:0:7} to $SERVER as release $release"

git -C "$repo" archive --format=tar "$sha" services/becky-files \
  | ssh "$SERVER" "set -e; mkdir -p /srv/becky-files/releases/$release.tmp; tar -x -C /srv/becky-files/releases/$release.tmp --strip-components=2"

ssh "$SERVER" bash -s -- "$release" "$UV_VERSION" "$UV_SHA256" "$PYTHON_VERSION" "$PD_VERSION" "$PD_SHA512" "$SERVER" <<'REMOTE'
set -euo pipefail
release=$1 uv_version=$2 uv_sha=$3 py=$4 pd_version=$5 pd_sha=$6 server=$7
base=/srv/becky-files
new=$base/releases/$release
mv "$new.tmp" "$new"

id becky-files >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/becky-files --shell /usr/sbin/nologin becky-files
install -d -m 0700 -o becky-files -g becky-files /var/lib/becky-files
install -d -m 0750 -o root -g becky-files /etc/becky-files
missing_pkgs=""
for p in pass poppler-utils gnupg; do dpkg -s "$p" >/dev/null 2>&1 || missing_pkgs="$missing_pkgs $p"; done
if [ -n "$missing_pkgs" ]; then
  echo "becky-files: installing$missing_pkgs"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $missing_pkgs >/dev/null
fi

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
"$new/.venv/bin/python" -I -c "import becky_files.app" || { echo "becky-files: the new release does not import; nothing switched"; exit 1; }

# Proton's CLI: one folder per version, shared by the releases; "current" is the pinned one.
pd=$base/proton-drive/$pd_version/proton-drive
if [ ! -x "$pd" ]; then
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/proton-drive" "https://proton.me/download/drive/cli/$pd_version/linux-x64/proton-drive"
  echo "$pd_sha  $tmp/proton-drive" | sha512sum -c --quiet -
  install -D -m 0755 "$tmp/proton-drive" "$pd"
  rm -rf "$tmp"
  echo "becky-files: installed proton-drive $pd_version"
fi
ln -sfn "$base/proton-drive/$pd_version" "$base/proton-drive/current.new" && mv -T "$base/proton-drive/current.new" "$base/proton-drive/current"

# The Proton session is kept in password-store, under a GPG key of the service user that has no
# passphrase (the server has no desktop keyring). Made once; never replaced.
as_svc() { runuser -u becky-files -- env -i HOME=/var/lib/becky-files PATH=/usr/bin:/bin LANG=C.UTF-8 "$@"; }
if ! as_svc gpg --batch --list-secret-keys becky-files@magoris >/dev/null 2>&1; then
  as_svc gpg --batch --pinentry-mode loopback --passphrase '' \
    --quick-gen-key 'becky-files (Proton Drive session) <becky-files@magoris>' default default never >/dev/null 2>&1
  echo "becky-files: made the service user's GPG key"
fi
if [ ! -f /var/lib/becky-files/.password-store/.gpg-id ]; then
  fpr=$(as_svc gpg --batch --with-colons --list-secret-keys becky-files@magoris | awk -F: '$1=="fpr"{print $10; exit}')
  as_svc pass init "$fpr" >/dev/null
  echo "becky-files: made the password store for the Proton session"
fi

install -m 0644 "$new/server/becky-files.service" /etc/systemd/system/becky-files.service
# The files Ovi attaches in Becky's chat, copied for the service to read (becky-chat-inbox.sh).
install -m 0644 "$new/server/becky-chat-inbox.service" "$new/server/becky-chat-inbox.path" /etc/systemd/system/
# -e: empty on a first deploy (with -f, a missing current resolves to itself and a go-back would loop it).
old=$(readlink -e "$base/current" 2>/dev/null || true)
config=/etc/becky-files/becky-files.toml
if [ ! -L "$config" ]; then
  ln -sfn "$base/current/server/becky-files.toml" "$config.new" && mv -T "$config.new" "$config"
fi
ln -sfn "$new" "$base/current.new" && mv -T "$base/current.new" "$base/current"
systemctl daemon-reload
systemctl enable --quiet becky-files
systemctl enable --quiet --now becky-chat-inbox.path
systemctl start becky-chat-inbox.service || echo "becky-files: copying the chat files failed; look: journalctl -u becky-chat-inbox"

prune() {  # keep the five newest releases
  ls -1dt "$base"/releases/*/ | tail -n +6 | while read -r d; do
    d=${d%/}; [ "$d" = "$new" ] || [ "$d" = "$old" ] || rm -rf "$d"
  done
}
if [ ! -s /etc/becky-files/secrets.env ]; then
  echo "becky-files: $release installed, not started: /etc/becky-files/secrets.env is missing; Ovi's wizard (scripts/becky-wizard.sh) makes it and starts the service"
  prune
  exit 0
fi
# A failed restart must not end the script here (set -e): the health check below fails and switches back.
systemctl restart becky-files || echo "becky-files: restart of $release failed"
healthy() {
  for _ in $(seq 1 30); do
    curl -fsS -m 3 http://127.0.0.1:8770/health 2>/dev/null | grep -q '"ok":true' && return 0
    sleep 1
  done
  return 1
}
if healthy; then
  echo "becky-files: $release runs ($(curl -fsS -m 3 http://127.0.0.1:8770/health))"
  prune
  if [ -n "$old" ] && [ -d "$old" ] && [ "$old" != "$new" ]; then
    echo "becky-files: to go back to $(basename "$old") by hand (its settings come back with it):"
    echo "  ssh $server 'ln -sfn $old $base/current && systemctl restart becky-files'"
  fi
  exit 0
fi
echo "becky-files: $release did not report healthy within 30 s"
journalctl -u becky-files -n 15 --no-pager | cut -c1-200
if [ -n "$old" ] && [ -d "$old" ]; then
  ln -sfn "$old" "$base/current.new" && mv -T "$base/current.new" "$base/current"
  systemctl reset-failed becky-files 2>/dev/null || true
  systemctl restart becky-files || echo "becky-files: the restart failed; look now: systemctl status becky-files"
  echo "becky-files: went back to $(basename "$old")"
else
  echo "becky-files: no earlier release to go back to; the service is left on $release"
fi
exit 1
REMOTE
