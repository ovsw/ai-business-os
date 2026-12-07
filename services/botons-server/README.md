# Botons on the Magoris server

> **Stopped 2026-12-07.** `botons.service` and `botons-backup.timer` are stopped and disabled on the server, so
> the STB-R PM, the CPC-R PM and Lois no longer answer Magoris wake-ups (the relay still runs, for Claude's own
> answers and workers). Their data is kept, with a last backup in
> `/var/lib/botons/.botons/backups/2026-12-07T08-41-15-114Z`. Start it again: `systemctl enable --now botons
> botons-backup.timer`. Becky's month-end paperwork moved to T3 Code on forge (`/work/dev/ovs/end-of-month-paperwork`).

Botons (npm package [`getbotons`](https://www.npmjs.com/package/getbotons), MIT, from
[boundsj/botons](https://github.com/boundsj/botons)) is where the PM agents live: the STB-R PM, and Lois's
Boton. It moved from forge to the Magoris server on 2026-11-24 (#83). The relay that wakes it moved there too
(#84), so the PM answers with forge off (test below, done 2026-11-24). It
only plans and comments: it has no code checkout, and coding goes to T3 Code workers on a coding machine
through the fleet gateway (`services/t3-fleet-gateway`, #85).

## What runs where

| Where | What |
| --- | --- |
| Server (`magoris`, 159.195.35.169) | systemd service `botons`, user `botons`, API and page on `127.0.0.1:7777` only. |
| Server | `tailscale serve` publishes it to the tailnet only: **`https://magoris.skate-themis.ts.net:4443`**. No Caddy route, no Funnel, firewall unchanged. |
| Server | `botons-backup.timer` (01:30 UTC): Botons' own backup into its data folder, 14 kept. |
| forge | The nightly `magoris-backup.sh` starts one more Botons backup on the server and copies it to `~/backups/magoris/<date>/botons/` (30 days). |
| Server | The hook relay (service `hook-relay`, #84) wakes the PM through Botons' API at `http://127.0.0.1:7777` (`HOOK_RELAY_TUFF_ROUTINE_URL` in `/etc/hook-relay/secrets.env`). |

| Path on the server | What |
| --- | --- |
| `/srv/botons/current` | → `/srv/botons/releases/<time>-<commit>`: the package's app, root-owned, with this folder at that commit in `ai-business-os/` and `release.env` (the commit and the Botons version) |
| `/srv/botons/node` | Node, the version in `versions.env` (Botons needs 24; the rest of the server runs 22) |
| `/srv/botons/claude` | Claude Code, the version in `versions.env`, root-owned, no self-update |
| `/usr/local/lib/botons/botons-claude` | `BOTONS_CLAUDE_BIN`: adds the server's Claude token, then runs the pinned CLI |
| `/etc/botons/env` | settings: a link to `/srv/botons/current/ai-business-os/botons.env`, so always this folder's `botons.env` at the deployed commit |
| `/etc/botons/claude-oauth-token` | the server's own Claude token (`CLAUDE_CODE_OAUTH_TOKEN_SERVER` on forge), `botons` 0400 |
| `/var/lib/botons/.botons` | `BOTONS_HOME`: database, workspaces, Claude Code's config (`cli/claude`), backups; the same layout as `~/.botons` on forge |

Files here: `botons-deploy.sh` (deploy), `botons.service`, `botons-backup.service`, `botons-backup.timer`,
`botons-claude` (the wrapper), `botons.env` (the settings).

## Who can reach it

Every API call needs the token of a paired device (`Authorization: Bearer`); Botons trusts no address, not even
loopback, so publishing the port on the tailnet gives nothing to a caller without a token (a call without one
gets 401). The paired devices are Ovi's browsers from forge's time and `hook-relay (Tuff wake-ups)`. No Boton
takes webhooks from the internet, so `BOTONS_HOOKS_PORT` is not set and nothing of Botons is public.

A browser opened at the new address is a new device: the page shows a pairing code. Approve it on the server,
only for a code read off your own screen:

```sh
ssh root@159.195.35.169 'cd /srv/botons/current && runuser -u botons -- env HOME=/var/lib/botons /srv/botons/node/bin/node scripts/pair.ts --env-path /etc/botons/env --approve <code>'
```

The same command with `--list` lists devices and `--revoke <id>` removes one.

## Claude Code

Botons hands its agents only a few variables (`HOME`, `PATH`, `CLAUDE_CONFIG_DIR`, ...), so the server's token
cannot come through the service's environment. `botons-claude` reads it from `/etc/botons/claude-oauth-token`
and hands it to the pinned CLI through a pipe on fd 3 (`CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR=3`), never
through the environment, so the commands Claude runs never see it. Not `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`: it
also strips every `*_TOKEN` variable, `BOTON_TOKEN` included, and no `botons` command works in a turn then. `/etc/botons` is in `BOTONS_PRIVATE_PATHS`, hidden from the agents'
sandbox. The token is valid for a year from 2026-11-24. To renew: `claude setup-token` on a machine with a
browser, then put the value in the file the same way (`umask 077; cat > file`, owner `botons`, mode 0400) and
`systemctl restart botons`.

Check it answers, as the service user:

```sh
ssh root@159.195.35.169 'cd /var/lib/botons && runuser -u botons -- env -i HOME=/var/lib/botons PATH=/usr/bin:/bin CLAUDE_CONFIG_DIR=/var/lib/botons/.botons/cli/claude /usr/local/lib/botons/botons-claude -p "Reply with: ok"'
```

## The PM's connectors

| Connector | Address | Key |
| --- | --- | --- |
| `tuff` | `https://app.magoris.com/mcp` | the PM's Magoris token (`MAGORIS_TOKEN_STB_R_PM`) |
| `fleet` | `http://127.0.0.1:3790/mcp`, the fleet gateway on the same machine | `T3_FLEET_GATEWAY_TOKEN_STB_R_PM`, expires **2027-02-22** (renewal: `services/t3-fleet-gateway/README.md`) |

Keys live in Botons' database (Settings → Connectors on the page). `BOTONS_OAUTH_ALLOW=127.0.0.1` only lets
Botons' own "Test" button reach the gateway's loopback address; the agents' Claude Code connects either way.
The old `t3` connector (`http://127.0.0.1:8768/mcp`, the old forge-only T3 gateway, removed from this repo in #101) was
removed on 2026-11-27 the way Botons' page does it: `DELETE /api/mcp-servers/t3` with a paired device's token and
`Content-Type: application/json`. Botons keeps one policy row for the name, switched off, so a connector added
later as `t3` starts off and cannot reuse old approvals.

How the PM uses the workers is in Magoris, in the STB-R document "How agents work on STB-R", section "Handing
code to a worker": `work_start` (project `stb-r`, a `requestId`), the `jobId` commented on the task, `fleet_status`
right after (a job for a machine that is off waits silently, so the PM says on the task that no coding machine
is online and mentions Ovi), `work_status`/`work_messages`, `work_continue`. A worker writes in Magoris as
Claude through forge's own Claude Code (`tuff-agent` in forge's `~/.claude.json`) and reports on the task,
mentioning the PM.

## Deploy

From a checkout on forge, a commit of `main` as it is on GitHub (default: `main` now):

```sh
services/botons-server/botons-deploy.sh --dry-run
services/botons-server/botons-deploy.sh
```

`--dry-run` shows what runs now beside what would be deployed, and whether `/etc/botons/env` is the repo's,
and changes nothing. The versions (Botons, Claude Code, Node) come from `versions.env` at the deployed commit;
changing one is a pull request on that file, then a deploy. A change to `botons.env`, the units or the wrapper
is a pull request too, then a deploy.

A deploy makes a new release folder: the package from npm (integrity-checked) with its dependencies, and this
folder in `ai-business-os/`. It installs bubblewrap and socat (Claude Code's sandbox) and the user when they are
missing, and Node (checked against nodejs.org's SHA-256) and Claude Code when `versions.env` names other
versions; those two sit beside the releases, shared by them. Then it stops Botons (running turns get up to two
minutes), lets Botons back itself up, installs the units and the wrapper, switches `current`, starts Botons and
waits up to a minute for `/api/health` to answer `ok` from the new release. If it does not, `current` goes back
to the release that ran before and that one starts again. The newest five releases are kept.

Going back: every deploy ends with the line that goes back to the release before it, by hand
(`ln -sfn <release> /srv/botons/current && systemctl restart botons`); the settings come back with it, Node
and Claude Code stay. To bring an older Node or Claude Code back too, deploy an older commit of `main`. A newer
Botons may have migrated the database, so an older one may then refuse it: no deploy fixes that, restore the
backup the deploy let Botons make (below). `services/server-versions.sh` shows whether the server runs the pinned versions.

On a new server the first deploy puts the release in place and stops with `not started; missing:
/etc/botons/claude-oauth-token ... botons.db`: put those there ([SERVER.md](../../magoris/deploy/SERVER.md),
step 8), then deploy again.

Then check, every line `✓` or `•`:

```sh
ssh root@159.195.35.169 'cd /srv/botons/current && runuser -u botons -- env -i HOME=/var/lib/botons $(grep -vE "^#|^$" /etc/botons/env | tr "\n" " ") /srv/botons/node/bin/node scripts/doctor.ts'
```

Logs: `journalctl -u botons`.

## Backup and restore

Each night forge keeps a copy in `~/backups/magoris/<date>/botons/` (see `services/magoris/BACKUP.md`), and the
server keeps Botons' last 14 in `/var/lib/botons/.botons/backups/`. To restore one (the server stopped; nothing
is deleted, the current data moves to `before-restore-<time>/`):

```sh
scp -r ~/backups/magoris/<date>/botons root@159.195.35.169:/root/botons-restore
ssh root@159.195.35.169 'systemctl stop botons && chown -R botons:botons /root/botons-restore && d=/var/lib/botons/restore-$(date -u +%Y%m%dT%H%M%SZ) && mv /root/botons-restore "$d" && cd /srv/botons/current && runuser -u botons -- env HOME=/var/lib/botons /srv/botons/node/bin/node scripts/restore.ts --env-path /etc/botons/env "$d" --yes && systemctl start botons'
```

A backup holds the database and the workspaces, not Claude Code's sessions (`cli/claude`): after a restore each
Boton starts a fresh session, as Botons does when its prompt changes.

## The move (2026-11-24) and the way back

forge's Botons was stopped, `~/.botons` copied to `/var/lib/botons/.botons` without forge's Claude and Codex
sign-in files, Botons started here, and the user units `botons` and `botons-backup.timer` on forge stopped and
disabled. Nothing on forge was renamed or deleted. The steps back are in `~/.config/ovs/botons-move-go-back.txt`
on forge.

## With forge off (#84, checked 2026-11-24)

With the relay also on the server, the server was cut off from forge (tailnet traffic to and from forge dropped
on the server for two minutes, STB-21 to STB-23) and the PM was mentioned on a test task: the PM answers on the task (Magoris, the relay and Botons are all on the server);
a job it hands to a worker stays `queued`, and the PM says on the task that no coding machine is online; when
forge is back the job starts by itself and the worker reports on the task.
