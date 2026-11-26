#!/usr/bin/env bash
# Nightly copy of the Magoris server to forge: the database, the uploaded files, the settings,
# Botons (the PM agents) and the fleet gateway's data.
#
#   magoris-backup.sh          make today's copy, check it, remove copies older than 30 days
#   magoris-backup.sh check    check the newest copy only
#
# Runs on forge and only reads the server, over ssh as root. Each day is one folder,
# ~/backups/magoris/<date>/, written as <date>.partial and renamed when it is whole and checked:
#
#   magoris.dump   pg_dump --format=custom of the database
#   roles.sql      pg_dumpall --roles-only: the database roles, their grants and password hashes
#   magoris.env    the server's settings file (JWT_SECRET, ENCRYPTION_KEY: a restore needs them)
#   storage/       the uploaded files; a file already in the day before is a hard link to it
#   botons/        Botons' own backup, made on the server at this run: botons.db (a consistent copy),
#                  workspaces.tar.gz and manifest.json (restore: services/botons-server/README.md)
#   fleet-gateway/ the fleet gateway's gateway.db (a consistent copy, made while it runs) and
#                  gateway.key: its machines, bot tokens and forge's T3 credential
#   manifest.txt   when, which commit the server ran, where the files were, how many
#
# Where the uploads live is read from the server's settings at every run (STORAGE_DIR), never fixed
# here. Every failure exits non-zero with a line starting "magoris-backup: FAILED", so the systemd
# unit fails and says why in the journal; nothing is pruned after a failed run.
#
# forge is off overnight, so the run often starts the moment forge boots, before the network is up.
# It first waits for the server to answer over ssh: up to MAGORIS_BACKUP_TRIES tries (10), with
# MAGORIS_BACKUP_TRY_PAUSE seconds (30) between them. If the server never answers, the run fails.
set -Eeuo pipefail
umask 077

HOST=${MAGORIS_BACKUP_HOST:-root@159.195.35.169}
ROOT=${MAGORIS_BACKUP_DIR:-$HOME/backups/magoris}
KEEP_DAYS=${MAGORIS_BACKUP_KEEP_DAYS:-30}
SERVER_ENV=${MAGORIS_SERVER_ENV:-/etc/magoris.env}
BOTONS_BACKUPS=${MAGORIS_BOTONS_BACKUPS:-/var/lib/botons/.botons/backups}
FLEET_DATA=${MAGORIS_FLEET_DATA:-/var/lib/t3-fleet-gateway/data}
TRIES=${MAGORIS_BACKUP_TRIES:-10}
TRY_PAUSE=${MAGORIS_BACKUP_TRY_PAUSE:-30}
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 "$HOST")

fail() {
  echo "magoris-backup: FAILED: $*" >&2
  exit 1
}
trap 'fail "line $LINENO: \"$BASH_COMMAND\" exited $?"' ERR

# Wait until the server answers over ssh. Fails after the last try, with ssh's own last error.
wait_for_server() {
  local try err
  for ((try = 1; try <= TRIES; try++)); do
    if err=$("${SSH[@]}" true 2>&1); then
      ((try == 1)) || echo "magoris-backup: the server answered on try $try"
      return 0
    fi
    echo "magoris-backup: try $try of $TRIES: the server does not answer (${err##*$'\n'})" >&2
    ((try == TRIES)) || sleep "$TRY_PAUSE"
  done
  fail "the server ($HOST) did not answer over ssh after $TRIES tries"
}

# What the server runs with, as key=value lines. Only names and paths; no secret leaves this step.
server_facts() {
  "${SSH[@]}" "bash -s -- '$SERVER_ENV'" <<'REMOTE'
set -euo pipefail
envfile=$1
get() { sed -n "s/^$1=//p" "$envfile" | tail -n1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }
storage=$(get STORAGE_DIR)
if [[ $storage != /* ]]; then
  # Relative (or unset: the app's own default, .storage) means relative to the app's working directory.
  workdir=$(systemctl show magoris-app -p WorkingDirectory --value)
  storage="$workdir/${storage:-.storage}"
fi
db=$(get DATABASE_URL | sed -e 's/[?#].*//' -e 's|.*/||')
port=$(get PORT)
commit=$(curl -fsS --max-time 10 "http://127.0.0.1:${port:-8787}/health" 2>/dev/null | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p' || true)
echo "storage_dir=$(realpath -m "$storage")"
echo "database=$db"
# Else the release folder the app runs from: magoris-deploy.sh names it <date>-<time>-<commit>
# (an older one was the bare commit); else GIT_SHA.
if [[ -z $commit ]]; then
  release=$(basename "$(readlink -f "$(systemctl show magoris-app -p WorkingDirectory --value)")")
  release=${release##*-}
  if [[ $release =~ ^[0-9a-f]{7,40}$ ]]; then commit=$release; fi
fi
echo "commit=${commit:-$(get GIT_SHA)}"
echo "bucket=$(get STORAGE_S3_BUCKET)"
REMOTE
}

fact() { sed -n "s/^$1=//p" <<<"$2" | head -n1; }

# The newest finished copy, or nothing.
newest() {
  find "$ROOT" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}' -printf '%f\n' 2>/dev/null | sort | tail -n1
}

# Check one copy folder. Prints one line when it is good; fails otherwise.
check_copy() {
  local dir=$1 dump=$1/magoris.dump list entries files want
  [[ -d $dir ]] || fail "no copy at $dir"
  [[ -f $dump ]] || fail "$dump is missing"
  [[ -s $dump ]] || fail "$dump is empty"
  [[ -n $(find "$dump" -mmin -1440) ]] || fail "$dump is older than a day: the nightly copy has not run"
  list=$(pg_restore --list "$dump" 2>/dev/null) || fail "pg_restore cannot read $dump"
  entries=$(grep -c ' TABLE DATA ' <<<"$list" || true)
  ((entries > 0)) || fail "$dump holds no table data"
  [[ -s $dir/roles.sql ]] || fail "$dir/roles.sql is missing or empty"
  [[ -s $dir/magoris.env ]] || fail "$dir/magoris.env is missing or empty"
  [[ $(stat -c %a "$dir/magoris.env") == 600 ]] || fail "$dir/magoris.env is not 0600"
  [[ -d $dir/storage ]] || fail "$dir/storage is missing"
  files=$(find "$dir/storage" -type f | wc -l)
  want=$(sed -n 's/^storage_files=//p' "$dir/manifest.txt" 2>/dev/null)
  [[ $files == "$want" ]] || fail "$dir/storage has $files files, the server had ${want:-?}"
  check_botons "$dir/botons"
  check_fleet_gateway "$dir/fleet-gateway"
  echo "magoris-backup: ok $dir: dump $(stat -c %s "$dump") bytes, $entries tables with data, $files uploaded files, botons $(sed -n 's/^botons_backup=//p' "$dir/manifest.txt"), fleet gateway data"
}

# Check the fleet gateway part of a copy: a database SQLite can read, holding forge's T3 credential
# and the bots' tokens, and the 32-byte key; the folder 0700 and both files 0600.
check_fleet_gateway() {
  local dir=$1 db=$1/gateway.db n
  [[ -d $dir ]] || fail "$dir is missing"
  [[ $(stat -c %a "$dir") == 700 ]] || fail "$dir is not 0700"
  [[ -s $db ]] || fail "$db is missing or empty"
  [[ -s $dir/gateway.key ]] || fail "$dir/gateway.key is missing or empty"
  [[ $(stat -c %a "$db") == 600 && $(stat -c %a "$dir/gateway.key") == 600 ]] || fail "the files in $dir are not 0600"
  [[ $(stat -c %s "$dir/gateway.key") == 32 ]] || fail "$dir/gateway.key is not 32 bytes"
  [[ $(sqlite3 -readonly "$db" 'pragma quick_check' 2>/dev/null) == ok ]] || fail "$db does not pass sqlite's quick_check"
  for table in host_credentials token_families; do
    n=$(sqlite3 -readonly "$db" "select count(*) from $table" 2>/dev/null) || fail "$db has no $table table"
    ((n > 0)) || fail "$db holds nothing in $table"
  done
}

# Check the Botons part of a copy: a database SQLite can read, with its agents in it, an archive of the
# workspaces tar can list, and a manifest saying it was made within the day.
check_botons() {
  local dir=$1 db=$1/botons.db bots made
  [[ -d $dir ]] || fail "$dir is missing"
  [[ -s $db ]] || fail "$db is missing or empty"
  [[ $(sqlite3 -readonly "$db" 'pragma quick_check' 2>/dev/null) == ok ]] || fail "$db does not pass sqlite's quick_check"
  bots=$(sqlite3 -readonly "$db" 'select count(*) from bots' 2>/dev/null) || fail "$db has no bots table"
  ((bots > 0)) || fail "$db holds no agents"
  [[ -s $dir/workspaces.tar.gz ]] || fail "$dir/workspaces.tar.gz is missing or empty"
  tar -tzf "$dir/workspaces.tar.gz" >/dev/null 2>&1 || fail "tar cannot read $dir/workspaces.tar.gz"
  made=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["createdAt"])' "$dir/manifest.json" 2>/dev/null) ||
    fail "$dir/manifest.json is missing or unreadable"
  (($(date -d "$made" +%s) > $(date -d '1 day ago' +%s))) || fail "the Botons backup in $dir was made $made, over a day ago"
}

# Make a fresh Botons backup on the server (Botons' own: VACUUM INTO and the workspaces) and copy it
# into $1/botons. Prints the backup's name.
copy_botons() {
  local name
  "${SSH[@]}" "systemctl start botons-backup.service" || fail "botons-backup.service failed on the server"
  name=$("${SSH[@]}" "ls -1 '$BOTONS_BACKUPS'" | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z$' | sort | tail -n1)
  [[ -n $name ]] || fail "no Botons backup in $BOTONS_BACKUPS on the server"
  mkdir "$1/botons"
  "${SSH[@]}" "tar -C '$BOTONS_BACKUPS/$name' -cf - ." | tar -C "$1/botons" -xf -
  echo "$name"
}

# Copy the fleet gateway's data into $1/fleet-gateway while the gateway keeps running. gateway.db is
# SQLite with a WAL, so a plain copy of the file could be torn: SQLite's own online backup makes a
# consistent copy, as the gateway's user (so nothing it makes in the data folder belongs to root), in
# a private temporary folder beside the data, switched out of WAL mode so it is one whole file.
copy_fleet_gateway() {
  local dest=$1/fleet-gateway
  mkdir -m 700 "$dest"
  "${SSH[@]}" "runuser -u t3-fleet-gateway -- python3 -I - '$FLEET_DATA/gateway.db'" >"$dest/gateway.db" <<'PY'
import os, sqlite3, sys, tempfile
path = sys.argv[1]
src = sqlite3.connect(f"file:{path}?mode=rw", uri=True)
with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.dirname(path))) as tmp:
    copy = os.path.join(tmp, "gateway.db")
    dst = sqlite3.connect(copy)
    src.backup(dst)
    src.close()
    dst.execute("pragma journal_mode=delete")
    dst.close()
    with open(copy, "rb") as f:
        sys.stdout.buffer.write(f.read())
PY
  "${SSH[@]}" "cat '$FLEET_DATA/gateway.key'" >"$dest/gateway.key"
  chmod 600 "$dest/gateway.db" "$dest/gateway.key"
}

# Copy the uploads into $1/storage. A file the previous copy already has (same path, same size) is
# hard-linked from it, so thirty days of copies cost the space of one plus what changed.
copy_storage() {
  local dest=$1/storage remote=$2 prev=$3 size path
  mkdir -p "$dest"
  if [[ -n $prev && -d $prev/storage ]]; then
    cp -al "$prev/storage/." "$dest/"
  fi
  # The server's list: size and path, NUL-separated. No folder yet means no uploads yet.
  "${SSH[@]}" "if [ -d '$remote' ]; then cd '$remote' && find . -type f -printf '%s\t%P\0'; fi" >"$1/storage.list"
  declare -A want=()
  local -a fetch=()
  while IFS=$'\t' read -r -d '' size path; do
    want["$path"]=$size
    if [[ ! -f $dest/$path || $(stat -c %s "$dest/$path") != "$size" ]]; then
      rm -f "$dest/$path"
      fetch+=("$path")
    fi
  done <"$1/storage.list"
  # Gone from the server since the day before: gone from this copy too (the older copies keep it).
  while IFS= read -r -d '' path; do
    [[ -v want["$path"] ]] || rm -f "$dest/$path"
  done < <(find "$dest" -type f -printf '%P\0')
  if ((${#fetch[@]})); then
    printf '%s\0' "${fetch[@]}" |
      "${SSH[@]}" "cd '$remote' && tar --null --files-from=- -cf -" |
      tar -C "$dest" -xf -
  fi
  # Every file the server listed is here, at the size it listed.
  for path in "${!want[@]}"; do
    [[ -f $dest/$path && $(stat -c %s "$dest/$path") == "${want[$path]}" ]] ||
      fail "upload $path did not arrive whole"
  done
  echo "${#want[@]} ${#fetch[@]}"
}

prune() {
  local cutoff name
  cutoff=$(date -d "$KEEP_DAYS days ago" +%F)
  while IFS= read -r name; do
    if [[ ${name%.partial} < $cutoff ]]; then
      rm -rf "${ROOT:?}/$name"
      echo "magoris-backup: removed $name (older than $KEEP_DAYS days)"
    fi
  done < <(find "$ROOT" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended \
    -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}(\.partial)?' -printf '%f\n' | sort)
}

run() {
  mkdir -p "$ROOT"
  chmod 700 "$ROOT"
  exec 9>"$ROOT/.lock"
  flock -n 9 || { echo "magoris-backup: another run is going on; nothing done" >&2; exit 2; }

  local day work prev facts storage db commit bucket counts botons
  day=$(date +%F)
  work=$ROOT/$day.partial
  prev=$(newest)
  prev=${prev:+$ROOT/$prev}
  rm -rf "$work"
  mkdir "$work"

  wait_for_server
  facts=$(server_facts) || fail "could not read the server's settings over ssh ($HOST)"
  storage=$(fact storage_dir "$facts")
  db=$(fact database "$facts")
  commit=$(fact commit "$facts")
  bucket=$(fact bucket "$facts")
  [[ $db =~ ^[A-Za-z0-9_]+$ ]] || fail "could not read the database name from DATABASE_URL"
  [[ $storage =~ ^/[A-Za-z0-9_./-]+$ ]] || fail "STORAGE_DIR on the server is not a plain path"
  [[ -z $bucket ]] || fail "uploads go to the bucket $bucket, which this backup does not copy"

  # The database first, then the files: every file a row in the dump points to is already on disk.
  "${SSH[@]}" "cd / && sudo -u postgres pg_dump --format=custom --lock-wait-timeout=10min --dbname='$db'" >"$work/magoris.dump"
  "${SSH[@]}" "cd / && sudo -u postgres pg_dumpall --roles-only" >"$work/roles.sql"
  "${SSH[@]}" "cat '$SERVER_ENV'" >"$work/magoris.env"
  chmod 600 "$work/magoris.env" "$work/roles.sql"
  counts=$(copy_storage "$work" "$storage" "$prev")
  botons=$(copy_botons "$work")
  copy_fleet_gateway "$work"

  cat >"$work/manifest.txt" <<EOF
finished=$(date -Iseconds)
host=$HOST
commit=$commit
database=$db
storage_dir=$storage
storage_files=${counts% *}
storage_fetched=${counts#* }
dump_bytes=$(stat -c %s "$work/magoris.dump")
botons_backup=$botons
botons_dir=$BOTONS_BACKUPS
fleet_gateway_dir=$FLEET_DATA
fleet_gateway_db_bytes=$(stat -c %s "$work/fleet-gateway/gateway.db")
EOF

  # Checked before it counts as a copy; then today's earlier copy, if any, gives way to it.
  check_copy "$work" >/dev/null
  if [[ -d $ROOT/$day ]]; then
    mv "$ROOT/$day" "$ROOT/$day.replaced"
  fi
  mv "$work" "$ROOT/$day"
  rm -rf "${ROOT:?}/$day.replaced"
  echo "magoris-backup: copied commit ${commit:-unknown}, database $db, ${counts% *} uploads (${counts#* } new) from $storage, Botons backup $botons, fleet gateway data from $FLEET_DATA"
  prune
  check_copy "$ROOT/$(newest)"
}

case ${1:-run} in
  run) run ;;
  check)
    latest=$(newest)
    [[ -n $latest ]] || fail "no copy in $ROOT"
    check_copy "$ROOT/$latest"
    ;;
  *)
    echo "usage: magoris-backup.sh [run|check]" >&2
    exit 2
    ;;
esac
