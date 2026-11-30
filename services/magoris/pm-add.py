#!/usr/bin/env python3
"""Make a project manager for one Magoris project, from a checkout on forge:

    services/magoris/pm-add.py CPC-R --site "Cypress Cove" --repo cpc-r --t3-project <T3 project id> --dry-run
    services/magoris/pm-add.py CPC-R --site "Cypress Cove" --repo cpc-r --t3-project <T3 project id>
    services/magoris/pm-add.py BIZ-A --site "Business Admin"            # a project with no repository

<project> is the project's name in Magoris (`CPC-R`); the manager is "<project> PM". A project whose name
is not a code in capitals (`DelGrossos.com`) adds one with --short DGC. It does, in order,
and skips each part that is there already, so it can be run again after a failure:

1. prompts/<project>-pm/: the manager's instructions and wake-up routine, made from the STB-R PM's
   texts with the project's name and site filled in, and a README; a row for it in prompts/README.md.
2. Its seat in Magoris, on that project only, woken through the hook relay: Magoris's own command on
   the server (magoris/server/src/agentSeat.ts). Its token goes into forge's secrets.env as
   MAGORIS_TOKEN_<PROJECT>_PM.
3. With --repo: a fleet gateway client for it, on forge and that T3 project only; the token goes into
   secrets.env as T3_FLEET_GATEWAY_TOKEN_<PROJECT>_PM (its client id beside it, as ..._CLIENT), and the
   alias into the gateway's config.json. And the workers' own seat in Magoris ("Claude", Claude Code on
   forge, MAGORIS_TOKEN_CLAUDE) is put on the project, added by Ovi's token (MAGORIS_TOKEN_OVI): a worker
   reads its task and reports there with it, so without it every job stops at "no task that you can see".
4. In Botons on the server, through its API with the relay's paired-device key: its connectors
   (tuff-<project> for Magoris, fleet-<project> with --repo), the bot "<project> PM" with the STB-R PM's
   brain, model, access, time zone and group, and its routine "Tuff wake-up".
5. The relay's lines for it in services/hook-relay/server/hook-relay.toml ([tuff.agents], [tuff.ids]),
   and its keys in services/SECRETS.md.

The server parts need ssh to the server (SERVER, default root@159.195.35.169) and Magoris, Botons and the
fleet gateway deployed there. --dry-run says what each part would do and changes nothing, here or
there. The repo's changes are then a pull request, and the relay and (with --repo) the gateway are
deployed after its merge: the command ends by printing those steps. Tokens are never printed.
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import urllib.error
import urllib.request
import pathlib
import re
import shlex
import subprocess
import sys

REPO = pathlib.Path(__file__).resolve().parents[2]
SERVER = os.environ.get("SERVER", "root@159.195.35.169")
SECRETS = pathlib.Path(os.environ.get("SECRETS_FILE", str(pathlib.Path.home() / ".config/ovs/secrets.env")))
TEMPLATE = "stb-r-pm"
TEMPLATE_KEY = "STB-R"
TEMPLATE_SITE = "STB-R, the Sete Baid Services website"
ROUTINE = "Tuff wake-up"
MARKER = "--- paste from here ---"
RELAY_HOOK = "https://hooks.magoris.com/hooks/tuff/{name}"
MAGORIS_MCP = "https://app.magoris.com/mcp"
MAGORIS_API = os.environ.get("MAGORIS_API", "https://app.magoris.com/api")
WORKER_VAR = "MAGORIS_TOKEN_CLAUDE"  # the workers' seat in Magoris: Claude Code on forge
OWNER_VAR = "MAGORIS_TOKEN_OVI"  # Ovi's own token, which may add a member to a project
FLEET_MCP = "http://127.0.0.1:3790/mcp"
NO_REPO = "This project has no code repository and you have no fleet connector: no work goes to coding workers."


class Stop(Exception):
    """A part could not be done; nothing after it is tried."""


def names(project: str, short: str | None = None) -> dict:
    """What everything is called: `project` as Magoris names it, `short` (default: the same) in capitals for the rest."""
    project = project.strip()
    short = short or project
    if not project or "\n" in project:
        raise Stop("the project is its name in Magoris")
    if not re.fullmatch(r"[A-Z][A-Z0-9]*(-[A-Z0-9]+)*", short):
        raise Stop(f"{short!r} cannot name files and connectors: add --short with a code in capitals, like CPC-R")
    slug = short.lower()
    env = short.replace("-", "_") + "_PM"
    return {
        "project": project,
        "short": short,
        "slug": slug,
        "bot": f"{short} PM",
        "relay": f"{slug}-pm",
        "folder": f"{slug}-pm",
        "tuff": f"tuff-{slug}",
        "fleet": f"fleet-{slug}",
        "magoris_var": f"MAGORIS_TOKEN_{env}",
        "fleet_var": f"T3_FLEET_GATEWAY_TOKEN_{env}",
    }


# ---------------------------------------------------------------- the texts


def make_text(stb: str, n: dict, site: str, repo: bool) -> str:
    """One STB-R PM text made the new manager's: its project, its site, its connectors."""
    head, sep, body = stb.partition("\n" + MARKER + "\n")
    if not sep:
        raise Stop(f'the STB-R PM text has no line "{MARKER}"')
    if TEMPLATE_SITE in body:
        body = body.replace(TEMPLATE_SITE, f"{n['project']}, the {site} website")
    if repo:
        body = body.replace("the fleet connector", f"the {n['fleet']} connector")
    else:
        body = re.sub(r"[^.:]*\bfleet connector\b[^.]*\.", " " + NO_REPO, body, count=1)
        if "fleet" in body.replace(NO_REPO, ""):
            raise Stop("the STB-R PM text names the fleet in a way this command does not know how to drop")
        body = re.sub(r"  +", " ", body).replace(" \n", "\n")
    body = body.replace("the tuff connector", f"the {n['tuff']} connector")
    body = re.sub(r"; it moved from Tuff to Magoris on [0-9-]+", "", body)  # the STB-R PM's history, not the new one's
    text = (head + sep + body).replace(f"{TEMPLATE_KEY} PM", n["bot"]).replace(TEMPLATE_KEY, n["project"])
    for left in (TEMPLATE_KEY, "Sete Baid"):
        if left in text:
            raise Stop(f"the made text still names {left}: the STB-R PM texts changed shape; update pm-add.py")
    return text


def readme(n: dict, site: str, repo: str | None) -> str:
    today = datetime.date.today().isoformat()
    connectors = f"`{n['tuff']}` (Magoris)" + (f", `{n['fleet']}`" if repo else "")
    fleet = (
        f"\nIts coding goes to T3 Code workers through the fleet gateway, project alias `{repo}`.\n"
        if repo
        else "\nThe project has no repository: the manager has no fleet connector and hands no coding out.\n"
    )
    return f"""# The {n['bot']}'s prompts

The texts that make the {n['bot']}, the project manager agent for {n['project']} ({site}) in Botons on the
Magoris server (`services/botons-server`). This folder is the source of truth for them. They were made
on {today} by `services/magoris/pm-add.py` from the STB-R PM's texts ([`../stb-r-pm`](../stb-r-pm)).
{fleet}
| File | Goes into |
|---|---|
| [instructions.md](instructions.md) | the bot "{n['bot']}", its Instructions |
| [routines/tuff-wake-up.md](routines/tuff-wake-up.md) | the routine "{ROUTINE}" of that bot, its instruction |

The rest of how the manager works is the document "How agents work on {n['project']}" in the
{n['project']} project in Magoris, which both texts tell it to read on every wake-up.

A change reaches Botons the way the STB-R PM's does ([`../stb-r-pm/README.md`](../stb-r-pm/README.md)),
and `services/botons-server/botons-prompts-check.sh` confirms it.

## Settings (set by pm-add.py in Botons)

| | {n['bot']} | Routine "{ROUTINE}" |
|---|---|---|
| Brain, model, access, time zone, group | the STB-R PM's when it was made | the bot's |
| Connectors | {connectors} | |
| Trigger | | the hook relay (`{n['relay']}` in `[tuff.agents]`) when Magoris gives the manager a task or mentions it |
| Session | | the bot's chat |
"""


def write_texts(n: dict, site: str, repo: str | None, dry: bool) -> str:
    """Writes each of the manager's files and its prompts/README.md row that is missing; keeps the rest."""
    folder = REPO / "prompts" / n["folder"]
    src = REPO / "prompts" / TEMPLATE
    makers = {
        "instructions.md": lambda: make_text((src / "instructions.md").read_text(), n, site, bool(repo)),
        "routines/tuff-wake-up.md": lambda: make_text((src / "routines/tuff-wake-up.md").read_text(), n, site, bool(repo)),
        "README.md": lambda: readme(n, site, repo),
    }
    files = {rel: make() for rel, make in makers.items() if not (folder / rel).exists()}
    index = REPO / "prompts/README.md"
    rows = index.read_text().splitlines(keepends=True)
    listed = any(x.startswith(f"| [{n['folder']}](") for x in rows)
    last = max((i for i, x in enumerate(rows) if x.startswith("| [")), default=None)
    if not listed and last is None:
        raise Stop("prompts/README.md has no table of folders to add the manager to")
    if not files and listed:
        return f"prompts/{n['folder']} is there already; left as it is"
    todo = ([f"prompts/{n['folder']}/ ({', '.join(files)})"] if files else []) + ([] if listed else ["its row in prompts/README.md"])
    if dry:
        return f"would write {' and '.join(todo)}"
    for rel, text in files.items():
        (folder / rel).parent.mkdir(parents=True, exist_ok=True)
        (folder / rel).write_text(text)
    if not listed:
        rows.insert(last + 1, f"| [{n['folder']}]({n['folder']}) | the {n['bot']}, project manager for {n['project']} | Botons on the Magoris server |\n")
        index.write_text("".join(rows))
    return f"wrote {' and '.join(todo)}"


def text_of(n: dict, rel: str) -> str:
    return (REPO / "prompts" / n["folder"] / rel).read_text().partition("\n" + MARKER + "\n")[2].strip()


# ---------------------------------------------------------------- forge's secrets


def secret(var: str) -> str | None:
    if not SECRETS.exists():
        return None
    for line in SECRETS.read_text().splitlines():
        if line.startswith(var + "="):
            return line[len(var) + 1 :] or None
    return None


def keep_secret(var: str, value: str) -> None:
    """Writes VAR=value over any VAR line of forge's secrets file, the way fleet-gateway-token-rotate.sh does."""
    old = SECRETS.read_text().splitlines() if SECRETS.exists() else []
    lines = [x for x in old if not x.startswith(var + "=")] + [f"{var}={value}"]
    tmp = SECRETS.with_name(f"{SECRETS.name}.tmp.{os.getpid()}")
    old_umask = os.umask(0o077)
    try:
        SECRETS.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text("\n".join(lines) + "\n")
        os.chmod(tmp, 0o600)
        tmp.replace(SECRETS)
    finally:
        os.umask(old_umask)


# ---------------------------------------------------------------- the server


def there(script: str, data: str = "") -> str:
    """Runs a bash script on the server with data on its stdin; its stdout. Errors stop the command."""
    r = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", SERVER, "bash -c " + shlex.quote(script)],
        input=data,
        capture_output=True,
        text=True,
    )
    if r.returncode != 0:
        raise Stop(f"on the server: {r.stderr.strip() or r.stdout.strip() or 'exit ' + str(r.returncode)}")
    return r.stdout


SEAT = r"""
set -euo pipefail
k=$(sed -n 's/^HOOK_RELAY_TUFF_SECRET=//p' /etc/hook-relay/secrets.env | tail -n1)
[ -n "$k" ] || { echo "no HOOK_RELAY_TUFF_SECRET in /etc/hook-relay/secrets.env" >&2; exit 1; }
cd /srv/magoris/current
set -a; . /etc/magoris.env; set +a
AGENT_WEBHOOK_AUTHORIZATION="Bearer $k" exec runuser -u magoris -- /usr/bin/node --conditions=compiled server/dist/agentSeat.js "$@"
"""


def seat(n: dict, dry: bool) -> tuple[str, str | None]:
    """The agent's seat in Magoris: (what was done, its agent id)."""
    have = secret(n["magoris_var"])
    url = RELAY_HOOK.format(name=n["relay"])
    if dry:
        return (f"would seat \"{n['bot']}\" on {n['project']} in Magoris, woken at {url}"
                + (f"; {n['magoris_var']} is in secrets.env already" if have else f", and keep its token as {n['magoris_var']}")), None
    args = " ".join(shlex.quote(a) for a in [n["project"], n["bot"], "--webhook", url])
    out = there(SEAT.replace('"$@"', args)).strip().splitlines()
    answer = json.loads(out[-1]) if out else {}
    agent = answer.get("agent_id")
    if not agent:
        raise Stop("Magoris's agentSeat gave no agent id")
    if answer.get("existing"):
        if not have:
            raise Stop(f"\"{n['bot']}\" is in Magoris already (agent {agent}) but {n['magoris_var']} is not in "
                       f"{SECRETS}: make a token on its page in Magoris, put it there, and run this again")
        return f"\"{n['bot']}\" was in Magoris already (agent {agent})", agent
    keep_secret(n["magoris_var"], answer["token"])
    return f"seated \"{n['bot']}\" in Magoris (agent {agent}), its token kept as {n['magoris_var']}", agent


def magoris(method: str, path: str, token: str, body: dict | None = None) -> dict:
    """One call to Magoris's API; its JSON answer. A refusal stops the command."""
    req = urllib.request.Request(
        MAGORIS_API + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        raise Stop(f"Magoris answered {e.code} to {method} {path}") from None
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise Stop(f"Magoris could not be read for {method} {path}: {e}") from None


def workers(n: dict, dry: bool) -> str:
    """The workers' seat on the project, so a worker the fleet starts can read its task and report on it."""
    if dry:
        return f'would put the workers\' seat in Magoris ({WORKER_VAR}) on {n["project"]}'
    worker, owner = secret(WORKER_VAR), secret(OWNER_VAR)
    if not worker or not owner:
        raise Stop(f"{WORKER_VAR} and {OWNER_VAR} must both be in {SECRETS} to put the workers' seat on the project")
    me = magoris("GET", "/me", worker).get("actor") or {}
    if not me.get("id"):
        raise Stop("Magoris did not say whose MAGORIS_TOKEN_CLAUDE is")
    projects = magoris("GET", "/projects", owner)
    projects = projects.get("projects") if isinstance(projects, dict) else projects
    if not isinstance(projects, list) or not all(isinstance(p, dict) for p in projects):
        raise Stop("Magoris gave no list of projects")
    want = n["project"].casefold()
    found = [p for p in projects if want in (str(p.get("key", "")).casefold(), str(p.get("name", "")).casefold())]
    if len(found) != 1:
        raise Stop(f"no single Magoris project named {n['project']}")
    project = found[0]["id"]
    members = magoris("GET", f"/projects/{project}/members", owner).get("members")
    if not isinstance(members, list):
        raise Stop(f"Magoris gave no members for {n['project']}")
    if any(m.get("actor_id") == me["id"] for m in members):
        return f'"{me["name"]}" (the workers\' seat) was on {n["project"]} already'
    magoris("POST", f"/projects/{project}/members", owner, {"actor_id": me["id"]})
    return f'put "{me["name"]}" (the workers\' seat) on {n["project"]}'


def grant(client: str, t3_project: str) -> None:
    there(f"t3-fleet-gateway clients projects {shlex.quote(client)} --project {shlex.quote('@forge/' + t3_project)} >/dev/null")


def fleet_token(n: dict, t3_project: str, dry: bool) -> str:
    """The manager's fleet gateway client. Its id is kept beside its token, as <fleet_var>_CLIENT, so a run
    after a failed project grant grants it again instead of making another client."""
    client_var = n["fleet_var"] + "_CLIENT"
    if secret(n["fleet_var"]):
        client = secret(client_var)
        if not client:
            return f"{n['fleet_var']} is in secrets.env already; no new fleet client"
        if dry:
            return f"{n['fleet_var']} is in secrets.env already; would grant its client {client} T3 project {t3_project} again"
        grant(client, t3_project)
        return f"{n['fleet_var']} is in secrets.env already; its client {client} has T3 project {t3_project}"
    if dry:
        return f"would make the fleet gateway client {n['relay']} (forge and the MacBook, T3 project {t3_project} on forge) and keep its token as {n['fleet_var']}"
    out = there(
        f"t3-fleet-gateway clients token --name {shlex.quote(n['relay'])} --access operate --hosts forge,macbook --ttl 90d"
    ).splitlines()
    m = re.match(r"Created client (\S+) ", out[0] if out else "")
    token = out[1].strip() if len(out) > 1 else ""
    if not m or not re.fullmatch(r"[A-Za-z0-9_-]+", token):
        raise Stop("unexpected answer from the fleet gateway; check: t3-fleet-gateway clients list")
    client = m.group(1)
    if not re.fullmatch(r"[A-Za-z0-9_-]+", client):
        raise Stop("unexpected client id from the fleet gateway; check: t3-fleet-gateway clients list")
    keep_secret(client_var, client)
    keep_secret(n["fleet_var"], token)
    grant(client, t3_project)
    return f"made fleet client {client} for T3 project {t3_project}, its token kept as {n['fleet_var']} (expires in 90 days)"


BOTONS = r"""
set -euo pipefail
export BOTONS_KEY=$(sed -n 's/^HOOK_RELAY_TUFF_ROUTINE_KEY=//p' /etc/hook-relay/secrets.env | tail -n1)
export BOTONS_URL=$(sed -n 's/^HOOK_RELAY_TUFF_ROUTINE_URL=//p' /etc/hook-relay/secrets.env | tail -n1)
exec /usr/bin/node --input-type=module -e "$0"
"""

BOTONS_JS = r"""
const want = JSON.parse(await new Promise((ok) => { let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => ok(s)) }))
const base = (process.env.BOTONS_URL || 'http://127.0.0.1:7777').replace(/\/$/, '')
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${process.env.BOTONS_KEY}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (r.status === 404 && method === 'GET') return null
  if (!r.ok) throw new Error(`Botons ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 300)}`)
  return r.json()
}
const done = []
for (const c of want.connectors) {
  const body = { transport: 'http', url: c.url, headers: { Authorization: `Bearer ${c.token}` } }
  if (await call('GET', `/api/mcp-servers/${c.name}`)) { await call('PATCH', `/api/mcp-servers/${c.name}`, body); done.push(`connector ${c.name} kept, its key set`) }
  else { await call('POST', '/api/mcp-servers', { name: c.name, ...body }); done.push(`connector ${c.name} made`) }
}
const bots = await call('GET', '/api/bots')
let bot = bots.find((b) => b.name === want.bot)
if (bot) done.push(`bot "${want.bot}" was there already; its texts left as they are`)
else {
  const t = bots.find((b) => b.name === want.template)
  if (!t) throw new Error(`no bot "${want.template}" to take the settings from`)
  bot = await call('POST', '/api/bots', { name: want.bot, title: want.title, instructions: want.instructions, provider: t.provider, model: t.model, effort: t.effort, access: t.access, timezone: t.timezone, groupId: t.groupId ?? null, connections: want.connectors.map((c) => `lib:${c.name}`) })
  done.push(`bot "${want.bot}" made (${bot.id}), with ${t.name}'s brain ${t.provider} ${t.model}`)
}
const routines = await call('GET', `/api/bots/${bot.id}/routines`)
let routine = routines.find((r) => r.name === want.routine)
if (routine) done.push(`routine "${want.routine}" was there already (${routine.id})`)
else {
  const t = bots.find((b) => b.name === want.template)
  const tr = t ? (await call('GET', `/api/bots/${t.id}/routines`)).find((r) => r.name === want.routine) : null
  routine = await call('POST', `/api/bots/${bot.id}/routines`, { name: want.routine, instruction: want.routineInstruction, schedule: null, webhook: false, enabled: true, session: 'chat', notify: tr?.notify ?? 'auto', timezone: bot.timezone })
  done.push(`routine "${want.routine}" made (${routine.id})`)
}
console.log(JSON.stringify({ bot: bot.id, routine: routine.id, done }))
"""


def botons(n: dict, repo: bool, dry: bool) -> tuple[list[str], str | None]:
    """The connectors, the bot and its routine in Botons: (what was done, the routine's id)."""
    connectors = [{"name": n["tuff"], "url": MAGORIS_MCP, "var": n["magoris_var"]}]
    if repo:
        connectors.append({"name": n["fleet"], "url": FLEET_MCP, "var": n["fleet_var"]})
    if dry:
        return [f"would make in Botons: connectors {', '.join(c['name'] for c in connectors)}, the bot \"{n['bot']}\" "
                f"with the STB-R PM's settings, and its routine \"{ROUTINE}\""], None
    for c in connectors:
        c["token"] = secret(c.pop("var"))
        if not c["token"]:
            raise Stop(f"no token for the connector {c['name']} in {SECRETS}")
    want = {
        "connectors": connectors,
        "bot": n["bot"],
        "title": f"Project manager, {n['project']}",
        "template": f"{TEMPLATE_KEY} PM",
        "routine": ROUTINE,
        "instructions": text_of(n, "instructions.md"),
        "routineInstruction": text_of(n, "routines/tuff-wake-up.md"),
    }
    out = there(BOTONS.replace('"$0"', shlex.quote(BOTONS_JS)), json.dumps(want))
    answer = json.loads(out.strip().splitlines()[-1])
    return answer["done"], answer["routine"]


# ---------------------------------------------------------------- the repo's settings


def toml_line(path: pathlib.Path, table: str, key: str, value: str | None, dry: bool) -> str:
    """Adds key = "value" to [table]. value is None in a dry run that cannot know it yet: then only
    whether the key is there is checked."""
    rel = path.relative_to(REPO)
    lines = path.read_text().splitlines(keepends=True)
    try:
        start = next(i for i, x in enumerate(lines) if x.strip() == f"[{table}]")
    except StopIteration:
        raise Stop(f"{rel} has no [{table}] table") from None
    end = next((i for i in range(start + 1, len(lines)) if lines[i].lstrip().startswith("[")), len(lines))
    for i in range(start + 1, end):
        if re.match(rf"\s*{re.escape(key)}\s*=", lines[i]):
            if value is None or f'"{value}"' in lines[i]:
                return f"{rel} [{table}] has {key} already"
            raise Stop(f"{rel} [{table}] has another {key}: {lines[i].strip()}; fix it by hand")
    if dry:
        return f"would add {key} = \"{value or 'its id'}\" to [{table}] in {rel}"
    if value is None:
        raise Stop(f"no value for {key} in [{table}]")
    at = end
    while at > start + 1 and not lines[at - 1].strip():
        at -= 1
    lines.insert(at, f'{key} = "{value}"\n')
    path.write_text("".join(lines))
    return f"added {key} to [{table}] in {rel}"


FLEET_MODEL = {"instanceId": "claudeAgent", "model": "claude-opus-5-5"}


def gateway_alias(alias: str, t3_project: str, description: str, dry: bool) -> str:
    path = REPO / "services/t3-fleet-gateway/config.json"
    config = json.loads(path.read_text())
    have = next((p for p in config["projects"] if p.get("alias") == alias), None)
    if have:
        if (have.get("host"), have.get("t3ProjectId")) != ("forge", t3_project):
            raise Stop(f"the fleet gateway's alias {alias} is T3 project {have.get('t3ProjectId')} on "
                       f"{have.get('host')}, not {t3_project} on forge; fix it by hand")
        return f"the fleet gateway has the alias {alias} already"
    if dry:
        return f"would add the alias {alias} (T3 project {t3_project} on forge) to services/t3-fleet-gateway/config.json"
    config["projects"].append({
        "alias": alias, "description": description, "host": "forge", "t3ProjectId": t3_project,
        "baseRef": "main", "branchPrefix": "fleet/", "runtimeMode": "full-access",
        # Named here, not left to the T3 project: a project with no default model makes T3 refuse
        # every launch (the gateway's doctor said so for CPC-R's first run).
        "modelSelection": dict(FLEET_MODEL),
    })
    path.write_text(json.dumps(config, indent=2) + "\n")
    return f"added the alias {alias} to services/t3-fleet-gateway/config.json"


def secrets_map(n: dict, repo: bool, dry: bool) -> str:
    path = REPO / "services/SECRETS.md"
    text = path.read_text()
    if f"`{n['magoris_var']}`" in text:
        return f"services/SECRETS.md names {n['magoris_var']} already"
    fleet = f" and `{n['fleet_var']}`" if repo else ""
    places = (f"| The {n['bot']}'s Magoris token{' and fleet gateway token' if repo else ''} | forge `secrets.env`: "
              f"`{n['magoris_var']}`{fleet}. Also in Botons' database on the server, as the manager's "
              f"`{n['tuff']}`{' and `' + n['fleet'] + '`' if repo else ''} connector{'s' if repo else ''}. |\n")
    keys = (f"| `{n['magoris_var']}`{', `' + n['fleet_var'] + '`' if repo else ''} | The {n['bot']} "
            f"(`prompts/{n['folder']}`), made by `services/magoris/pm-add.py`: spares of its Botons connectors. |\n")
    before = [("| Magoris's webhook secret for the relay |", places), ("| `TELEGRAM_GATEWAY_TOKEN` |", keys)]
    for anchor, row in before:
        if anchor not in text:
            raise Stop(f"services/SECRETS.md has no row starting {anchor!r} to put the new keys before")
    if dry:
        return f"would add {n['magoris_var']}{fleet.replace('`', '')} to services/SECRETS.md"
    for anchor, row in before:
        text = text.replace(anchor, row + anchor, 1)
    path.write_text(text)
    return f"added {n['magoris_var']}{fleet.replace('`', '')} to services/SECRETS.md"


# ---------------------------------------------------------------- the whole


def run(project: str, site: str, repo: str | None, t3_project: str | None, repo_desc: str | None, dry: bool,
        short: str | None = None) -> list[str]:
    n = names(project, short)
    if bool(repo) != bool(t3_project):
        raise Stop("--repo and --t3-project go together")
    if repo and not re.fullmatch(r"[a-z0-9][a-z0-9-]*", repo):
        raise Stop("--repo is the fleet gateway's alias: lower-case letters, digits and dashes")
    if t3_project and not re.fullmatch(r"[0-9a-f-]{36}", t3_project):
        raise Stop("--t3-project is the T3 project's id, a uuid")
    said: list[str] = []
    said.append(write_texts(n, site, repo, dry))
    done, agent = seat(n, dry)
    said.append(done)
    if repo:
        # The alias first: one that names another project stops the command before a fleet client is made.
        alias = gateway_alias(repo, t3_project, repo_desc or f"{n['project']} ({site})", dry)
        said.append(fleet_token(n, t3_project, dry))
        said.append(alias)
        said.append(workers(n, dry))
    done_botons, routine = botons(n, bool(repo), dry)
    said += done_botons
    toml = REPO / "services/hook-relay/server/hook-relay.toml"
    said.append(toml_line(toml, "tuff.agents", n["relay"], routine, dry))
    said.append(toml_line(toml, "tuff.ids", n["relay"], agent, dry))
    said.append(secrets_map(n, bool(repo), dry))
    return said


def main() -> int:
    p = argparse.ArgumentParser(description="Make a project manager for one Magoris project (see the top of this file).")
    p.add_argument("project", help="the project's name (or key) in Magoris, like CPC-R")
    p.add_argument("--short", help="a code in capitals for the manager's names (CPC-R PM, prompts/cpc-r-pm); default: the project")
    p.add_argument("--site", required=True, help='what the project is, as in "<project>, the <site> website"')
    p.add_argument("--repo", help="the fleet gateway's alias for the project's repository; none: no fleet connector")
    p.add_argument("--t3-project", help="with --repo: the id of the repository's project in T3 Code on forge")
    p.add_argument("--repo-desc", help="with --repo: the alias's description in the gateway's config")
    p.add_argument("--dry-run", action="store_true", help="say what each part would do; change nothing")
    a = p.parse_args()
    try:
        said = run(a.project, a.site, a.repo, a.t3_project, a.repo_desc, a.dry_run, a.short)
    except Stop as e:
        print(f"stopped: {e}", file=sys.stderr)
        return 1
    for line in said:
        print(f"  {line}")
    if not a.dry_run:
        n = names(a.project, a.short)
        print(f"""
Next:
  1. A pull request with prompts/{n['folder']}, prompts/README.md, services/hook-relay/server/hook-relay.toml and services/SECRETS.md{' and services/t3-fleet-gateway/config.json' if a.repo else ''}; Ovi approves it.
  2. After the merge: services/hook-relay/hook-relay-deploy.sh{chr(10) + '     and services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh' if a.repo else ''}
  3. services/botons-server/botons-prompts-check.sh: every line "same".
  4. Mention "{n['bot']}" on a task in {n['project']}: it answers there.""")
    return 0


if __name__ == "__main__":
    sys.exit(main())
