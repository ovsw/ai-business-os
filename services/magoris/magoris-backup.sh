#!/usr/bin/env bash
# Nightly copy of the Magoris server to forge: the database, the uploaded files and the settings.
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
#   manifest.txt   when, which commit the server ran, where the files were, how many
#
# Where the uploads live is read from the server's settings at every run (STORAGE_DIR), never fixed
# here. Every failure exits non-zero with a line starting "magoris-backup: FAILED", so the systemd
# unit fails and says why in the journal; nothing is pruned after a failed run.
set -Eeuo pipefail
umask 077

HOST=${MAGORIS_BACKUP_HOST:-root@159.195.35.169}
ROOT=${MAGORIS_BACKUP_DIR:-$HOME/backups/magoris}
KEEP_DAYS=${MAGORIS_BACKUP_KEEP_DAYS:-30}
SERVER_ENV=${MAGORIS_SERVER_ENV:-/etc/magoris.env}
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=30 "$HOST")

fail() {
  echo "magoris-backup: FAILED: $*" >&2
  exit 1
}
trap 'fail "line $LINENO: \"$BASH_COMMAND\" exited $?"' ERR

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
# Else the release folder the app runs from, when it is named by its commit; else GIT_SHA.
if [[ -z $commit ]]; then
  release=$(basename "$(readlink -f "$(systemctl show magoris-app -p WorkingDirectory --value)")")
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
  echo "magoris-backup: ok $dir: dump $(stat -c %s "$dump") bytes, $entries tables with data, $files uploaded files"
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

  local day work prev facts storage db commit bucket counts
  day=$(date +%F)
  work=$ROOT/$day.partial
  prev=$(newest)
  prev=${prev:+$ROOT/$prev}
  rm -rf "$work"
  mkdir "$work"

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

  cat >"$work/manifest.txt" <<EOF
finished=$(date -Iseconds)
host=$HOST
commit=$commit
database=$db
storage_dir=$storage
storage_files=${counts% *}
storage_fetched=${counts#* }
dump_bytes=$(stat -c %s "$work/magoris.dump")
EOF

  # Checked before it counts as a copy; then today's earlier copy, if any, gives way to it.
  check_copy "$work" >/dev/null
  if [[ -d $ROOT/$day ]]; then
    mv "$ROOT/$day" "$ROOT/$day.replaced"
  fi
  mv "$work" "$ROOT/$day"
  rm -rf "${ROOT:?}/$day.replaced"
  echo "magoris-backup: copied commit ${commit:-unknown}, database $db, ${counts% *} uploads (${counts#* } new) from $storage"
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
