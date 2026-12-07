#!/usr/bin/env bash
# Copies each new file Ovi attaches in Becky's Botons chat to where Becky's file service can read it.
# Botons keeps them in her workspace, readable only by its own user (botons, umask 077); becky-files
# reads /var/lib/becky-files/chat-inbox (its tools chat_files and save_chat_file). Run as root by
# becky-chat-inbox.service, started by becky-chat-inbox.path on every change in the inbox, and by
# becky-files-deploy.sh. Copies only: never changes or deletes anything in the Botons inbox, and never
# replaces a copy. Hidden files (an upload still being written) and links are skipped.
set -euo pipefail
src=${BECKY_BOTONS_INBOX:-/var/lib/botons/.botons/workspaces/becky-yr97b4gh/inbox}
dst=${BECKY_CHAT_INBOX:-/var/lib/becky-files/chat-inbox}
max=25000000

install -d -m 0700 -o becky-files -g becky-files "$dst"
[ -d "$src" ] || exit 0
for f in "$src"/*; do
  [ -f "$f" ] && [ ! -L "$f" ] || continue
  n=${f##*/}
  [ -e "$dst/$n" ] && continue
  if [ "$(stat -c %s "$f")" -gt "$max" ]; then
    echo "becky-chat-inbox: $n is larger than $max bytes; not copied"
    continue
  fi
  install -m 0600 -o becky-files -g becky-files "$f" "$dst/.$n.part"
  mv -T "$dst/.$n.part" "$dst/$n"
  echo "becky-chat-inbox: copied $n"
done
