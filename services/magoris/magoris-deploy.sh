#!/usr/bin/env bash
# Puts a commit of ovsw/magoris on the netcup server.
#
#   services/magoris/magoris-deploy.sh            # the commit checked out in the Magoris folder
#   services/magoris/magoris-deploy.sh <commit>   # that commit
#
# In order: copies the commit to the server as a new release folder, installs
# and builds it there, saves the database, points "current" at the new release,
# restarts both services and waits until /health reports that commit. If it
# does not, "current" goes back to the release that ran before and the
# services are restarted on it. The database is only ever moved forward by the
# app itself, which saves its own copy before a migration.
#
# Settings, all optional:
#   MAGORIS_REPO   the Magoris checkout          (default /work/dev/ovs/magoris)
#   MAGORIS_HOST   the server, as ssh knows it   (default root@159.195.35.169)
#   MAGORIS_KEEP   how many releases stay        (default 5)
set -euo pipefail

repo=${MAGORIS_REPO:-/work/dev/ovs/magoris}
host=${MAGORIS_HOST:-root@159.195.35.169}
keep=${MAGORIS_KEEP:-5}
commit=$(git -C "$repo" rev-parse --verify "${1:-HEAD}^{commit}")
short=${commit:0:7}
release=/srv/magoris/releases/$(date -u +%Y%m%d-%H%M%S)-$short

say() { printf '%s\n' "$*"; }

if [[ -z ${1:-} && -n $(git -C "$repo" status --porcelain) ]]; then
  say "The Magoris folder has changes that are not committed; they are not part of $short." >&2
fi

say "Copying $short to $host:$release"
git -C "$repo" archive --format=tar "$commit" | ssh -o BatchMode=yes "$host" "
  set -e
  mkdir -p '$release' && tar -x -C '$release' && chown -R magoris:magoris '$release'"

ssh -o BatchMode=yes "$host" "RELEASE='$release' SHORT='$short' KEEP='$keep' bash -s" <<'REMOTE'
set -euo pipefail
say() { printf '%s\n' "$*"; }
health() { curl -fsS -m 5 http://127.0.0.1:8787/health 2>/dev/null || true; }
before=$(readlink -f /srv/magoris/current 2>/dev/null || true)

say "Installing and building"
sudo -u magoris -H bash -lc "cd '$RELEASE' && export CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 && pnpm install --frozen-lockfile >/dev/null && pnpm build >/dev/null"
test -f "$RELEASE/server/dist/main.js" && test -f "$RELEASE/web/dist/index.html"

dump=/srv/magoris/data/backups/deploy-$(date -u +%Y%m%d-%H%M%S)-before-$SHORT.dump
say "Saving the database to $dump"
sudo -u postgres pg_dump -Fc magoris > "$dump"
chown magoris:magoris "$dump" && chmod 600 "$dump"

switch() {
  ln -sfn "$1" /srv/magoris/current.new && mv -T /srv/magoris/current.new /srv/magoris/current
  sed -i '/^GIT_SHA=/d' /etc/magoris.env && echo "GIT_SHA=$2" >> /etc/magoris.env
  systemctl restart magoris-app && sleep 2 && systemctl restart magoris-worker
}

say "Switching to $SHORT"
switch "$RELEASE" "$SHORT"
for _ in $(seq 1 45); do
  sleep 2
  if health | grep -q "\"commit\":\"$SHORT\""; then
    say "Running: $(health)"
    # Old releases go, the newest ones and the one that ran before stay.
    ls -1d /srv/magoris/releases/*/ | sort | head -n -"$KEEP" | while read -r old; do
      [[ $(readlink -f "$old") == "$before" ]] || rm -rf "$old"
    done
    ls -1t /srv/magoris/data/backups/deploy-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f
    exit 0
  fi
done

say "The new version did not come up. Last lines of its log:" >&2
journalctl -u magoris-app --no-pager -n 15 >&2 || true
if [[ -n $before && -d $before ]]; then
  say "Going back to $before" >&2
  switch "$before" "$(basename "$before" | sed 's/.*-//')"
  say "If the new version had already changed the database, restore $dump before using the old one." >&2
fi
exit 1
REMOTE
