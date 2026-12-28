"""
search.py — semantic search bridge between the DevOne terminal UI and vector.py.

Usage: python search.py <project_directory> <query>

The project is identified by its git "origin" remote (owner/repo), which is the
same name the Streamlit app uses when it indexes a GitHub repo.
"""

import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from src.secrets_guard import redact  # noqa: E402
from vector import list_collections, search  # noqa: E402

TOP_K = 6


def repo_name(directory: str) -> str | None:
    """Return "owner/repo" from the directory's origin remote, if it has one."""
    try:
        url = subprocess.run(
            ["git", "-C", directory, "remote", "get-url", "origin"],
            check=True, capture_output=True, text=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None
    match = re.search(r"[:/]([^/:]+)/([^/]+?)(?:\.git)?/?$", url)
    return f"{match.group(1)}/{match.group(2)}" if match else None


def main(directory: str, query: str) -> str:
    name = repo_name(directory)
    collection = next(
        (c for c in list_collections() if name and c.lower() == name.lower()), None
    )
    if not collection:
        return (
            f"This project ({name or 'no git origin remote'}) is not in the DevOne index. "
            "Use grep and read instead. To index it, connect the repo in the DevOne web app."
        )

    docs = search(query, collection, top_k=TOP_K)
    if not docs:
        return "No relevant chunks found."

    parts = [
        f"[File: {d.metadata.get('source')} | Line: {d.metadata.get('line_start')} | "
        f"Name: {d.metadata.get('name')}]\n{redact(d.page_content)}"
        for d in docs
    ]
    note = "Indexed from the last synced commit, so check the local file before relying on it."
    return note + "\n\n" + "\n\n---\n\n".join(parts)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        print(main(sys.argv[1], sys.argv[2]))
    except Exception as e:
        print(f"Semantic search failed: {e}. Is Ollama running with mxbai-embed-large pulled?")
