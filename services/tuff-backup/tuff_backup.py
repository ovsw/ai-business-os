"""Nightly copy of everything a Tuff token can read, as files.

Reads Tuff's API (https://usetuff.com/api, docs/api.md of github.com/usetuff/tuff) with one
token and writes one dated folder:

  <dir>/<date>/manifest.json            when, how much, and every read that failed
  <dir>/<date>/workspace.json           the workspace, its people and the projects' list
  <dir>/<date>/conversations/<id>.json  each room or direct conversation with all its messages
  <dir>/<date>/projects/<slug>/project.json   the project, members, lists, labels, sprints
  <dir>/<date>/projects/<slug>/activity.json  its feed
  <dir>/<date>/projects/<slug>/tasks/<KEY>-<n>.json   a task whole: body, steps, time, comments
  <dir>/<date>/projects/<slug>/tasks/<KEY>-<n>.md     its title and words, to read without tools
  <dir>/<date>/projects/<slug>/files/<n>.json         a document, upload or link, with comments
  <dir>/<date>/projects/<slug>/files/<n>.md           a document's words
  <dir>/<date>/projects/<slug>/files/<n>-<name>       an upload's bytes
  <dir>/<date>/projects/<slug>/posts/<n>.json         an announcement with comments

The token sees only the projects it was given, so a project its agent is not on is not in the
backup: the manifest lists the projects that are.

The folder is written as <date>.partial and renamed when done, so a folder without that ending
is a finished run. A read that fails is retried, then written to the manifest; the run goes on
and ends with exit code 1. When that day already has a folder, such a run is kept beside it as
<date>.incomplete and the earlier one stays. Folders older than --keep days are removed after
a clean run. One run at a time: a second one in the same folder exits 2 and touches nothing.

Only the standard library. Settings come from the command line; the token from TUFF_BACKUP_TOKEN.
"""

import argparse
import fcntl
import http.client
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path

PAGE_LIMIT = 200  # pages of one listing, so a cursor that never ends cannot run for ever
MAX_UPLOAD = 200 * 1024 * 1024  # bytes; a larger upload is listed in the manifest, not copied
AGENT = "tuff-backup"  # Tuff's front door refuses Python's own client name (403)
DATED = re.compile(r"\d{4}-\d{2}-\d{2}")


class Tuff:
    """GET with the token: a pause between calls (300 a minute allowed), three tries each."""

    def __init__(self, base: str, token: str, pause: float = 0.25):
        self.base = base.rstrip("/")
        self.token = token
        self.pause = pause
        self.calls = 0
        self.failed: list[dict] = []

    def _fetch(self, url: str, headers: dict, target: Path | None = None) -> bytes | int:
        """The body behind `url`, read inside the tries: its bytes, or with `target` its size on disk."""
        last = None
        for attempt in range(3):
            time.sleep(self.pause if attempt == 0 else self.pause + 2 * attempt)
            self.calls += 1
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                    if target is None:
                        return r.read()
                    with target.open("wb") as out:
                        shutil.copyfileobj(r, out)
                    declared = r.headers.get("content-length")
                    size = target.stat().st_size
                    if declared is not None and declared.isdigit() and int(declared) != size:
                        raise http.client.IncompleteRead(b"", int(declared) - size)
                    return size
            except urllib.error.HTTPError as error:
                last = f"status {error.code}"
                if error.code not in (429, 500, 502, 503, 504):
                    break
            except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError) as error:
                last = type(error).__name__
        raise OSError(last or "failed")

    def _headers(self, url: str) -> dict:
        """The client name, and the token only for Tuff's own address: a storage link gets none."""
        there, here = urllib.parse.urlsplit(url), urllib.parse.urlsplit(self.base)
        own = (there.scheme, there.netloc) == (here.scheme, here.netloc)
        return {"user-agent": AGENT} | ({"authorization": f"Bearer {self.token}"} if own else {})

    def get(self, path: str, what: str):
        """The JSON at `path`, or None with the failure noted under `what`."""
        url = self.base + path
        try:
            return json.loads(self._fetch(url, self._headers(url) | {"accept": "application/json"}))
        except (OSError, ValueError) as error:
            self.failed.append({"what": what, "error": str(error)})
            return None

    def pages(self, path: str, key: str, what: str, cursor_name: str = "cursor") -> list:
        """Every item of a paged listing: `key` holds the items, next_cursor the way on."""
        items, cursor = [], None
        for _ in range(PAGE_LIMIT):
            sep = "&" if "?" in path else "?"
            page = self.get(path + (f"{sep}{cursor_name}={urllib.parse.quote(cursor)}" if cursor else ""), what)
            if not isinstance(page, dict):
                return items
            items += page.get(key) or []
            cursor = page.get("next_cursor")
            if not cursor:
                return items
        self.failed.append({"what": what, "error": f"more than {PAGE_LIMIT} pages: the rest was not read"})
        return items

    def download(self, link: str, target: Path, what: str, expected: int | None = None) -> int | None:
        """Bytes behind a file's link (absolute, or relative to Tuff). None when it failed or came short."""
        url = urllib.parse.urljoin(self.base + "/", link)
        try:
            size = self._fetch(url, self._headers(url), target)
            if expected and size != expected:
                raise OSError(f"{size} bytes arrived, {expected} expected")
            return size
        except OSError as error:
            target.unlink(missing_ok=True)
            self.failed.append({"what": what, "error": str(error)})
            return None


def words(node) -> str:
    """The text of a Tuff body (a tree of blocks), one line a block. Good enough to read and search."""
    if isinstance(node, str):
        return node
    if not isinstance(node, dict):
        return ""
    if node.get("type") == "text":
        return str(node.get("text", ""))
    parts = [words(child) for child in node.get("content") or []]
    block = node.get("type") in ("paragraph", "heading", "listItem", "codeBlock", "blockquote", "tableRow")
    inline = all(isinstance(c, dict) and c.get("type") == "text" for c in node.get("content") or [])
    text = ("" if inline else "\n").join(p for p in parts if p)
    return text + ("\n" if block and text else "")


def safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-.")[:80] or "file"


def write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, str):
        path.write_text(data)
    else:
        path.write_text(json.dumps(data, indent=1, ensure_ascii=False, sort_keys=True) + "\n")


def with_comments(tuff: Tuff, kind: str, item_id: str, data: dict, what: str) -> dict:
    """The read of a task, post or file with the comments it did not carry put in front."""
    earlier = data.get("comments_earlier")
    for _ in range(PAGE_LIMIT):
        if not earlier:
            break
        page = tuff.get(f"/api/{kind}/{item_id}/comments?before={urllib.parse.quote(str(earlier))}", what)
        if not isinstance(page, dict):
            earlier = None
            break
        data["comments"] = (page.get("comments") or []) + (data.get("comments") or [])
        earlier = page.get("next_cursor")
    if earlier:
        tuff.failed.append({"what": what, "error": f"more than {PAGE_LIMIT} pages: the rest was not read"})
    data.pop("comments_earlier", None)
    return data


def comment_lines(data: dict) -> str:
    lines = [f"- {c.get('author_name') or c.get('author_id')}, {c.get('created_at')}: {words(c.get('body')).strip()}"
             for c in data.get("comments") or []]
    return ("\n## Comments\n\n" + "\n".join(lines) + "\n") if lines else ""


def backup_project(tuff: Tuff, project: dict, folder: Path) -> dict:
    pid, key = project["id"], project.get("key") or "T"
    what = f"project {project.get('slug')}"
    detail = tuff.get(f"/api/projects/{pid}", what) or project
    parts = {name: (tuff.get(f"/api/projects/{pid}/{name}", f"{what} {name}") or {}).get(name, [])
             for name in ("members", "lists", "labels", "cycles")}
    write(folder / "project.json", {"project": detail, **parts})
    write(folder / "activity.json", tuff.pages(f"/api/activity?project={pid}", "events", f"{what} activity"))
    counts = {"tasks": 0, "files": 0, "uploads": 0, "posts": 0}

    for row in tuff.pages(f"/api/projects/{pid}/tasks?limit=500", "tasks", f"{what} tasks"):
        name = f"{key}-{row.get('number')}"
        data = tuff.get(f"/api/tasks/{row['id']}", f"task {name}")
        if not isinstance(data, dict):
            continue
        data = with_comments(tuff, "tasks", row["id"], data, f"task {name} comments")
        for field in ("files", "displays"):  # signed links, dead within hours
            data.pop(field, None)
        task = data.get("task") or {}
        write(folder / "tasks" / f"{name}.json", data)
        write(folder / "tasks" / f"{name}.md", f"# {name} {task.get('title', '')}\n\n{words(task.get('body'))}{comment_lines(data)}")
        counts["tasks"] += 1

    for row in tuff.pages(f"/api/projects/{pid}/files", "files", f"{what} files"):
        number = row.get("number")
        data = tuff.get(f"/api/files/{row['id']}", f"file {number}")
        if not isinstance(data, dict):
            continue
        data = with_comments(tuff, "files", row["id"], data, f"file {number} comments")
        file = data.get("file") or {}
        if row.get("is_document") or row.get("content_type"):
            file.pop("url", None)  # a signed link, dead within hours; a link item's url is where it points, and stays
        write(folder / "files" / f"{number}.json", data)
        counts["files"] += 1
        if row.get("is_document"):
            write(folder / "files" / f"{number}.md", f"# {file.get('name', '')}\n\n{words(file.get('body'))}{comment_lines(data)}")
        elif row.get("content_type"):  # an upload; a link has neither a body nor a type
            try:  # Tuff gives the size as text for some uploads
                size = max(int(row.get("size_bytes") or 0), 0)
            except (TypeError, ValueError):
                size = 0  # not known: copied, with only the server's own length to check against
            label = f"upload {number} {row.get('name')}"
            if size > MAX_UPLOAD:
                tuff.failed.append({"what": label, "error": f"not copied: {size} bytes is over the limit"})
                continue
            link = tuff.get(f"/api/files/{row['id']}/url", label)
            if isinstance(link, dict) and link.get("url"):
                target = folder / "files" / f"{number}-{safe(row.get('name') or '')}"
                if tuff.download(link["url"], target, label, size or None) is not None:
                    counts["uploads"] += 1

    for row in tuff.pages(f"/api/projects/{pid}/posts", "posts", f"{what} posts"):
        data = tuff.get(f"/api/posts/{row['id']}", f"post {row.get('number')}")
        if isinstance(data, dict):
            write(folder / "posts" / f"{row.get('number')}.json", with_comments(tuff, "posts", row["id"], data, "post comments"))
            counts["posts"] += 1
    return counts


def run(tuff: Tuff, out: Path, keep_days: int, today: str) -> int:
    out.mkdir(parents=True, exist_ok=True)
    out.chmod(0o700)
    with (out / ".lock").open("w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("tuff-backup: another run is at work in this folder; nothing touched", file=sys.stderr)
            return 2
        return locked_run(tuff, out, keep_days, today)


def locked_run(tuff: Tuff, out: Path, keep_days: int, today: str) -> int:
    partial = out / f"{today}.partial"
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir()

    me = tuff.get("/api/me", "workspace")
    if not isinstance(me, dict):  # no token, a wrong one, or Tuff down: nothing worth keeping
        shutil.rmtree(partial, ignore_errors=True)
        print(f"tuff-backup: could not read the workspace ({tuff.failed[-1]['error']}); nothing written", file=sys.stderr)
        return 2
    projects = tuff.pages("/api/projects", "projects", "projects")
    people = (tuff.get("/api/people", "people") or {}).get("people", [])
    write(partial / "workspace.json", {"me": me, "people": people, "projects": projects})

    conversations = (tuff.get("/api/conversations", "conversations") or {}).get("conversations", [])
    for room in conversations:
        messages = tuff.pages(f"/api/conversations/{room['id']}/messages", "messages", f"conversation {room.get('name')}")
        write(partial / "conversations" / f"{room['id']}.json", {"conversation": room, "messages": messages})

    counts = {}
    for project in projects:
        slug = safe(project.get("slug") or project["id"])
        counts[slug] = backup_project(tuff, project, partial / "projects" / slug)

    write(partial / "manifest.json", {
        "finished_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "workspace": (me.get("workspace") or {}).get("name"),
        "read_as": (me.get("actor") or {}).get("name"),
        "projects": counts,
        "conversations": len(conversations),
        "calls": tuff.calls,
        "failed": tuff.failed,
    })
    final = out / today
    if tuff.failed and final.exists():  # an earlier run today is kept; this one goes beside it
        final = out / f"{today}.incomplete"
    shutil.rmtree(final, ignore_errors=True)
    partial.rename(final)
    total = {k: sum(c[k] for c in counts.values()) for k in ("tasks", "files", "uploads", "posts")}
    print(f"tuff-backup: {final} projects={len(counts)} " + " ".join(f"{k}={v}" for k, v in total.items())
          + f" conversations={len(conversations)} failed={len(tuff.failed)}")
    if tuff.failed:
        for failure in tuff.failed[:20]:
            print(f"tuff-backup: failed {failure['what']}: {failure['error']}", file=sys.stderr)
        return 1  # an incomplete run removes nothing older
    cutoff = (datetime.strptime(today, "%Y-%m-%d").replace(tzinfo=UTC) - timedelta(days=keep_days)).strftime("%Y-%m-%d")
    for old in out.iterdir():
        if old.is_dir() and DATED.fullmatch(old.name) and old.name < cutoff:
            shutil.rmtree(old, ignore_errors=True)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Copy everything a Tuff token can read into a dated folder.")
    parser.add_argument("--dir", required=True, type=Path, help="where the dated folders go")
    parser.add_argument("--keep", type=int, default=30, help="days of folders to keep (default 30)")
    parser.add_argument("--url", default="https://usetuff.com", help="Tuff's address")
    args = parser.parse_args()
    token = os.environ.get("TUFF_BACKUP_TOKEN", "").strip()
    if not token:
        print("tuff-backup: TUFF_BACKUP_TOKEN is not set", file=sys.stderr)
        return 2
    os.umask(0o077)
    return run(Tuff(args.url, token), args.dir.expanduser(), args.keep, datetime.now().strftime("%Y-%m-%d"))


if __name__ == "__main__":
    sys.exit(main())
