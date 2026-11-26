# Magoris backup

A nightly copy of the Magoris server (app.magoris.com) on forge: the database, the uploaded files, the settings file, Botons (the PM agents, since #83) and the fleet gateway's data (since #101). It runs on forge and only reads the server, over ssh as root (the one thing it starts there is Botons' own backup).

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
| `fleet-gateway/` | The fleet gateway's `gateway.db` and `gateway.key`, from `/var/lib/t3-fleet-gateway/data` on the server, both 0600 in a 0700 folder. The database is a consistent copy made while the gateway runs: SQLite's online backup, run as the gateway's user, then switched out of WAL mode so it is one whole file. It holds the enrolled machines, forge's T3 credential (in plain text) and the bots' tokens (hashed); the key signs the gateway's approval codes. With both, a new server needs no new enrolment and no new bot tokens ([SERVER.md](../../magoris/deploy/SERVER.md), step 9). |
| `botons/` | Botons' own backup, made on the server during the run (`systemctl start botons-backup.service`) and copied whole: `botons.db` (a consistent copy of the database, connector keys included), `workspaces.tar.gz` (the agents' workspaces and shared files) and `manifest.json`. Restore: `services/botons-server/README.md`. |

The settings file is copied because a restore does not work without it: `JWT_SECRET` signs sessions and the links to uploaded files, and `ENCRYPTION_KEY` opens what the server keeps encrypted (second factors, integration tokens, the mail password). It holds secrets, as do `fleet-gateway/` (forge's T3 credential: whoever reads it can start full-access T3 threads on forge) and `botons/` (connector keys), so the whole folder is 0700, the secret files are 0600, and it is outside every git repository. Never print it.

Where the uploads live is read from the server's settings at every run, never written into the script, so moving `STORAGE_DIR` or the app's folder (`/srv/magoris/current`) needs no change here. Uploads kept in an S3 bucket (`STORAGE_S3_BUCKET`) are not copied: the run fails and says so.

## How a run ends

- It first waits for the server to answer over ssh: forge is off overnight, so the run often starts the moment forge boots, before the network is up. Up to 10 tries, 30 seconds apart; if the server never answers, the run fails with ssh's last error.
- Written as `<date>.partial`, checked, then renamed: a folder without that ending is a whole, checked copy. A second run on the same day replaces that day's copy.
- The check fails the run when the dump is missing, empty, unreadable by `pg_restore --list`, holds no table data or is older than a day, or when a file the server listed did not arrive whole; and when the Botons part is missing, its `botons.db` fails SQLite's `quick_check` or holds no agents, `tar` cannot list `workspaces.tar.gz`, or its manifest says it was made over a day ago; and when the fleet gateway part is missing, its `gateway.db` fails SQLite's `quick_check` or holds no machine credential or no agent token, its key is not 32 bytes, or a file is not 0600.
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

Needs: key login from forge to `root@159.195.35.169`, and `pg_restore`, `sqlite3` and `python3` on forge (for the check). Settings, all optional: `MAGORIS_BACKUP_HOST`, `MAGORIS_BACKUP_DIR`, `MAGORIS_BACKUP_KEEP_DAYS`, `MAGORIS_SERVER_ENV`, `MAGORIS_BOTONS_BACKUPS` (default `/var/lib/botons/.botons/backups`), `MAGORIS_FLEET_DATA` (default `/var/lib/t3-fleet-gateway/data`), `MAGORIS_BACKUP_TRIES` (default 10) and `MAGORIS_BACKUP_TRY_PAUSE` (seconds, default 30).

## Run and check

```sh
systemctl --user start magoris-backup.service && journalctl --user -u magoris-backup -n 5
/work/dev/ovs/ai-business-os/services/magoris/magoris-backup.sh check
```

## Trial restore on forge

```sh
/work/dev/ovs/ai-business-os/services/magoris/magoris-restore-check.sh
```

It takes the newest copy (or the folder given), builds the commit named in its manifest from github.com/ovsw/ai-business-os (its `magoris/` folder, or the root for a commit from before Magoris moved into that repo), restores the dump into a throwaway Postgres cluster on 127.0.0.1:5490, and starts that Magoris on http://localhost:8790 with the copy's settings and files. It then checks `/health`, the web app, `GET /api/me` with the Claude agent's token (`MAGORIS_TOKEN_CLAUDE` in `~/.config/ovs/secrets.env`), the STB-R project and its tasks, and fetches one uploaded file when the copy has any. Then it checks the fleet gateway's data in a copy of its own: SQLite takes it into WAL mode as the gateway does when it starts, it passes `integrity_check`, forge's credential and the bots' tokens are in it, and the key is 32 bytes (it does not start a gateway). At the end, or on any failure, it stops both and deletes its folder. It never touches the server, forge's own Postgres, or the development copy of Magoris (port 8788, database `magoris_dev`). It needs Node 22 or newer, `npx`, git, `sqlite3` and the Postgres tools on forge; `MAGORIS_RESTORE_KEEP=1` keeps the folder for a look.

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

The fleet gateway's data goes back before its first start: [SERVER.md](../../magoris/deploy/SERVER.md), step 9. Botons': [its README](../botons-server/README.md#backup-and-restore).
