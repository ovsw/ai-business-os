#!/usr/bin/env bash
# Trial restore of a Magoris copy on forge, end to end, then everything it made is removed.
#
#   magoris-restore-check.sh [copy folder]     (default: the newest in ~/backups/magoris)
#
# 1. Builds the commit the server ran (from the copy's manifest) in a temporary folder. That is a
#    commit of ovsw/ai-business-os with the app in magoris/, or an older one from before Magoris moved
#    in, with the app at the root; this repo holds both.
# 2. Makes a throwaway Postgres cluster there (initdb, 127.0.0.1 only, port 5490), loads roles.sql
#    and restores magoris.dump into it. Over TCP only the roles' own passwords get in (scram-sha-256,
#    as in the copy's roles.sql); postgres itself only through a socket in the private work folder.
# 3. Starts that Magoris on http://localhost:8790 with the copy's settings (its own database,
#    address and port instead of the server's) and a copy of the uploaded files.
# 4. Checks it: /health ok at the same commit, GET /api/me with the Claude agent's token answers as
#    Claude, the STB-R project and its tasks are there, and one uploaded file comes back whole.
# 5. Checks the fleet gateway's data in a copy of its own: SQLite reads it and takes it into WAL mode
#    as the gateway does when it starts, forge's T3 credential and the bots' tokens are in it, and
#    the key is 32 bytes.
# 6. Stops it and deletes the folder, also when a step fails.
#
# Never touches the server or its database. The token is read from
# ~/.config/ovs/secrets.env into a variable and never printed.
set -Eeuo pipefail
umask 077

ROOT=${MAGORIS_BACKUP_DIR:-$HOME/backups/magoris}
PG_PORT=${MAGORIS_RESTORE_PG_PORT:-5490}
APP_PORT=${MAGORIS_RESTORE_PORT:-8790}
REPO=${MAGORIS_REPO:-https://github.com/ovsw/ai-business-os.git}
SECRETS=${MAGORIS_SECRETS_FILE:-$HOME/.config/ovs/secrets.env}
UA=magoris-restore-check

fail() {
  echo "magoris-restore-check: FAILED: $*" >&2
  exit 1
}
trap 'fail "line $LINENO: \"$BASH_COMMAND\" exited $?"' ERR
say() { echo "magoris-restore-check: $*"; }

copy=${1:-}
if [[ -z $copy ]]; then
  latest=$(find "$ROOT" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}' -printf '%f\n' 2>/dev/null | sort | tail -n1)
  [[ -n $latest ]] || fail "no copy in $ROOT"
  copy=$ROOT/$latest
fi
copy=$(realpath "$copy")
for f in magoris.dump roles.sql magoris.env manifest.txt fleet-gateway/gateway.db fleet-gateway/gateway.key; do
  [[ -s $copy/$f ]] || fail "$copy/$f is missing or empty"
done
commit=$(sed -n 's/^commit=//p' "$copy/manifest.txt")
[[ $commit =~ ^[0-9a-f]{7,40}$ ]] || fail "the manifest names no commit"
for port in "$PG_PORT" "$APP_PORT"; do
  [[ -z $(ss -Hltn "sport = :$port") ]] || fail "port $port is in use"
done
token=$(sed -n 's/^MAGORIS_TOKEN_CLAUDE=//p' "$SECRETS" | tail -n1)
token=${token#[\"\']}
token=${token%[\"\']}
[[ -n $token ]] || fail "MAGORIS_TOKEN_CLAUDE is not in $SECRETS"

work=$(mktemp -d "${TMPDIR:-/tmp}/magoris-restore-check.XXXXXX")
app_pid=
cleanup() {
  if [[ -n $app_pid ]]; then kill "$app_pid" 2>/dev/null || true; wait "$app_pid" 2>/dev/null || true; fi
  if [[ -f $work/pg/postmaster.pid ]]; then pg_ctl -D "$work/pg" -m fast -w stop >/dev/null 2>&1 || true; fi
  if [[ -n ${MAGORIS_RESTORE_KEEP:-} ]]; then say "kept $work"; else rm -rf "$work"; fi
}
trap cleanup EXIT
say "copy $copy, commit $commit, work folder $work"

# 1. The code, as the server runs it.
git clone --quiet --filter=blob:none "$REPO" "$work/src"
git -C "$work/src" -c advice.detachedHead=false checkout --quiet "$commit"
# The app is in magoris/ in newer commits, at the root in older ones.
app=$work/src
if [[ $(git -C "$work/src" cat-file -t HEAD:magoris 2>/dev/null) == tree ]]; then app=$work/src/magoris; fi
[[ -f $app/package.json ]] || fail "commit $commit has no Magoris in it"
pnpm_version=$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$app/package.json")
(cd "$app" && npx --yes "pnpm@${pnpm_version:-9}" install --frozen-lockfile && npx --yes "pnpm@${pnpm_version:-9}" build) \
  >"$work/build.log" 2>&1 || { tail -n 20 "$work/build.log" >&2; fail "the build failed"; }
say "built $(git -C "$work/src" log --format='%h %s' -1 | cut -c1-80)"

# 2. A throwaway cluster, reachable only from this machine, and the database in it. The superuser has
# no password: it gets in only through the socket in $work (0700); TCP wants a role's password.
mkdir "$work/sock"
initdb -D "$work/pg" -U postgres --auth-local=trust --auth-host=scram-sha-256 -E UTF8 --locale=C.UTF-8 \
  >"$work/initdb.log" 2>&1
pg_ctl -D "$work/pg" -l "$work/pg.log" -w \
  -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=$work/sock" start >/dev/null
psql_=(psql -X -q -h "$work/sock" -p "$PG_PORT" -U postgres)
# The roles as on the server. "postgres" exists already; that one error is expected.
"${psql_[@]}" -f "$copy/roles.sql" >"$work/roles.log" 2>&1 || true
while read -r role; do
  [[ $("${psql_[@]}" -Atc "select 1 from pg_roles where rolname = '$role'") == 1 ]] || fail "role $role was not made"
done < <(sed -n 's/^CREATE ROLE \([A-Za-z0-9_]*\);$/\1/p' "$copy/roles.sql")
db=$(sed -n 's/^database=//p' "$copy/manifest.txt")
owner=$(pg_restore --list "$copy/magoris.dump" | sed -n 's/.* TABLE public [a-z_]* \([A-Za-z0-9_]*\)$/\1/p' | sort | uniq -c | sort -rn | awk 'NR==1 {print $2}')
[[ $db =~ ^[A-Za-z0-9_]+$ && $owner =~ ^[A-Za-z0-9_]+$ ]] || fail "could not read the database name or owner"
"${psql_[@]}" -c "create database \"$db\" owner \"$owner\" template template0 encoding 'UTF8'"
pg_restore -h "$work/sock" -p "$PG_PORT" -U postgres -d "$db" --exit-on-error "$copy/magoris.dump" 2>"$work/restore.log" ||
  { tail -n 20 "$work/restore.log" >&2; fail "pg_restore failed"; }
tasks_in_db=$("${psql_[@]}" -d "$db" -Atc "select count(*) from task")
say "restored database $db (owner $owner) on 127.0.0.1:$PG_PORT: $tasks_in_db tasks"

# 3. The copy's settings, pointed at the throwaway database, files and port. Written, never shown.
mkdir -p "$work/backups"
cp -a "$copy/storage" "$work/storage"
grep -vE '^(PORT|APP_URL|STORAGE_DIR|BACKUP_DIR|UPDATE_CHECK|SETUP_TOKEN|MIGRATE_ON_START|GIT_SHA)=' "$copy/magoris.env" |
  sed -E "s#^(DATABASE_URL[A-Z_]*=[\"']?[a-z]+://[^@/]*@)[^/]*/[^?\"']*#\\1127.0.0.1:$PG_PORT/$db#" >"$work/restore.env"
cat >>"$work/restore.env" <<EOF
PORT=$APP_PORT
APP_URL=http://localhost:$APP_PORT
STORAGE_DIR=$work/storage
BACKUP_DIR=$work/backups
UPDATE_CHECK=off
MIGRATE_ON_START=1
GIT_SHA=$(git -C "$work/src" rev-parse --short=7 HEAD)
EOF
grep -E '^DATABASE_URL[A-Z_]*=' "$work/restore.env" | grep -vqE "^[^@]*@127\\.0\\.0\\.1:$PG_PORT/$db([?\"']|$)" &&
  fail "a DATABASE_URL could not be pointed at the throwaway database"
(cd "$app" && exec env -i HOME="$HOME" PATH="$PATH" node --env-file="$work/restore.env" \
  --conditions=compiled server/dist/main.js) >"$work/app.log" 2>&1 &
app_pid=$!
base=http://127.0.0.1:$APP_PORT
for _ in $(seq 60); do
  kill -0 "$app_pid" 2>/dev/null || { tail -n 20 "$work/app.log" >&2; fail "Magoris stopped while starting"; }
  # Only an answer from the Magoris started here counts, not from something else on the port.
  if ss -Hltnp "sport = :$APP_PORT" | grep -q "pid=$app_pid,"; then
    curl -fsS --max-time 2 "$base/health" >"$work/health.json" 2>/dev/null && break
  fi
  sleep 1
done

# 4. The checks.
json() { python3 -I -c "import json,sys; d=json.load(open(sys.argv[1])); print($1)" "$2"; }
api() { curl -fsS --max-time 10 -A "$UA" -H "Authorization: Bearer $token" "$base$1" >"$work/answer.json" || fail "GET $1 failed"; }
[[ -s $work/health.json ]] || { tail -n 20 "$work/app.log" >&2; fail "no answer on $base/health"; }
[[ $(json 'd["ok"]' "$work/health.json") == True ]] || fail "/health is not ok"
[[ $(json 'd["commit"]' "$work/health.json") == "${commit:0:7}" ]] || fail "/health names another commit"
say "/health ok, commit $(json 'd["commit"]' "$work/health.json"), storage $(json 'd["storage"]' "$work/health.json")"
curl -fsS --max-time 10 -o /dev/null "$base/" || fail "the web app does not load"
say "web app loads at /"
api /api/me
me=$(json 'd["actor"]["name"]' "$work/answer.json")
[[ $me == Claude ]] || fail "GET /api/me answers as $me, not Claude"
say "GET /api/me answers as $me in $(json 'd["workspace"]["name"]' "$work/answer.json")"
api /api/projects
project=$(json '" ".join(p["id"] + "|" + p["key"] for p in d["projects"] if p["name"] == "STB-R")' "$work/answer.json")
[[ -n $project ]] || fail "the STB-R project is not there"
api "/api/projects/${project%|*}/tasks?limit=200"
say "project STB-R (key ${project#*|}) is there with $(json 'len(d["tasks"])' "$work/answer.json") tasks on the first page"
uploads=$(find "$work/storage" -type f | wc -l)
if ((uploads == 0)); then
  say "no uploaded files in this copy: nothing to fetch"
else
  found=
  api /api/projects
  for id in $(json '" ".join(p["id"] for p in d["projects"])' "$work/answer.json"); do
    api "/api/projects/$id/files?limit=100"
    found=$(json 'next((f["id"] for f in d["files"] if f.get("kind") == "upload"), "")' "$work/answer.json")
    [[ -n $found ]] && break
  done
  [[ -n $found ]] || fail "$uploads uploaded files on disk, but none reachable through the API"
  api "/api/files/$found/content"
  want=$(json 'd["size"]' "$work/answer.json")
  if [[ $(json '"data" in d' "$work/answer.json") == True ]]; then
    got=$(json 'len(__import__("base64").b64decode(d["data"]))' "$work/answer.json")
  else
    link=$(json 'd["url"]' "$work/answer.json")
    [[ $link == http* ]] || link=$base$link
    got=$(curl -fsS --max-time 30 -A "$UA" "$link" | wc -c)
  fi
  [[ $got == "$want" ]] || fail "uploaded file $found came back with $got bytes, not $want"
  say "uploaded file $found fetched whole ($got bytes); $uploads files on disk"
fi

# 5. The fleet gateway's data, in a copy of its own (the backup itself is never opened for writing).
mkdir -m 700 "$work/fleet-gateway"
cp "$copy/fleet-gateway/gateway.db" "$copy/fleet-gateway/gateway.key" "$work/fleet-gateway/"
gw=$work/fleet-gateway/gateway.db
[[ $(stat -c %s "$work/fleet-gateway/gateway.key") == 32 ]] || fail "the fleet gateway's key is not 32 bytes"
[[ $(sqlite3 "$gw" 'pragma journal_mode=wal') == wal ]] || fail "SQLite cannot take the fleet gateway's database into WAL mode"
[[ $(sqlite3 "$gw" 'pragma integrity_check') == ok ]] || fail "the fleet gateway's database does not pass sqlite's integrity_check"
credentials=$(sqlite3 "$gw" 'select count(*) from host_credentials') || fail "the fleet gateway's database has no host_credentials table"
families=$(sqlite3 "$gw" 'select count(*) from token_families') || fail "the fleet gateway's database has no token_families table"
((credentials > 0 && families > 0)) || fail "the fleet gateway's database holds no machine credential or no agent token"
say "fleet gateway data: schema version $(sqlite3 "$gw" 'pragma user_version'), $credentials machine credential(s), $families agent token famil(ies), key 32 bytes"
say "ok: a working Magoris was restored from $copy"
