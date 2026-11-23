"""Checks for tuff_backup.py against a made-up Tuff on a local port: no network, no keys.

Run: python3 -I check.py   (prints one line per check, exits 0 when all pass)
"""

import json
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tuff_backup  # noqa: E402

TOKEN = "tk-fixture-51c0de"
BODY = {"type": "doc", "content": [{"type": "heading", "content": [{"type": "text", "text": "Fixture heading"}]},
                                   {"type": "paragraph", "content": [{"type": "text", "text": "Fixture words Otter-2291"}]}]}
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("ok   " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


class Fake(BaseHTTPRequestHandler):
    broken: set[str] = set()  # paths that answer 500
    port = 0

    def log_message(self, *args):
        pass

    def send(self, data, status=200, raw=False):
        body = data if raw else json.dumps(data).encode()
        self.send_response(status)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        path = url.path
        if path == "/blob/photo":
            return self.send(b"fixture-bytes", raw=True)
        if self.headers.get("authorization") != f"Bearer {TOKEN}":
            return self.send({"error": {"code": "unauthorized"}}, 401)
        if path in self.broken:
            return self.send({"error": {"code": "broken"}}, 500)
        answers = {
            "/api/me": {"actor": {"name": "Backup"}, "workspace": {"name": "Fixture"}},
            "/api/people": {"people": [{"name": "Pat"}]},
            "/api/conversations": {"conversations": [{"id": "c1", "name": "main"}]},
            "/api/conversations/c1/messages": {"messages": [{"id": "m1"}], "next_cursor": None},
            "/api/projects/p1": {"id": "p1", "slug": "site", "key": "SIT"},
            "/api/projects/p1/members": {"members": [{"name": "Pat"}]},
            "/api/projects/p1/lists": {"lists": [{"name": "Todo"}]},
            "/api/projects/p1/labels": {"labels": []},
            "/api/projects/p1/cycles": {"cycles": []},
            "/api/activity": {"events": [{"id": "e1"}], "next_cursor": None},
            "/api/tasks/t1": {"task": {"title": "Fixture task", "body": BODY}, "comments": [{"id": "new", "body": "late"}],
                              "comments_earlier": "k1", "files": {"f": "signed"}},
            "/api/tasks/t2": {"task": {"title": "Second", "body": None}, "comments": [], "comments_earlier": None},
            "/api/tasks/t1/comments": {"comments": [{"id": "old", "body": "early"}], "next_cursor": None},
            "/api/projects/p1/files": {"files": [{"id": "d1", "number": 1, "name": "Brief", "is_document": True},
                                                {"id": "u1", "number": 2, "name": "photo one.png", "is_document": False,
                                                 "content_type": "image/png", "size_bytes": 13}]},
            "/api/files/d1": {"file": {"name": "Brief", "body": BODY, "url": None}, "comments": []},
            "/api/files/u1": {"file": {"name": "photo one.png", "url": "signed"}, "comments": []},
            "/api/files/u1/url": {"url": f"http://127.0.0.1:{self.port}/blob/photo"},
            "/api/projects/p1/posts": {"posts": [{"id": "n1", "number": 3}]},
            "/api/posts/n1": {"post": {"title": "News"}, "comments": []},
        }
        if path == "/api/projects":  # two pages
            first = "cursor" not in query
            return self.send({"projects": [{"id": "p1", "slug": "site", "key": "SIT"}] if first else [], "next_cursor": "next" if first else None})
        if path == "/api/projects/p1/tasks":  # two pages
            first = "cursor" not in query
            return self.send({"tasks": [{"id": "t1", "number": 1}] if first else [{"id": "t2", "number": 2}],
                              "next_cursor": "more" if first else None})
        if path in answers:
            return self.send(answers[path])
        return self.send({"error": {"code": "not_found"}}, 404)


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    Fake.port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{Fake.port}"
    with tempfile.TemporaryDirectory(prefix="tuff-backup-check-") as tmp:
        out = Path(tmp) / "tuff"
        for old in ("2026-01-01", "2026-10-30"):
            (out / old).mkdir(parents=True)
        (out / "notes").mkdir()

        code = tuff_backup.run(tuff_backup.Tuff(base, TOKEN, pause=0), out, 30, "2026-11-23")
        day = out / "2026-11-23" / "projects" / "site"
        manifest = json.loads((out / "2026-11-23" / "manifest.json").read_text())
        check("a clean run exits 0 and leaves no .partial folder", code == 0 and not (out / "2026-11-23.partial").exists(), str(code))
        check("the manifest counts what was copied",
              manifest["projects"] == {"site": {"tasks": 2, "files": 2, "uploads": 1, "posts": 1}} and manifest["failed"] == [],
              json.dumps(manifest))
        check("a listing is followed over its pages", (day / "tasks" / "SIT-2.json").is_file())
        task = json.loads((day / "tasks" / "SIT-1.json").read_text())
        check("a task has its earlier comments in front, and no signed links",
              [c["id"] for c in task["comments"]] == ["old", "new"] and "files" not in task and "comments_earlier" not in task)
        text = (day / "tasks" / "SIT-1.md").read_text()
        check("a task's words are readable as text", "# SIT-1 Fixture task" in text and "Fixture words Otter-2291" in text and "early" in text, text)
        check("a document's words are readable as text", "Fixture heading\n" in (day / "files" / "1.md").read_text())
        check("an upload's bytes are copied", (day / "files" / "2-photo-one.png").read_bytes() == b"fixture-bytes")
        check("the conversation has its messages",
              json.loads((out / "2026-11-23" / "conversations" / "c1.json").read_text())["messages"] == [{"id": "m1"}])
        check("a clean run removes folders older than the days kept, and nothing else",
              not (out / "2026-01-01").exists() and (out / "2026-10-30").exists() and (out / "notes").exists())
        check("no file holds the token", TOKEN not in "".join(p.read_text(errors="ignore") for p in out.rglob("*") if p.is_file()))

        (out / "2026-01-02").mkdir()
        Fake.broken = {"/api/tasks/t2"}
        code = tuff_backup.run(tuff_backup.Tuff(base, TOKEN, pause=0), out, 30, "2026-11-24")
        manifest = json.loads((out / "2026-11-24" / "manifest.json").read_text())
        check("a read that fails is in the manifest and the run exits 1",
              code == 1 and [f["what"] for f in manifest["failed"]] == ["task SIT-2"], f"{code} {manifest['failed']}")
        check("the rest is still written", (out / "2026-11-24" / "projects" / "site" / "tasks" / "SIT-1.json").is_file())
        check("an incomplete run removes nothing older", (out / "2026-01-02").exists())
        Fake.broken = set()

        code = tuff_backup.run(tuff_backup.Tuff(base, "wrong", pause=0), out, 30, "2026-11-25")
        check("a wrong token exits 2 and writes no folder",
              code == 2 and not (out / "2026-11-25").exists() and not (out / "2026-11-25.partial").exists(), str(code))
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
