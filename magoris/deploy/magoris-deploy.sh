#!/usr/bin/env bash
# Puts Magoris, as it is in a commit of main of ovsw/ai-business-os, on the netcup server.
#
#   magoris/deploy/magoris-deploy.sh [--dry-run] [<commit>]   # default: main on GitHub
#
#   --dry-run            say what would happen and change nothing
#   --test-failed-start  build as usual, then make the new release throw on start,
#                        to try the way back for real
#
# Run it on forge, from this repo. Magoris is the magoris/ folder of the repo;
# that folder alone is the release, so the app sits at the release's root.
#
# In order: copies the commit's magoris/ folder into a new release folder,
# installs and builds it there, saves the database, points "current" at the
# new release, restarts both services and waits until /health reports that
# commit from the new folder. If it does not, "current" goes back to the release that ran before,
# the services are restarted on it, and the script says so and exits non-zero.
# The newest releases are kept (MAGORIS_KEEP, default 5) and older ones go.
#
# Only commits of main on github.com/ovsw/ai-business-os are taken: they come
# from a mirror the script keeps and fetches on every run, never from a checkout.
# To go back to a release that is still on the server, use the line a deploy
# prints at its end (deploy/README.md, "Going back by hand").
#
# Uploads and other state live outside the releases, in the folders the
# settings file names (STORAGE_DIR, BACKUP_DIR); a deploy never touches them.
#
# Settings, all optional:
#   MAGORIS_HOST    the server, as ssh knows it      (default root@159.195.35.169)
#   MAGORIS_MIRROR  the mirror of the repo           (default ~/.cache/magoris-deploy/ai-business-os.git)
#   MAGORIS_KEEP    how many releases stay           (default 5)
set -euo pipefail

usage() {
  sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

dry=0
break_start=0
wanted=
for arg in "$@"; do
  case $arg in
    --dry-run) dry=1 ;;
    --test-failed-start) break_start=1 ;;
    -*) usage ;;
    *) [[ -z $wanted ]] || usage; wanted=$arg ;;
  esac
done

host=${MAGORIS_HOST:-root@159.195.35.169}
keep=${MAGORIS_KEEP:-5}
[[ $keep =~ ^[0-9]+$ && $keep -ge 2 ]] || { echo "MAGORIS_KEEP must be 2 or more" >&2; exit 2; }

src=${MAGORIS_MIRROR:-$HOME/.cache/magoris-deploy/ai-business-os.git}
if [[ ! -d $src ]]; then
  git init --quiet --bare "$src"
  git -C "$src" remote add origin https://github.com/ovsw/ai-business-os.git
  git -C "$src" config remote.origin.fetch '+refs/heads/*:refs/heads/*'
fi
git -C "$src" fetch --quiet --prune origin
commit=$(git -C "$src" rev-parse --verify --quiet "${wanted:-refs/heads/main}^{commit}") ||
  { echo "No commit '${wanted:-main}' on GitHub (ovsw/ai-business-os). Push it first." >&2; exit 1; }
git -C "$src" merge-base --is-ancestor "$commit" refs/heads/main ||
  { echo "Commit ${commit:0:7} is not on main of ovsw/ai-business-os on GitHub; deploys take commits of main only." >&2; exit 1; }
[[ $(git -C "$src" cat-file -t "$commit:magoris" 2>/dev/null) == tree ]] ||
  { echo "Commit ${commit:0:7} has no magoris/ folder, so there is no Magoris in it to deploy." >&2; exit 1; }
short=${commit:0:7}
name=$(date -u +%Y%m%d-%H%M%S)-$short

# GIT_SHA in release.env is that commit of this repo; /health reports it.
# Everything after the copy runs on the server, over ssh. It is one function so that nothing it starts can read the
# rest of the script from stdin.
read -r -d '' body <<'BODY' || true
main() {
set -euo pipefail
say() { printf '%s\n' "$*"; }
die() { printf 'magoris-deploy: %s\n' "$*" >&2; exit 1; }
sctl() { systemctl "$@"; }
as_owner() { sudo -u "$OWNER" -H bash -lc "$1"; }
setting() { sed -n "s/^$1=//p" "$ENVFILE" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }
# How to run a command on the server, for the lines printed to a person.
there() { say "  ssh $SSH_HOST '$1'"; }

units=(magoris-app magoris-worker)
current=$BASE/current
release=$BASE/releases/$NAME
port=$(setting PORT); port=${port:-8787}
health_url=http://127.0.0.1:$port/health
health() { curl -fsS -m 5 "$health_url" 2>/dev/null || true; }
dropin="[Service]
WorkingDirectory=$current
EnvironmentFile=-$current/release.env"
# The worker only stops its loops on SIGTERM and never exits; Docker kills it
# after 10 seconds, systemd would wait 90.
dropin_for() {
  if [[ $1 == magoris-worker ]]; then printf '%s\nTimeoutStopSec=15' "$dropin"; else printf '%s' "$dropin"; fi
}

# A real deploy holds the lock before it reads what to go back to, so a deploy
# that just finished cannot leave it a stale "before".
if [[ $DRY == 0 ]]; then
  exec 9>"$BASE/.deploy.lock"
  flock -n 9 || die "another deploy is running"
fi
if [[ -L $current ]]; then
  before=$(readlink -f "$current")
else
  # The first deploy here: the services still run from the folder their unit
  # names, and that folder is the version to go back to.
  before=$(sctl show -p WorkingDirectory --value magoris-app)
fi
commit_of() {
  local c=
  [[ -f $1/release.env ]] && c=$(sed -n 's/^GIT_SHA=//p' "$1/release.env" | tail -n 1)
  [[ -n $c ]] || c=$(setting GIT_SHA)
  printf '%s' "${c:0:7}"
}
before_commit=$(commit_of "$before")
need_dropin=0
for u in "${units[@]}"; do
  [[ $(cat "$UNITDIR/$u.service.d/release.conf" 2>/dev/null) == "$(dropin_for "$u")" ]] || need_dropin=1
done
backups=$(setting BACKUP_DIR); backups=${backups:-$BASE/backups}

if [[ $DRY == 1 ]]; then
  say "Dry run: nothing is changed."
  say "  would build $SHORT in $release"
  say "  running now: $before (commit ${before_commit:-unknown})"
  say "  services run from: $(sctl show -p WorkingDirectory --value magoris-app) ($(sctl is-active magoris-app), $(sctl is-active magoris-worker))"
  say "  units point at $current: $([[ $need_dropin == 0 ]] && echo yes || echo 'no, the deploy adds a drop-in')"
  say "  database saved to: $backups/deploy-<time>-before-$SHORT.dump"
  say "  uploads stay in: $(setting STORAGE_DIR)"
  say "  health now: $(health)"
  say "  free space: $(df -h --output=avail "$BASE" | tail -n 1 | tr -d ' ')"
  command -v pg_dump >/dev/null || die "pg_dump is missing"
  command -v pnpm >/dev/null || die "pnpm is missing"
  return 0
fi

[[ -d $release ]] || die "$release was not copied"

say "Installing and building $SHORT in $release (log: $release/.deploy-build.log)"
if ! as_owner "cd '$release' && export CI=1 COREPACK_ENABLE_DOWNLOAD_PROMPT=0 && pnpm install --frozen-lockfile && pnpm build" >"$release/.deploy-build.log" 2>&1 ||
  [[ ! -f $release/server/dist/main.js || ! -f $release/server/dist/worker.js || ! -f $release/web/dist/index.html ]]; then
  tail -n 20 "$release/.deploy-build.log" >&2
  rm -rf "$release"
  die "the build failed; nothing was switched, $before_commit is still running"
fi
printf 'GIT_SHA=%s\n' "$COMMIT" >"$release/release.env"
chown "$OWNER:$OWNER" "$release/release.env" "$release/.deploy-build.log"
if [[ $BREAK == 1 ]]; then
  sed -i "1i throw new Error('magoris-deploy --test-failed-start: this release is made not to start')" "$release/server/dist/main.js"
  say "TEST: this release is made to fail on start."
fi

mkdir -p "$backups"
dump=$backups/deploy-$(date -u +%Y%m%d-%H%M%S)-before-$SHORT.dump
say "Saving the database to $dump"
url=$(setting DATABASE_URL)
db=${url##*/}; db=${db%%\?*}
# shellcheck disable=SC2024 # the file is meant to be written by root, not postgres
(umask 077 && sudo -u postgres pg_dump -Fc "$db" >"$dump.partial")
restore="systemctl stop magoris-worker magoris-app && sudo -u postgres pg_restore --clean --if-exists -d $db < $dump && systemctl start magoris-app magoris-worker"
[[ -s $dump.partial ]] || { rm -f "$dump.partial"; die "the database dump came out empty; nothing was switched"; }
mv "$dump.partial" "$dump"
chmod 600 "$dump"
chown "$OWNER:$OWNER" "$dump"

if [[ $need_dropin == 1 ]]; then
  say "Pointing the services at $current"
  for u in "${units[@]}"; do
    mkdir -p "$UNITDIR/$u.service.d"
    printf '%s\n' "$(dropin_for "$u")" >"$UNITDIR/$u.service.d/release.conf"
  done
  sctl daemon-reload
fi

# Fails when a step fails, so a restart that does not work still goes back.
switch() {
  ln -sfn "$1" "$BASE/current.new" &&
    mv -T "$BASE/current.new" "$current" &&
    sctl restart magoris-app &&
    # Not waited for: the worker takes its 15 seconds to stop, and up() checks it.
    sctl restart --no-block magoris-worker
}
# Up means: /health answers with the commit, from the app started in that
# folder, and both services are still up a few seconds later.
up() {
  local want=$1 dir pid restarts
  dir=$(readlink -f "$2")
  restarts=$(sctl show -p NRestarts --value magoris-app)
  for _ in $(seq 1 60); do
    sleep 2
    # Crashed and restarted by systemd twice: it is not going to come up.
    (($(sctl show -p NRestarts --value magoris-app) - restarts < 2)) || return 1
    pid=$(sctl show -p MainPID --value magoris-app)
    [[ $pid != 0 && $(readlink -f "/proc/$pid/cwd" 2>/dev/null) == "$dir" ]] || continue
    health | grep -q '"ok":true' || continue
    [[ -z $want || $want == unknown ]] || health | grep -q "\"commit\":\"$want\"" || continue
    sleep 5
    [[ $(sctl show -p MainPID --value magoris-app) == "$pid" ]] &&
      sctl is-active --quiet magoris-app && sctl is-active --quiet magoris-worker && return 0
  done
  return 1
}

say "Switching from ${before_commit:-unknown} to $SHORT"
since=$(date +%s)
if switch "$release" && up "$SHORT" "$release"; then
  say "Running: $(health)"
  # Releases that failed to start go first, then all but the newest KEEP.
  find "$BASE/releases" -mindepth 1 -maxdepth 1 -type d -name '*-failed' -exec rm -rf {} +
  find "$BASE/releases" -mindepth 1 -maxdepth 1 -type d | sort | head -n -"$KEEP" | while read -r old; do
    [[ $(readlink -f "$old") == "$before" || $(readlink -f "$old") == "$release" ]] || rm -rf "$old"
  done
  find "$backups" -maxdepth 1 -name 'deploy-*.dump' | sort | head -n -10 | xargs -r rm -f
  say ""
  say "To go back to ${before_commit:-the version before} by hand:"
  there "ln -sfn $before $current && systemctl restart magoris-app && systemctl restart --no-block magoris-worker"
  say "If $SHORT changed the database and the old version does not like it, put back the copy from before:"
  there "$restore"
  return 0
fi

say "" >&2
say "The new version $SHORT did not come up. Its log since the switch:" >&2
for u in "${units[@]}"; do journalctl -u "$u" --since "@$since" --no-pager -n 12 -o cat >&2 || true; done
mv "$release" "$release-failed" 2>/dev/null || true
say "Going back to $before (${before_commit:-unknown})" >&2
if switch "$before" && up "$before_commit" "$before"; then
  say "The old version is serving again: $(health)" >&2
  say "If $SHORT got far enough to change the database, put back the copy from before:" >&2
  there "$restore" >&2
  exit 1
fi
say "The old version did not come back either. Look at it now:" >&2
there "systemctl status magoris-app magoris-worker" >&2
exit 3
}
main </dev/null
BODY

vars=(BASE=/srv/magoris ENVFILE=/etc/magoris.env UNITDIR=/etc/systemd/system
  OWNER=magoris SSH_HOST="$host" NAME="$name" SHORT="$short" COMMIT="$commit" KEEP="$keep"
  DRY="$dry" BREAK="$break_start")

run_there() {
  ssh -o BatchMode=yes "$host" "$(printf '%q ' env "${vars[@]}") bash -s" <<<"$body"
}

if [[ $dry == 1 ]]; then
  echo "Would copy magoris/ of $short to $host, release $name"
else
  echo "Copying magoris/ of $short to $host, release $name"
  git -C "$src" archive --format=tar "$commit:magoris" | ssh -o BatchMode=yes "$host" "
    set -e
    mkdir -p /srv/magoris/releases && mkdir /srv/magoris/releases/$name
    tar -x -C /srv/magoris/releases/$name && chown -R magoris:magoris /srv/magoris/releases/$name"
fi

run_there
if [[ $dry == 0 ]]; then
  echo "From outside: $(curl -fsS -m 10 -A magoris-deploy https://app.magoris.com/health || echo 'https://app.magoris.com/health did not answer')"
fi
