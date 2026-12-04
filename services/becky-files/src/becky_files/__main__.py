"""Run the service: python -I -m becky_files (the systemd unit does this; 127.0.0.1 only)."""

import logging
import os

import uvicorn

from .app import create_app
from .settings import from_environ


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    # httpx logs every address it calls; a Stripe invoice_pdf address works as a key to that PDF.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = from_environ()
    logging.getLogger("becky-files").info(
        "root %s; gmail %s; stripe %s", settings.root,
        "set up" if settings.gmail_ready else "not set up", "set up" if settings.stripe_ready else "not set up")
    port = int(os.environ.get("BECKY_FILES_PORT", "8770"))
    # Access log off: request lines name nothing secret, but they are noise in the journal.
    uvicorn.run(create_app(settings), host="127.0.0.1", port=port, access_log=False, log_level="info")


if __name__ == "__main__":
    main()
