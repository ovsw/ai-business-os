#!/usr/bin/env bash
# Deploys each of our four pieces on the Magoris server (Magoris, the hook relay, Botons, the fleet
# gateway) when main on GitHub changes what that piece runs. server-auto-deploy.timer runs it on
# forge every two minutes; by hand:
#
#   services/auto-deploy/server-auto-deploy.sh [--dry-run]
#
# Each run fetches main into its own copy of the repo (~/.cache/server-auto-deploy/ai-business-os)
# and, for each piece whose files changed since the commit it last deployed, runs that piece's own
# deploy script from that copy with main's commit. The deploy scripts back up, check the piece came
# up and go back by themselves when it did not; see services/README.md.
#
# Magoris goes out only once Magoris CI passed on main for the newest commit that changed it; while
# CI runs it waits for the next run. A failed CI or a failed deploy is said on the desktop and in
# the journal, and that commit is not tried again: the next commit on main is.
#
# What each piece last got is kept in ~/.local/state/server-auto-deploy/<piece>.deployed. A piece
# with none kept starts from the commit its running release on the server was made from, and is
# deployed on the same run when main has changed it since.
#
#   journalctl --user -u server-auto-deploy     what it did
set -euo pipefail

dry=0
[[ ${1:-} == --dry-run ]] && dry=1
REPO_SLUG=ovsw/ai-business-os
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

# piece | folder | the folder's own deploy script, which its release never reads | versions.env keys it reads
PIECES=(
  "magoris|magoris|deploy|"
  "hook-relay|services/hook-relay|hook-relay-deploy.sh|UV_VERSION PYTHON_VERSION"
  "botons|services/botons-server|botons-deploy.sh|BOTONS_VERSION CLAUDE_CODE_VERSION NODE_VERSION"
  "fleet-gateway|services/t3-fleet-gateway|t3-fleet-gateway-deploy.sh|FLEET_GATEWAY_COMMIT NODE_VERSION"
)
script_of() {
  case $1 in
    magoris) echo magoris/deploy/magoris-deploy.sh ;;
    hook-relay) echo services/hook-relay/hook-relay-deploy.sh ;;
    botons) echo services/botons-server/botons-deploy.sh ;;
    fleet-gateway) echo services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh ;;
  esac
}

# A piece with no commit kept: the one its running release was made from, read off the server —
# each release folder is /srv/<piece>/releases/<time>-<commit>.
if ! ls "$state"/{magoris,hook-relay,botons,fleet-gateway}.deployed >/dev/null 2>&1; then
  # shellcheck disable=SC2016 # expanded on the server
  live=$(ssh -o BatchMode=yes "${SERVER:-root@159.195.35.169}" '
    for d in magoris hook-relay botons t3-fleet-gateway; do
      r=$(basename "$(readlink -f /srv/$d/current)"); echo "$d ${r##*-}"
    done')
  for p in "${PIECES[@]}"; do
    name=${p%%|*}
    [[ -s $state/$name.deployed ]] && continue
    short=$(awk -v d="${name/fleet-gateway/t3-fleet-gateway}" '$1 == d { print $2 }' <<<"$live")
    full=$(git -C "$work" rev-parse --verify --quiet "${short:-none}^{commit}" || true)
    if [[ -z $full ]] || ! git -C "$work" merge-base --is-ancestor "$full" "$main"; then
      tell "$name: its running release ($short) is not a commit of main; deploy it by hand once"
      continue
    fi
    say "$name: runs ${full:0:7}; starting from there"
    ((dry)) || echo "$full" >"$state/$name.deployed"
  done
  ((dry)) && exit 0
fi

value() { git -C "$work" show "$1:versions.env" 2>/dev/null | sed -n "s/^$2=//p" | tail -n 1; }
# Whether main changes what the piece runs, since the commit it last got.
changed() {
  local from=$1 dir=$2 skip=$3 keys=$4 k
  git -C "$work" diff --quiet "$from" "$main" -- "$dir" ":(exclude,glob)$dir/**/*.md" ":(exclude)$dir/$skip" || return 0
  for k in $keys; do [[ $(value "$from" "$k") == "$(value "$main" "$k")" ]] || return 0; done
  return 1
}

# Magoris CI on the newest commit of main that changed Magoris: success, waiting, or failed.
magoris_ci() {
  local from=$1 last run
  last=$(git -C "$work" log -1 --format=%H "$from..$main" -- magoris .github/workflows/magoris-ci.yml ':(exclude,glob)**/*.md')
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
  IFS='|' read -r name dir skip keys <<<"$p"
  from=$(cat "$state/$name.deployed" 2>/dev/null || true)
  if [[ -z $from ]] || ! git -C "$work" cat-file -e "$from^{commit}" 2>/dev/null; then
    tell "$name: no commit kept for it; deploy it by hand once, then write main's commit to $state/$name.deployed"
    status=1
    continue
  fi
  [[ $from == "$main" ]] && continue
  if ! changed "$from" "$dir" "$skip" "$keys"; then
    ((dry)) || echo "$main" >"$state/$name.deployed"
    continue
  fi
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
    say "$name: would deploy main ${main:0:7} (last got ${from:0:7})"
    continue
  fi
  say "$name: deploying main ${main:0:7} (last got ${from:0:7})"
  if "$work/$(script_of "$name")" "$main"; then
    echo "$main" >"$state/$name.deployed"
    rm -f "$state/$name.failed"
    say "$name: main ${main:0:7} is live"
  else
    echo "$main" >"$state/$name.failed"
    tell "$name: deploying main ${main:0:7} failed; it is still on ${from:0:7}. journalctl --user -u server-auto-deploy"
    status=1
  fi
done
exit "$status"
