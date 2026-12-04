"""Proton Drive through Proton's own CLI (`proton-drive`), inside one root folder.

Paths Becky gives are relative to the root ("Octombrie 2026/Stripe"). Nothing outside the root is
reached, and this module has no way to delete, trash, move, rename, share or replace: a file whose
name is already in the folder is skipped, never overwritten. One CLI call at a time.
"""

import asyncio
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from .settings import Settings

TEXT_SUFFIXES = {".csv", ".txt", ".md", ".json", ".xml", ".html", ".htm", ".tsv"}
# One name: no slashes, no control characters, no "." or "..".
BAD_NAME = re.compile(r"[/\\\x00-\x1f]")


class DriveError(Exception):
    """Said to Becky as it is: never holds a secret."""


@dataclass(frozen=True)
class Item:
    name: str
    type: str  # "file" or "folder"
    size: int | None

    def as_dict(self) -> dict:
        return {"name": self.name, "type": self.type, **({"size": self.size} if self.size is not None else {})}


def parts(path: str) -> list[str]:
    """The names of a relative path; refuses anything that could leave the root."""
    path = (path or "").strip()
    if path.startswith("/") or path.startswith("~"):
        raise DriveError(f"'{path}': give a path inside the root folder, like 'Octombrie 2026/Stripe', not an absolute one")
    names = [p for p in path.split("/") if p != ""]
    for n in names:
        if n in (".", "..") or BAD_NAME.search(n):
            raise DriveError(f"'{path}': '{n}' is not allowed in a path")
    return names


def check_name(name: str) -> str:
    name = (name or "").strip()
    if not name or name in (".", "..") or BAD_NAME.search(name) or len(name) > 200:
        raise DriveError(f"'{name}' is not a file name that can be used")
    return name


def _name_of(node: dict) -> str:
    n = node.get("name")
    if isinstance(n, dict):
        return n.get("value") or ""
    return n if isinstance(n, str) else ""


class Drive:
    def __init__(self, settings: Settings):
        self.s = settings
        self._lock = asyncio.Lock()
        # Folder listings, kept a minute: each CLI call takes seconds, and a month makes hundreds of
        # checks of the same few folders. A write forgets the folders it touched.
        self._cache: dict[str, tuple[float, list[Item]]] = {}

    def _forget(self, rel: str) -> None:
        self._cache.pop("/".join(parts(rel)), None)

    def remote(self, rel: str) -> str:
        return "/".join([self.s.root, *parts(rel)])

    async def _cli(self, *args: str) -> str:
        env = dict(self.s.proton_env or {})
        env.setdefault("PATH", "/usr/bin:/bin")
        async with self._lock:
            proc = await asyncio.create_subprocess_exec(
                self.s.proton_drive, *args, "--json",
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
            try:
                out, err = await asyncio.wait_for(proc.communicate(), self.s.cli_timeout_seconds)
            except asyncio.CancelledError:
                # The caller ran out of time: the CLI call must not go on behind its back.
                proc.kill()
                await proc.wait()
                raise
            except TimeoutError:
                proc.kill()
                await proc.wait()
                raise DriveError(f"Proton Drive did not answer within {int(self.s.cli_timeout_seconds)} s ({args[0]} {args[1]})")
        if proc.returncode != 0:
            text = (err or out).decode("utf-8", "replace").strip()
            if re.search(r"not (logged|signed) in|please (log|sign) in|unauthori[sz]ed|session (has )?expired", text, re.I):
                raise DriveError("Proton Drive is not signed in on the server; Ovi signs in again with scripts/becky-wizard.sh (stage Proton). " + text[-300:])
            raise DriveError(f"Proton Drive: {text[-500:] or 'exit ' + str(proc.returncode)}")
        return out.decode("utf-8", "replace")

    async def items(self, rel: str, fresh: bool = False) -> list[Item]:
        key = "/".join(parts(rel))
        hit = self._cache.get(key)
        if hit and not fresh and time.monotonic() - hit[0] < 60:
            return hit[1]
        out = await self._cli("filesystem", "list", self.remote(rel))
        try:
            nodes = json.loads(out or "[]")
        except json.JSONDecodeError as e:
            raise DriveError(f"Proton Drive's list was not JSON: {out[:200]}") from e
        items = []
        for node in nodes:
            rev = node.get("activeRevision") or {}
            size = rev.get("claimedSize") if isinstance(rev, dict) else None
            kind = "folder" if node.get("type") == "folder" else "file"
            items.append(Item(_name_of(node) or node.get("uid", "?"), kind, size if isinstance(size, int) else None))
        items.sort(key=lambda i: (i.type != "folder", i.name.lower()))
        self._cache[key] = (time.monotonic(), items)
        return items

    async def exists(self, rel_folder: str, name: str, fresh: bool = False) -> Item | None:
        try:
            items = await self.items(rel_folder, fresh)
        except DriveError:
            return None
        return next((i for i in items if i.name == name), None)

    async def make_folder(self, rel: str) -> list[str]:
        """Makes each missing folder of the path; what it made."""
        made, so_far = [], []
        for name in parts(rel):
            here = await self.exists("/".join(so_far), name)
            if here is None:
                try:
                    await self._cli("filesystem", "create-folder", self.remote("/".join(so_far)), name)
                    made.append("/".join([*so_far, name]))
                except DriveError:
                    # Made since the parent's listing was kept: look again, uncached, before failing.
                    here = await self.exists("/".join(so_far), name, fresh=True)
                    if here is None:
                        raise
                self._forget("/".join(so_far))
            if here is not None and here.type != "folder":
                raise DriveError(f"'{'/'.join([*so_far, name])}' is a file, not a folder")
            so_far.append(name)
        return made

    async def read_bytes(self, rel: str) -> tuple[str, bytes]:
        names = parts(rel)
        if not names:
            raise DriveError("give a file, not the root folder")
        with tempfile.TemporaryDirectory(prefix="becky-") as tmp:
            await self._cli("filesystem", "download", self.remote(rel), tmp)
            files = [p for p in Path(tmp).rglob("*") if p.is_file()]
            if not files:
                raise DriveError(f"'{rel}' gave no file (is it a folder?)")
            f = files[0]
            if f.stat().st_size > self.s.max_file_bytes:
                raise DriveError(f"'{rel}' is larger than {self.s.max_file_bytes} bytes")
            return f.name, f.read_bytes()

    async def read_text(self, rel: str) -> str:
        name, data = await self.read_bytes(rel)
        # pdftotext can take seconds: off the event loop, so other calls go on meanwhile.
        return await asyncio.to_thread(text_of, name, data, self.s.max_read_chars)

    async def put(self, rel_folder: str, name: str, data: bytes, checked: bool = False) -> str:
        """Saves new bytes as folder/name; 'saved' or 'already there'. Never replaces. checked: the caller has
        just listed the folder without the cache and the name was not there (the upload still skips one)."""
        name = check_name(name)
        if len(data) > self.s.max_file_bytes:
            raise DriveError(f"'{name}' is larger than {self.s.max_file_bytes} bytes")
        if not checked and await self.exists(rel_folder, name, fresh=True) is not None:
            return "already there, left as it is"
        await self.make_folder(rel_folder)
        with tempfile.TemporaryDirectory(prefix="becky-") as tmp:
            local = Path(tmp) / name
            local.write_bytes(data)
            # skip: the backstop, should the file have appeared since the check above.
            await self._cli("filesystem", "upload", str(local), self.remote(rel_folder), "-f", "skip", "-t")
        self._forget(rel_folder)
        return "saved"

    async def copy(self, rel_source: str, rel_folder: str) -> str:
        names = parts(rel_source)
        if not names:
            raise DriveError("give a file to copy")
        src_folder, name = "/".join(names[:-1]), names[-1]
        found = await self.exists(src_folder, name, fresh=True)
        if found is None:
            raise DriveError(f"no '{rel_source}'")
        if found.type != "file":
            raise DriveError(f"'{rel_source}' is a folder; only files are copied")
        if await self.exists(rel_folder, name, fresh=True) is not None:
            return "already there, left as it is"
        await self.make_folder(rel_folder)
        await self._cli("filesystem", "copy", self.remote(rel_source), self.remote(rel_folder))
        self._forget(rel_folder)
        return "copied"


def text_of(name: str, data: bytes, limit: int) -> str:
    suffix = os.path.splitext(name)[1].lower()
    if suffix == ".pdf":
        if not shutil.which("pdftotext"):
            raise DriveError("pdftotext is not installed on the server")
        with tempfile.NamedTemporaryFile(suffix=".pdf") as f:
            f.write(data)
            f.flush()
            r = subprocess.run(["pdftotext", "-layout", f.name, "-"], capture_output=True, text=True, timeout=60)
        if r.returncode != 0:
            raise DriveError(f"pdftotext could not read '{name}': {r.stderr.strip()[:200] or 'exit ' + str(r.returncode)}")
        text = r.stdout
        if not text.strip():
            text = "(this PDF has no text layer: it is a scan or an image)"
    elif suffix in TEXT_SUFFIXES:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
    else:
        return f"({name}: {len(data)} bytes, not a text or PDF file)"
    if len(text) > limit:
        text = text[:limit] + f"\n… (cut at {limit} characters of {len(text)})"
    return text
