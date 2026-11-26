#!/usr/bin/env bash
# Check that Botons on the Magoris server runs the texts in prompts/, from a checkout on forge:
#
#   services/botons-server/botons-prompts-check.sh
#
# Reads Botons' database on the server (read only, as the botons user) and compares each bot's
# instructions and each routine's instruction with its file under prompts/. A file belongs to
# Botons when its first lines have a line starting with "Botons:" that names the bot or the
# routine; its text is everything below the line "--- paste from here ---". Prints one line per
# text and exits 1 when one differs, a file names something Botons does not have, or Botons holds
# a text with no file. Changes nothing, on the server or here.
set -euo pipefail
SERVER="${SERVER:-root@159.195.35.169}"
here=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
repo=$(git -C "$here" rev-parse --show-toplevel)

live=$(ssh -o BatchMode=yes "$SERVER" 'cd / && runuser -u botons -- /srv/botons/node/bin/node --no-warnings --input-type=module -' <<'NODE'
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync("/var/lib/botons/.botons/botons.db", { readOnly: true });
const bots = db.prepare("select id, name, instructions from bots").all();
const routines = db.prepare("select r.name, r.instruction, b.name as bot from routines r join bots b on b.id = r.bot_id").all();
console.log(JSON.stringify({ bots, routines }));
NODE
)

LIVE="$live" python3 - "$repo/prompts" <<'PY'
import json, os, pathlib, re, sys

live = json.loads(os.environ["LIVE"])
texts = {}  # what Botons holds: key -> text
for b in live["bots"]:
    texts[("bot", b["name"])] = b["instructions"] or ""
for r in live["routines"]:
    texts[("routine", r["name"], r["bot"])] = r["instruction"] or ""

bad = False
seen = set()
marker = "--- paste from here ---"
for path in sorted(pathlib.Path(sys.argv[1]).rglob("*.md")):
    body = path.read_text()
    head, sep, text = body.partition("\n" + marker + "\n")
    m = re.search(r'^Botons: (?:bot "([^"]+)", instructions|routine "([^"]+)" of bot "([^"]+)", instruction)$', head, re.M)
    if not m or not sep:
        continue
    key = ("bot", m.group(1)) if m.group(1) else ("routine", m.group(2), m.group(3))
    name = f'bot "{key[1]}"' if key[0] == "bot" else f'routine "{key[1]}" of "{key[2]}"'
    rel = path.relative_to(pathlib.Path(sys.argv[1]).parent)
    seen.add(key)
    if key not in texts:
        print(f"MISSING  {name}: not in Botons ({rel})")
        bad = True
    elif texts[key].strip() == text.strip():
        print(f"same     {name} ({rel})")
    else:
        print(f"DIFFERS  {name} ({rel})")
        bad = True
for key, text in texts.items():
    if key not in seen and text.strip():
        name = f'bot "{key[1]}"' if key[0] == "bot" else f'routine "{key[1]}" of "{key[2]}"'
        print(f"NO FILE  {name}: Botons holds a text that has no file under prompts/")
        bad = True
sys.exit(1 if bad else 0)
PY
