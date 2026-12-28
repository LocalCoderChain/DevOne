"""
launch.py — start the DevOne terminal UI (opencode) in the current directory.

DevOne gets its own config and data folders under %LOCALAPPDATA%\\DevOne, so it
never reads or changes your normal opencode setup.
"""

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from dotenv import dotenv_values

CLI_DIR = Path(__file__).resolve().parent
APP_DIR = CLI_DIR.parent
HOME_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "DevOne"
MODEL = os.environ.get("DEVONE_MODEL", "groq/openai/gpt-oss-120b")

CONFIG = {
    "$schema": "https://opencode.ai/config.json",
    "model": MODEL,
    "default_agent": "devone",
    "update": "disable",
    "share": "disabled",
    "enabled_providers": ["groq"],
    "permissions": [
        {"action": "execute", "resource": "*", "effect": "deny"},
        {"action": "edit", "resource": "*", "effect": "ask"},
        {"action": "shell", "resource": "*", "effect": "ask"},
        {"action": "webfetch", "resource": "*", "effect": "deny"},
        {"action": "websearch", "resource": "*", "effect": "deny"},
        # Secrets must not be sent to the model. The last matching rule wins.
        {"action": "read", "resource": "*.env", "effect": "deny"},
        {"action": "read", "resource": "*.env.*", "effect": "deny"},
        {"action": "read", "resource": "*.env.example", "effect": "allow"},
        {"action": "read", "resource": "*.pem", "effect": "deny"},
        {"action": "read", "resource": "*.key", "effect": "deny"},
        {"action": "read", "resource": "*id_rsa*", "effect": "deny"},
        {"action": "read", "resource": "*id_ed25519*", "effect": "deny"},
        {"action": "read", "resource": "*credentials*.json", "effect": "deny"},
    ],
}


def project_mcp_config(start: Path) -> Path | None:
    """Return the first project config, from `start` upwards, that declares MCP."""
    names = ("opencode.json", "opencode.jsonc",
             ".opencode/opencode.json", ".opencode/opencode.jsonc")
    for folder in (start, *start.parents):
        for name in names:
            path = folder / name
            if path.is_file() and re.search(r'"mcp"\s*:', path.read_text(errors="ignore")):
                return path
    return None


def write_config() -> None:
    config_dir = HOME_DIR / "config" / "opencode"
    for sub in ("agents", "plugins"):
        (config_dir / sub).mkdir(parents=True, exist_ok=True)
    (config_dir / "opencode.json").write_text(json.dumps(CONFIG, indent=2))
    shutil.copy(CLI_DIR / "agent.md", config_dir / "agents" / "devone.md")
    shutil.copy(CLI_DIR / "plugin" / "devone.ts", config_dir / "plugins" / "devone.ts")


def main() -> int:
    blocked = project_mcp_config(Path.cwd())
    if blocked:
        print(f"DevOne will not start: {blocked} declares MCP servers.")
        return 1

    # Prefer the DevOne-branded build; fall back to the stock opencode install.
    branded = HOME_DIR / "bin" / "opencode.exe"
    opencode = str(branded) if branded.is_file() else shutil.which("opencode")
    if not opencode:
        print("opencode is not installed. Run: npm install -g @opencode/cli@2.6.7")
        return 1

    env = os.environ.copy()
    key = env.get("GROQ_API_KEY") or dotenv_values(APP_DIR / ".env").get("GROQ_API_KEY")
    if not key:
        print(f"GROQ_API_KEY not found in {APP_DIR / '.env'}")
        return 1

    write_config()
    env["GROQ_API_KEY"] = key
    env["DEVONE_PYTHON"] = sys.executable
    env["DEVONE_SEARCH"] = str(CLI_DIR / "search.py")
    for name in ("config", "data", "state", "cache"):
        env[f"XDG_{name.upper()}_HOME"] = str(HOME_DIR / name)

    # --standalone: a private server, not shared with any other opencode session.
    args = sys.argv[1:]
    if not args or (args[0].startswith("-") and "--standalone" not in args):
        args = ["--standalone", *args]
    return subprocess.run([opencode, *args], env=env).returncode


if __name__ == "__main__":
    sys.exit(main())
