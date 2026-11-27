# T3 fleet gateway

One MCP address where agents (the STB-R PM first) start and follow T3 Code workers on any enrolled
coding machine. It is [boundsj/t3-fleet-gateway](https://github.com/boundsj/t3-fleet-gateway) (MIT),
run unchanged on the Magoris server. Its callers: the STB-R PM in Botons and Claude's agent in the hook
relay, both on the same server. It replaced the old forge-only T3 gateway, which was removed in #101.

## What runs where

| Where | What |
| --- | --- |
| Server (`magoris`, 159.195.35.169) | systemd service `t3-fleet-gateway`, user `t3-fleet-gateway`, listening on `127.0.0.1:3790` only. |
| Server | `tailscale serve` publishes it to the tailnet only: **`https://magoris.skate-themis.ts.net:8443/mcp`**. No Caddy route, no Funnel, firewall unchanged. Processes on the server can also use `http://127.0.0.1:3790/mcp`. |
| forge | T3 Code as it was. `tailscale serve` adds a tailnet-only HTTPS door to it: `https://forge.skate-themis.ts.net:3774` → `127.0.0.1:3773` (the gateway accepts only `https` for other machines). Undo: `tailscale serve --https=3774 off`. |
| forge | The gateway mints T3 pairing codes there with `ssh -p 2222 ovs@forge.skate-themis.ts.net t3 auth pairing create …`, at enrollment and when it renews its T3 credential (every ~25 days). That is forge's own sshd, not Tailscale SSH (whose "check" rule wants a browser sign-in no script can give): it listens on forge's tailnet address only, port 2222, lets in only `ovs` from `magoris` with a key, and that key may only run `t3-pairing-only.sh` (see "forge's pairing door" below). |

| Path on the server | What |
| --- | --- |
| `/srv/t3-fleet-gateway/current` | → `/srv/t3-fleet-gateway/releases/<time>-<commit>`: the gateway's code at the pinned commit with its dependencies, root-owned, with this folder at that commit in `ai-business-os/` and `release.env` (both commits) |
| `/srv/t3-fleet-gateway/mirror.git` | a mirror of the gateway's repo, where the releases come from |
| `/srv/t3-fleet-gateway/node` | Node, the version in `versions.env` (the gateway refuses Node 22, which the rest of the server uses) |
| `/etc/t3-fleet-gateway/config.json` | settings: a link to `/srv/t3-fleet-gateway/current/ai-business-os/config.json`, so always `config.json` here at the deployed commit (nothing secret in it) |
| `/var/lib/t3-fleet-gateway/data` | `gateway.db` (clients, token hashes, jobs, **forge's T3 credential in plain text**) and `gateway.key`; mode 700/600. Copied every morning to forge by the Magoris backup (`services/magoris/BACKUP.md`), so a new server starts from it ([SERVER.md](../../magoris/deploy/SERVER.md), step 9) |
| `/var/lib/t3-fleet-gateway/backups/<time>` | data copies the deploy makes before each switch, the newest ten kept |
| `/usr/local/bin/t3-fleet-gateway` | operator CLI (`t3-fleet-gateway doctor`, `hosts status`, `clients list`, …), run as root |

Pinned in `versions.env` at the root of this repo (`FLEET_GATEWAY_COMMIT`), with its Node (`NODE_VERSION`).

Files here: `t3-fleet-gateway-deploy.sh` (deploy), `t3-fleet-gateway.service` (the unit),
`t3-fleet-gateway` (the CLI wrapper), `config.json` (the live settings), `fleet-gateway-token-rotate.sh`
(renew a bot token, run on forge), `t3-pairing-only.sh` (SSH forced command for the MacBook).

## Deploy

From a checkout on forge, a commit of `main` as it is on GitHub (default: `main` now):

```sh
services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh --dry-run
services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh
```

`--dry-run` shows what runs now beside what would be deployed, and whether the settings are the repo's, and
changes nothing. Changing the gateway's commit or Node is a pull request on `versions.env`; changing the
settings, the unit or the CLI wrapper is a pull request on this folder; then a deploy. Read the
[changelog](https://github.com/boundsj/t3-fleet-gateway/blob/main/CHANGELOG.md) between the pinned commit and
the new one before changing the pin.

A deploy makes a new release folder (the gateway's code from the mirror, `npm ci --omit=dev
--ignore-scripts`, this folder in `ai-business-os/`) while the service keeps running, and Node (checked against
nodejs.org's SHA-256) when `versions.env` names another version. Then it stops the service, copies the data to
`backups/<time>`, installs the unit and the CLI wrapper, switches `current`, starts the service (which applies
any database migration) and waits up to 30 seconds for it to answer from the new release. If it does not, the
data copy is put back, `current` goes back to the release that ran before and that one starts again. Once it
answers, `t3-fleet-gateway doctor` runs and its result is shown. The newest five releases are kept.

Going back: every deploy ends with the line that goes back to the release before it, by hand
(`ln -sfn <release> /srv/t3-fleet-gateway/current && systemctl restart t3-fleet-gateway`; the settings come
back with it), and the line that also puts back the data copy, for when the newer gateway migrated the
database (what changed since is lost).

The first deploy moves the old layout over, once: the code in `/srv/t3-fleet-gateway/app` becomes the release
`<time>-app`, with the settings file it ran with, and `/etc/t3-fleet-gateway/config.json` becomes the link. The
data is not moved.

The gateway's SSH key (for the pairing command on machines reached over ssh) is the service user's
`/var/lib/t3-fleet-gateway/.ssh/id_ed25519`, without a passphrase (the pairing command runs with
`BatchMode=yes`); its public half is the `t3-fleet-gateway@magoris` key in the MacBook steps below. It
already exists; on a new server, make one as root with
`runuser -u t3-fleet-gateway -- ssh-keygen -t ed25519 -N "" -C t3-fleet-gateway@magoris -f /var/lib/t3-fleet-gateway/.ssh/id_ed25519`.

The first install also needed, once: `tailscale serve --bg --https=8443 http://127.0.0.1:3790` on the
server and `tailscale serve --bg --https=3774 http://127.0.0.1:3773` on forge.

### forge's pairing door

Set up 2026-11-27, after the pairing probe timed out because Tailscale SSH asked for a browser sign-in:

- `~/.local/bin/t3-pairing-only.sh` (this folder's) and, in `~/.ssh/authorized_keys`,
  `command="/home/ovs/.local/bin/t3-pairing-only.sh",from="100.107.76.107",restrict ssh-ed25519 AAAA… t3-fleet-gateway@magoris`.
- `/etc/ssh/sshd_config.d/10-t3-fleet-gateway.conf`: `Port 2222`, `ListenAddress 100.118.199.2` (forge's
  tailnet address), `AllowUsers ovs@100.107.76.107` (magoris), public key only, no forwarding. sshd is
  enabled; the drop-in `/etc/systemd/system/sshd.service.d/tailnet.conf` starts it after Tailscale and
  retries until that address exists.
- ufw: `allow in on tailscale0 to any port 2222 proto tcp`.
- On the server, the service user's known_hosts has `[forge.skate-themis.ts.net]:2222` with forge's ED25519
  host key (`SHA256:PZ27S3uLW9OYCRYddpY06+4H1+/lkOHQihBTdlPAeHE`).

Undo: `sudo systemctl disable --now sshd`, remove the two drop-ins and the ufw rule, and the key line.

Check it any time: `ssh root@159.195.35.169 t3-fleet-gateway doctor` (every line should be `OK`).
Logs: `journalctl -u t3-fleet-gateway`.

## Enroll a machine

A machine needs T3 Code running, Claude Code signed in, Tailscale, an HTTPS address for T3 on the
tailnet, and a way for the gateway to run `t3 auth pairing create` there. Then: add it under `hosts` in
`config.json` here, give projects on it an alias under `projects`, merge that, deploy
(`services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh`), and on the server:

```sh
t3-fleet-gateway hosts enroll <host id>
t3-fleet-gateway doctor
```

`hosts enroll` registers with that T3, runs the pairing command, approves with the host's `access`, and
stores the credential (it prints only the expiry). The gateway renews it by itself before its 30 days run
out. forge's credential holds the T3 scopes `orchestration:read`, `orchestration:operate`,
`settings:write` and `source-control:write` (no terminal or file access through T3's API).

A bot limited to some machines does not get a new one automatically: add it with a new token
(`clients token … --hosts forge,macbook`) or, for project access, `clients projects`.

### The MacBook (#86): Ovi's steps

macOS's Tailscale app cannot be an SSH server, so the gateway reaches the Mac over the Mac's own sshd
with a key that may only mint pairing codes.

1. Make sure T3 Code runs on the Mac and Claude Code is signed in there, and that the Mac stays awake
   while it should take work (the gateway queues jobs while it sleeps, see below).
2. System Settings → General → Sharing → turn on **Remote Login** (only your user).
3. In Terminal on the Mac (no agent can reach the Mac before this; the key below can only mint
   pairing codes), then tell the agent your Mac user name:
   ```sh
   mkdir -p ~/.local/bin ~/.ssh
   curl -fsSL https://raw.githubusercontent.com/ovsw/ai-business-os/main/services/t3-fleet-gateway/t3-pairing-only.sh -o ~/.local/bin/t3-pairing-only.sh
   chmod +x ~/.local/bin/t3-pairing-only.sh
   echo "command=\"$HOME/.local/bin/t3-pairing-only.sh\",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHrjUPqIs17ewig2f9agZzjyMNpel3yD1X1168bKjj55 t3-fleet-gateway@magoris" >> ~/.ssh/authorized_keys
   tailscale serve --bg --https=3774 http://127.0.0.1:3773
   ~/.t3/bin/t3 --version   # if this fails, find t3 with `command -v t3` and set T3_BIN in the script
   ```

The agent's part afterwards: on the server, add the Mac's host key to the service user's known_hosts
(`ssh-keyscan ovidius-macbook-pro.skate-themis.ts.net`), add a host such as

```json
{ "id": "macbook", "label": "Ovi's MacBook", "t3Url": "https://ovidius-macbook-pro.skate-themis.ts.net:3774",
  "mintPairingCode": ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "<mac user>@ovidius-macbook-pro.skate-themis.ts.net", "t3", "auth", "pairing", "create", "--ttl", "5m", "--label", "t3-fleet-gateway", "--json"],
  "mintPairingCodeProbe": ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "<mac user>@ovidius-macbook-pro.skate-themis.ts.net", "t3", "--version"],
  "access": "full-access", "maxConcurrentJobs": 2 }
```

then `hosts enroll macbook`, aliases for the projects it should take, and a token or project change for
the bots that may use it. (The `t3 …` words must match `t3-pairing-only.sh` exactly.)

## Bot tokens

The PM's client is `stb-r-pm` (client id `QBmJo4Ei5IiZvoba`): Operate on forge only, projects `stb-r`
only. Its token is `T3_FLEET_GATEWAY_TOKEN_STB_R_PM` in forge's `~/.config/ovs/secrets.env` and in the PM's
`fleet` connector in Botons on the server. **It expires 2027-02-22 11:43 UTC.**

Renew (on forge, a week or more before expiry; the old token keeps working 7 more days):

```sh
services/t3-fleet-gateway/fleet-gateway-token-rotate.sh QBmJo4Ei5IiZvoba T3_FLEET_GATEWAY_TOKEN_STB_R_PM
```

then put the new value wherever the PM reads it (Botons' connection key). The client id, machines and
project list stay the same. Underneath it is `t3-fleet-gateway clients rotate <client id> --token-id <id> --overlap 7d --ttl 90d`.

Claude's client (for the hook relay on the server, #84) is `claude` (client id `Pfyy3KR4q0I1Pkj0`): Operate on
forge only, projects `stb-r` and `ai-business-os` (the projects Claude's workers had on forge before). Its token is
`HOOK_RELAY_FLEET_TOKEN_CLAUDE` in the server's `/etc/hook-relay/secrets.env` and `T3_FLEET_GATEWAY_TOKEN_CLAUDE` in
forge's `~/.config/ovs/secrets.env`. **It expires 2027-02-22 12:58 UTC.** Renew it on forge with
`services/t3-fleet-gateway/fleet-gateway-token-rotate.sh Pfyy3KR4q0I1Pkj0 T3_FLEET_GATEWAY_TOKEN_CLAUDE`, then put the
new value in the server's secrets file as `HOOK_RELAY_FLEET_TOKEN_CLAUDE` and `systemctl restart hook-relay` there.

A new bot (on the server; the token is printed once, so capture it the way the rotate script does):

```sh
t3-fleet-gateway clients token --name <bot> --access operate --hosts forge --ttl 90d
t3-fleet-gateway clients projects <client id> --project <alias>
```

Inspect and cut off: `t3-fleet-gateway clients list`, `clients tokens <client id>`, `clients revoke <client id>`.

## What the PM uses

Botons' `fleet` connector: `http://127.0.0.1:3790/mcp` (the gateway on the same machine), with the PM's token as
the key (`services/botons-server/README.md`). The tools, with `Authorization: Bearer <token>`:

- `work_start {project: "stb-r", title, task, requestId}`: `requestId` is required; retry a lost call with the
  same id and input, never a new one. Returns a `jobId` (state `queued`); the thread id and link come once it
  launches. The branch is `fleet/<jobId>` from `main`; there is no `base` or `branch` choice.
- `work_continue {jobId, message, requestId}`; a worker's question: `work_respond`.
- `work_status {jobId}` (state, latest reply excerpt, PRs, `hostUnreachableSince`, `lastError`) and
  `work_messages {jobId}` for full replies.
- `work_list`, or `work_feed {cursor}` for every change since the saved `nextCursor`.
- `fleet_status`: machines, whether each answers, projects, queue; `work_cancel`, `work_settle`.

The worker is an ordinary T3 thread on forge, `full-access`, with the T3 project's model (Opus 5.5). It knows
only its brief, so the brief says where to report (a comment on the Magoris task). "idle" means its turn ended,
not that it worked: read the reply. How the PM hands work over is in Magoris, in the STB-R document "How agents
work on STB-R".

## When no machine is online

Tried on 2026-11-24 with a second, throwaway gateway on the server whose only host pointed at an address
where nothing answers:

- `fleet_status` shows the host `"reachable": false`, `"error": {"code": "host_unreachable", "message": "Cannot reach T3 on host …"}`.
- `work_start` is **accepted**: `created: true`, state `queued`. No error.
- `work_status` then shows `state: "queued"`, `hostUnreachableSince: "<time>"`, `lastError: null`, and a
  `stateMeaning` that only says it waits for a free slot. `work_feed` has just the `created` event. No
  webhook fires for it. The job never times out.
- When the machine answered again the job launched by itself (queued → running within seconds) and
  finished. `hostUnreachableSince` stayed set on it afterwards, so it is not proof the machine is still away.

So the PM must say it itself: right after `work_start`, if `fleet_status` shows the job's host not
reachable (or `work_status` shows `hostUnreachableSince` while the job is still `queued`), comment on the
task that no machine is online and the work will start when forge is back, and tell Ovi.

## Trial (2026-11-24)

A token limited to the `fleet-trial` alias (the scratch repo `/work/dev/scratch/t3-fleet-gateway-trial`
on forge, T3 project `t3-fleet-gateway-trial`) started job `spyka0rka2` with `work_start`: queued →
running → idle in 16 seconds. Its reply, read back with `work_status` and `work_messages`: `forge` and
`2.1.331 (Claude Code)`, committed as `6e74fed` on `fleet/spyka0rka2` (checked in the repo on forge).
The same token got `insufficient_scope` for `stb-r`, and the PM token for `fleet-trial`.

## Security notes

- Code read before install: it listens only on loopback (refuses any other address), runs only the
  commands in the config (no shell), stores agent tokens as SHA-256 hashes, and logs no task text or
  secrets. 14 runtime packages, none with install scripts. Discovery and the dashboard are off.
- The data folder holds forge's T3 credential in plain text: whoever reads it can start full-access
  threads on forge until the credential expires or is revoked (`t3 auth session list` /
  `t3 auth session revoke <id>` on forge).
- Over SSH the gateway reaches forge only through its pairing door: its key may mint pairing codes and
  read the t3 version, nothing else. Its other way in is T3's HTTPS endpoint with the stored credential
  above, which can start full-access threads. Tailscale SSH from the server to forge still asks for a browser sign-in
  (the tailnet's "check" rule), so no process there gets a shell on forge unattended.
