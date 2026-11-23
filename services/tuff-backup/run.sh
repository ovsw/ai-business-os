#!/usr/bin/env bash
# Run the Tuff backup once: a dated folder under ~/backups/tuff, 30 days kept.
# The token is TUFF_BACKUP_TOKEN in ~/.config/ovs/secrets.env: the token of a Tuff agent that is on
# every project to back up.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/tuff-backup
token=$(grep -E '^TUFF_BACKUP_TOKEN=' /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2-) || true
if [[ $token == \"*\" || $token == \'*\' ]]; then token=${token:1:${#token}-2}; fi
# Pass only what the backup needs; never other secrets.
exec env -i HOME="$HOME" PATH=/usr/bin:/bin TUFF_BACKUP_TOKEN="$token" \
  /usr/bin/python3 -I "$DIR/tuff_backup.py" --dir /home/ovs/backups/tuff --keep 30
