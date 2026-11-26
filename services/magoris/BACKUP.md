# Magoris backup

A nightly copy of the Magoris server (app.magoris.com) on forge: the database, the uploaded files, the settings file and Botons (the PM agents, since #83). It runs on forge and only reads the server, over ssh as root (the one thing it starts there is Botons' own backup).

## What it writes

`~/backups/magoris/<date>/`, 30 days kept:

| Path | What |
| --- | --- |
| `magoris.dump` | `pg_dump --format=custom` of the database named in the server's `DATABASE_URL`. |
| `roles.sql` | `pg_dumpall --roles-only`: the roles the app connects as, with their grants and password hashes. |
| `magoris.env` | The server's `/etc/magoris.env`, 0600. |
| `storage/` | The uploaded files, from the server's `STORAGE_DIR`. A file the day before already had is a hard link to it, so 30 copies cost one copy plus what changed. |
| `manifest.txt` | When it finished, the commit the server ran (from its `/health`), the database, where the files were and how many. |
| `storage.list` | The server's list of files (size and path) the copy was checked against. |
| `botons/` | Botons' own backup, made on the server during the run (`systemctl start botons-backup.service`) and copied whole: `botons.db` (a consistent copy of the database, connector keys included), `workspaces.tar.gz` (the agents' workspaces and shared files) and `manifest.json`. Restore: `services/botons-server/README.md`. |

The settings file is copied because a restore does not work without it: `JWT_SECRET` signs sessions and the links to uploaded files, and `ENCRYPTION_KEY` opens what the server keeps encrypted (second factors, integration tokens, the mail password). It holds secrets, so the whole folder is 0700, the secret files are 0600, and it is outside every git repository. Never print it.

Where the uploads live is read from the server's settings at every run, never written into the script, so moving `STORAGE_DIR` or the app's folder (`/srv/magoris/current`) needs no change here. Uploads kept in an S3 bucket (`STORAGE_S3_BUCKET`) are not copied: the run fails and says so.

## How a run ends

- Written as `<date>.partial`, checked, then renamed: a folder without that ending is a whole, checked copy. A second run on the same day replaces that day's copy.
- The check fails the run when the dump is missing, empty, unreadable by `pg_restore --list`, holds no table data or is older than a day, or when a file the server listed did not arrive whole; and when the Botons part is missing, its `botons.db` fails SQLite's `quick_check` or holds no agents, `tar` cannot list `workspaces.tar.gz`, or its manifest says it was made over a day ago.
- Any failure: exit 1, one line starting `magoris-backup: FAILED` in the journal, the unit shown as failed, and no old copy removed. Copies older than 30 days go only after a good run.
- One run at a time: a second one exits 2 and touches nothing.

A failed night shows the same way as a failed Tuff backup:

```sh
systemctl --user --failed
journalctl --user -u magoris-backup -n 20
```

## Setup

`magoris-backup.service` and `magoris-backup.timer` are systemd user units on forge: 08:00 every morning (forge is off overnight), caught up when forge starts later than that. Live paths are symlinks into the main checkout:

```sh
ln -sf /work/dev/ovs/ai-business-os/services/magoris/magoris-backup.service ~/.config/systemd/user/
ln -sf /work/dev/ovs/ai-business-os/services/magoris/magoris-backup.timer ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now magoris-backup.timer
```

Needs: key login from forge to `root@159.195.35.169`, and `pg_restore`, `sqlite3` and `python3` on forge (for the check). Settings, all optional: `MAGORIS_BACKUP_HOST`, `MAGORIS_BACKUP_DIR`, `MAGORIS_BACKUP_KEEP_DAYS`, `MAGORIS_SERVER_ENV`, `MAGORIS_BOTONS_BACKUPS` (default `/var/lib/botons/.botons/backups`).

## Run and check

```sh
systemctl --user start magoris-backup.service && journalctl --user -u magoris-backup -n 5
/work/dev/ovs/ai-business-os/services/magoris/magoris-backup.sh check
```

## Trial restore on forge

```sh
/work/dev/ovs/ai-business-os/services/magoris/magoris-restore-check.sh
```

It takes the newest copy (or the folder given), builds the commit named in its manifest from github.com/ovsw/ai-business-os (its `magoris/` folder, or the root for a commit from before Magoris moved into that repo), restores the dump into a throwaway Postgres cluster on 127.0.0.1:5490, and starts that Magoris on http://localhost:8790 with the copy's settings and files. It then checks `/health`, the web app, `GET /api/me` with the Claude agent's token (`MAGORIS_TOKEN_CLAUDE` in `~/.config/ovs/secrets.env`), the STB-R project and its tasks, and fetches one uploaded file when the copy has any. At the end, or on any failure, it stops both and deletes its folder. It never touches the server, or the trial copy on port 8787 and its database. It needs Node 22 or newer, `npx`, git and the Postgres tools on forge; `MAGORIS_RESTORE_KEEP=1` keeps the folder for a look.

## Restore onto a server

Not tried yet on a real server; the trial restore above does the same steps on forge. A whole new server, with everything else it runs, is set up by [`magoris/deploy/SERVER.md`](../../magoris/deploy/SERVER.md), which uses these steps. On a fresh server with Postgres 17 and the Magoris code deployed from `main` (it brings an older database forward when it starts; the commit in `manifest.txt` only says what the copy was made from), services stopped, from forge (`<date>` is the copy's folder):

```sh
cd ~/backups/magoris/<date>
scp magoris.dump roles.sql magoris.env root@159.195.35.169:/root/
tar -C storage -cf - . | ssh root@159.195.35.169 'mkdir -p /srv/magoris/data/storage && tar -C /srv/magoris/data/storage -xf - && chown -R magoris:magoris /srv/magoris/data/storage'
```

`/srv/magoris/data/storage` is the `storage_dir` in `manifest.txt`; use that one if it differs. Then on the server:

```sh
sudo -u postgres psql < /root/roles.sql
sudo -u postgres createdb -O tracker magoris
sudo -u postgres pg_restore -d magoris --exit-on-error < /root/magoris.dump
install -m 600 /root/magoris.env /etc/magoris.env
rm /root/magoris.dump /root/roles.sql /root/magoris.env
systemctl start magoris-app magoris-worker
```

`psql` says `role "postgres" already exists` once; that is expected. `tracker` is the owner in `DATABASE_URL`, and `magoris` the database it names.
