"""Settings: secrets from the environment (BECKY_*), the rest from the TOML file (BECKY_FILES_CONFIG).

Secrets: BECKY_FILES_TOKEN (what Botons sends), BECKY_GMAIL_CLIENT_ID, BECKY_GMAIL_CLIENT_SECRET,
BECKY_GMAIL_REFRESH_TOKEN, BECKY_STRIPE_KEY. On the server systemd reads them from
/etc/becky-files/secrets.env. A missing Gmail or Stripe key leaves those tools answering "not set up".

The addresses of Gmail, Google's token endpoint and Stripe can be changed only for the tests
(BECKY_GMAIL_API, BECKY_GOOGLE_TOKEN_URL, BECKY_STRIPE_API, BECKY_STRIPE_FILES).
"""

import os
import tomllib
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    token: str
    # The folder on Proton Drive everything happens in; nothing outside it is read or written.
    root: str = "/my-files/*Sorted/ROVST Export Contabilitate"
    proton_drive: str = "/usr/local/bin/proton-drive"
    # Environment for the Proton CLI (where it keeps its session).
    proton_env: Mapping[str, str] | None = None
    # A copy of Becky's Botons chat inbox, readable by this service (server/becky-chat-inbox.sh); "" = none.
    chat_inbox: str = ""
    max_read_chars: int = 60_000
    max_file_bytes: int = 25_000_000
    cli_timeout_seconds: float = 300.0
    report_timeout_seconds: float = 600.0
    gmail_client_id: str = ""
    gmail_client_secret: str = ""
    gmail_refresh_token: str = ""
    stripe_key: str = ""
    gmail_api: str = "https://gmail.googleapis.com/gmail/v1/users/me"
    google_token_url: str = "https://oauth2.googleapis.com/token"
    stripe_api: str = "https://api.stripe.com"
    stripe_files: str = "https://files.stripe.com"
    timezone: str = "Europe/Bucharest"

    @property
    def gmail_ready(self) -> bool:
        return bool(self.gmail_client_id and self.gmail_client_secret and self.gmail_refresh_token)

    @property
    def stripe_ready(self) -> bool:
        return bool(self.stripe_key)


def from_environ(env: Mapping[str, str] | None = None) -> Settings:
    env = os.environ if env is None else env
    path = env.get("BECKY_FILES_CONFIG", "")
    data = tomllib.loads(Path(path).read_text()) if path and Path(path).is_file() else {}
    files = data.get("files", {})
    token = env.get("BECKY_FILES_TOKEN", "")
    if len(token) < 24:
        raise SystemExit("becky-files: BECKY_FILES_TOKEN is missing or shorter than 24 characters")
    keep = ("HOME", "PATH", "LANG", "GNUPGHOME", "PASSWORD_STORE_DIR", "PROTON_DRIVE_CREDENTIALS_STORE",
            "PROTON_DRIVE_CACHE_DIR", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_CONFIG_HOME")
    return Settings(
        token=token,
        root=files.get("root", Settings.root).rstrip("/"),
        proton_drive=env.get("BECKY_PROTON_DRIVE") or files.get("proton_drive", Settings.proton_drive),
        proton_env={k: env[k] for k in keep if k in env},
        chat_inbox=env.get("BECKY_CHAT_INBOX") or files.get("chat_inbox", Settings.chat_inbox),
        max_read_chars=int(files.get("max_read_chars", Settings.max_read_chars)),
        max_file_bytes=int(files.get("max_file_bytes", Settings.max_file_bytes)),
        cli_timeout_seconds=float(files.get("cli_timeout_seconds", Settings.cli_timeout_seconds)),
        report_timeout_seconds=float(files.get("report_timeout_seconds", Settings.report_timeout_seconds)),
        gmail_client_id=env.get("BECKY_GMAIL_CLIENT_ID", ""),
        gmail_client_secret=env.get("BECKY_GMAIL_CLIENT_SECRET", ""),
        gmail_refresh_token=env.get("BECKY_GMAIL_REFRESH_TOKEN", ""),
        stripe_key=env.get("BECKY_STRIPE_KEY", ""),
        gmail_api=env.get("BECKY_GMAIL_API", Settings.gmail_api).rstrip("/"),
        google_token_url=env.get("BECKY_GOOGLE_TOKEN_URL", Settings.google_token_url),
        stripe_api=env.get("BECKY_STRIPE_API", Settings.stripe_api).rstrip("/"),
        stripe_files=env.get("BECKY_STRIPE_FILES", Settings.stripe_files).rstrip("/"),
    )
