#!/usr/bin/env bash
# Deploys each of our pieces on the Magoris server (Magoris, the hook relay, Botons, the fleet
# gateway, Becky's file service) when main on GitHub changes what that piece runs. server-auto-deploy.timer runs it on
# forge every two minutes; by hand:
#
#   services/auto-deploy/server-auto-deploy.sh [--dry-run]
#
# Each run fetches main into its own copy of the repo (~/.cache/server-auto-deploy/ai-business-os),
# reads off the server the commit each piece's running release was made from (each release folder
# is /srv/<piece>/releases/<time>-<commit>), and for each piece whose files main changed since that
# commit runs the piece's own deploy script from that copy with main's commit. The deploy scripts
# back up, check the piece came up and go back by themselves when it did not; see services/README.md.
# What runs is read every time, so a deploy by hand is simply where the next run starts from.
#
# Magoris goes out only once Magoris CI passed on main for the newest commit that changed it; while
# CI runs it waits for the next run. A failed CI or a failed deploy is said on the desktop and in
# the journal, and that commit is not tried again (~/.local/state/server-auto-deploy/<piece>.failed):
# the next commit on main is.
#
#   journalctl --user -u server-auto-deploy     what it did
#
# Settings: SERVER, the server as ssh knows it (default root@159.195.35.169).
set -euo pipefail

dry=0
[[ ${1:-} == --dry-run ]] && dry=1
REPO_SLUG=ovsw/ai-business-os
host=${SERVER:-root@159.195.35.169}
state=${XDG_STATE_HOME:-$HOME/.local/state}/server-auto-deploy
work=${XDG_CACHE_HOME:-$HOME/.cache}/server-auto-deploy/ai-business-os
here=$(git -C "$(dirname "$(readlink -f "$0")")" rev-parse --show-toplevel)

mkdir -p "$state"
exec 9>"$state/lock"
flock -n 9 || { echo "server-auto-deploy: a run is still going; leaving it"; exit 0; }

say() { echo "server-auto-deploy: $*"; }
# Said on the desktop too: something that needs a person.
tell() {
  say "$*"
  command -v notify-send >/dev/null && notify-send -a "Server deploy" -u critical "Server deploy" "$*" 2>/dev/null || true
}

[[ -d $work/.git ]] || git clone --quiet "$(git -C "$here" remote get-url origin)" "$work"
git -C "$work" fetch --quiet origin
git -C "$work" checkout --quiet --force --detach refs/remotes/origin/main
main=$(git -C "$work" rev-parse HEAD)

# piece | its folder under /srv | folder in the repo | the folder's own deploy script, which its
# release never reads | versions.env keys it reads
PIECES=(
  "magoris|magoris|magoris|deploy|"
  "hook-relay|hook-relay|services/hook-relay|hook-relay-deploy.sh|UV_VERSION PYTHON_VERSION"
  "botons|botons|services/botons-server|botons-deploy.sh|BOTONS_VERSION CLAUDE_CODE_VERSION NODE_VERSION"
  "fleet-gateway|t3-fleet-gateway|services/t3-fleet-gateway|t3-fleet-gateway-deploy.sh|FLEET_GATEWAY_COMMIT NODE_VERSION"
  "becky-files|becky-files|services/becky-files|becky-files-deploy.sh|UV_VERSION PYTHON_VERSION PROTON_DRIVE_VERSION"
)
script_of() {
  case $1 in
    magoris) echo magoris/deploy/magoris-deploy.sh ;;
    hook-relay) echo services/hook-relay/hook-relay-deploy.sh ;;
    botons) echo services/botons-server/botons-deploy.sh ;;
    fleet-gateway) echo services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh ;;
    becky-files) echo services/becky-files/becky-files-deploy.sh ;;
  esac
}

# "<srv folder> <commit>" for each piece, in one ssh call.
# shellcheck disable=SC2016 # expanded on the server
live=$(ssh -o BatchMode=yes "$host" '
  for d in magoris hook-relay botons t3-fleet-gateway becky-files; do
    if [ -e /srv/$d/current ]; then r=$(basename "$(readlink -f /srv/$d/current)"); echo "$d ${r##*-}"; else echo "$d new"; fi
  done') || { say "could not read the server; next run"; exit 1; }

value() { git -C "$work" show "$1:versions.env" 2>/dev/null | sed -n "s/^$2=//p" | tail -n 1; }
# Whether main changes what the piece runs, against the commit it runs.
changed() {
  local from=$1 dir=$2 skip=$3 keys=$4 k
  git -C "$work" diff --quiet "$from" "$main" -- "$dir" ":(exclude,glob)$dir/**/*.md" ":(exclude)$dir/$skip" || return 0
  for k in $keys; do [[ $(value "$from" "$k") == "$(value "$main" "$k")" ]] || return 0; done
  return 1
}

# Magoris CI on the newest commit of main that changed Magoris: success, waiting, or failed.
# Along main's first parents, so a merge commit is the commit found, the one its push ran CI for.
magoris_ci() {
  local from=$1 last run
  last=$(git -C "$work" log -1 --first-parent --format=%H "$from..$main" -- magoris .github/workflows/magoris-ci.yml ':(exclude,glob)**/*.md')
  [[ -n $last ]] || { echo success; return; }
  run=$(gh run list -R "$REPO_SLUG" -w magoris-ci.yml -c "$last" -e push -L 1 --json status,conclusion \
    --jq '.[0] // {} | "\(.status // "") \(.conclusion // "")"')
  case $run in
    "completed success") echo success ;;
    completed*) echo "failed ${last:0:7}" ;;
    *) echo waiting ;;
  esac
}

status=0
for p in "${PIECES[@]}"; do
  IFS='|' read -r name srv dir skip keys <<<"$p"
  short=$(awk -v d="$srv" '$1 == d { print $2 }' <<<"$live")
  # A piece never deployed (no /srv/<piece>/current yet, a new piece): its first deploy is main.
  # Not Magoris: it needs its CI gate, and a Magoris with no release is a fault to look at by hand.
  if [[ $short == new && $name != magoris ]]; then
    [[ $(cat "$state/$name.failed" 2>/dev/null || true) == "$main" ]] && continue
    if ((dry)); then say "$name: would make its first deploy, main ${main:0:7}"; continue; fi
    say "$name: first deploy, main ${main:0:7}"
    if "$work/$(script_of "$name")" "$main"; then rm -f "$state/$name.failed"; say "$name: main ${main:0:7} is live"
    else echo "$main" >"$state/$name.failed"; tell "$name: its first deploy (main ${main:0:7}) failed. journalctl --user -u server-auto-deploy"; status=1; fi
    continue
  fi
  from=$(git -C "$work" rev-parse --verify --quiet "${short:-none}^{commit}" || true)
  if [[ -z $from ]] || ! git -C "$work" merge-base --is-ancestor "$from" "$main"; then
    tell "$name: what runs on the server (${short:-nothing}) is not a commit of main; deploy it by hand"
    status=1
    continue
  fi
  changed "$from" "$dir" "$skip" "$keys" || continue
  [[ $(cat "$state/$name.failed" 2>/dev/null || true) == "$main" ]] && continue
  if [[ $name == magoris ]]; then
    ci=$(magoris_ci "$from")
    case $ci in
      waiting)
        say "magoris: Magoris CI has not passed yet on main ${main:0:7}; next run"
        continue
        ;;
      failed*)
        tell "magoris: Magoris CI failed on ${ci#failed }; not deploying main ${main:0:7}"
        ((dry)) || echo "$main" >"$state/$name.failed"
        status=1
        continue
        ;;
    esac
  fi
  if ((dry)); then
    say "$name: would deploy main ${main:0:7} (runs ${from:0:7})"
    continue
  fi
  say "$name: deploying main ${main:0:7} (runs ${from:0:7})"
  if "$work/$(script_of "$name")" "$main"; then
    rm -f "$state/$name.failed"
    say "$name: main ${main:0:7} is live"
  else
    echo "$main" >"$state/$name.failed"
    tell "$name: deploying main ${main:0:7} failed; it is still on ${from:0:7}. journalctl --user -u server-auto-deploy"
    status=1
  fi
done
exit "$status"
