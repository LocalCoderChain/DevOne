"""
secrets_guard.py - keep secrets out of anything sent to the LLM.

Two checks: block files by name, and mask key-shaped strings inside other files.
"""

import os
import re
from fnmatch import fnmatch

BLOCKED = ("*.env", "*.env.*", "*.pem", "*.key", "id_rsa*", "id_ed25519*", "credentials*.json")
ALLOWED = (".env.example",)

SECRET = re.compile(r"(gsk_|ghp_|github_pat_|sk-)[A-Za-z0-9_\-]{16,}")


def is_sensitive(path: str) -> bool:
    # Windows opens ".env." and ".env::$DATA" as ".env", so normalise those first.
    name = os.path.basename(path).split(":")[0].rstrip(". ").lower()
    return name not in ALLOWED and any(fnmatch(name, p) for p in BLOCKED)


def redact(text: str) -> str:
    return SECRET.sub("[REDACTED]", text)


def safe_error(e: Exception) -> str:
    """git errors contain the whole command, including the token in the URL."""
    text = (getattr(e, "stderr", None) or str(e)).strip()
    return redact(re.sub(r"(https?://)[^/@\s]+@", r"\1", text))
