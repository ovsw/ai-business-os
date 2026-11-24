"""Move projects from Tuff to Magoris through the two APIs, and check the move.

Tuff has no export Magoris can read, so this reads Tuff's API with an agent's token and writes
Magoris's API with the agents' tokens (Magoris is a fork of Tuff 1.1.0: the two APIs are the same
software one version apart, server/src/http in github.com/ovsw/magoris is the reference for both).

  snapshot   read the projects from Tuff (GET only) into <state>/tuff.json, uploads into <state>/files/
             (--from-backup <dir> reads a nightly tuff-backup folder instead, for when Tuff is gone)
  inventory  counts per project and kind, from the snapshot
  move       write the snapshot into Magoris; --dry-run says what it would write and writes nothing
  verify     Tuff (the snapshot) beside Magoris (read live): counts per kind, and per task and document
  owner-sql  the steps Magoris keeps from agents (making a project, Triage, For agents), as SQL for the
             server's database; --after for the ones that follow the move. See MOVE.md.

Resumable and idempotent: every twin made is written at once to <state>/map.json (Tuff id ->
Magoris id), and before making anything the mover looks for a twin it made but did not get to note
(a crash, or an answer lost to a restart), so a second run makes nothing twice.

Writes are made as the Magoris agent that matches the Tuff author (Claude or STB-R PM); anything a
person wrote is written by Claude. The API cannot set an author or a date, so each description,
comment and announcement starts with a line naming who wrote it and when, in Tuff. No write names
or gives a task to another agent, so no agent is woken by the move.

Only the standard library. Tokens come from ~/.config/ovs/secrets.env (TUFF_BACKUP_TOKEN,
MAGORIS_TOKEN_CLAUDE, MAGORIS_TOKEN_STB_R_PM), read here and never printed.
"""

import argparse
import copy
import http.client
import json
import mimetypes
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

AGENT = "tuff-to-magoris"  # both front doors refuse a library's own client name
TUFF = "https://usetuff.com"
MAGORIS = "https://app.magoris.com"
STATE = Path.home() / ".local/state/ovs/tuff-to-magoris"
SECRETS = Path.home() / ".config/ovs/secrets.env"
PROJECTS = {"stb": "STB-R", "os": "AI Business OS"}  # Tuff slug -> the Magoris project's name
PEOPLE = {"Ovi Savescu": "Ovi Savescu", "Claude": "Claude", "STB-R PM": "STB-R PM"}
WRITERS = {"Claude": "MAGORIS_TOKEN_CLAUDE", "STB-R PM": "MAGORIS_TOKEN_STB_R_PM"}
PAGE_LIMIT = 200
RETRY_FOR = 900  # seconds a write keeps trying through restarts and 502s before giving up


def secret(name: str) -> str:
    """One value of the secrets file, without sourcing it (it is not all shell)."""
    for line in SECRETS.read_text().splitlines():
        key, _, value = line.removeprefix("export ").partition("=")
        if key.strip() == name:
            value = value.strip()
            if len(value) > 1 and value[0] == value[-1] and value[0] in "'\"":
                value = value[1:-1]
            return value
    raise SystemExit(f"tuff-to-magoris: {name} is not in {SECRETS}")


class Gone(Exception):
    """The other side answered with an error that trying again will not change."""

    def __init__(self, status: int, body: str):
        super().__init__(f"status {status}: {body[:300]}")
        self.status = status
        self.body = body


class Api:
    """JSON over HTTP with one token: retried through connection errors, 429 and 5xx."""

    def __init__(self, base: str, token: str, name: str, pause: float = 0.2, read_only: bool = False):
        self.base, self.token, self.name, self.pause, self.read_only = base.rstrip("/"), token, name, pause, read_only
        self.calls = 0

    def _headers(self, url: str) -> dict:
        own = urllib.parse.urlsplit(url).netloc == urllib.parse.urlsplit(self.base).netloc
        return {"user-agent": AGENT} | ({"authorization": f"Bearer {self.token}"} if own else {})

    def raw(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None,
            ambiguous=None) -> tuple[int, bytes, dict]:
        """One call, tried until it gets an answer that is not a hiccup. `ambiguous` is asked before
        a write is sent again after a lost answer: when it finds the write was made, its result is used."""
        if self.read_only and method != "GET":
            raise SystemExit(f"tuff-to-magoris: refusing {method} {path} on a read-only connection")
        url = path if path.startswith("http") else self.base + path
        started, attempt = time.time(), 0
        while True:
            attempt += 1
            time.sleep(self.pause if attempt == 1 else min(2 * attempt, 15))
            self.calls += 1
            sent = False
            try:
                request = urllib.request.Request(url, data=body, method=method, headers=headers or {})
                # Unredirected: a redirect to another address never carries the token there.
                for key, value in self._headers(url).items():
                    request.add_unredirected_header(key.capitalize(), value)
                sent = True
                with urllib.request.urlopen(request, timeout=60) as r:
                    return r.status, r.read(), dict(r.headers)
            except urllib.error.HTTPError as error:
                text = error.read().decode("utf-8", "replace")
                if error.code not in (429, 500, 502, 503, 504):
                    raise Gone(error.code, text) from None
                why = f"status {error.code}"
                lost = error.code in (500, 502, 504)  # the write may have been made before the answer was lost
            except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as error:
                why, lost = type(error).__name__, sent
            if time.time() - started > RETRY_FOR:
                raise SystemExit(f"tuff-to-magoris: {self.name} {method} {path} kept failing ({why}); "
                                 "run again to carry on where it stopped")
            log(f"  {self.name} {method} {path}: {why}, trying again")
            if method != "GET" and lost and ambiguous is not None:
                found = ambiguous()
                if found is not None:
                    log(f"  {self.name} {method} {path}: it had been made; carrying on")
                    return 200, json.dumps(found).encode(), {}

    def call(self, method: str, path: str, data=None, ambiguous=None):
        body = None if data is None else json.dumps(data).encode()
        headers = {"accept": "application/json"} | ({"content-type": "application/json"} if body is not None else {})
        _, out, _ = self.raw(method, path, body, headers, ambiguous)
        return json.loads(out) if out.strip() else {}

    def get(self, path: str):
        return self.call("GET", path)

    def pages(self, path: str, key: str) -> list:
        items, cursor = [], None
        for _ in range(PAGE_LIMIT):
            sep = "&" if "?" in path else "?"
            page = self.get(path + (f"{sep}cursor={urllib.parse.quote(cursor)}" if cursor else ""))
            items += page.get(key) or []
            cursor = page.get("next_cursor")
            if not cursor:
                return items
        raise SystemExit(f"tuff-to-magoris: {path} has more than {PAGE_LIMIT} pages")


def log(line: str) -> None:
    # stderr: stdout carries only what a mode prints as its answer (owner-sql's SQL goes to psql).
    print(line, file=sys.stderr, flush=True)


def save(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False, sort_keys=True) + "\n")
    tmp.replace(path)


def load(path: Path, default=None):
    return json.loads(path.read_text()) if path.exists() else default


# ---------------------------------------------------------------- reading Tuff

def with_comments(tuff: Api, kind: str, item_id: str, data: dict) -> dict:
    """A read of a task, post or file with the earlier comments it did not carry put in front."""
    earlier = data.get("comments_earlier")
    for _ in range(PAGE_LIMIT):
        if not earlier:
            break
        page = tuff.get(f"/api/{kind}/{item_id}/comments?before={urllib.parse.quote(str(earlier))}")
        data["comments"] = (page.get("comments") or []) + (data.get("comments") or [])
        earlier = page.get("next_cursor")
    if earlier:
        raise SystemExit(f"tuff-to-magoris: {kind} {item_id} has more than {PAGE_LIMIT} pages of comments")
    data.pop("comments_earlier", None)
    return data


def snapshot(tuff: Api, state: Path) -> dict:
    """Everything of the projects in PROJECTS that the token can read, as Tuff answers it."""
    me = tuff.get("/api/me")
    people = tuff.get("/api/people").get("people", [])
    projects = [p for p in tuff.pages("/api/projects", "projects") if p.get("slug") in PROJECTS]
    out = {"read_at": datetime.now().astimezone().isoformat(timespec="seconds"), "read_as": (me.get("actor") or {}).get("name"),
           "people": people, "projects": [], "conversations": []}
    for room in tuff.get("/api/conversations").get("conversations", []):
        out["conversations"].append({"conversation": room, "messages": tuff.pages(f"/api/conversations/{room['id']}/messages", "messages")})
    for project in projects:
        pid = project["id"]
        log(f"reading {project['slug']}")
        entry = {"project": project | tuff.get(f"/api/projects/{pid}")}
        for part in ("members", "lists", "labels", "cycles"):
            entry[part] = tuff.get(f"/api/projects/{pid}/{part}").get(part, [])
        entry["activity"] = tuff.pages(f"/api/activity?project={pid}", "events")
        entry["tasks"] = []
        for row in tuff.pages(f"/api/projects/{pid}/tasks?limit=500", "tasks"):
            data = with_comments(tuff, "tasks", row["id"], tuff.get(f"/api/tasks/{row['id']}"))
            for field in ("files", "displays"):  # signed links, dead within hours
                data.pop(field, None)
            entry["tasks"].append(data)
        entry["files"] = []
        for row in tuff.pages(f"/api/projects/{pid}/files", "files"):
            data = with_comments(tuff, "files", row["id"], tuff.get(f"/api/files/{row['id']}"))
            data["row"] = row
            if row.get("content_type") and not row.get("is_document"):  # an upload: its bytes
                link = tuff.get(f"/api/files/{row['id']}/url").get("url")
                target = state / "files" / row["id"]
                target.parent.mkdir(parents=True, exist_ok=True)
                _, blob, _ = tuff.raw("GET", urllib.parse.urljoin(tuff.base + "/", link))
                target.write_bytes(blob)
                (data.get("file") or {}).pop("url", None)
            entry["files"].append(data)
        entry["posts"] = [with_comments(tuff, "posts", row["id"], tuff.get(f"/api/posts/{row['id']}"))
                          for row in tuff.pages(f"/api/projects/{pid}/posts", "posts")]
        entry["attachments"] = attachments_of(tuff, entry, state)
        out["projects"].append(entry)
    return out


def walk(node, fn) -> None:
    """Call fn on every node of a body (a tree of blocks)."""
    if isinstance(node, dict):
        if isinstance(node.get("type"), str):
            fn(node)
        for value in node.values():
            if isinstance(value, (dict, list)):
                walk(value, fn)
    elif isinstance(node, list):
        for value in node:
            walk(value, fn)


def attachment_ids(body) -> list[str]:
    found: list[str] = []
    walk(body, lambda n: found.append(n["attrs"]["fileId"])
         if n.get("type") == "attachment" and (n.get("attrs") or {}).get("fileId") else None)
    return found


def attachments_of(tuff: Api, entry: dict, state: Path) -> dict:
    """The bytes of every file a body or comment shows that is not one of the project's files."""
    listed = {f["row"]["id"] for f in entry["files"]}
    wanted: dict[str, dict] = {}
    for item in entry["tasks"] + entry["files"] + entry["posts"]:
        for fid in attachment_ids(item):
            if fid not in listed:
                wanted.setdefault(fid, {})
        walk(item, lambda n: wanted[n["attrs"]["fileId"]].update(n["attrs"])
             if n.get("type") == "attachment" and (n.get("attrs") or {}).get("fileId") in wanted else None)
    for fid, attrs in wanted.items():
        try:
            meta = tuff.get(f"/api/files/{fid}")
            attrs["meta"] = meta.get("file") or {}
            (attrs["meta"]).pop("url", None)
            link = tuff.get(f"/api/files/{fid}/url").get("url")
            _, blob, _ = tuff.raw("GET", urllib.parse.urljoin(tuff.base + "/", link))
            (state / "files").mkdir(parents=True, exist_ok=True)
            (state / "files" / fid).write_bytes(blob)
            attrs["copied"] = True
        except Gone as error:
            attrs["copied"] = False
            attrs["error"] = str(error)
    return wanted


def from_backup(folder: Path, state: Path) -> dict:
    """The same snapshot from a nightly tuff-backup folder (no activity-free gaps, no attachment bytes
    beyond the project's own uploads): the fallback for when Tuff cannot be read."""
    workspace = json.loads((folder / "workspace.json").read_text())
    out = {"read_at": folder.name, "read_as": (workspace["me"].get("actor") or {}).get("name"),
           "people": workspace["people"], "projects": [], "conversations": []}
    for room in sorted((folder / "conversations").glob("*.json")):
        out["conversations"].append(json.loads(room.read_text()))
    for project in workspace["projects"]:
        if project.get("slug") not in PROJECTS:
            continue
        here = folder / "projects" / project["slug"]
        saved = json.loads((here / "project.json").read_text())
        entry = {"project": project | saved["project"], **{k: saved.get(k, []) for k in ("members", "lists", "labels", "cycles")}}
        entry["activity"] = json.loads((here / "activity.json").read_text())
        entry["tasks"] = [json.loads(p.read_text()) for p in sorted((here / "tasks").glob("*.json"))]
        entry["files"], entry["posts"] = [], []
        for p in sorted((here / "files").glob("*.json")):
            data = json.loads(p.read_text())
            file = data.get("file") or {}
            data["row"] = file | {"is_document": file.get("body") is not None and not file.get("content_type") and not file.get("url")}
            for blob in (here / "files").glob(f"{file.get('number')}-*"):
                (state / "files").mkdir(parents=True, exist_ok=True)
                (state / "files" / file["id"]).write_bytes(blob.read_bytes())
            entry["files"].append(data)
        entry["posts"] = [json.loads(p.read_text()) for p in sorted((here / "posts").glob("*.json"))] if (here / "posts").exists() else []
        entry["attachments"] = {}
        out["projects"].append(entry)
    return out


# ---------------------------------------------------------------- bodies

ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
WORD = re.compile(r"[\w]")
JOINER = "⁠"  # after an @, so Magoris does not read the name after it as a mention


def plain(node: dict) -> bool:
    return node.get("type") == "text" and isinstance(node.get("text"), str) and not any(
        (m or {}).get("type") in ("code", "link") for m in node.get("marks") or [])


def typed_names(text: str, people: dict[str, str]) -> list[tuple[int, int, str]]:
    """Where `text` names somebody with @Name or @id, as Magoris reads it (server/src/naming.ts):
    (start, end, actor id) for each. `people` is name -> id."""
    found, at = [], text.find("@")
    by_id = {v.lower(): v for v in people.values()}
    names = sorted(people, key=len, reverse=True)
    while at != -1:
        rest, took = text[at + 1:], 0
        if at == 0 or not WORD.match(text[at - 1]):
            m = ID.match(rest)
            if m and m.group(0).lower() in by_id:
                found.append((at, at + 1 + len(m.group(0)), by_id[m.group(0).lower()]))
                took = len(m.group(0))
            elif not m:
                for name in names:
                    after = rest[len(name):len(name) + 1]
                    if rest.lower().startswith(name.lower()) and not (after and WORD.match(after)):
                        found.append((at, at + 1 + len(name), people[name]))
                        took = len(name)
                        break
        at = text.find("@", at + 1 + took)
    return found


def mentioned(body, people: dict[str, str]) -> set[str]:
    """Every actor a body will name once Magoris has read it: its mention chips and its typed @names."""
    ids: set[str] = set()

    def look(node, code=False):
        if isinstance(node, dict):
            if node.get("type") == "mention" and (node.get("attrs") or {}).get("id"):
                ids.add(node["attrs"]["id"])
            if not code and plain(node):
                ids.update(who for _, _, who in typed_names(node["text"], people))
            for child in node.get("content") or []:
                look(child, code or node.get("type") == "codeBlock")
        elif isinstance(node, list):
            for child in node:
                look(child, code)
    look(body)
    return ids


def defuse(body, people: dict[str, str], keep: set[str]):
    """The body with every naming of an actor not in `keep` made plain words: a chip becomes **@Name**
    with a joiner after the @, a typed @Name gets the joiner. Nothing is told to them."""
    def fix(node, code: bool) -> list:
        if not isinstance(node, dict):
            return [node]
        if node.get("type") == "mention":
            if (node.get("attrs") or {}).get("id") in keep:
                return [node]
            label = (node.get("attrs") or {}).get("label") or "someone"
            return [{"type": "text", "text": f"@{JOINER}{label}", "marks": [{"type": "bold"}]}]
        if not code and plain(node):
            text = node["text"]
            for start, _, who in reversed(typed_names(text, people)):
                if who not in keep:
                    text = text[:start + 1] + JOINER + text[start + 1:]
            return [node | {"text": text}]
        if isinstance(node.get("content"), list):
            inner = code or node.get("type") == "codeBlock"
            return [node | {"content": [x for child in node["content"] for x in fix(child, inner)]}]
        return [node]
    return fix(body, False)[0]


def words(node) -> str:
    if isinstance(node, str):
        return node
    if not isinstance(node, dict):
        return ""
    if node.get("type") == "text":
        return str(node.get("text", ""))
    if node.get("type") == "mention":
        return "@" + str((node.get("attrs") or {}).get("label") or "")
    if node.get("type") == "taskref":
        a = node.get("attrs") or {}
        return f"{a.get('key')}-{a.get('number')}"
    parts = [words(child) for child in node.get("content") or []]
    block = node.get("type") in ("paragraph", "heading", "listItem", "codeBlock", "blockquote", "tableRow")
    text = "".join(parts)
    return text + ("\n" if block and text else "")


def attribution(name: str, at: str) -> dict:
    when = datetime.fromisoformat(at).strftime("%Y-%m-%d %H:%M UTC")
    return {"type": "paragraph", "content": [{"type": "text", "text": f"{name}, {when}, in Tuff:", "marks": [{"type": "italic"}]}]}


def with_line(body, line: dict | None) -> dict:
    doc = copy.deepcopy(body) if isinstance(body, dict) and body.get("type") == "doc" else {"type": "doc", "content": []}
    if line:
        doc["content"] = [line] + (doc.get("content") or [])
    return doc


def fingerprint_json(body) -> str | None:
    return None if body is None else json.dumps(body, sort_keys=True, ensure_ascii=False)


def fingerprint(body) -> str:
    return re.sub(r"\s+", " ", words(body).replace(JOINER, "")).strip()


class Mover:
    """The move of one snapshot into Magoris, its map kept in `state`."""

    def __init__(self, snap: dict, state: Path, dry: bool, apis: dict[str, Api] | None = None):
        self.snap, self.state, self.dry = snap, state, dry
        self.map_path = state / "map.json"
        self.map = load(self.map_path, {"items": {}})
        self.items: dict[str, dict] = self.map["items"]
        self.apis = apis or {name: Api(MAGORIS, secret(env), name, read_only=dry) for name, env in WRITERS.items()}
        self.claude = self.apis["Claude"]
        me = self.claude.get("/api/me")
        self.workspace_slug = (me.get("workspace") or {}).get("slug")
        self.people = {p["name"]: p["actor_id"] for p in self.claude.get("/api/people").get("people", [])}
        self.tuff_people = {p["actor_id"]: p["name"] for p in snap["people"]}
        self.actor = {tid: self.people[PEOPLE[name]] for tid, name in self.tuff_people.items() if PEOPLE.get(name) in self.people}
        self.agents = {self.people[name]: name for name in WRITERS if name in self.people}
        self.dry_ids = 0
        self.notes: list[str] = []

    # -- the map

    def twin(self, tuff_id: str) -> str | None:
        return (self.items.get(tuff_id) or {}).get("id")

    def note(self, tuff_id: str, magoris_id: str, kind: str, **more) -> None:
        self.items[tuff_id] = {"id": magoris_id, "kind": kind, **more}
        if not self.dry:
            save(self.map_path, self.map)

    def persist(self) -> None:
        if not self.dry:
            save(self.map_path, self.map)

    def use(self, entry: dict) -> None:
        """Who is on the project in hand: an agent can only be handed a write in a project it is on."""
        self.member_names = {self.tuff_people.get(m["actor_id"], m.get("name")) for m in entry["members"]}
        self.members_by_name = {PEOPLE[n]: self.people[PEOPLE[n]] for n in self.member_names if PEOPLE.get(n) in self.people}

    def taken(self, kind: str) -> set[str]:
        return {v["id"] for v in self.items.values() if v.get("kind") == kind}

    def fake(self) -> str:
        self.dry_ids += 1
        return f"dry-{self.dry_ids:04d}"

    def write(self, writer: str, method: str, path: str, data=None, ambiguous=None, what: str = ""):
        log(f"  {'would ' if self.dry else ''}{method} {path} as {writer}{' — ' + what if what else ''}")
        if self.dry:
            return {"id": self.fake()}
        return self.apis[writer].call(method, path, data, ambiguous)

    def owner_only(self, writer: str, method: str, path: str, data, what: str, later: str):
        """A write Magoris keeps from agents (an agent never decides what exists or who is where): tried,
        and when refused left to `owner-sql --after`, which the owner or the server's root runs."""
        try:
            return self.write(writer, method, path, data, what=what)
        except Gone as error:
            if error.status != 403:
                raise
            self.notes.append(f"refused to an agent, left to owner-sql: {later}")
            return None

    # -- who writes

    def writer_of(self, tuff_author_id: str | None, author_name: str | None) -> str:
        name = self.tuff_people.get(tuff_author_id or "", author_name or "")
        return PEOPLE.get(name) if PEOPLE.get(name) in WRITERS else "Claude"

    def choose(self, author_id: str | None, author_name: str | None, body, members: dict[str, str]):
        """Who writes a body, and the body as written. An agent named by somebody else's write is told,
        and woken through its webhook; so a body that names one other agent is written by that agent
        (naming yourself tells nobody). A body naming two other agents keeps one and says the rest
        as plain words. The first line of every body names the real author."""
        writer = self.writer_of(author_id, author_name)
        named = {a for a in mentioned(body, members) if a in self.agents}
        if named and self.people[writer] not in named:
            on = sorted(a for a in named if self.agents[a] in self.member_names)
            if on:
                writer = self.agents[on[0]]
        others = named - {self.people[writer]}
        if others:
            body = defuse(body, members, keep=set(members.values()) - others)
            self.notes.append(f"named {', '.join(self.agents[a] for a in others)} as plain words, not as a mention, "
                              f"so no agent was woken (written by {writer})")
        return writer, body

    # -- bodies

    def convert(self, body, final: bool):
        """A Tuff body with its ids made Magoris's: people, tasks, files and links to Tuff. On the first
        pass a task or document not made yet is its handle in words; `final` asks for every one."""
        if not isinstance(body, (dict, list)):
            return body

        def fix(node):
            if isinstance(node, list):
                return [fix(x) for x in node]
            if not isinstance(node, dict):
                return node
            kind, attrs = node.get("type"), dict(node.get("attrs") or {})
            if kind == "mention":
                who = self.actor.get(attrs.get("id"))
                if not who:
                    return {"type": "text", "text": f"@{JOINER}{attrs.get('label') or 'someone'}"}
                return node | {"attrs": attrs | {"id": who}}
            if kind == "taskref":
                target = self.items.get(attrs.get("id") or "")
                if target and target.get("kind") == "task":
                    return node | {"attrs": attrs | {"id": target["id"], "key": target["key"], "number": target["number"],
                                                     "projectId": target["project"]}}
                return {"type": "text", "text": f"{attrs.get('key')}-{attrs.get('number')}"}
            if kind == "docref":
                target = self.items.get(attrs.get("id") or "")
                if target and target.get("kind") == "file":
                    return node | {"attrs": attrs | {"id": target["id"], "projectId": target["project"], "number": target.get("number")}}
                return {"type": "text", "text": str(attrs.get("name") or attrs.get("title") or "a document in Tuff")}
            if kind == "attachment":
                target = self.twin(attrs.get("fileId") or "")
                if target:
                    node = node | {"attrs": attrs | {"fileId": target}}
            out = dict(node)
            if "marks" in out:
                out["marks"] = [m | {"attrs": dict(m.get("attrs") or {}) | {"href": self.link(m["attrs"]["href"])}}
                                if m.get("type") == "link" and (m.get("attrs") or {}).get("href") else m for m in out["marks"]]
            if kind == "link" and attrs.get("href"):
                out["attrs"] = attrs | {"href": self.link(attrs["href"])}
            if kind == "text" and "usetuff.com" in out.get("text", ""):
                out["text"] = re.sub(r"https?://(?:www\.)?usetuff\.com/[^\s)\]]*", lambda m: self.link(m.group(0)), out["text"])
            if isinstance(out.get("content"), list):
                out["content"] = [fix(x) for x in out["content"]]
            return out
        return fix(body)

    def link(self, href: str) -> str:
        """A link to something in Tuff, to its twin in Magoris; any other link as it was."""
        parts = urllib.parse.urlsplit(href)
        if parts.netloc not in ("usetuff.com", "www.usetuff.com"):
            return href
        bits = [b for b in parts.path.split("/") if b]
        if len(bits) >= 2:
            entry = next((e for e in self.snap["projects"] if e["project"]["slug"] == bits[1]), None)
            pid = entry and self.twin(entry["project"]["id"])
            if entry and pid:
                slug = self.items[entry["project"]["id"]]["slug"]
                rest = bits[2:]
                if len(rest) >= 2 and rest[0] in ("tasks", "files", "posts") and rest[1].isdigit():
                    pool = {"tasks": [d["task"] for d in entry["tasks"]], "files": [f["file"] for f in entry["files"]],
                            "posts": [p.get("post") or {} for p in entry["posts"]]}[rest[0]]
                    hit = next((x for x in pool if str(x.get("number")) == rest[1]), None)
                    number = (self.items.get(hit["id"]) or {}).get("number") if hit else None
                    rest = [rest[0], str(number or rest[1])] + rest[2:]
                return urllib.parse.urlunsplit(("https", urllib.parse.urlsplit(MAGORIS).netloc,
                                                "/" + "/".join([self.workspace_slug, slug, *rest]), parts.query, parts.fragment))
        return href

    # -- one project

    def move(self) -> None:
        for entry in self.snap["projects"]:
            self.project(entry)
        for entry in self.snap["projects"]:
            self.second_pass(entry)
        for entry in self.snap["projects"]:
            self.finish(entry)
        if self.notes:
            log("notes:")
            for line in dict.fromkeys(self.notes):
                log(f"  {line}")

    def projects_now(self) -> list[dict]:
        return self.claude.pages("/api/projects", "projects")

    def project(self, entry: dict) -> None:
        tp = entry["project"]
        slug, name = tp["slug"], PROJECTS[tp["slug"]]
        log(f"== {tp['name']} (Tuff {slug}) -> {name}")
        self.use(entry)
        if not self.twin(tp["id"]):
            have = next((p for p in self.projects_now() if p["name"] == name), None)
            if have is None:
                # Making a project is never an agent's (NEVER_AN_AGENT in shared-schema/src/permissions.ts).
                if not self.dry:
                    raise SystemExit(f"tuff-to-magoris: there is no Magoris project {name!r} that Claude is on; "
                                     "make it first (owner-sql --before prints the SQL)")
                log(f"  would need the project {name!r} made first (owner-sql --before)")
                have = {"id": self.fake(), "slug": tp["slug"], "key": tp["key"]}
            self.note(tp["id"], have["id"], "project", slug=have.get("slug"), key=have.get("key"))
        pid = self.twin(tp["id"])
        here = {} if pid.startswith("dry-") else next((p for p in self.projects_now() if p["id"] == pid), {}) | self.claude.get(f"/api/projects/{pid}")
        change = {}
        if here.get("name", name) != name:
            change["name"] = name
        if (tp.get("description") or None) != (here.get("description") or None):
            change["description"] = tp.get("description")
        if sorted(tp.get("tools") or []) != sorted(here.get("tools") or []) and tp.get("tools"):
            change["tools"] = tp["tools"]
        for k in ("mark_icon", "mark_tint"):
            if tp.get(k) and tp.get(k) != here.get(k):
                change[k] = tp[k]
        if change:
            self.owner_only("Claude", "PATCH", f"/api/projects/{pid}", change, ", ".join(change), f"{name}: {', '.join(change)}")
        self.members(entry, pid)
        self.lists(entry, pid)
        self.labels(entry, pid)
        self.cycles(entry, pid)
        self.uploads(entry, pid)
        self.files(entry, pid)
        self.tasks(entry, pid)
        for data in entry["tasks"]:
            self.comments(entry, pid, "task", data["task"]["id"], data.get("comments") or [])
        for data in entry["files"]:
            self.comments(entry, pid, "file", data["file"]["id"], data.get("comments") or [])
        self.posts(entry, pid)

    def members(self, entry: dict, pid: str) -> None:
        on = set() if pid.startswith("dry-") else {m["actor_id"] for m in self.claude.get(f"/api/projects/{pid}/members").get("members", [])}
        if pid.startswith("dry-"):
            on.add(self.people["Claude"])
        for m in entry["members"]:
            who = self.actor.get(m["actor_id"])
            if who and who not in on:
                self.owner_only("Claude", "POST", f"/api/projects/{pid}/members", {"actor_id": who}, m["name"],
                                f"put {m['name']} on {PROJECTS[entry['project']['slug']]}")

    def lists_now(self, pid: str) -> list[dict]:
        return [] if pid.startswith("dry-") else self.claude.get(f"/api/projects/{pid}/lists").get("lists", [])

    def lists(self, entry: dict, pid: str) -> None:
        """Each Tuff list to a Magoris list: the same name, else Triage for Tuff's intake, else a starting
        list of the same mark not wanted under its own name (renamed), else a new one. Then their
        marks, colours and order."""
        ours = sorted(entry["lists"], key=lambda x: x.get("sort_key") or "")
        theirs = self.lists_now(pid)
        names = {x["name"] for x in ours}
        for tl in ours:
            if self.twin(tl["id"]):
                continue
            hit = next((x for x in theirs if x["name"] == tl["name"] and x["id"] not in self.taken("list")), None)
            if hit is None and tl.get("intake"):
                hit = next((x for x in theirs if x.get("intake")), None)
                if hit is None and not any(x.get("intake") for x in theirs):
                    # Turning Triage on is the project's runner's; an agent makes the list, owner-sql marks it.
                    self.notes.append(f"{PROJECTS[entry['project']['slug']]}: {tl['name']} made as a list; "
                                      "owner-sql --after makes it the project's Triage")
            taken = self.taken("list")
            if hit is None:
                hit = next((x for x in theirs if x["id"] not in taken and x["name"] not in names
                            and x.get("icon") == tl.get("icon") and not x.get("intake")), None)
            if hit is None:
                made = self.write("Claude", "POST", f"/api/projects/{pid}/lists",
                                  {"name": tl["name"], "icon": tl.get("icon") or "open", "color": tl.get("color"), "finishes": bool(tl.get("finishes"))},
                                  ambiguous=lambda tl=tl: next((x for x in self.lists_now(pid) if x["name"] == tl["name"]), None), what=tl["name"])
                hit = {"id": made["id"], "name": tl["name"], "icon": tl.get("icon") or "open", "color": tl.get("color"),
                       "finishes": bool(tl.get("finishes")), "progress": None}
            self.note(tl["id"], hit["id"], "list", name=tl["name"], project=pid, intake=bool(tl.get("intake")))
            change = {}
            for k in ("name", "icon", "color", "finishes", "progress"):
                if tl.get(k) != hit.get(k) and not (hit.get("intake") and k in ("name", "icon")):
                    change[k] = tl.get(k)
            if change:
                self.write("Claude", "PATCH", f"/api/lists/{hit['id']}", change, what=f"{tl['name']}: {', '.join(change)}")
        # order: each after the one before it
        now = {x["id"]: x for x in self.lists_now(pid)}
        order = [self.twin(x["id"]) for x in ours]
        have = [x["id"] for x in sorted(now.values(), key=lambda x: x.get("sort_key") or "") if x["id"] in order]
        if not self.dry and have != order:
            before = None
            for lid in order:
                if not now[lid].get("intake") and before != lid:
                    self.write("Claude", "PATCH", f"/api/lists/{lid}", {"after": before}, what=f"order {now[lid]['name']}")
                before = lid
        extra = [x["name"] for x in now.values() if x["id"] not in order]
        if extra:
            self.notes.append(f"{PROJECTS[entry['project']['slug']]}: Magoris lists not in Tuff, left as they are: {', '.join(extra)}")

    def labels(self, entry: dict, pid: str) -> None:
        theirs = [] if pid.startswith("dry-") else self.claude.get(f"/api/projects/{pid}/labels").get("labels", [])
        for tl in entry["labels"]:
            if self.twin(tl["id"]):
                continue
            hit = next((x for x in theirs if x["name"].lower() == tl["name"].lower()), None)
            if hit is None:
                hit = self.write("Claude", "POST", f"/api/projects/{pid}/labels", {"name": tl["name"], "color": tl.get("color")},
                                 ambiguous=lambda tl=tl: next((x for x in self.claude.get(f"/api/projects/{pid}/labels").get("labels", [])
                                                         if x["name"] == tl["name"]), None), what=tl["name"])
                hit = (hit.get("label") or hit) if isinstance(hit, dict) else hit
            elif hit.get("color") != tl.get("color"):
                self.write("Claude", "PATCH", f"/api/labels/{hit['id']}", {"color": tl.get("color")}, what=f"{tl['name']} colour")
            self.note(tl["id"], hit["id"], "label", name=tl["name"])

    def cycles(self, entry: dict, pid: str) -> None:
        theirs = [] if pid.startswith("dry-") else self.claude.get(f"/api/projects/{pid}/cycles").get("cycles", [])
        for tc in entry["cycles"]:
            if self.twin(tc["id"]):
                continue
            hit = next((x for x in theirs if x["name"] == tc["name"] and x.get("starts_on") == tc.get("starts_on")), None)
            if hit is None:
                hit = self.write("Claude", "POST", f"/api/projects/{pid}/cycles",
                                 {"name": tc["name"], "starts_on": tc["starts_on"], "ends_on": tc["ends_on"]},
                                 ambiguous=lambda tc=tc: next((x for x in self.claude.get(f"/api/projects/{pid}/cycles").get("cycles", [])
                                                         if x["name"] == tc["name"]), None), what=tc["name"])
                hit = hit.get("cycle") or hit
            self.note(tc["id"], hit["id"], "cycle", name=tc["name"])

    def files_now(self, pid: str) -> list[dict]:
        return [] if pid.startswith("dry-") else self.claude.pages(f"/api/projects/{pid}/files", "files")

    def unclaimed(self, rows: list[dict], kind: str, test) -> dict | None:
        taken = self.taken(kind)
        return next((r for r in rows if r["id"] not in taken and test(r)), None)

    def uploads(self, entry: dict, pid: str) -> None:
        for data in sorted(entry["files"], key=lambda d: d["file"].get("number") or 0):
            row, file = data["row"], data["file"]
            if row.get("is_document") or not row.get("content_type") or self.twin(file["id"]):
                continue
            blob = self.state / "files" / file["id"]
            if not blob.exists():
                self.notes.append(f"upload {file.get('name')} has no copy to send; not moved")
                continue
            writer = self.writer_of(file.get("author_id"), file.get("author_name"))
            name, size = file.get("name"), str(blob.stat().st_size)
            same = lambda r, name=name, size=size: r.get("name") == name and str(r.get("size_bytes")) == size
            hit = self.unclaimed(self.files_now(pid), "file", same)
            if hit is None:
                hit = self.send_file(writer, f"/api/projects/{pid}/uploads", blob, file.get("name") or "file",
                                     file.get("content_type"), lambda same=same: self.unclaimed(self.files_now(pid), "file", same))
            mine = self.files_now(pid)
            number = next((r.get("number") for r in mine if r["id"] == hit["id"]), None)
            self.note(file["id"], hit["id"], "file", project=pid, number=number, writer=writer, upload=True)

    def send_file(self, writer: str, path: str, blob: Path, name: str, content_type: str | None, ambiguous) -> dict:
        log(f"  {'would ' if self.dry else ''}POST {path} as {writer} — upload {name} ({blob.stat().st_size} bytes)")
        if self.dry:
            return {"id": self.fake()}
        boundary = uuid.uuid4().hex
        kind = content_type or mimetypes.guess_type(name)[0] or "application/octet-stream"
        safe_name = name.replace('"', "'").replace("\r", " ").replace("\n", " ")
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{safe_name}\"\r\n"
                f"Content-Type: {kind}\r\n\r\n").encode() + blob.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
        _, out, _ = self.apis[writer].raw("POST", path, body, {"content-type": f"multipart/form-data; boundary={boundary}",
                                                              "accept": "application/json"}, ambiguous)
        return json.loads(out)

    def files(self, entry: dict, pid: str) -> None:
        """Documents and links, in their Tuff order so their numbers come out the same."""
        for data in sorted(entry["files"], key=lambda d: d["file"].get("number") or 0):
            row, file = data["row"], data["file"]
            if (row.get("content_type") and not row.get("is_document")) or self.twin(file["id"]):
                continue
            writer = self.writer_of(file.get("author_id"), file.get("author_name"))
            payload = {"name": file.get("name") or "Untitled"}
            if file.get("url"):
                payload["url"] = file["url"]
            elif row.get("is_folder") or file.get("is_folder"):
                payload["is_folder"] = True
            else:
                writer, payload["body"] = self.doc_body(file, final=False)
            same = lambda r, name=payload["name"]: r.get("name") == name
            hit = self.unclaimed(self.files_now(pid), "file", same)
            if hit is None:
                hit = self.write(writer, "POST", f"/api/projects/{pid}/files", payload,
                                 ambiguous=lambda same=same: self.unclaimed(self.files_now(pid), "file", same), what=payload["name"])
            number = next((r.get("number") for r in self.files_now(pid) if r["id"] == hit["id"]), None)
            self.note(file["id"], hit["id"], "file", project=pid, number=number, writer=writer,
                      sent=fingerprint_json(payload.get("body")), document="body" in payload)
            if number is not None and number != file.get("number"):
                self.notes.append(f"document {file.get('name')!r} is number {number} in Magoris, {file.get('number')} in Tuff")

    # -- the bodies as written, the same on both passes

    def doc_body(self, file: dict, final: bool):
        """A document is written by its author when that is an agent, and then gets no first line, so the
        document's own words stay as they were; anybody else's gets the line naming them."""
        body = self.convert(file.get("body"), final)
        writer = self.writer_of(file.get("author_id"), file.get("author_name"))
        line = None if PEOPLE.get(file.get("author_name")) == writer else attribution(file.get("author_name") or "Somebody", file.get("created_at"))
        return self.choose(file.get("author_id"), file.get("author_name"), with_line(body, line), self.members_by_name)

    def task_body(self, task: dict, final: bool):
        body = with_line(self.convert(task.get("body"), final), attribution(task.get("author_name") or "Somebody", task["created_at"]))
        return self.choose(task.get("author_id"), task.get("author_name"), body, self.members_by_name)

    def comment_body(self, c: dict, final: bool):
        body = with_line(self.convert(c.get("body"), final), attribution(c.get("author_name") or "Somebody", c["created_at"]))
        if c.get("choices"):
            asked = ", ".join(self.tuff_people.get(a, "somebody") for a in c.get("asked") or []) or "the people"
            said = " / ".join(x.get("label", "") for x in c["choices"])
            answer = f"{c.get('answered_by_name') or 'Somebody'} answered: {c['answer']}." if c.get("answer") else "Not answered."
            body["content"].append({"type": "paragraph", "content": [{"type": "text", "marks": [{"type": "italic"}],
                                    "text": f"In Tuff this was a question to {asked}, with the choices: {said}. {answer}"}]})
        return self.choose(c.get("author_id"), c.get("author_name"), body, self.members_by_name)

    # -- tasks

    def tasks_now(self, pid: str) -> list[dict]:
        return [] if pid.startswith("dry-") else self.claude.pages(f"/api/projects/{pid}/tasks?limit=500", "tasks")

    def tasks(self, entry: dict, pid: str) -> None:
        """In Tuff's order of numbers, so OS-1 stays OS-1. Numbers Tuff skipped below its first task (tasks
        deleted there) are skipped by owner-sql --before, which moves the project's counter past them;
        a gap between two tasks becomes one number less, and is noted."""
        by_id = {d["task"]["id"]: d for d in entry["tasks"]}
        for data in sorted(entry["tasks"], key=lambda d: d["task"]["number"]):
            self.task(entry, pid, data, by_id)

    def task(self, entry: dict, pid: str, data: dict, by_id: dict) -> None:
        t = data["task"]
        if self.twin(t["id"]):
            return
        parent = None
        if t.get("parent_id"):
            if not self.twin(t["parent_id"]) and t["parent_id"] in by_id:
                self.task(entry, pid, by_id[t["parent_id"]], by_id)
            parent = self.twin(t["parent_id"])
        writer, body = self.task_body(t, final=False)
        payload = {"title": t["title"], "body": body, "list_id": self.twin(t.get("list_id") or ""),
                   "cycle_id": self.twin(t.get("cycle_id") or ""),
                   "labels": [self.twin(x["id"] if isinstance(x, dict) else x) for x in t.get("labels") or []],
                   "due_on": t.get("due_on"), "priority": t.get("priority"), "starts_at": t.get("starts_at"),
                   "ends_at": t.get("ends_at"), "parent_id": parent}
        payload = {k: v for k, v in payload.items() if v not in (None, [])}
        if t.get("repeat"):
            self.notes.append(f"{entry['project']['key']}-{t['number']} repeats in Tuff; moved without repeating")
        same = lambda r: r.get("title") == t["title"] and (r.get("parent_id") or None) == parent
        hit = self.unclaimed(self.tasks_now(pid), "task", same)
        if hit is None:
            hit = self.write(writer, "POST", f"/api/projects/{pid}/tasks", payload,
                             ambiguous=lambda: self.unclaimed(self.tasks_now(pid), "task", same),
                             what=f"{entry['project']['key']}-{t['number']} {t['title'][:50]}")
        number = hit.get("number")
        key = self.items[entry["project"]["id"]]["key"]
        self.note(t["id"], hit["id"], "task", project=pid, key=key, number=number, writer=writer, sent=fingerprint_json(body),
                  handle=f"{entry['project']['key']}-{t['number']}")
        if number is not None and number != t["number"]:
            self.notes.append(f"{entry['project']['key']}-{t['number']} is {key}-{number} in Magoris")

    # -- comments

    def comments_now(self, kind: str, target: str) -> list[dict]:
        if target.startswith("dry-"):
            return []
        api = self.claude
        data = api.get(f"/api/{kind}s/{target}")
        return with_comments(api, f"{kind}s", target, data).get("comments") or []

    def comments(self, entry: dict, pid: str, kind: str, tuff_id: str, comments: list[dict]) -> None:
        target = self.twin(tuff_id)
        if not target:
            return
        for c in sorted(comments, key=lambda x: x["created_at"]):
            if self.twin(c["id"]):
                continue
            writer, body = self.comment_body(c, final=False)
            payload = {"body": body}
            if c.get("parent_id"):
                payload["parent_id"] = self.twin(c["parent_id"])
            print_as = self.people[writer]
            said = fingerprint(body)
            same = lambda r, who=print_as, said=said: r.get("author_id") == who and fingerprint(r.get("body")) == said
            hit = self.unclaimed(self.comments_now(kind, target), "comment", same)
            if hit is None:
                hit = self.write(writer, "POST", f"/api/{kind}s/{target}/comments", payload,
                                 ambiguous=lambda same=same: self.unclaimed(self.comments_now(kind, target), "comment", same),
                                 what=f"comment by {c.get('author_name')} of {c['created_at'][:16]}")
            self.note(c["id"], hit["id"], "comment", writer=writer, sent=fingerprint_json(body), on=f"{kind}:{tuff_id}")
            if c.get("resolved_at"):
                self.write(writer, "PUT", f"/api/comments/{hit['id']}/resolved", {"resolved": True}, what="resolved")

    def posts(self, entry: dict, pid: str) -> None:
        for data in sorted(entry["posts"], key=lambda d: (d.get("post") or {}).get("number") or 0):
            post = data.get("post") or {}
            if not self.twin(post["id"]):
                body = with_line(self.convert(post.get("body"), False), attribution(post.get("author_name") or "Somebody", post["created_at"]))
                writer, body = self.choose(post.get("author_id"), post.get("author_name"), body, self.members_by_name)
                rows = [] if pid.startswith("dry-") else self.claude.pages(f"/api/projects/{pid}/posts", "posts")
                title = post.get("title")
                hit = self.unclaimed(rows, "post", lambda r, title=title: r.get("title") == title)
                if hit is None:
                    hit = self.write(writer, "POST", f"/api/projects/{pid}/posts", {"title": post.get("title") or "Untitled", "body": body},
                                     what=f"announcement {post.get('title')}")
                self.note(post["id"], hit["id"], "post", writer=writer, sent=fingerprint_json(body))
            self.comments(entry, pid, "post", post["id"], data.get("comments") or [])

    # -- the second pass: links and handles, now that every twin is known

    def second_pass(self, entry: dict) -> None:
        log(f"== links and handles in {PROJECTS[entry['project']['slug']]}")
        self.use(entry)
        for data in entry["tasks"]:
            t, mine = data["task"], self.items.get(data["task"]["id"])
            if mine:
                _, body = self.task_body(t, final=True)
                if fingerprint_json(body) != mine.get("sent"):
                    self.write(mine["writer"], "PATCH", f"/api/tasks/{mine['id']}", {"body": body}, what=f"links in {mine.get('handle')}")
                    mine["sent"] = fingerprint_json(body)
                    self.persist()
            for c in data.get("comments") or []:
                self.second_comment(c)
        for data in entry["files"]:
            file, mine = data["file"], self.items.get(data["file"]["id"])
            if mine and mine.get("document"):
                _, body = self.doc_body(file, final=True)
                if fingerprint_json(body) != mine.get("sent"):
                    rev = None if self.dry else self.claude.get(f"/api/files/{mine['id']}").get("file", {}).get("rev")
                    self.write(mine["writer"], "PATCH", f"/api/files/{mine['id']}", {"body": body, **({"base_rev": rev} if rev is not None else {})},
                               what=f"links in {file.get('name')}")
                    mine["sent"] = fingerprint_json(body)
                    self.persist()
            for c in data.get("comments") or []:
                self.second_comment(c)
        for data in entry["posts"]:
            for c in data.get("comments") or []:
                self.second_comment(c)

    def second_comment(self, c: dict) -> None:
        mine = self.items.get(c["id"])
        if not mine:
            return
        _, body = self.comment_body(c, final=True)
        if fingerprint_json(body) != mine.get("sent"):
            self.write(mine["writer"], "PATCH", f"/api/comments/{mine['id']}", {"body": body}, what="links in a comment")
            mine["sent"] = fingerprint_json(body)
            self.persist()

    # -- last: order, who it is on, the document for agents

    def finish(self, entry: dict) -> None:
        tp = entry["project"]
        pid = self.twin(tp["id"])
        log(f"== order, assignees and the document for agents in {PROJECTS[tp['slug']]}")
        self.use(entry)
        now = {r["id"]: r for r in self.tasks_now(pid)}
        for tl in entry["lists"]:
            want = [self.twin(d["task"]["id"]) for d in sorted(entry["tasks"], key=lambda d: d["task"].get("sort_key") or "")
                    if d["task"].get("list_id") == tl["id"] and not d["task"].get("parent_id")]
            want = [w for w in want if w]
            have = [r["id"] for r in sorted(now.values(), key=lambda r: r.get("sort_key") or "") if r["id"] in want]
            if want and have != want and not self.dry:
                before = None
                for tid in want:
                    self.write("Claude", "PATCH", f"/api/tasks/{tid}", {"after": before}, what=f"order in {tl['name']}")
                    before = tid
        for data in entry["tasks"]:
            t, mine = data["task"], self.items.get(data["task"]["id"])
            if not mine:
                continue
            want = [self.actor[a] for a in t.get("assignee_ids") or [] if a in self.actor]
            have = (now.get(mine["id"]) or {}).get("assignee_ids") or []
            if sorted(want) == sorted(have):
                continue
            agents = [a for a in want if a in self.agents]
            if len(agents) > 1:
                self.notes.append(f"{mine.get('handle')} is on {len(agents)} agents in Tuff; not given to them, so none was woken")
                continue
            # Given to an agent by that agent itself: Magoris tells nobody of giving a task to yourself.
            writer = self.agents[agents[0]] if agents else "Claude"
            self.write(writer, "PATCH", f"/api/tasks/{mine['id']}", {"assignee_ids": want}, what=f"{mine.get('handle')} on {', '.join(self.tuff_people[a] for a in t.get('assignee_ids') or [])}")
        doc = (tp.get("for_agents") or {}).get("id")
        if doc and self.twin(doc):
            mine = self.items[doc]
            here = {} if pid.startswith("dry-") else self.claude.get(f"/api/projects/{pid}")
            if (here.get("for_agents") or {}).get("id") != mine["id"]:
                self.owner_only(mine["writer"], "PUT", f"/api/files/{mine['id']}/for-agents", {"for_agents": True}, "For agents",
                                f"mark {(tp.get('for_agents') or {}).get('name')!r} For agents")


# ---------------------------------------------------------------- the check

def attachment_count(data: dict) -> int:
    n = len(attachment_ids((data.get("task") or data.get("file") or {}).get("body")))
    return n + sum(len(attachment_ids(c.get("body"))) for c in data.get("comments") or [])


def verify(snap: dict, state: Path, magoris: Api) -> int:
    """Tuff (the snapshot) beside Magoris (read now): counts, then each task and document."""
    items = load(state / "map.json", {"items": {}})["items"]
    tuff_names = {p["actor_id"]: p["name"] for p in snap["people"]}
    names = {p["actor_id"]: p["name"] for p in magoris.get("/api/people").get("people", [])}
    bad = 0

    def row(cells, widths):
        return "  ".join(str(c)[:w].ljust(w) for c, w in zip(cells, widths))

    for entry in snap["projects"]:
        tp = entry["project"]
        pid = (items.get(tp["id"]) or {}).get("id")
        print(f"\n## {tp['name']} (Tuff {tp['key']}) -> {PROJECTS[tp['slug']]}")
        if not pid:
            print("  not moved yet")
            bad += 1
            continue
        mp = magoris.get(f"/api/projects/{pid}")
        m_lists = {x["id"]: x for x in magoris.get(f"/api/projects/{pid}/lists").get("lists", [])}
        m_tasks = {}
        for r in magoris.pages(f"/api/projects/{pid}/tasks?limit=500", "tasks"):
            m_tasks[r["id"]] = with_comments(magoris, "tasks", r["id"], magoris.get(f"/api/tasks/{r['id']}"))
        m_files = {}
        for r in magoris.pages(f"/api/projects/{pid}/files", "files"):
            m_files[r["id"]] = with_comments(magoris, "files", r["id"], magoris.get(f"/api/files/{r['id']}")) | {"row": r}
        m_posts = magoris.pages(f"/api/projects/{pid}/posts", "posts")
        t_lists = {x["id"]: x for x in entry["lists"]}

        def kinds(lists, labels, cycles, members, tasks, files, posts):
            docs = [f for f in files if f["row"].get("is_document")]
            ups = [f for f in files if f["row"].get("content_type") and not f["row"].get("is_document")]
            links = [f for f in files if (f.get("file") or {}).get("url") and not f["row"].get("content_type") and not f["row"].get("is_document")]
            return {"lists": len(lists), "labels": len(labels), "sprints": len(cycles), "members": len(members),
                    "tasks": len([t for t in tasks if not t["task"].get("parent_id")]),
                    "subtasks": len([t for t in tasks if t["task"].get("parent_id")]),
                    "task comments": sum(len(t.get("comments") or []) for t in tasks),
                    "documents": len(docs), "uploads": len(ups), "links": len(links),
                    "file comments": sum(len(f.get("comments") or []) for f in files),
                    "announcements": len(posts),
                    "attachments shown": sum(attachment_count(t) for t in tasks) + sum(attachment_count(f) for f in files)}
        t_k = kinds(entry["lists"], entry["labels"], entry["cycles"], entry["members"], entry["tasks"], entry["files"], entry["posts"])
        m_k = kinds(m_lists.values(), magoris.get(f"/api/projects/{pid}/labels").get("labels", []),
                    magoris.get(f"/api/projects/{pid}/cycles").get("cycles", []),
                    magoris.get(f"/api/projects/{pid}/members").get("members", []), list(m_tasks.values()), list(m_files.values()), m_posts)
        w = (18, 6, 8, 4)
        print(row(("kind", "Tuff", "Magoris", ""), w))
        for k in t_k:
            same = t_k[k] == m_k[k]
            bad += not same
            print(row((k, t_k[k], m_k[k], "ok" if same else "DIFF"), w))
        chat = sum(len(c["messages"]) for c in snap["conversations"] if c["conversation"].get("project_id") == tp["id"])
        print(row(("chat messages", chat, "-", "not moved"), w))

        w = (8, 8, 34, 16, 5, 5, 5, 6, 4)
        print("\n" + row(("Tuff", "Magoris", "title", "list", "done", "comm", "att", "on", ""), w))
        for data in sorted(entry["tasks"], key=lambda d: d["task"]["number"]):
            t = data["task"]
            twin = items.get(t["id"]) or {}
            m = m_tasks.get(twin.get("id") or "")
            if not m:
                bad += 1
                print(row((f"{tp['key']}-{t['number']}", "-", t["title"], "", "", "", "", "", "MISSING"), w))
                continue
            mt = m["task"]
            checks = {
                "title": t["title"] == mt["title"],
                "list": t_lists.get(t.get("list_id"), {}).get("name") == m_lists.get(mt.get("list_id"), {}).get("name"),
                "done": bool(t.get("completed_at")) == bool(mt.get("completed_at")),
                "comments": len(data.get("comments") or []) == len(m.get("comments") or []),
                "attachments": attachment_count(data) == attachment_count(m),
                "on": sorted(tuff_names.get(a, "") for a in t.get("assignee_ids") or []) == sorted(names.get(a, "") for a in mt.get("assignee_ids") or []),
                "labels": sorted(x["name"] for x in t.get("labels") or []) == sorted(x["name"] for x in mt.get("labels") or []),
                "priority, due": (t.get("priority"), t.get("due_on")) == (mt.get("priority"), mt.get("due_on")),
                "parent": (items.get(t.get("parent_id") or "") or {}).get("id") == mt.get("parent_id"),
            }
            wrong = [k for k, ok in checks.items() if not ok]
            bad += bool(wrong)
            print(row((f"{tp['key']}-{t['number']}", f"{mp['key']}-{mt['number']}", t["title"],
                       m_lists.get(mt.get("list_id"), {}).get("name"), "yes" if mt.get("completed_at") else "no",
                       f"{len(data.get('comments') or [])}/{len(m.get('comments') or [])}",
                       f"{attachment_count(data)}/{attachment_count(m)}",
                       ",".join(names.get(a, "?")[:6] for a in mt.get("assignee_ids") or []) or "-",
                       "ok" if not wrong else "DIFF " + ",".join(wrong)), w))
        extra = set(m_tasks) - {(items.get(d["task"]["id"]) or {}).get("id") for d in entry["tasks"]}
        if extra:
            bad += 1
            print(f"  in Magoris and not from Tuff: {', '.join(str(m_tasks[x]['task']['number']) for x in extra)}")

        w = (4, 4, 30, 8, 8, 6, 10, 4)
        print("\n" + row(("Tuff", "Mag.", "file", "kind", "words T", "M", "for agents", ""), w))
        for data in sorted(entry["files"], key=lambda d: d["file"].get("number") or 0):
            f, row_ = data["file"], data["row"]
            m = m_files.get((items.get(f["id"]) or {}).get("id") or "")
            kind = "document" if row_.get("is_document") else "upload" if row_.get("content_type") else "link"
            if not m:
                bad += 1
                print(row((f.get("number"), "-", f.get("name"), kind, "", "", "", "MISSING"), w))
                continue
            mf = m.get("file") or {}
            t_len, m_len = len(words(f.get("body"))), len(words(mf.get("body")))
            line_len = len(words(attribution("x", "2026-01-01T00:00:00Z"))) - 1 + len(f.get("author_name") or "")
            close = abs(m_len - t_len) <= max(20, line_len + 5, t_len // 50)
            size_ok = kind != "upload" or str(mf.get("size_bytes")) == str(f.get("size_bytes"))
            fa = bool(f.get("for_agents")) == bool(mf.get("for_agents"))
            ok = f.get("name") == mf.get("name") and close and size_ok and fa and len(data.get("comments") or []) == len(m.get("comments") or [])
            bad += not ok
            print(row((f.get("number"), mf.get("number"), f.get("name"), kind, t_len, m_len,
                       "yes" if mf.get("for_agents") else "no", "ok" if ok else "DIFF"), w))
        print(f"\n  document for agents: Tuff {(tp.get('for_agents') or {}).get('name')!r}, Magoris {(mp.get('for_agents') or {}).get('name')!r}")
        if bool(tp.get("for_agents")) != bool(mp.get("for_agents")):
            bad += 1
    print(f"\n{'everything matches' if not bad else f'{bad} difference(s)'}")
    return 1 if bad else 0


def uuid7() -> str:
    """A time-ordered id, as Magoris makes its own (uuidv7)."""
    value = (int(time.time() * 1000) << 80) | (0x7 << 76) | (uuid.uuid4().int & ((1 << 76) - 1))
    value = (value & ~(0xC << 60)) | (0x8 << 60)  # the variant bits
    return str(uuid.UUID(int=value))


def quote(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def owner_sql(snap: dict, state: Path, magoris: Api, after: bool) -> str:
    """The steps Magoris keeps from agents, as SQL for the server's database, to run as postgres after a
    pg_dump. Before the move: make a project that is not there yet (with Tuff's key, address, tools and
    mark, and its people), and move a new project's task counter past the numbers Tuff skipped before its
    first task. After the move: make the list that was Tuff's Triage the project's Triage, and mark the
    document for agents For agents. Each is what the owner's own click would write."""
    items = load(state / "map.json", {"items": {}})["items"]
    me = magoris.get("/api/me")
    workspace = (me.get("workspace") or {}).get("id")
    people = {p["name"]: p["actor_id"] for p in magoris.get("/api/people").get("people", [])}
    tuff_people = {p["actor_id"]: p["name"] for p in snap["people"]}
    owner = people[PEOPLE["Ovi Savescu"]]
    projects = {p["name"]: p for p in magoris.pages("/api/projects", "projects")}
    out = ["\\set ON_ERROR_STOP on", "begin;"]
    for entry in snap["projects"]:
        tp, name = entry["project"], PROJECTS[entry["project"]["slug"]]
        if not after:
            have = projects.get(name)
            pid = have["id"] if have else uuid7()
            if not have:
                tools = "array[" + ",".join(quote(t) for t in tp.get("tools") or ["posts", "tasks", "files", "messages"]) + "]::tool_kind[]"
                out.append(f"-- {name}: made as the owner makes it (projectWithItsPlaces), with Tuff's key and address")
                out.append(f"insert into project (id, workspace_id, name, description, tools, mark_icon, mark_tint, key, slug) values "
                           f"({quote(pid)}, {quote(workspace)}, {quote(name)}, {quote(tp.get('description'))}, {tools}, "
                           f"{quote(tp.get('mark_icon'))}, {quote(tp.get('mark_tint'))}, {quote(tp['key'])}, {quote(tp['slug'])});")
                out.append(f"insert into conversation (id, workspace_id, project_id, name) values ({quote(uuid7())}, {quote(workspace)}, {quote(pid)}, 'main');")
                for m in sorted(entry["members"], key=lambda m: m.get("agent") is True):
                    who = people.get(PEOPLE.get(tuff_people.get(m["actor_id"], m.get("name")), ""))
                    if who:
                        # An agent holds what connecting it gives (agent_connect): to make tasks and edit them.
                        rights = "array['task.create','edit.any']" if m.get("agent") else "default"
                        out.append(f"insert into project_member (id, workspace_id, project_id, actor_id, added_by, rights) values "
                                   f"({quote(uuid7())}, {quote(workspace)}, {quote(pid)}, {quote(who)}, {quote(owner)}, {rights});")
            first = min((d["task"]["number"] for d in entry["tasks"]), default=1)
            if first > 1:
                out.append(f"-- {name}: Tuff's first task is {tp['key']}-{first}; numbers below it were deleted there")
                out.append(f"update project set task_seq = {first - 1} where id = {quote(pid)} and task_seq < {first - 1} "
                           f"and not exists (select 1 from task where project_id = {quote(pid)});")
        else:
            for tl in entry["lists"]:
                mine = items.get(tl["id"]) or {}
                if tl.get("intake") and mine.get("id"):
                    out.append(f"-- {name}: {' '.join(str(tl['name']).split())} is the project's Triage, as in Tuff")
                    out.append(f"update task_list set intake = true, updated_at = now() where id = {quote(mine['id'])} and not exists "
                               f"(select 1 from task_list o where o.project_id = task_list.project_id and o.intake and o.deleted_at is null);")
            doc = (tp.get("for_agents") or {}).get("id")
            mine = items.get(doc or "") or {}
            if mine.get("id"):
                out.append(f"-- {name}: {(tp.get('for_agents') or {}).get('name')!r} is For agents, as in Tuff")
                out.append(f"update file set for_agents = (id = {quote(mine['id'])}) where project_id = (select project_id from file "
                           f"where id = {quote(mine['id'])}) and (for_agents or id = {quote(mine['id'])});")
    out.append("commit;")
    return "\n".join(out) + "\n"


def inventory(snap: dict) -> None:
    print(f"Tuff, read {snap['read_at']} as {snap['read_as']}")
    for entry in snap["projects"]:
        tp = entry["project"]
        files = entry["files"]
        tasks = entry["tasks"]
        counts = {
            "lists": len(entry["lists"]), "labels": len(entry["labels"]), "sprints": len(entry["cycles"]),
            "members": len(entry["members"]),
            "tasks": len([t for t in tasks if not t["task"].get("parent_id")]),
            "subtasks": len([t for t in tasks if t["task"].get("parent_id")]),
            "task comments": sum(len(t.get("comments") or []) for t in tasks),
            "documents": len([f for f in files if f["row"].get("is_document")]),
            "uploads": len([f for f in files if f["row"].get("content_type") and not f["row"].get("is_document")]),
            "links": len([f for f in files if (f.get("file") or {}).get("url") and not f["row"].get("content_type") and not f["row"].get("is_document")]),
            "file comments": sum(len(f.get("comments") or []) for f in files),
            "announcements": len(entry["posts"]),
            "chat messages": sum(len(c["messages"]) for c in snap["conversations"] if c["conversation"].get("project_id") == tp["id"]),
            "feed events": len(entry["activity"]),
            "deleted tasks": len([e for e in entry["activity"] if e.get("action") == "task.delete"]),
        }
        print(f"\n{tp['name']} ({tp['key']}): " + ", ".join(f"{k} {v}" for k, v in counts.items()))
        print(f"  document for agents: {(tp.get('for_agents') or {}).get('name')}")
    rooms = [c for c in snap["conversations"] if not c["conversation"].get("project_id")]
    print(f"\noutside the projects: {len(rooms)} conversation(s), {sum(len(c['messages']) for c in rooms)} message(s)")


def main() -> int:
    parser = argparse.ArgumentParser(description="Move the STB-R and AI Business OS projects from Tuff to Magoris.")
    parser.add_argument("what", choices=["snapshot", "inventory", "move", "verify", "owner-sql"])
    parser.add_argument("--after", action="store_true", help="owner-sql: the steps after the move, not before")
    parser.add_argument("--state", type=Path, default=STATE, help=f"where the snapshot and the map live (default {STATE})")
    parser.add_argument("--from-backup", type=Path, help="snapshot: a tuff-backup folder instead of Tuff's API")
    parser.add_argument("--dry-run", action="store_true", help="move: say what would be written and write nothing")
    args = parser.parse_args()
    state = args.state.expanduser()
    state.mkdir(parents=True, exist_ok=True)
    state.chmod(0o700)
    os.umask(0o077)
    if args.what == "snapshot":
        if args.from_backup:
            snap = from_backup(args.from_backup.expanduser(), state)
        else:
            snap = snapshot(Api(TUFF, secret("TUFF_BACKUP_TOKEN"), "tuff", read_only=True), state)
        if (state / "tuff.json").exists():
            (state / "tuff.json").replace(state / f"tuff.{datetime.now():%Y%m%d-%H%M%S}.json")
        save(state / "tuff.json", snap)
        inventory(snap)
        return 0
    snap = load(state / "tuff.json")
    if snap is None:
        raise SystemExit("tuff-to-magoris: no snapshot yet; run `snapshot` first")
    missing = sorted(set(PROJECTS) - {e["project"]["slug"] for e in snap.get("projects") or []})
    if missing:
        raise SystemExit(f"tuff-to-magoris: the snapshot has no Tuff project {', '.join(missing)}")
    if args.what == "inventory":
        inventory(snap)
        return 0
    if args.what == "owner-sql":
        print(owner_sql(snap, state, Api(MAGORIS, secret("MAGORIS_TOKEN_CLAUDE"), "magoris", read_only=True), args.after), end="")
        return 0
    if args.what == "verify":
        return verify(snap, state, Api(MAGORIS, secret("MAGORIS_TOKEN_CLAUDE"), "magoris", read_only=True))
    Mover(snap, state, args.dry_run).move()
    return 0


if __name__ == "__main__":
    sys.exit(main())
