# Tuff backup

A nightly copy of everything in Tuff that the backup agent can read, as files on forge. Tuff has no export that a program can ask for (the account export works only from a signed-in browser), so this reads Tuff's API and writes one folder per day.

## What it writes

`~/backups/tuff/<date>/`, 30 days kept:

| Path | What |
| --- | --- |
| `manifest.json` | When it finished, counts per project, and every read that failed. |
| `workspace.json` | The workspace, its people and the list of projects. |
| `conversations/<id>.json` | Each room or direct conversation with all its messages. |
| `projects/<slug>/project.json` | The project with its members, lists, labels and sprints. |
| `projects/<slug>/activity.json` | The project's feed. |
| `projects/<slug>/tasks/<KEY>-<n>.json` | A task whole: description, steps, time, blockers, comments. |
| `projects/<slug>/tasks/<KEY>-<n>.md` | The task's title, words and comments as text. |
| `projects/<slug>/files/<n>.json`, `<n>.md` | A document (or upload, or link) with its comments; a document's words as text. |
| `projects/<slug>/files/<n>-<name>` | An upload's bytes (up to 200 MB each; a larger one is named in the manifest). |
| `projects/<slug>/posts/<n>.json` | An announcement with its comments. |

The `.json` files are what Tuff's API answered, so nothing is lost in between; the `.md` files are for reading and searching without tools.

## Limits

- **Only the projects the backup agent is on.** A Tuff token reaches the projects its agent was given and nothing else. Add the agent to every new project; `manifest.json` lists the projects a run covered.
- Not copied: deleted items, document version history, people's notifications, and anything only the owner's own session can read.
- It is a copy to read from, not something Tuff can import back.

## How a run ends

- The folder is written as `<date>.partial` and renamed when done: a folder without that ending is a finished run.
- A read that fails is tried three times, then named in the manifest; the run goes on and exits 1. Such a run removes no older folder, and when that day already has a folder it is kept beside it as `<date>.incomplete`.
- One run at a time: a second one in the same folder exits 2 and touches nothing.
- No token, a wrong one, or Tuff down: exit 2 and no folder.

## Setup

- `TUFF_BACKUP_TOKEN` in `~/.config/ovs/secrets.env`: the token of the Tuff agent used for backups.
- `tuff-backup.service` and `tuff-backup.timer` are the systemd user units (03:45 every night, caught up after a night off). Live paths are symlinks into the main checkout:

```sh
ln -s /work/dev/ovs/ai-business-os/services/tuff-backup/tuff-backup.service ~/.config/systemd/user/
ln -s /work/dev/ovs/ai-business-os/services/tuff-backup/tuff-backup.timer ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now tuff-backup.timer
```

## Run and check

```sh
cd services/tuff-backup
python3 -I check.py        # 23 checks against a made-up Tuff on a local port: no network, no keys
./run.sh                   # one backup now, with the token from secrets.env
systemctl --user start tuff-backup.service && journalctl --user -u tuff-backup -n 5
```

Only the Python standard library: no virtual environment.
