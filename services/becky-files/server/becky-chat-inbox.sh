#!/usr/bin/env bash
# Copies each new file Ovi attaches in Becky's Botons chat to where Becky's file service can read it.
# Botons keeps them in her workspace, readable only by its own user (botons, umask 077); becky-files
# reads /var/lib/becky-files/chat-inbox (its tools chat_files and save_chat_file). Run as root by
# becky-chat-inbox.service, started by becky-chat-inbox.path on every change in the inbox, and by
# becky-files-deploy.sh. Copies only: never changes or deletes anything in the Botons inbox, and never
# replaces a copy. Hidden files (an upload still being written) and links are skipped; it passes again
# until nothing new comes.
#
# Each file is read as botons, never as root: the inbox is writable by botons, so a file swapped for a
# link after the checks below can only lead to what botons may read anyway.
set -euo pipefail
src=${BECKY_BOTONS_INBOX:-/var/lib/botons/.botons/workspaces/becky-yr97b4gh/inbox}
dst=${BECKY_CHAT_INBOX:-/var/lib/becky-files/chat-inbox}
max=25000000
as_botons() { runuser -u botons -- "$@"; }

install -d -m 0700 -o becky-files -g becky-files "$dst"
[ -d "$src" ] || exit 0
umask 077
copy_new() {  # one pass; how many it copied
copied=0
for f in "$src"/*; do
  [ -f "$f" ] && [ ! -L "$f" ] || continue
  n=${f##*/}
  [ -e "$dst/$n" ] && continue
  part="$dst/.$n.part"
  rm -f "$part"
  if ! as_botons head -c $((max + 1)) -- "$f" > "$part"; then
    rm -f "$part"; echo "becky-chat-inbox: could not read $n"; continue
  fi
  if [ "$(stat -c %s "$part")" -gt "$max" ]; then
    rm -f "$part"; echo "becky-chat-inbox: $n is larger than $max bytes; not copied"; continue
  fi
  # Its time of arrival, for the newest-first order of chat_files.
  when=$(as_botons stat -c %Y -- "$f" 2>/dev/null || true)
  [ -n "$when" ] && touch -d "@$when" "$part"
  chown becky-files:becky-files "$part"
  chmod 0600 "$part"
  mv -T "$part" "$dst/$n"
  echo "becky-chat-inbox: copied $n"
  copied=$((copied + 1))
done
}

# Several files sent at once land one after another, and a change while this runs starts nothing new: so pass
# again until a pass finds nothing new and no upload is still being written (Botons writes a hidden file
# first), for at most two minutes.
for _ in $(seq 1 60); do
  copy_new
  busy=$(as_botons find "$src" -maxdepth 1 -name '.*' -type f -newermt '-2 minutes' -print -quit 2>/dev/null || true)
  [ "$copied" -eq 0 ] && [ -z "$busy" ] && break
  sleep 2
done
