"""Files Ovi gives Becky in her Botons chat: read from a copy of her chat inbox (settings.chat_inbox).

Botons saves what Ovi attaches in Becky's workspace, `inbox/<date>-<name>`, readable only by Botons' own
user; a root unit on the server (server/becky-chat-inbox.*) copies each new file into chat_inbox, owned by
this service's user. Nothing here writes, moves or deletes there. A ZIP is read in place: its files are
listed inside it ("<zip>/<path in the ZIP>") and each is saved on its own, so the bank's ZIPs need no unpacking step.
"""

import zipfile
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path

from .drive import DriveError
from .settings import Settings

ZIP_MAX_FILES = 200


def _is_zip(name: str) -> bool:
    return name.lower().endswith(".zip")


class Chat:
    def __init__(self, settings: Settings):
        self.s = settings

    def _dir(self) -> Path:
        if not self.s.chat_inbox:
            raise DriveError("files from the chat are not set up on the server (no chat_inbox in becky-files.toml)")
        d = Path(self.s.chat_inbox)
        if not d.is_dir():
            raise DriveError("no file from the chat has reached the file service yet")
        return d

    def _file(self, name: str) -> Path:
        """A chat file by its exact name, as chat_files lists it: looked up among the files there, never built
        into a path."""
        for p in self._dir().iterdir():
            if p.name == name and not p.name.startswith(".") and p.is_file() and not p.is_symlink():
                if p.stat().st_size > self.s.max_file_bytes:
                    raise DriveError(f"'{name}' is larger than {self.s.max_file_bytes} bytes")
                return p
        have = ", ".join(f["name"] for f in self.files()[:20]) or "none"
        raise DriveError(f"no chat file '{name}'. The chat files are: {have}")

    def _members(self, data: bytes, zip_name: str) -> list[zipfile.ZipInfo]:
        try:
            z = zipfile.ZipFile(BytesIO(data))
        except zipfile.BadZipFile as e:
            raise DriveError(f"'{zip_name}' is not a ZIP that can be opened") from e
        infos = [i for i in z.infolist() if not i.is_dir() and not Path(i.filename).name.startswith((".", "__MACOSX"))
                 and "__MACOSX/" not in i.filename]
        if len(infos) > ZIP_MAX_FILES:
            raise DriveError(f"'{zip_name}' holds more than {ZIP_MAX_FILES} files")
        return infos

    def files(self) -> list[dict]:
        """The chat files, newest first; a ZIP with the names of the files in it."""
        out = []
        for p in self._dir().iterdir():
            if p.name.startswith(".") or not p.is_file() or p.is_symlink():
                continue
            st = p.stat()
            item = {"name": p.name, "size": st.st_size,
                    "received": datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%d %H:%M UTC")}
            if _is_zip(p.name) and st.st_size <= self.s.max_file_bytes:
                try:
                    item["contains"] = [{"name": f"{p.name}/{i.filename}", "saved_as": Path(i.filename).name,
                                         "size": i.file_size} for i in self._members(p.read_bytes(), p.name)]
                except DriveError as e:
                    item["contains_error"] = str(e)
            out.append((st.st_mtime, item))
        return [i for _, i in sorted(out, key=lambda x: x[0], reverse=True)]

    def read(self, name: str) -> tuple[str, bytes]:
        """One chat file's name and bytes; '<zip>/<path in the ZIP>' is one file inside a ZIP, its name then the
        last part of that path. Names are matched exactly as chat_files lists them."""
        name = name.removeprefix("inbox/")
        if "/" in name:
            zip_name, member = name.split("/", 1)  # a chat file's own name never holds a '/'
            if not _is_zip(zip_name):
                raise DriveError(f"'{name}': only a ZIP has files inside it")
            data = self._file(zip_name).read_bytes()
            info = next((i for i in self._members(data, zip_name) if i.filename == member), None)
            if info is None:
                raise DriveError(f"'{zip_name}' has no file '{member}'; chat_files lists the files in it")
            if info.file_size > self.s.max_file_bytes:
                raise DriveError(f"'{member}' is larger than {self.s.max_file_bytes} bytes")
            with zipfile.ZipFile(BytesIO(data)).open(info) as f:
                out = f.read(self.s.max_file_bytes + 1)
            if len(out) > self.s.max_file_bytes:
                raise DriveError(f"'{member}' is larger than {self.s.max_file_bytes} bytes")
            return Path(member).name, out
        p = self._file(name)
        return p.name, p.read_bytes()
