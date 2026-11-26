# Magoris: backup and the move from Tuff

Magoris's code is in [`magoris/`](../../magoris) at the root of this repo, and its deploy script now lives beside it, in [`magoris/deploy/`](../../magoris/deploy). What is left here:

- The nightly backup of the whole Magoris server to forge, and the check that a backup restores: see [BACKUP.md](BACKUP.md) (`magoris-backup.sh`, its systemd service and timer, `magoris-restore-check.sh`).
- The one-off move of the STB-R and AI Business OS projects from Tuff to Magoris, which ran on 2026-11-24: see [MOVE.md](MOVE.md) (`tuff_to_magoris.py`, `tuff_to_magoris_check.py`).
