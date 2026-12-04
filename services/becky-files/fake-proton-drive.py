#!/usr/bin/env python3
"""A stand-in for Proton's `proton-drive` CLI, for check.py only: the same commands and JSON shapes
the service uses (cli/v0.9.0), over a local folder (FAKE_DRIVE, which plays /my-files). Every call is
appended to FAKE_DRIVE_LOG, so the checks can see that nothing but these commands ever ran."""

import json
import os
import shutil
import sys
from pathlib import Path

root = Path(os.environ["FAKE_DRIVE"])
with open(os.environ["FAKE_DRIVE_LOG"], "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\n")
args = [a for a in sys.argv[1:] if a not in ("--json", "-t")]
if "-f" in args:
    i = args.index("-f")
    del args[i:i + 2]


def local(remote: str) -> Path:
    if not remote.startswith("/my-files"):
        sys.exit(f"Path type not supported: {remote}")
    return root / remote[len("/my-files"):].lstrip("/")


def fail(msg: str):
    print(msg, file=sys.stderr)
    sys.exit(1)


group, cmd, rest = args[0], args[1], args[2:]
if os.environ.get("FAKE_DRIVE_SIGNED_OUT"):
    fail("You are not logged in. Run proton-drive auth login.")
if (group, cmd) == ("filesystem", "list"):
    p = local(rest[0])
    if not p.is_dir():
        fail(f"Node not found: {rest[0]}")
    print(json.dumps([{"uid": f"u-{c.name}", "name": {"ok": True, "value": c.name},
                       "type": "folder" if c.is_dir() else "file",
                       **({} if c.is_dir() else {"activeRevision": {"claimedSize": c.stat().st_size}})}
                      for c in sorted(p.iterdir())]))
elif (group, cmd) == ("filesystem", "create-folder"):
    parent = local(rest[0])
    if not parent.is_dir():
        fail(f"Node not found: {rest[0]}")
    (parent / rest[1]).mkdir()
    print(json.dumps({"ok": True}))
elif (group, cmd) == ("filesystem", "upload"):
    src, parent = Path(rest[0]), local(rest[1])
    if not parent.is_dir():
        fail(f"Node not found: {rest[1]}")
    if not (parent / src.name).exists():
        shutil.copy(src, parent / src.name)
    print(json.dumps({"uploaded": 1}))
elif (group, cmd) == ("filesystem", "download"):
    src = local(rest[0])
    if not src.is_file():
        fail(f"Node not found: {rest[0]}")
    shutil.copy(src, Path(rest[1]) / src.name)
    print(json.dumps({"downloaded": 1}))
elif (group, cmd) == ("filesystem", "copy"):
    src, parent = local(rest[0]), local(rest[1])
    shutil.copy(src, parent / src.name)
    print(json.dumps({"ok": True}))
else:
    fail(f"fake proton-drive: '{group} {cmd}' is not a command the service may use")
