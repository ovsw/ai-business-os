# Magoris deploy

One command puts a commit of [ovsw/magoris](https://github.com/ovsw/magoris) on the server (`https://app.magoris.com`) or on the copy on forge (`http://localhost:8787`). Run it on forge, from this repo's folder:

```sh
services/magoris/magoris-deploy.sh server            # main as it is on GitHub
services/magoris/magoris-deploy.sh server 2ca8b2e    # that commit; it must be pushed
services/magoris/magoris-deploy.sh forge             # HEAD of /work/dev/ovs/magoris, pushed or not
services/magoris/magoris-deploy.sh forge 2ca8b2e
```

Add `--dry-run` to see what it would do without changing anything.

## What it does

1. Copies the commit into a new folder under `releases/` and installs and builds it there. A failed build stops here and changes nothing.
2. Saves the database to `BACKUP_DIR` as `deploy-<time>-before-<commit>.dump`.
3. Points `current` at the new folder and restarts `magoris-app` and `magoris-worker`.
4. Waits until `/health` reports the commit from the app started in the new folder, and both services stay up.
5. If they don't, points `current` back at the folder that ran before, restarts on it, says so and exits with an error.
6. On success, prints the exact command to go back by hand, and keeps the newest 5 releases (`MAGORIS_KEEP`).

The server only takes commits that are on a branch of ovsw/magoris on GitHub. The script keeps its own copy of the repo for that in `~/.cache/magoris-deploy/magoris.git` and never reads the working folder for the server.

## Where things are

| | Server | Forge |
|---|---|---|
| Releases | `/srv/magoris/releases/<time>-<commit>` | `~/.local/share/magoris/releases/<time>-<commit>` |
| Running version | `/srv/magoris/current` (a link) | `~/.local/share/magoris/current` (a link) |
| Settings | `/etc/magoris.env` | `~/.config/ovs/magoris.env` |
| Uploads (`STORAGE_DIR`) | `/srv/magoris/data/storage` | `~/.local/share/magoris/storage` |
| Database copies (`BACKUP_DIR`) | `/srv/magoris/data/backups` | `~/.local/share/magoris/backups` |
| Services | system units, drop-in `release.conf` in `/etc/systemd/system/magoris-*.service.d/` | user units, drop-in in `~/.config/systemd/user/magoris-*.service.d/` |

Each release has a `release.env` with its `GIT_SHA`, which is what `/health` reports, so going back to a release brings its commit with it. Uploads and database copies stay outside the releases. A deploy never touches the uploads; of its own database copies (`deploy-*.dump`) it keeps the newest ten.

## Going back by hand

A deploy that worked ends with the line to go back to the version before it, for example:

```sh
ssh root@159.195.35.169 'ln -sfn /srv/magoris/releases/20261124-110022-2ca8b2e /srv/magoris/current && systemctl restart magoris-app && systemctl restart --no-block magoris-worker'
```

To pick another release, list them with `ssh root@159.195.35.169 'ls /srv/magoris/releases'` and use its folder in that line. If the newer version changed the database and the older one fails on it, the deploy also printed the `pg_restore` line for the copy it saved before switching.

## Trying the way back

`services/magoris/magoris-deploy.sh server --test-failed-start` builds as usual, then makes the new release throw on start. The script should report that it did not come up and put the old version back. The site is down for about 20 seconds while that happens.
