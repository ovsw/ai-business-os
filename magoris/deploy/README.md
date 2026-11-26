# Magoris deploy

One command puts Magoris, as it is in a commit of [ovsw/ai-business-os](https://github.com/ovsw/ai-business-os), on the server (`https://app.magoris.com`) or on the copy on forge (`http://localhost:8787`). Run it on forge, from this repo's folder:

```sh
magoris/deploy/magoris-deploy.sh server            # main as it is on GitHub
magoris/deploy/magoris-deploy.sh server 24a7d07    # that commit; it must be pushed
magoris/deploy/magoris-deploy.sh forge             # HEAD of this checkout (or worktree), pushed or not
magoris/deploy/magoris-deploy.sh forge 24a7d07
```

Add `--dry-run` to see what it would do without changing anything.

The server's own setup sits here too: the base units `magoris-app.service` and `magoris-worker.service` (the deploy only adds a `release.conf` drop-in to each) and the Caddy config, `Caddyfile`. How to set up a new server from this repo and the nightly backup: [SERVER.md](SERVER.md). To check that the server still matches these files: `magoris/deploy/magoris-server-files-check.sh`.

## What it does

1. Copies the commit's `magoris/` folder into a new folder under `releases/` and installs and builds it there. A failed build stops here and changes nothing.
2. Saves the database to `BACKUP_DIR` as `deploy-<time>-before-<commit>.dump`.
3. Points `current` at the new folder and restarts `magoris-app` and `magoris-worker`.
4. Waits until `/health` reports the commit from the app started in the new folder, and both services stay up.
5. If they don't, points `current` back at the folder that ran before, restarts on it, says so and exits with an error.
6. On success, prints the exact command to go back by hand, and keeps the newest 5 releases (`MAGORIS_KEEP`).

Only the `magoris/` folder goes into a release, so the app sits at the release's root; a commit without that folder is refused.

The server only takes commits that are on a branch of ovsw/ai-business-os on GitHub. The script keeps its own copy of the repo for that in `~/.cache/magoris-deploy/ai-business-os.git` and never reads a checkout for the server. For forge it takes the checkout it sits in; `MAGORIS_REPO` can point at another checkout of this repo.

## Where things are

| | Server | Forge |
|---|---|---|
| Releases | `/srv/magoris/releases/<time>-<commit>` | `~/.local/share/magoris/releases/<time>-<commit>` |
| Running version | `/srv/magoris/current` (a link) | `~/.local/share/magoris/current` (a link) |
| Settings | `/etc/magoris.env` | `~/.config/ovs/magoris.env` |
| Uploads (`STORAGE_DIR`) | `/srv/magoris/data/storage` | `~/.local/share/magoris/storage` |
| Database copies (`BACKUP_DIR`) | `/srv/magoris/data/backups` | `~/.local/share/magoris/backups` |
| Services | system units, drop-in `release.conf` in `/etc/systemd/system/magoris-*.service.d/` | user units, drop-in in `~/.config/systemd/user/magoris-*.service.d/` |

Each release has a `release.env` with its `GIT_SHA`, which is what `/health` reports, so going back to a release brings its commit with it. That is a commit of this repo; releases made before Magoris moved in here carry a commit of the old ovsw/magoris repo and are just as good to go back to. Uploads and database copies stay outside the releases. A deploy never touches the uploads; of its own database copies (`deploy-*.dump`) it keeps the newest ten.

## Going back by hand

A deploy that worked ends with the line to go back to the version before it, for example:

```sh
ssh root@159.195.35.169 'ln -sfn /srv/magoris/releases/20261124-110022-2ca8b2e /srv/magoris/current && systemctl restart magoris-app && systemctl restart --no-block magoris-worker'
```

To pick another release, list them with `ssh root@159.195.35.169 'ls /srv/magoris/releases'` and use its folder in that line. If the newer version changed the database and the older one fails on it, the deploy also printed the `pg_restore` line for the copy it saved before switching.

## Trying the way back

`magoris/deploy/magoris-deploy.sh server --test-failed-start` builds as usual, then makes the new release throw on start. The script should report that it did not come up and put the old version back. The site is down for about 20 seconds while that happens.
