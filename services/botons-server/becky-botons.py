#!/usr/bin/env python3
"""Make or update Becky in Botons on the Magoris server, from prompts/becky/ (issue #258). From a checkout on forge:

    services/botons-server/becky-botons.py --dry-run
    services/botons-server/becky-botons.py

It sets, through Botons' API with a paired device's token (HOOK_RELAY_TUFF_ROUTINE_KEY, read on the server):
  - the connectors "becky-files" (http://127.0.0.1:8770/mcp, BECKY_FILES_TOKEN) and "stripe-becky"
    (https://mcp.stripe.com, BECKY_STRIPE_KEY), keys from forge's ~/.config/ovs/secrets.env;
  - the bot "Becky": made with the settings of prompts/becky/README.md, or, when it is there, its
    instructions and connectors set again (brain, model and access are left as they are);
  - her routines "Pachetul lunii" and "Factura Stripe": made, or their instruction and schedule set again.
Run it again after a change of her texts is merged; then services/botons-server/botons-prompts-check.sh.
--dry-run reads Botons and says what would change, and changes nothing.
"""

import json
import pathlib
import re
import shlex
import subprocess
import sys

SERVER = "root@159.195.35.169"
REPO = pathlib.Path(__file__).resolve().parents[2]
SECRETS = pathlib.Path.home() / ".config/ovs/secrets.env"
MARKER = "\n--- paste from here ---\n"

BOT = {"name": "Becky", "title": "Month-end paperwork", "provider": "claude-cli", "model": "opus", "effort": "high",
       "access": "workspace", "timezone": "Europe/Bucharest"}
CONNECTORS = [
    {"name": "becky-files", "url": "http://127.0.0.1:8770/mcp", "var": "BECKY_FILES_TOKEN"},
    {"name": "stripe-becky", "url": "https://mcp.stripe.com", "var": "BECKY_STRIPE_KEY"},
]
ROUTINES = [
    {"name": "Pachetul lunii", "file": "routines/pachetul-lunii.md", "schedule": "0 9 2 * *"},
    {"name": "Factura Stripe", "file": "routines/factura-stripe.md", "schedule": "0 9 8 * *"},
]


def text(rel: str) -> str:
    body = (REPO / "prompts/becky" / rel).read_text()
    head, sep, rest = body.partition(MARKER)
    if not sep:
        sys.exit(f"prompts/becky/{rel} has no line '--- paste from here ---'")
    return rest.strip()


def secret(var: str) -> str:
    for line in SECRETS.read_text().splitlines()[::-1]:
        if line.startswith(var + "="):
            v = line.split("=", 1)[1]
            return v[1:-1] if len(v) > 1 and v[0] == v[-1] and v[0] in "'\"" else v
    return ""


REMOTE = r"""
set -euo pipefail
export BOTONS_KEY=$(sed -n 's/^HOOK_RELAY_TUFF_ROUTINE_KEY=//p' /etc/hook-relay/secrets.env | tail -n1)
export BOTONS_URL=$(sed -n 's/^HOOK_RELAY_TUFF_ROUTINE_URL=//p' /etc/hook-relay/secrets.env | tail -n1)
exec /usr/bin/node --input-type=module -e "$0"
"""

JS = r"""
const want = JSON.parse(await new Promise((ok) => { let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => ok(s)) }))
const base = (process.env.BOTONS_URL || 'http://127.0.0.1:7777').replace(/\/$/, '')
const call = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${process.env.BOTONS_KEY}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  if (r.status === 404 && method === 'GET') return null
  if (!r.ok) throw new Error(`Botons ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 300)}`)
  return r.json()
}
const said = []
const act = async (what, fn) => { said.push((want.dry ? 'would: ' : '') + what); if (!want.dry) await fn() }
for (const c of want.connectors) {
  const body = { transport: 'http', url: c.url, headers: { Authorization: `Bearer ${c.token}` } }
  if (await call('GET', `/api/mcp-servers/${c.name}`)) await act(`connector ${c.name}: its address and key set again`, () => call('PATCH', `/api/mcp-servers/${c.name}`, body))
  else await act(`connector ${c.name}: made (${c.url})`, () => call('POST', '/api/mcp-servers', { name: c.name, ...body }))
}
const connections = want.connectors.map((c) => `lib:${c.name}`)
let bot = (await call('GET', '/api/bots')).find((b) => b.name === want.bot.name)
if (bot) {
  const same = (bot.instructions || '').trim() === want.instructions.trim()
  await act(`bot Becky (${bot.id}): instructions ${same ? 'already the same' : 'set from prompts/becky/instructions.md'}, connectors ${connections.join(', ')}`,
    () => call('PATCH', `/api/bots/${bot.id}`, { instructions: want.instructions, connections }))
} else {
  await act(`bot Becky: made, ${want.bot.provider} ${want.bot.model}, ${want.bot.access} access, connectors ${connections.join(', ')}`, async () => {
    bot = await call('POST', '/api/bots', { ...want.bot, instructions: want.instructions, connections, groupId: null })
  })
}
for (const r of want.routines) {
  const have = bot ? (await call('GET', `/api/bots/${bot.id}/routines`)).find((x) => x.name === r.name) : null
  const body = { instruction: r.instruction, schedule: r.schedule, timezone: want.bot.timezone, enabled: true }
  if (have) await act(`routine "${r.name}" (${have.id}): instruction and schedule ${r.schedule} set again`, () => call('PATCH', `/api/routines/${have.id}`, body))
  else await act(`routine "${r.name}": made, ${r.schedule} (${want.bot.timezone}), in her chat, notifying`, () =>
    call('POST', `/api/bots/${bot.id}/routines`, { name: r.name, ...body, webhook: false, session: 'chat', notify: 'always' }))
}
console.log(JSON.stringify({ bot: bot ? bot.id : null, said }))
"""


def main() -> int:
    dry = "--dry-run" in sys.argv[1:]
    connectors = []
    for c in CONNECTORS:
        token = secret(c["var"])
        if not token and not dry:
            sys.exit(f"no {c['var']} in {SECRETS}: Ovi runs scripts/becky-wizard.sh first")
        connectors.append({"name": c["name"], "url": c["url"], "token": token})
    want = {
        "dry": dry, "bot": BOT, "connectors": connectors, "instructions": text("instructions.md"),
        "routines": [{"name": r["name"], "schedule": r["schedule"], "instruction": text(r["file"])} for r in ROUTINES],
    }
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", SERVER, "bash -c " + shlex.quote(REMOTE.replace('"$0"', shlex.quote(JS)))],
                       input=json.dumps(want), capture_output=True, text=True)
    if r.returncode != 0:
        # The message never holds a key: Botons' errors name paths and fields, not header values.
        print(re.sub(r"(Bearer )\S+", r"\1…", r.stderr.strip() or r.stdout.strip()), file=sys.stderr)
        return 1
    answer = json.loads(r.stdout.strip().splitlines()[-1])
    for line in answer["said"]:
        print(line)
    if not dry:
        print("then: services/botons-server/botons-prompts-check.sh")
    return 0


if __name__ == "__main__":
    sys.exit(main())
