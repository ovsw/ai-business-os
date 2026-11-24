"""Checks for tuff_to_magoris.py: the body rewriting, who writes what, and a write whose answer is lost.
No network beyond a made-up server on a local port, no keys.

Run: python3 -I tuff_to_magoris_check.py   (prints one line per check, exits 0 when all pass)
"""

import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tuff_to_magoris as t

results = []
OVI, CLAUDE, PM = "11111111-1111-7111-8111-111111111111", "22222222-2222-7222-8222-222222222222", "33333333-3333-7333-8333-333333333333"
T_OVI, T_CLAUDE, T_PM = "a1111111-1111-7111-8111-111111111111", "a2222222-2222-7222-8222-222222222222", "a3333333-3333-7333-8333-333333333333"
MEMBERS = {"Ovi Savescu": OVI, "Claude": CLAUDE, "STB-R PM": PM}


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("ok   " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


def doc(*nodes):
    return {"type": "doc", "content": [{"type": "paragraph", "content": list(nodes)}]}


def text(s, *marks):
    return {"type": "text", "text": s, **({"marks": [{"type": m} for m in marks]} if marks else {})}


def mover() -> t.Mover:
    """A Mover with its people set by hand, for the parts that need no server."""
    m = object.__new__(t.Mover)
    m.dry, m.notes, m.dry_ids = True, [], 0
    m.items = {
        "tp-stb": {"id": "mp-stb", "kind": "project", "slug": "stb-r", "key": "STB"},
        "tt-4": {"id": "mt-4", "kind": "task", "project": "mp-stb", "key": "STB", "number": 4},
        "tf-img": {"id": "mf-img", "kind": "file"},
    }
    m.map = {"items": m.items}
    m.workspace_slug = "ovs"
    m.people = dict(MEMBERS)
    m.tuff_people = {T_OVI: "Ovi Savescu", T_CLAUDE: "Claude", T_PM: "STB-R PM"}
    m.actor = {T_OVI: OVI, T_CLAUDE: CLAUDE, T_PM: PM}
    m.agents = {CLAUDE: "Claude", PM: "STB-R PM"}
    m.snap = {"projects": [{"project": {"id": "tp-stb", "slug": "stb"}, "tasks": [{"task": {"id": "tt-4", "number": 4}}],
                            "files": [], "posts": []}]}
    m.use({"members": [{"actor_id": T_OVI}, {"actor_id": T_CLAUDE}, {"actor_id": T_PM}]})
    return m


def main():
    # -- what Magoris will read as somebody named
    check("a typed @Name names them", t.typed_names("hi @STB-R PM, go", MEMBERS) == [(3, 12, PM)])
    check("a typed @id names them", t.typed_names(f"@{CLAUDE} look", MEMBERS) == [(0, 37, CLAUDE)])
    check("an address with an @ names nobody", t.typed_names("mail ovi@Claude.com", MEMBERS) == [])
    check("an @Name in code names nobody", t.mentioned(doc(text("@Claude", "code")), MEMBERS) == set())
    check("a chip and a typed name are both found",
          t.mentioned(doc({"type": "mention", "attrs": {"id": PM, "label": "STB-R PM"}}, text(" and @Claude")), MEMBERS) == {PM, CLAUDE})
    quiet = t.defuse(doc({"type": "mention", "attrs": {"id": PM, "label": "STB-R PM"}}, text(" ask @Claude")), MEMBERS, keep={OVI})
    check("defused, a body names nobody", t.mentioned(quiet, MEMBERS) == set(), json.dumps(quiet))
    check("defused, the words read the same", t.fingerprint(quiet) == "@STB-R PM ask @Claude", t.fingerprint(quiet))

    # -- who writes
    m = mover()
    w, _ = m.choose(T_OVI, "Ovi Savescu", doc(text("plain words")), MEMBERS)
    check("a person's words are written by Claude", w == "Claude", w)
    w, _ = m.choose(T_PM, "STB-R PM", doc(text("plain words")), MEMBERS)
    check("an agent's words are written by that agent", w == "STB-R PM", w)
    w, body = m.choose(T_CLAUDE, "Claude", doc({"type": "mention", "attrs": {"id": PM, "label": "STB-R PM"}}), MEMBERS)
    check("words naming the other agent are written by it, so it is not told",
          w == "STB-R PM" and t.mentioned(body, MEMBERS) == {PM}, w)
    w, body = m.choose(T_OVI, "Ovi Savescu", doc(text("@Claude and @STB-R PM")), MEMBERS)
    check("words naming both agents are written by one of them and say the other in plain words",
          t.mentioned(body, MEMBERS) == {MEMBERS[w]} and bool(m.notes), f"{w} {json.dumps(body)}")

    # -- ids made Magoris's
    out = m.convert(doc({"type": "taskref", "attrs": {"id": "tt-4", "key": "STB", "number": 4, "projectId": "tp-stb", "title": "X"}}), final=True)
    ref = out["content"][0]["content"][0]
    check("a handle points at its twin", ref["attrs"] | {} == {"id": "mt-4", "key": "STB", "number": 4, "projectId": "mp-stb", "title": "X"}, json.dumps(ref))
    out = m.convert(doc({"type": "taskref", "attrs": {"id": "tt-99", "key": "STB", "number": 99}}), final=False)
    check("a handle with no twin yet is its words", out["content"][0]["content"][0] == {"type": "text", "text": "STB-99"})
    out = m.convert({"type": "doc", "content": [{"type": "attachment", "attrs": {"fileId": "tf-img", "name": "a.png"}}]}, final=True)
    check("a picture points at its twin upload", out["content"][0]["attrs"]["fileId"] == "mf-img")
    link = doc(text("see", "bold") | {"marks": [{"type": "link", "attrs": {"href": "https://usetuff.com/ovs/stb/tasks/4"}}]})
    out = m.convert(link, final=True)
    check("a link to a Tuff task points at its twin",
          out["content"][0]["content"][0]["marks"][0]["attrs"]["href"] == "https://app.magoris.com/ovs/stb-r/tasks/4", json.dumps(out))
    check("any other link is left alone", m.link("https://github.com/ovsw/x") == "https://github.com/ovsw/x")
    out = m.convert(doc({"type": "mention", "attrs": {"id": T_PM, "label": "STB-R PM"}}), final=True)
    check("a mention names the same person in Magoris", out["content"][0]["content"][0]["attrs"]["id"] == PM)

    line = t.attribution("Ovi Savescu", "2026-11-23T08:29:50.854Z")
    check("the first line says who and when", t.words(line) == "Ovi Savescu, 2026-11-23 08:29 UTC, in Tuff:\n", t.words(line))
    check("a made id is a version 7 uuid", t.uuid7()[14] == "7")
    check("SQL text is quoted", t.quote("it's") == "'it''s'" and t.quote(None) == "null")

    # -- a write whose answer is lost is not made twice
    made: list[dict] = []

    class Fake(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            self.rfile.read(int(self.headers.get("content-length") or 0))
            made.append({"id": f"x{len(made)}"})
            self.send_response(502)  # made, and the answer lost on the way back
            self.send_header("content-length", "0")
            self.end_headers()

    server = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    api = t.Api(f"http://127.0.0.1:{server.server_address[1]}", "tk", "fake", pause=0)
    t.RETRY_FOR, t.log = 30, lambda line: None
    got = api.call("POST", "/api/things", {"a": 1}, ambiguous=lambda: made[0] if made else None)
    check("a write whose answer was lost is found, not sent again", got == {"id": "x0"} and len(made) == 1, f"{got} {made}")
    server.shutdown()
    try:
        t.Api("http://127.0.0.1:9", "tk", "ro", read_only=True).call("POST", "/x", {})
        check("a read-only connection refuses a write", False)
    except SystemExit:
        check("a read-only connection refuses a write", True)

    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
