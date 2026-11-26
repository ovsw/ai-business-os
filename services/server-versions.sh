#!/usr/bin/env bash
# Prints, for each of our four pieces on the Magoris server (Magoris, the hook relay, Botons, the
# fleet gateway), the version pinned in this repo and the one running there, and exits 1 if any
# differ or a service is not running. It only reads: on the server, and from GitHub.
#
#   services/server-versions.sh
#
# Run it on forge, from a checkout of main. Pinned means: for Magoris and the hook relay, main as it
# is on GitHub (fetched first); for the rest, versions.env at the root of this checkout. A Magoris or
# relay commit agrees with main when it is a commit of main and its folder holds the same files as
# main's, leaving out Markdown and the deploy script, which the running piece never reads. A commit
# that is not on main differs, even with the same files; the live column says so.
#
# Settings: SERVER, the server as ssh knows it (default root@159.195.35.169).
set -euo pipefail

host=${SERVER:-root@159.195.35.169}
repo=$(git -C "$(dirname "$(readlink -f "$0")")" rev-parse --show-toplevel)
pin() {
  local v
  v=$(sed -n "s/^$1=//p" "$repo/versions.env" | tail -n 1)
  [[ -n $v ]] || { echo "server-versions: no $1 in $repo/versions.env" >&2; exit 2; }
  printf '%s' "$v"
}

git -C "$repo" fetch --quiet origin
main=$(git -C "$repo" rev-parse origin/main)

# One ssh call; prints NAME=value lines and never reads a settings or secrets file.
# shellcheck disable=SC2016 # expanded on the server
live=$(ssh -o BatchMode=yes "$host" 'bash -s' <<'REMOTE'
v() { printf '%s=%s\n' "$1" "$2"; }
for u in magoris-app magoris-worker hook-relay botons t3-fleet-gateway; do v "STATE_$u" "$(systemctl is-active "$u")"; done
v RELAY_RELEASE "$(basename "$(readlink -f /srv/hook-relay/current)")"
v RELAY_UV "$(sed -n 's/^uv = //p' /srv/hook-relay/current/.venv/pyvenv.cfg)"
v RELAY_PYTHON "$(/srv/hook-relay/current/.venv/bin/python -I -c 'import platform; print(platform.python_version())')"
v BOTONS "$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' /srv/botons/current/package.json | head -n 1)"
v CLAUDE "$(/srv/botons/claude/bin/claude --version | cut -d' ' -f1)"
v BOTONS_NODE "$(/srv/botons/node/bin/node --version)"
# A release made by t3-fleet-gateway-deploy.sh records the gateway's commit; the old layout (and the
# release the first deploy made of it) is a git checkout.
fleet=$(sed -n 's/^FLEET_GATEWAY_COMMIT=//p' /srv/t3-fleet-gateway/current/release.env 2>/dev/null)
[ -n "$fleet" ] || fleet=$(git -C /srv/t3-fleet-gateway/current rev-parse HEAD 2>/dev/null || git -C /srv/t3-fleet-gateway/app rev-parse HEAD)
v FLEET "$fleet"
v FLEET_NODE "$(/srv/t3-fleet-gateway/node/bin/node --version)"
REMOTE
)
# A /health that does not answer is a row that differs, not the end of the report.
magoris=$(curl -fsS -m 10 -A server-versions https://app.magoris.com/health 2>/dev/null | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p') || magoris=
get() { sed -n "s/^$1=//p" <<<"$live" | tail -n 1; }

differ=0
row() { # name, pinned, live, agrees (0/1)
  printf '%-16s %-22s %-40s %s\n' "$1" "$2" "$3" "$([[ $4 == 1 ]] && echo ok || echo DIFFERS)"
  [[ $4 == 1 ]] || differ=1
}
up() { # every unit named is active
  local u
  for u in "$@"; do [[ $(get "STATE_$u") == active ]] || return 1; done
}
# A commit of this repo against main: "<short> [(not on main[; same code])]", agrees when it is a
# commit of main and its code is main's. $1 the commit (short or full), $2 the folder, then paths of the folder left out.
code() {
  local short=$1 dir=$2 full note ex=() p
  shift 2
  full=$(git -C "$repo" rev-parse --verify --quiet "$short^{commit}") || { said="$short (not on GitHub)"; agrees=0; return; }
  for p in "$@"; do ex+=(":(exclude)$dir/$p"); done
  agrees=0
  git -C "$repo" diff --quiet "$full" "$main" -- "$dir" ":(exclude,glob)$dir/**/*.md" "${ex[@]}" && agrees=1
  note=
  if ! git -C "$repo" merge-base --is-ancestor "$full" "$main"; then
    note=" (not on main; $([[ $agrees == 1 ]] && echo 'same code' || echo 'other code'))"
    agrees=0
  elif [[ $full != "$main" ]]; then
    note=$([[ $agrees == 1 ]] && echo ' (older; same code)' || echo ' (older; other code)')
  fi
  said="${full:0:7}$note"
}
state() { up "$@" && echo "$said" || echo "$said, not running"; }

printf '%-16s %-22s %-40s %s\n' piece pinned live ''
code "${magoris:-none}" magoris deploy
up magoris-app magoris-worker || agrees=0
row Magoris "main ${main:0:7}" "$(state magoris-app magoris-worker)" "$agrees"

relay=$(get RELAY_RELEASE)
code "${relay##*-}" services/hook-relay hook-relay-deploy.sh
up hook-relay || agrees=0
row "hook relay" "main ${main:0:7}" "$(state hook-relay)" "$agrees"
p=$(pin UV_VERSION); l=$(get RELAY_UV); row "  uv" "$p" "$l" "$([[ $p == "$l" ]] && echo 1 || echo 0)"
p=$(pin PYTHON_VERSION); l=$(get RELAY_PYTHON); row "  Python" "$p" "$l" "$([[ $p == "$l" ]] && echo 1 || echo 0)"

p=$(pin BOTONS_VERSION); l=$(get BOTONS); said=$l
row Botons "$p" "$(state botons)" "$([[ $p == "$l" ]] && up botons && echo 1 || echo 0)"
p=$(pin CLAUDE_CODE_VERSION); l=$(get CLAUDE); row "  Claude Code" "$p" "$l" "$([[ $p == "$l" ]] && echo 1 || echo 0)"
p=$(pin NODE_VERSION); l=$(get BOTONS_NODE); row "  Node" "$p" "$l" "$([[ $p == "$l" ]] && echo 1 || echo 0)"

p=$(pin FLEET_GATEWAY_COMMIT); l=$(get FLEET); said=${l:0:7}
row "fleet gateway" "${p:0:7}" "$(state t3-fleet-gateway)" "$([[ $p == "$l" ]] && up t3-fleet-gateway && echo 1 || echo 0)"
p=$(pin NODE_VERSION); l=$(get FLEET_NODE); row "  Node" "$p" "$l" "$([[ $p == "$l" ]] && echo 1 || echo 0)"

exit "$differ"
