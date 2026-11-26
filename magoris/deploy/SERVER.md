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
| Data: Magoris's database, uploads and `/etc/magoris.env`; Botons' agents and workspaces; the fleet gateway's `gateway.db` and `gateway.key` | not in the repo: the nightly backup on forge ([BACKUP.md](../../services/magoris/BACKUP.md)) |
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
| Magoris and the hook relay | a commit of `main` | the deploy scripts take commits of `main` only |
| Botons, Claude Code, Node for Botons and the fleet gateway, the fleet gateway's commit, uv and Python for the relay | see [`versions.env`](../../versions.env) | `versions.env`, read by the deploy scripts |

Debian, NodeSource and Tailscale packages install at their newest version; the rows for them are what ran. To see pinned beside live for our four pieces: `services/server-versions.sh`.

## What you need first

- A Debian 13 server with root login by ssh key from forge.
- forge, with a checkout of this repo, the nightly backup in `~/backups/magoris/<date>/` and `~/.config/ovs/secrets.env`.
- Ovi, for three sign-ins: Tailscale, the `magoris.com` zone at Cloudflare, and a Botons pairing approval in the browser.

The commands below, and in the READMEs they link, use the current address `root@159.195.35.169`. For a server at another address, write its address wherever that one appears, and put it in front of the scripts that default to it: `MAGORIS_HOST=root@<address>` for `magoris-deploy.sh` and `magoris-server-files-check.sh`, `SERVER=root@<address>` for `hook-relay-deploy.sh`, `botons-deploy.sh` and `t3-fleet-gateway-deploy.sh`, and an `Environment=MAGORIS_BACKUP_HOST=root@<address>` line in forge's `services/magoris/magoris-backup.service`.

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
magoris/deploy/magoris-deploy.sh
```

The deploy builds the release, writes the `release.conf` drop-ins, starts both services and checks `/health` ([README](README.md)).

## 8. Botons

The first deploy, from forge, installs Botons, puts the release in place and stops with `not started; missing: /etc/botons/claude-oauth-token ... botons.db`:

```sh
services/botons-server/botons-deploy.sh
```

The server's Claude token, from forge:

```sh
grep '^CLAUDE_CODE_OAUTH_TOKEN_SERVER=' ~/.config/ovs/secrets.env | cut -d= -f2- | tr -d '"\n' | ssh root@159.195.35.169 'umask 077; cat > /etc/botons/claude-oauth-token && chown botons:botons /etc/botons/claude-oauth-token && chmod 400 /etc/botons/claude-oauth-token'
```

The agents and their workspaces come from the backup: the two commands in [Backup and restore](../../services/botons-server/README.md#backup-and-restore). They end by starting Botons. Then deploy once more (`services/botons-server/botons-deploy.sh`): this time it enables `botons` and `botons-backup.timer` and checks that Botons answers.

The paired devices are in the backup, so the hook relay's key still works. A browser at the new address pairs again ([Who can reach it](../../services/botons-server/README.md#who-can-reach-it)).

## 9. Fleet gateway

Its data comes from the backup, before its first start: the enrolled machines, forge's T3 credential and the bots' tokens. So no machine is enrolled again and every bot token keeps working. Use the newest copy: the gateway renews forge's credential about every 25 days. The user and the data folder, then the two files, from forge (`<date>` is the copy's folder):

```sh
ssh root@159.195.35.169 'useradd --system --home-dir /var/lib/t3-fleet-gateway --create-home --shell /usr/sbin/nologin t3-fleet-gateway && install -d -m 700 -o t3-fleet-gateway -g t3-fleet-gateway /var/lib/t3-fleet-gateway/data'
tar -C ~/backups/magoris/<date>/fleet-gateway -cf - gateway.db gateway.key | ssh root@159.195.35.169 'cd /var/lib/t3-fleet-gateway/data && tar --no-same-owner -xf - && chown t3-fleet-gateway:t3-fleet-gateway gateway.db gateway.key && chmod 600 gateway.db gateway.key'
```

Then deploy it ([Deploy](../../services/t3-fleet-gateway/README.md#deploy)): its settings come with the release, and it starts on the restored data. Then its ssh key and forge's host key, from forge:

```sh
services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh
ssh root@159.195.35.169 'runuser -u t3-fleet-gateway -- ssh-keygen -t ed25519 -N "" -C t3-fleet-gateway@magoris -f /var/lib/t3-fleet-gateway/.ssh/id_ed25519'
ssh root@159.195.35.169 'ssh-keyscan -t ed25519 forge.skate-themis.ts.net >> /var/lib/t3-fleet-gateway/.ssh/known_hosts && chown t3-fleet-gateway:t3-fleet-gateway /var/lib/t3-fleet-gateway/.ssh/known_hosts && systemctl restart t3-fleet-gateway'
```

forge does not need the new ssh key (Tailscale SSH lets the server in). Only forge is enrolled today; a MacBook enrolled later would need the new key's public half in its steps ([The MacBook](../../services/t3-fleet-gateway/README.md#the-macbook-86-ovis-steps)).

The bots' tokens stay as they were: the PM's is in Botons' `fleet` connector (restored with Botons in step 8), Claude's goes into the hook relay's secrets in step 11, from forge's `T3_FLEET_GATEWAY_TOKEN_CLAUDE`.

Check: `ssh root@159.195.35.169 t3-fleet-gateway doctor`, every line `OK`, and `ssh root@159.195.35.169 t3-fleet-gateway hosts status`, forge reachable with its credential active.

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
services/hook-relay/hook-relay-deploy.sh
```

It deploys `main` as it is on GitHub. Then the three files, on the server, each written with `umask 077` and its value pasted:

- `/etc/hook-relay/secrets.env`, owner `root`, mode 600. The names are in [On the server](../../services/hook-relay/README.md#on-the-server). From forge's `secrets.env`: `HOOK_RELAY_TUFF_SECRET`, `HOOK_RELAY_TUFF_ROUTINE_KEY`, `HOOK_RELAY_TUFF_TOKEN_CLAUDE`. `HOOK_RELAY_TUFF_ROUTINE_URL=http://127.0.0.1:7777`. `HOOK_RELAY_FLEET_TOKEN_CLAUDE` is forge's `T3_FLEET_GATEWAY_TOKEN_CLAUDE` (the gateway's data came back in step 9, so the token still works; if the token was renewed after the copy you restored was made, the copy does not know it: renew it again with `services/t3-fleet-gateway/fleet-gateway-token-rotate.sh` and use the new value). `HOOK_RELAY_HEALTH_TOKEN` is new: `openssl rand -hex 32`.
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
