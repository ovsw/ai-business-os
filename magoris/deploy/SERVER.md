# Setting up the Magoris server

How to set up a new Magoris server from this repo and the nightly backup. The server today: `magoris`, `root@159.195.35.169`, Debian 13 at netcup. It runs Magoris (`app.magoris.com`), Botons (the PM agents), the T3 fleet gateway and the server's hook relay.

Each service's own README has the details. This page puts the steps in order and fills in what no README has.

## What the server holds

| What | Source in this repo |
| --- | --- |
| Caddy config, `/etc/caddy/Caddyfile` | [`Caddyfile`](Caddyfile) |
| `magoris-app.service`, `magoris-worker.service` | [`magoris-app.service`](magoris-app.service), [`magoris-worker.service`](magoris-worker.service); `magoris-deploy.sh` adds a `release.conf` drop-in to each |
| Magoris code, `/srv/magoris/current` | [`magoris/`](..), put there by [`magoris-deploy.sh`](magoris-deploy.sh) |
| Botons, its units and settings | [`services/botons-server/`](../../services/botons-server) |
| Fleet gateway, its unit and settings | [`services/t3-fleet-gateway/`](../../services/t3-fleet-gateway) |
| Hook relay, its unit and settings | [`services/hook-relay/`](../../services/hook-relay) (the server's files are in `server/`) |

Check that the server still matches the repo, from forge:

```sh
magoris/deploy/magoris-server-files-check.sh
```

It prints `same` or `different` for every unit file of ours, the Caddy config and the settings files, and lists any unit on the server that has no source here. It only reads.

## Versions running on 2026-11-26

| Piece | Version | Where it is set |
| --- | --- | --- |
| Debian | 13.8 (trixie) | the server image |
| PostgreSQL | 17.12 (`postgresql-17` from Debian) | Debian |
| Caddy | 2.6.2 (`caddy` from Debian) | Debian |
| Node for Magoris | 22.23.5 (`nodejs` from NodeSource `node_22.x`) | NodeSource |
| pnpm for Magoris | 9.15.4, through corepack | `packageManager` in `magoris/package.json` |
| Tailscale | 1.104.7 | Tailscale's apt repository |
| Magoris | commit `f44e3fa` | `magoris-deploy.sh server <commit>` |
| Botons | 0.1.1, Node 24.22.3, Claude Code 2.1.331 | `botons-server-install.sh` arguments, `NODE_VERSION` in it |
| Fleet gateway | commit `0b85ac3` (v0.3.1), Node 24.22.3 | `services/t3-fleet-gateway/README.md` |
| Hook relay | commit `7d5e08f`, uv 0.13.4, CPython 3.13.16 | `hook-relay-deploy.sh <commit>`, pins in it |

Debian, NodeSource and Tailscale packages install at their newest version; the ones above are what ran.

## What you need first

- A Debian 13 server with root login by ssh key from forge.
- forge, with a checkout of this repo, the nightly backup in `~/backups/magoris/<date>/` and `~/.config/ovs/secrets.env`.
- Ovi, for three sign-ins: Tailscale, the `magoris.com` zone at Cloudflare, and a Botons pairing approval in the browser.

The commands below, and in the READMEs they link, use the current address `root@159.195.35.169`. For a server at another address, write its address wherever that one appears, and put it in front of the scripts that default to it: `MAGORIS_HOST=root@<address>` for `magoris-deploy.sh` and `magoris-server-files-check.sh`, `SERVER=root@<address>` for `hook-relay-deploy.sh`, and an `Environment=MAGORIS_BACKUP_HOST=root@<address>` line in forge's `services/magoris/magoris-backup.service`.

Every command runs on forge from the repo's folder, unless it starts with `ssh`, or the step says "on the server".

## 1. Accept the server's ssh key

The scripts use `BatchMode=yes`, so forge must know the server's key first. If the address was used by an older server, drop the old key, then connect once and answer `yes`:

```sh
ssh-keygen -R 159.195.35.169
ssh root@159.195.35.169 true
```

## 2. Packages, name and ssh

On the server:

```sh
hostnamectl set-hostname magoris
apt-get update && apt-get -y full-upgrade
apt-get install -y curl git sudo ufw postgresql caddy unattended-upgrades
curl -fsSL https://deb.nodesource.com/setup_22.x -o /root/nodesource_setup.sh
bash /root/nodesource_setup.sh
apt-get install -y nodejs
corepack enable
curl -fsSL https://tailscale.com/install.sh | sh
sed -i -E 's/^#?PasswordAuthentication .*/PasswordAuthentication no/; s/^#?PermitRootLogin .*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
systemctl reload ssh
```

`postgresql` from Debian 13 is version 17, with one cluster, `17/main`, on 127.0.0.1:5432 only. Its settings stay as Debian ships them. The server's clock stays on UTC.

## 3. Firewall

Only ssh, http and https come in. On the server:

```sh
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
```

Botons and the fleet gateway are not opened here: they reach the tailnet through `tailscale serve` (step 10).

## 4. Tailscale

On the server:

```sh
tailscale up --hostname=magoris
```

It prints a sign-in link: Ovi opens it and adds the machine to the tailnet. The name must be `magoris`, so the addresses `magoris.skate-themis.ts.net:4443` and `:8443` stay the same. If the old server is still on the tailnet, remove it in the Tailscale admin page first, or the new one gets another name.

## 5. DNS

In Cloudflare, zone `magoris.com`, four records, all "DNS only" (grey cloud), so Caddy gets its own certificates:

| Type | Name | Content |
| --- | --- | --- |
| A | `app` | the server's IPv4 |
| AAAA | `app` | the server's IPv6 |
| A | `hooks` | the server's IPv4 |
| AAAA | `hooks` | the server's IPv6 |

Today they point at `159.195.35.169` and `2a0a:4cc0:c1:619f:e479:4eff:fea0:e326`.

## 6. Caddy

```sh
scp magoris/deploy/Caddyfile root@159.195.35.169:/etc/caddy/Caddyfile
ssh root@159.195.35.169 'caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy'
```

Caddy gets the certificates for both names once DNS points at the server. Until Magoris and the relay run, both answer 502.

## 7. Magoris

The user and the folders, on the server:

```sh
useradd --system --home-dir /srv/magoris --create-home --shell /bin/bash magoris
install -d -m 700 -o magoris -g magoris /srv/magoris /srv/magoris/data /srv/magoris/data/storage /srv/magoris/data/backups
```

The database, the uploads and `/etc/magoris.env` come from the backup: follow [Restore onto a server](../../services/magoris/BACKUP.md#restore-onto-a-server), both blocks, but leave out its last line (`systemctl start magoris-app magoris-worker`); the deploy below starts the services. `roles.sql` brings the roles: `tracker` (owner of the database `magoris`) and `tracker_app`, `tracker_worker`, `tracker_auth`.

The units, then the first deploy, from the checkout of this repo on forge. Deploy `main`, not the commit in the backup's `manifest.txt`: the code brings an older database forward when it starts (`MIGRATE_ON_START=1` in the unit), and the deploy script refuses a commit from before 2026-11-26, which has no `magoris/` folder.

```sh
cd /work/dev/ovs/ai-business-os
scp magoris/deploy/magoris-app.service magoris/deploy/magoris-worker.service root@159.195.35.169:/etc/systemd/system/
ssh root@159.195.35.169 'systemctl daemon-reload && systemctl enable magoris-app magoris-worker'
magoris/deploy/magoris-deploy.sh server
```

The deploy builds the release, writes the `release.conf` drop-ins, starts both services and checks `/health` ([README](README.md)).

## 8. Botons

Install it as in [Install or update](../../services/botons-server/README.md#install-or-update), the three commands there. On a new server it stops with `not started; missing: /etc/botons/claude-oauth-token ... botons.db`.

The server's Claude token, from forge:

```sh
grep '^CLAUDE_CODE_OAUTH_TOKEN_SERVER=' ~/.config/ovs/secrets.env | cut -d= -f2- | tr -d '"\n' | ssh root@159.195.35.169 'umask 077; cat > /etc/botons/claude-oauth-token && chown botons:botons /etc/botons/claude-oauth-token && chmod 400 /etc/botons/claude-oauth-token'
```

The agents and their workspaces come from the backup: the two commands in [Backup and restore](../../services/botons-server/README.md#backup-and-restore). They end by starting Botons. Then run the install command once more (`ssh root@159.195.35.169 /root/botons-deploy/botons-server-install.sh 0.1.1 2.1.331`): this time it enables `botons` and `botons-backup.timer`.

The paired devices are in the backup, so the hook relay's key still works. A browser at the new address pairs again ([Who can reach it](../../services/botons-server/README.md#who-can-reach-it)).

## 9. Fleet gateway

Install it as in [Install or update](../../services/t3-fleet-gateway/README.md#install-or-update), with the pinned commit. Then its settings and its ssh key, from forge:

```sh
scp services/t3-fleet-gateway/config.json root@159.195.35.169:/etc/t3-fleet-gateway/config.json
ssh root@159.195.35.169 'chown t3-fleet-gateway:t3-fleet-gateway /etc/t3-fleet-gateway/config.json && chmod 600 /etc/t3-fleet-gateway/config.json'
ssh root@159.195.35.169 'runuser -u t3-fleet-gateway -- ssh-keygen -t ed25519 -N "" -C t3-fleet-gateway@magoris -f /var/lib/t3-fleet-gateway/.ssh/id_ed25519'
ssh root@159.195.35.169 'ssh-keyscan -t ed25519 forge.skate-themis.ts.net >> /var/lib/t3-fleet-gateway/.ssh/known_hosts && chown t3-fleet-gateway:t3-fleet-gateway /var/lib/t3-fleet-gateway/.ssh/known_hosts && systemctl restart t3-fleet-gateway'
```

The nightly backup does not hold the gateway's data (`gateway.db`, `gateway.key`), so its machines and bot tokens start empty:

- Enroll forge: [Enroll a machine](../../services/t3-fleet-gateway/README.md#enroll-a-machine). The MacBook needs the new key's public half in its steps there.
- Make the two bot tokens again, `STB-R PM` and `claude`, with the same machines and projects as before: [Bot tokens](../../services/t3-fleet-gateway/README.md#bot-tokens), "A new bot".
- Put the new tokens in forge's `~/.config/ovs/secrets.env` (`T3_FLEET_GATEWAY_TOKEN_STB_R_PM`, `T3_FLEET_GATEWAY_TOKEN_CLAUDE`), the PM's in Botons' `fleet` connector (Settings → Connectors on the Botons page), and Claude's in the hook relay's secrets (next step).

Check: `ssh root@159.195.35.169 t3-fleet-gateway doctor`, every line `OK`.

## 10. Tailscale serve

On the server:

```sh
tailscale serve --bg --https=4443 http://127.0.0.1:7777
tailscale serve --bg --https=8443 http://127.0.0.1:3790
```

The first is Botons, the second the fleet gateway, both tailnet only. Check with `tailscale serve status`.

## 11. Hook relay

The first run installs the code, the user and `/etc/hook-relay`, and stops with `missing in /etc/hook-relay: secrets.env claude-oauth-token tuff-claude-mcp.json`:

```sh
services/hook-relay/hook-relay-deploy.sh <commit>
```

`<commit>` is a commit of this repo; the server ran `7d5e08f` on 2026-11-26. Then the three files, on the server, each written with `umask 077` and its value pasted:

- `/etc/hook-relay/secrets.env`, owner `root`, mode 600. The names are in [On the server](../../services/hook-relay/README.md#on-the-server). From forge's `secrets.env`: `HOOK_RELAY_TUFF_SECRET`, `HOOK_RELAY_TUFF_ROUTINE_KEY`, `HOOK_RELAY_TUFF_TOKEN_CLAUDE`. `HOOK_RELAY_TUFF_ROUTINE_URL=http://127.0.0.1:7777`. `HOOK_RELAY_FLEET_TOKEN_CLAUDE` is the new `claude` token of step 9. `HOOK_RELAY_HEALTH_TOKEN` is new: `openssl rand -hex 32`.
- `/etc/hook-relay/claude-oauth-token`, owner `hook-relay`, mode 400: the same value as `/etc/botons/claude-oauth-token`. On the server: `install -m 400 -o hook-relay -g hook-relay /etc/botons/claude-oauth-token /etc/hook-relay/claude-oauth-token`.
- `/etc/hook-relay/tuff-claude-mcp.json`, owner `hook-relay`, mode 400, with `MAGORIS_TOKEN_CLAUDE` from forge in place of `<token>`:

```json
{"mcpServers": {"tuff-agent": {"type": "http", "url": "https://app.magoris.com/mcp", "headers": {"Authorization": "Bearer <token>"}}}}
```

Then the same deploy command again: it switches to the release and checks `/health`.

## 12. Check

```sh
magoris/deploy/magoris-server-files-check.sh
curl -fsS https://app.magoris.com/health
ssh root@159.195.35.169 'systemctl is-active magoris-app magoris-worker botons botons-backup.timer t3-fleet-gateway hook-relay caddy postgresql tailscaled'
systemctl --user start magoris-backup.service && journalctl --user -u magoris-backup -n 5
```

Every file `same`, `/health` with `"ok":true`, every unit `active`, and the backup run ending without `FAILED`. Then mention the PM on an STB-R task in Magoris: the answer shows the relay, Botons and Claude work together.
