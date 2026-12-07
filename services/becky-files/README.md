# Becky's file service

> **Stopped 2026-12-07.** The month-end paperwork moved to T3 Code on forge: the `month-end-paperwork` skill in
> `/work/dev/ovs/end-of-month-paperwork`, started on the 2nd and 8th at 09:00 by `month-end-paperwork.timer`
> (forge, user unit) through a T3 Code scheduled task. Botons is stopped and disabled on the server, and so are
> `becky-files` and `becky-chat-inbox.path`; their data is kept. The Proton CLI and its session under the
> `becky-files` user stay: the month-end tool uploads through them (`eom/drive.py`).

The one way Becky's documents reach Proton Drive ([issue #258](https://github.com/ovsw/ai-business-os/issues/258)).
Botons keeps a Boton in a sandbox with no internet of its own and lets no connector see her files, so this
service moves the bytes itself: from Gmail, Stripe and her chat into the folder `*Sorted/ROVST Export Contabilitate` on
Proton Drive. Becky's Boton connects to it as the connector `becky-files`.

It runs on the Magoris server: systemd unit `becky-files`, user `becky-files`, `127.0.0.1:8770` only, every
request but `GET /health` with `Authorization: Bearer <BECKY_FILES_TOKEN>`.

## Its tools

Paths are relative to the root folder (`server/becky-files.toml`); anything with `..`, an absolute path or a
`/` in a file name is refused.

| Tool | What it does |
|---|---|
| `drive_list(path)` | a folder's subfolders and files |
| `drive_read(path)` | a file's text: CSV and text as they are, PDF through `pdftotext -layout` |
| `drive_make_folder(path)` | each missing folder of the path |
| `drive_copy(source, folder)` | one file into another folder, same name |
| `gmail_search(query, max_results)` | Gmail messages: who, subject, date, attachment names |
| `gmail_read(message_id)` | one message's text and attachment names |
| `save_gmail_attachment(message_id, filename, folder, save_as)` | one attachment into a folder |
| `save_stripe_invoices(month, folder)` | the PDFs of the month's finalized Stripe invoices (by invoice date), `Invoice <number>.pdf`; stops after about 40 s with `done: false`, to be called again |
| `chat_files()` | the files Ovi gave her in the chat, newest first; a ZIP with the files in it, `<zip>/<path in the ZIP>` |
| `save_chat_file(name, folder, save_as)` | one chat file, or one file inside a chat ZIP, into a folder |
| `save_report(name, text)` | Becky's report as a Markdown file in `Rapoarte Becky`, at the root beside the month folders |
| `save_stripe_reports(month, folder)` | the five Balance reports, Europe/Bucharest; the itemized activity one with invoice number and client |

Every save skips a name that is already in the folder: nothing is ever replaced. There is no tool that sends,
drafts, shares, deletes, moves or renames, and the keys behind it could not: Gmail `gmail.readonly`, a Stripe
restricted key with Read permissions only. The Proton CLI is only ever called with `filesystem list`,
`create-folder`, `upload -f skip`, `download` and `copy`, under the root.

## How it reaches each service

- **Gmail**: Gmail's REST API with a refresh token of our own Google client (project `claude-ai-os`, Internal,
  Desktop app). Google's own Gmail MCP server gives attachment names, never contents, and Botons 0.1.1 cannot
  sign in to it (it only registers itself as a public client, and Google allows neither).
- **Stripe**: the REST API with the same Agent key as Becky's `stripe-becky` connector. Stripe's MCP server
  cannot make report runs or reach files; a report run is a read in Stripe's terms.
- **Proton Drive**: Proton's own CLI, `proton-drive` (version and SHA-512 in `versions.env`), one call at a
  time, folder listings kept a minute. Its session is in the service user's password store
  (`PROTON_DRIVE_CREDENTIALS_STORE=pass`, `/var/lib/becky-files/.password-store`), under a GPG key of that
  user without a passphrase: the server has no desktop keyring. rclone's `protondrive` backend is unofficial.

## Check

```sh
cd services/becky-files && uv sync && .venv/bin/python -I check.py
```

Every check runs in-process with no network and no keys: a stand-in for the Proton CLI
(`fake-proton-drive.py`, the same commands and JSON over a temporary folder) and fake Gmail, Google token and
Stripe servers. It needs `pdftotext`.

## On the server

| Path | What |
|---|---|
| `/srv/becky-files/current` | → `/srv/becky-files/releases/<time>-<commit>`: this folder at that commit, with its venv |
| `/srv/becky-files/proton-drive/current/proton-drive` | Proton's CLI, the pinned version |
| `/etc/becky-files/secrets.env` (0600 root) | `BECKY_FILES_TOKEN`, `BECKY_GMAIL_CLIENT_ID`, `BECKY_GMAIL_CLIENT_SECRET`, `BECKY_GMAIL_REFRESH_TOKEN`, `BECKY_STRIPE_KEY`; made by `scripts/becky-wizard.sh` |
| `/etc/becky-files/becky-files.toml` | a link to `server/becky-files.toml` in the running release |
| `/var/lib/becky-files` (0700) | the service user's home: GPG key, password store with the Proton session, the CLI's cache |
| `/var/lib/becky-files/chat-inbox` (0700) | copies of the files Ovi attaches in Becky's chat, for `chat_files` and `save_chat_file` |

Becky's chat files: Botons saves them in her workspace (`/var/lib/botons/.botons/workspaces/becky-yr97b4gh/inbox`),
readable only by its own user. `becky-chat-inbox.path` (root) starts `becky-chat-inbox.service` on every change
there, which runs `server/becky-chat-inbox.sh`: each new file is copied into `chat-inbox`, owned by this service's
user. It passes again until nothing new comes, so several files sent at once all arrive. It copies only, never replaces a copy, and leaves the Botons inbox as it is. Look at it:
`journalctl -u becky-chat-inbox -n 20`.

Deploy, from a checkout on forge (and by `services/auto-deploy` after a merge):

```sh
services/becky-files/becky-files-deploy.sh --dry-run
services/becky-files/becky-files-deploy.sh
```

It also installs `pass` and `poppler-utils`, and the first time makes the service user's GPG key and password
store. Until `/etc/becky-files/secrets.env` exists it installs without starting the service; the wizard then
writes the keys, starts it and signs Proton Drive in.

Look at it: `ssh root@159.195.35.169 'curl -s http://127.0.0.1:8770/health; journalctl -u becky-files -n 30'`.
`/health` says only whether Gmail and Stripe are set up.

Sign Proton Drive in again (a lapsed session shows in Becky's report as "not signed in"): the wizard's stage
"Proton Drive", or on the server
`runuser -u becky-files -- env -i HOME=/var/lib/becky-files PATH=/usr/bin:/bin PROTON_DRIVE_CREDENTIALS_STORE=pass /srv/becky-files/proton-drive/current/proton-drive auth login`
and open the address it prints in your own browser.

## The web invoices, on forge

Setapp, shadcnblocks, Raster, Paper, Cloudflare and AppSumo never email their invoices (as PDFs), and Stripe's fee invoice has no API. Forge downloads
them with the month-end tool's hidden browser (`/work/dev/ovs/end-of-month-paperwork`, `uv run eom portal`, the
billing logins in `~/.config/ovs/billing-browser`) and uploads them over ssh, as this service's user, into the
month's `Facturi Primite/<provider>` on Proton Drive. The month is the one before (on 8 December, November). Only the portals with a payment in the month's bank CSVs run, and not one whose provider folder already holds a PDF;
Stripe's fee invoice from the 6th of the next month. Uploads never replace a file.

```sh
services/becky-files/forge/becky-portals.sh --dry-run [YYYY-MM]   # what it would fetch (default: last month)
services/becky-files/forge/becky-portals.sh [YYYY-MM]
journalctl --user -u becky-portals -n 30
```

On the 2nd and the 8th at 08:30 (`becky-portals.timer`, `Persistent=true`, so a forge that was off runs it when
it is on again). Install, like the auto-deploy, as links into the main checkout:

```sh
ln -s /work/dev/ovs/ai-business-os/services/becky-files/forge/becky-portals.service ~/.config/systemd/user/
ln -s /work/dev/ovs/ai-business-os/services/becky-files/forge/becky-portals.timer ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now becky-portals.timer
```

A lapsed login shows on forge's desktop with the command that fixes it: `/work/dev/ovs/end-of-month-paperwork/setup/login-wizard.sh`
(Ovi starts it; it opens the billing browser).
