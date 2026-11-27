# Magoris: backup and the move from Tuff

Magoris's code is in [`magoris/`](../../magoris) at the root of this repo, and its deploy script now lives beside it, in [`magoris/deploy/`](../../magoris/deploy). What is left here:

- The nightly backup of the whole Magoris server to forge, and the check that a backup restores: see [BACKUP.md](BACKUP.md) (`magoris-backup.sh`, its systemd service and timer, `magoris-restore-check.sh`).
- `pm-add.py`: makes a project manager for one Magoris project (its texts, its seat in Magoris, Botons, the relay, the fleet gateway); how to run it is in [prompts/README.md](../../prompts/README.md#a-new-project-manager). Its tests: `python3 services/magoris/pm_add_test.py`.
- The one-off move of the STB-R and AI Business OS projects from Tuff to Magoris, which ran on 2026-11-24: see [MOVE.md](MOVE.md) (`tuff_to_magoris.py`, `tuff_to_magoris_check.py`).
