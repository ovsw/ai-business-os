"""Tests of pm-add.py (#153), with the server played by a fake: python3 services/magoris/pm_add_test.py

Each test works on a copy of the files pm-add.py reads and writes, in a folder of its own, and a
secrets file of its own; nothing here reaches the server or forge's secrets.
"""
import http.server
import importlib.util
import json
import os
import threading
import pathlib
import shutil
import subprocess
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
spec = importlib.util.spec_from_file_location("pm_add", HERE / "pm-add.py")
pm = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pm)

AGENT = "01a21bd9-926b-7618-b92f-5629b23de212"
T3 = "11111111-2222-3333-4444-555555555555"
COPIED = [
    "prompts/stb-r-pm",
    "prompts/README.md",
    "services/hook-relay/server/hook-relay.toml",
    "services/t3-fleet-gateway/config.json",
    "services/SECRETS.md",
]


class FakeServer:
    """Answers what the server would, and remembers what it was asked."""

    def __init__(self, existing=False):
        self.calls = []
        self.existing = existing

    def __call__(self, script, data=""):
        self.calls.append((script, data))
        if "agentSeat.js" in script:
            if self.existing:
                return json.dumps({"agent_id": AGENT, "project": "QAZ-R", "existing": True}) + "\n"
            return "Connected\n" + json.dumps({"agent_id": AGENT, "project": "QAZ-R", "token": "tuff_seat_token"}) + "\n"
        if "clients token" in script:
            return 'Created client Cl1ent ("qaz-r-pm", operate access to host forge only). Its token expires …:\nfleet_token_1\nThis is the only time…\n'
        if "clients projects" in script:
            return ""
        if "node --input-type=module" in script:
            want = json.loads(data)
            return json.dumps({"bot": "bot_new", "routine": "rt_new123", "done": [f"bot \"{want['bot']}\" made"]}) + "\n"
        raise AssertionError(f"unexpected call: {script[:80]}")


WORKER = "01a20d18-f04c-7486-bd20-b36781e9642f"


class FakeMagoris:
    """Answers what Magoris's API would for the workers' seat, and remembers what it was asked."""

    def __init__(self):
        self.calls = []
        self.members = []

    def __call__(self, method, path, token, body=None):
        self.calls.append((method, path, token, body))
        if path == "/me":
            assert token == "claude_token"
            return {"actor": {"id": WORKER, "name": "Claude"}}
        assert token == "ovi_token"
        if path == "/projects":
            return {"projects": [{"id": "p-qaz", "key": "QAZ", "name": "QAZ-R"}, {"id": "p-stb", "key": "STB", "name": "STB-R"}]}
        if method == "GET" and path == "/projects/p-qaz/members":
            return {"members": [{"actor_id": a} for a in self.members]}
        if method == "POST" and path == "/projects/p-qaz/members":
            self.members.append(body["actor_id"])
            return {"ok": True}
        raise AssertionError(f"unexpected call: {method} {path}")


class PmAdd(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        for rel in COPIED:
            src, dst = REPO / rel, self.dir / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            (shutil.copytree if src.is_dir() else shutil.copy)(src, dst)
        self.saved = (pm.REPO, pm.SECRETS, pm.there, pm.magoris)
        pm.REPO = self.dir
        pm.SECRETS = self.dir / "secrets.env"
        pm.SECRETS.write_text("MAGORIS_TOKEN_CLAUDE=claude_token\nMAGORIS_TOKEN_OVI=ovi_token\n")
        self.server = FakeServer()
        pm.there = self.server
        self.magoris = FakeMagoris()
        pm.magoris = self.magoris

    def tearDown(self):
        pm.REPO, pm.SECRETS, pm.there, pm.magoris = self.saved
        shutil.rmtree(self.dir)

    def read(self, rel):
        return (self.dir / rel).read_text()

    def test_with_a_repo_every_part_is_made(self):
        pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        text = self.read("prompts/qaz-r-pm/instructions.md")
        self.assertIn('Botons: bot "QAZ-R PM", instructions', text)
        self.assertIn("one project: QAZ-R, the Quiet Azure website.", text)
        self.assertIn("the tuff-qaz-r connector", text)
        self.assertIn("the fleet-qaz-r connector", text)
        self.assertNotIn("STB-R", text)
        routine = self.read("prompts/qaz-r-pm/routines/tuff-wake-up.md")
        self.assertIn('Botons: routine "Tuff wake-up" of bot "QAZ-R PM", instruction', routine)
        self.assertIn("How agents work on QAZ-R", routine)
        self.assertIn("the tuff-qaz-r connector", routine)
        self.assertIn("pm-add.py", self.read("prompts/qaz-r-pm/README.md"))
        self.assertNotIn("moved from Tuff", text)
        self.assertIn("| [qaz-r-pm](qaz-r-pm) | the QAZ-R PM,", self.read("prompts/README.md"))

        secrets = self.read("secrets.env")
        self.assertIn("MAGORIS_TOKEN_QAZ_R_PM=tuff_seat_token\n", secrets)
        self.assertIn("T3_FLEET_GATEWAY_TOKEN_QAZ_R_PM=fleet_token_1\n", secrets)
        self.assertEqual((self.dir / "secrets.env").stat().st_mode & 0o777, 0o600)

        toml = self.read("services/hook-relay/server/hook-relay.toml")
        agents = toml.split("[tuff.agents]")[1].split("[")[0]
        ids = toml.split("[tuff.ids]")[1].split("[")[0]
        self.assertIn('qaz-r-pm = "rt_new123"', agents)
        self.assertIn(f'qaz-r-pm = "{AGENT}"', ids)
        config = json.loads(self.read("services/t3-fleet-gateway/config.json"))
        alias = [p for p in config["projects"] if p["alias"] == "qaz-r"]
        self.assertEqual((alias[0]["t3ProjectId"], alias[0]["host"]), (T3, "forge"))
        # A T3 project with no default model refuses every launch: the alias names one.
        self.assertEqual(alias[0]["modelSelection"], pm.FLEET_MODEL)
        # A worker the fleet starts reads its task with the workers' seat: it is put on the project.
        self.assertEqual(self.magoris.members, [WORKER])
        secrets_map = self.read("services/SECRETS.md")
        self.assertIn("`MAGORIS_TOKEN_QAZ_R_PM`", secrets_map)
        self.assertIn("`T3_FLEET_GATEWAY_TOKEN_QAZ_R_PM`", secrets_map)

        seat = next(s for s, _ in self.server.calls if "agentSeat.js" in s)
        self.assertIn("'QAZ-R PM' --webhook https://hooks.magoris.com/hooks/tuff/qaz-r-pm", seat)
        grant = next(s for s, _ in self.server.calls if "clients projects" in s)
        self.assertIn(f"Cl1ent --project @forge/{T3}", grant)
        want = json.loads(next(d for s, d in self.server.calls if "node --input-type=module" in s))
        self.assertEqual([c["name"] for c in want["connectors"]], ["tuff-qaz-r", "fleet-qaz-r"])
        self.assertEqual([c["token"] for c in want["connectors"]], ["tuff_seat_token", "fleet_token_1"])
        self.assertEqual(want["instructions"], text.partition(pm.MARKER + "\n")[2].strip())
        self.assertEqual(want["template"], "STB-R PM")
        # No token is ever on a command line.
        for script, _ in self.server.calls:
            self.assertNotIn("tuff_seat_token", script)
            self.assertNotIn("fleet_token_1", script)

    def test_without_a_repo_no_fleet(self):
        pm.run("BIZ-A", "Business Admin", None, None, None, dry=False)
        text = self.read("prompts/biz-a-pm/instructions.md")
        self.assertNotIn("fleet-", text)
        self.assertIn(pm.NO_REPO, text)
        self.assertNotIn("STB-R", text)
        self.assertFalse(any("t3-fleet-gateway" in s for s, _ in self.server.calls))
        self.assertEqual(self.magoris.calls, [])
        want = json.loads(next(d for s, d in self.server.calls if "node --input-type=module" in s))
        self.assertEqual([c["name"] for c in want["connectors"]], ["tuff-biz-a"])
        self.assertNotIn("T3_FLEET", self.read("secrets.env"))
        self.assertNotIn("biz-a", self.read("services/t3-fleet-gateway/config.json"))

    def test_a_project_named_otherwise_takes_a_short_code(self):
        with self.assertRaises(pm.Stop):
            pm.run("DelGrossos.com", "DelGrossos", None, None, None, dry=True)
        pm.run("DelGrossos.com", "DelGrossos", None, None, None, dry=False, short="DGC")
        text = self.read("prompts/dgc-pm/instructions.md")
        self.assertIn('Botons: bot "DGC PM", instructions', text)
        self.assertIn("one project: DelGrossos.com, the DelGrossos website.", text)
        self.assertIn('"How agents work on DelGrossos.com"', text)
        seat = next(s for s, _ in self.server.calls if "agentSeat.js" in s)
        self.assertIn("DelGrossos.com 'DGC PM' --webhook https://hooks.magoris.com/hooks/tuff/dgc-pm", seat)
        self.assertIn("MAGORIS_TOKEN_DGC_PM=", self.read("secrets.env"))

    def test_a_second_run_adds_nothing(self):
        pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        before = {rel: self.read(rel) for rel in COPIED[1:] + ["secrets.env", "prompts/qaz-r-pm/instructions.md"]}
        self.assertEqual(before["prompts/README.md"].count("qaz-r-pm]"), 1)
        self.server.existing = True
        said = pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertEqual(before, {rel: self.read(rel) for rel in before})
        self.assertTrue(any("in Magoris already" in s for s in said))
        self.assertTrue(any("(the workers' seat) was on QAZ-R already" in s for s in said))
        self.assertEqual(self.magoris.members, [WORKER])
        self.assertEqual(sum("clients token" in s for s, _ in self.server.calls), 1)

    def test_a_seat_with_no_token_kept_stops(self):
        self.server.existing = True
        with self.assertRaises(pm.Stop) as e:
            pm.run("QAZ-R", "Quiet Azure", None, None, None, dry=False)
        self.assertIn("make a token on its page", str(e.exception))

    def test_no_workers_token_stops_before_botons(self):
        pm.SECRETS.write_text("MAGORIS_TOKEN_OVI=ovi_token\n")
        with self.assertRaises(pm.Stop) as e:
            pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertIn("MAGORIS_TOKEN_CLAUDE", str(e.exception))
        self.assertFalse(any("node --input-type=module" in s for s, _ in self.server.calls))

    def test_an_unreadable_magoris_answer_stops(self):
        def broken(method, path, token, body=None):
            if path == "/me":
                return {}
            raise pm.Stop("on purpose")
        pm.magoris = broken
        with self.assertRaises(pm.Stop) as e:
            pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertIn("whose MAGORIS_TOKEN_CLAUDE", str(e.exception))

    def test_the_dry_run_changes_nothing(self):
        before = {rel: self.read(rel) for rel in COPIED[1:] + ["secrets.env"]}
        said = pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=True)
        self.assertEqual(self.server.calls, [])
        self.assertEqual(self.magoris.calls, [])
        self.assertFalse((self.dir / "prompts/qaz-r-pm").exists())
        self.assertEqual(before, {rel: self.read(rel) for rel in before})
        self.assertTrue(all(s.startswith("would") for s in said))

    def test_a_dry_run_of_a_finished_setup_does_not_stop(self):
        pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        said = pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=True)
        self.assertTrue(any("[tuff.agents] has qaz-r-pm already" in s for s in said))
        self.assertTrue(any("[tuff.ids] has qaz-r-pm already" in s for s in said))

    def test_a_failed_grant_is_granted_on_the_next_run(self):
        real = self.server.__call__

        def failing(script, data=""):
            if "clients projects" in script:
                self.server.calls.append((script, data))
                raise pm.Stop("on the server: grant failed")
            return real(script, data)

        pm.there = failing
        with self.assertRaises(pm.Stop):
            pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertIn("T3_FLEET_GATEWAY_TOKEN_QAZ_R_PM_CLIENT=Cl1ent\n", self.read("secrets.env"))
        pm.there = self.server
        self.server.existing = True
        pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertEqual(sum("clients token" in s for s, _ in self.server.calls), 1)
        self.assertEqual(sum("clients projects" in s for s, _ in self.server.calls), 2)

    def test_an_alias_for_another_project_stops_before_a_fleet_client(self):
        path = self.dir / "services/t3-fleet-gateway/config.json"
        config = json.loads(path.read_text())
        config["projects"].append({"alias": "qaz-r", "host": "forge", "t3ProjectId": "99999999-2222-3333-4444-555555555555"})
        path.write_text(json.dumps(config))
        with self.assertRaises(pm.Stop) as e:
            pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        self.assertIn("fix it by hand", str(e.exception))
        self.assertFalse(any("clients token" in s for s, _ in self.server.calls))

    def test_half_written_prompts_are_finished(self):
        pm.run("QAZ-R", "Quiet Azure", "qaz-r", T3, None, dry=False)
        (self.dir / "prompts/qaz-r-pm/routines/tuff-wake-up.md").unlink()
        instructions = self.read("prompts/qaz-r-pm/instructions.md") + "\nEdited by hand.\n"
        (self.dir / "prompts/qaz-r-pm/instructions.md").write_text(instructions)
        said = pm.write_texts(pm.names("QAZ-R"), "Quiet Azure", "qaz-r", dry=False)
        self.assertIn("routines/tuff-wake-up.md", said)
        self.assertTrue((self.dir / "prompts/qaz-r-pm/routines/tuff-wake-up.md").exists())
        self.assertEqual(self.read("prompts/qaz-r-pm/instructions.md"), instructions)
        self.assertEqual(self.read("prompts/README.md").count("qaz-r-pm]"), 1)

    def test_wrong_input_stops_before_anything(self):
        for args in [("qaz-r", None, None), ("QAZ-R", "qaz-r", None), ("QAZ-R", "Cpc", T3), ("QAZ-R", "qaz-r", "nope")]:
            with self.assertRaises(pm.Stop):
                pm.run(args[0], "Quiet Azure", args[1], args[2], None, dry=False)
        self.assertEqual(self.server.calls, [])

    def test_the_botons_script_parses(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("no node")
        r = subprocess.run([node, "--input-type=module", "--check"], input=pm.BOTONS_JS, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)


class FakeBotons(http.server.BaseHTTPRequestHandler):
    """Botons' API as far as pm-add.py's script uses it: the STB-R PM and its routine are there."""

    state = None

    def log_message(self, *a):
        pass

    def answer(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def handle_any(self, method):
        st = FakeBotons.state
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n)) if n else None
        st["asked"].append((method, self.path, body, self.headers.get("Authorization")))
        p = self.path
        if p.startswith("/api/mcp-servers/") and method == "GET":
            name = p.rsplit("/", 1)[1]
            return self.answer(200, {"name": name}) if name in st["servers"] else self.answer(404, {"error": "no"})
        if p.startswith("/api/mcp-servers/") and method == "PATCH":
            return self.answer(200, {})
        if p == "/api/mcp-servers" and method == "POST":
            st["servers"].append(body["name"])
            return self.answer(201, body)
        if p == "/api/bots" and method == "GET":
            return self.answer(200, st["bots"])
        if p == "/api/bots" and method == "POST":
            bot = {**body, "id": f"bot_{len(st['bots'])}"}
            st["bots"].append(bot)
            return self.answer(201, bot)
        if p.endswith("/routines") and method == "GET":
            bot = p.split("/")[3]
            return self.answer(200, [r for r in st["routines"] if r["botId"] == bot])
        if p.endswith("/routines") and method == "POST":
            r = {**body, "id": f"rt_{len(st['routines'])}", "botId": p.split("/")[3]}
            st["routines"].append(r)
            return self.answer(201, r)
        return self.answer(404, {"error": "no route"})

    def do_GET(self):
        self.handle_any("GET")

    def do_POST(self):
        self.handle_any("POST")

    def do_PATCH(self):
        self.handle_any("PATCH")


class BotonsScript(unittest.TestCase):
    """The script pm-add.py runs on the server, run here against a fake Botons."""

    def setUp(self):
        if not shutil.which("node"):
            self.skipTest("no node")
        stb = {"id": "bot_stb", "name": "STB-R PM", "provider": "claude-cli", "model": "sonnet", "effort": "",
               "access": "workspace", "timezone": "Europe/Bucharest", "groupId": "grp_1"}
        FakeBotons.state = {"asked": [], "servers": ["tuff"], "bots": [stb],
                            "routines": [{"id": "rt_stb", "botId": "bot_stb", "name": "Tuff wake-up", "notify": "failures"}]}
        self.httpd = http.server.HTTPServer(("127.0.0.1", 0), FakeBotons)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.want = {
            "connectors": [{"name": "tuff-qaz-r", "url": pm.MAGORIS_MCP, "token": "t1"},
                           {"name": "fleet-qaz-r", "url": pm.FLEET_MCP, "token": "t2"}],
            "bot": "QAZ-R PM", "title": "Project manager, QAZ-R", "template": "STB-R PM", "routine": "Tuff wake-up",
            "instructions": "You are the project manager for QAZ-R.", "routineInstruction": "Magoris woke you.",
        }

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def run_script(self):
        env = {**os.environ, "BOTONS_URL": f"http://127.0.0.1:{self.httpd.server_port}", "BOTONS_KEY": "device"}
        r = subprocess.run(["node", "--input-type=module", "-e", pm.BOTONS_JS], input=json.dumps(self.want),
                           capture_output=True, text=True, env=env, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout.strip().splitlines()[-1])

    def test_makes_the_connectors_bot_and_routine_from_the_stb_r_pm(self):
        out = self.run_script()
        st = FakeBotons.state
        self.assertEqual(st["servers"], ["tuff", "tuff-qaz-r", "fleet-qaz-r"])
        made = [b for _, p, b, _ in st["asked"] if p == "/api/mcp-servers"]
        self.assertEqual(made[0]["headers"], {"Authorization": "Bearer t1"})
        bot = st["bots"][1]
        self.assertEqual((bot["name"], bot["provider"], bot["model"], bot["groupId"], bot["timezone"]),
                         ("QAZ-R PM", "claude-cli", "sonnet", "grp_1", "Europe/Bucharest"))
        self.assertEqual(bot["connections"], ["lib:tuff-qaz-r", "lib:fleet-qaz-r"])
        self.assertEqual(bot["instructions"], "You are the project manager for QAZ-R.")
        routine = st["routines"][1]
        self.assertEqual((routine["botId"], routine["instruction"], routine["webhook"], routine["notify"], routine["enabled"]),
                         (bot["id"], "Magoris woke you.", False, "failures", True))
        self.assertEqual(out["routine"], routine["id"])
        self.assertTrue(all(a == "Bearer device" for *_, a in st["asked"]))

    def test_a_second_run_makes_no_second_bot(self):
        self.run_script()
        out = self.run_script()
        st = FakeBotons.state
        self.assertEqual(len(st["bots"]), 2)
        self.assertEqual(len(st["routines"]), 2)
        self.assertEqual(out["routine"], "rt_1")
        self.assertIn("connector tuff-qaz-r kept, its key set", out["done"])


if __name__ == "__main__":
    unittest.main()
