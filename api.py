"""
api.py - HTTP API for the React frontend.

A thin layer over the same modules app.py uses. Also serves the built React
app from frontend/dist.

Run:
    python api.py          then open http://127.0.0.1:8000
"""

import json
import os
import queue
import shutil
import threading
import urllib.request

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from langchain_groq import ChatGroq
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from agent_tools import answer_with_tools
from repo_manager import check_remote_status, ingest_repo, list_repos, parse_repo_url
from src.doc_generator import CodeDocGenerator, build_codebase_summary, generate_project_overview
from src.secrets_guard import safe_error
from vector import (
    EMBED_MODEL,
    delete_collection,
    get_all_chunks,
    get_usage_stats,
    ingest_code_file,
    list_collections,
)

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.join(BASE_DIR, "frontend", "dist")

QUICK_TEST_COLLECTION = "quick-test"
DEFAULT_MODEL = "openai/gpt-oss-120b"
# Speech and safety-filter models on Groq that cannot chat.
NOT_CHAT = ("whisper", "orpheus", "guard")
UPLOAD_EXTENSIONS = (".py", ".java", ".js", ".cpp", ".c")

# Only one ingest at a time: two syncs of one repo would fight over its clone.
ingest_lock = threading.Lock()

app = FastAPI(title="DevOne API")


@app.middleware("http")
async def require_app_header(request: Request, call_next):
    """This API can clone with your PAT and delete projects, so another website
    open in the browser must not be able to call it. A custom header forces a
    CORS preflight, which is never approved because no CORS is configured."""
    if request.method not in ("GET", "HEAD") and request.headers.get("x-devone") != "1":
        return JSONResponse({"detail": "Missing X-DevOne header."}, status_code=403)
    return await call_next(request)


# Rejects other Host names (DNS rebinding).
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


def github_token() -> str:
    token = os.getenv("GITHUB_PAT")
    if not token:
        raise HTTPException(400, "GITHUB_PAT not found. Check your .env file.")
    return token


def stream(work):
    """Run work(progress) in a thread and send one JSON object per line."""
    events: queue.Queue = queue.Queue()

    def progress(done, total, path):
        events.put({"type": "progress", "done": done, "total": total, "path": path})

    def run():
        try:
            events.put({"type": "result", "data": work(progress)})
        except Exception as e:
            events.put({"type": "error", "message": safe_error(e)})
        finally:
            events.put(None)

    threading.Thread(target=run, daemon=True).start()

    def lines():
        while (event := events.get()) is not None:
            yield json.dumps(event) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson")


# ── Setup and projects ────────────────────────────────────────────────────────

@app.get("/api/models")
def models():
    from groq import Groq
    try:
        data = Groq(api_key=os.getenv("GROQ_API_KEY")).models.list().data
        names = sorted(m.id for m in data if getattr(m, "active", True)
                       and not any(word in m.id for word in NOT_CHAT))
    except Exception:
        names = []
    return {"models": names or [DEFAULT_MODEL], "available": bool(names), "default": DEFAULT_MODEL}


@app.get("/api/status")
def status():
    """Setup checklist shown in the sidebar."""
    try:
        base = os.getenv("OLLAMA_HOST") or "127.0.0.1:11434"
        if "://" not in base:
            base = f"http://{base}"
        with urllib.request.urlopen(f"{base}/api/tags", timeout=2) as response:
            pulled = [m["name"] for m in json.load(response)["models"]]
        ollama = True
    except Exception:
        pulled, ollama = [], False
    return {"checks": [
        {"label": "GROQ_API_KEY set", "ok": bool(os.getenv("GROQ_API_KEY"))},
        {"label": "GITHUB_PAT set", "ok": bool(os.getenv("GITHUB_PAT"))},
        {"label": "git installed", "ok": shutil.which("git") is not None},
        {"label": "Ollama running", "ok": ollama},
        {"label": f"{EMBED_MODEL} pulled", "ok": any(n.startswith(EMBED_MODEL) for n in pulled)},
    ]}


@app.get("/api/projects")
def projects():
    repos = list_repos()
    names = [r["name"] for r in repos]
    uploads = [c for c in list_collections() if c not in names]
    return (
        [{"name": r["name"], "repo": True, "url": r["url"], "commit": r["last_commit_sha"],
          "synced_at": r["last_synced_at"]} for r in repos]
        + [{"name": c, "repo": False} for c in uploads]
    )


@app.delete("/api/projects")
def delete_project(name: str):
    delete_collection(name)
    return {"ok": True}


@app.get("/api/projects/updates")
def project_updates(name: str):
    repo = next((r for r in list_repos() if r["name"] == name), None)
    if not repo:
        raise HTTPException(404, "Not a connected repo.")
    try:
        return check_remote_status(repo["url"], github_token())
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, safe_error(e))


class RepoRequest(BaseModel):
    url: str


@app.post("/api/repos/sync")
def sync_repo(body: RepoRequest):
    token = github_token()
    url = body.url.strip()
    try:
        parse_repo_url(url)
    except ValueError as e:
        raise HTTPException(400, str(e))

    def work(progress):
        with ingest_lock:
            return ingest_repo(url, token, EMBED_MODEL, progress_callback=progress)

    return stream(work)


@app.post("/api/files")
def upload_files(files: list[UploadFile] = File(...)):
    for f in files:
        if not (f.filename or "").lower().endswith(UPLOAD_EXTENSIONS):
            raise HTTPException(400, f"Unsupported file type: {f.filename}")
    results = []
    try:
        with ingest_lock:
            for f in files:
                summary = ingest_code_file(
                    filename=f.filename,
                    source_code=f.file.read().decode("utf-8", errors="replace"),
                    collection=QUICK_TEST_COLLECTION,
                    embed_model=EMBED_MODEL,
                )
                results.append({"name": f.filename, **summary})
    except Exception as e:
        raise HTTPException(500, safe_error(e))
    return {"collection": QUICK_TEST_COLLECTION, "files": results}


@app.get("/api/files")
def project_files(project: str):
    docs = get_all_chunks(collection=project)
    return {
        "files": sorted({d.metadata["source"] for d in docs if d.metadata.get("source")}),
        "functions": sum(d.metadata.get("chunk_type") == "function" for d in docs),
        "classes": sum(d.metadata.get("chunk_type") == "class" for d in docs),
        "chunks": len(docs),
    }


# ── Chat ──────────────────────────────────────────────────────────────────────

class Message(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str


class ChatRequest(BaseModel):
    question: str = Field(min_length=1)
    project: str
    model: str
    top_k: int = Field(6, ge=2, le=12)
    history: list[Message] = []


def chat_error(e: Exception, model: str) -> str:
    text = str(e).lower()
    if "tool calling is not supported" in text:
        return (f"`{model}` doesn't support tool calling, which chat needs. "
                f"Switch to **{DEFAULT_MODEL}** and try again.")
    if "tool_use_failed" in text:
        return ("The model had trouble forming a tool call for that question. "
                "Try a shorter, more specific question, or just ask again.")
    if "recursion limit" in text:
        return ("I couldn't find a complete answer within the allowed number of steps. "
                "Try asking about a more specific part of the codebase.")
    return (f"{safe_error(e)}\n\n**Checklist:**\n"
            "- Is `GROQ_API_KEY` set correctly in `.env`?\n"
            f"- Is `{model}` a currently available Groq model?\n"
            "- Is Ollama running? (`ollama serve`)\n"
            f"- Is `{EMBED_MODEL}` pulled? (`ollama pull {EMBED_MODEL}`)\n"
            "- Have you connected a repo or uploaded files?")


@app.post("/api/chat")
def chat(body: ChatRequest):
    try:
        llm = ChatGroq(model=body.model, temperature=0.1, max_tokens=2048,
                       api_key=os.getenv("GROQ_API_KEY"))
        result = answer_with_tools(
            body.question, llm, body.model,
            collection=body.project,
            embed_model=EMBED_MODEL,
            top_k=body.top_k,
            history=[(m.role, m.content) for m in body.history],
        )
    except Exception as e:
        raise HTTPException(502, chat_error(e, body.model))
    return {
        "answer": result["answer"],
        "tools": [{"name": c["name"], "output": str(c["output"])[:200].strip()}
                  for c in result["tool_calls"]],
        "tokens": result["tokens"]["total"],
    }


# ── Generation ────────────────────────────────────────────────────────────────

class OverviewRequest(BaseModel):
    project: str
    model: str


@app.post("/api/overview")
def overview(body: OverviewRequest):
    docs = get_all_chunks(collection=body.project)
    if not docs:
        raise HTTPException(400, "Nothing is indexed for this project.")

    def work(progress):
        return generate_project_overview(
            docs, CodeDocGenerator(body.model), body.project,
            collection=body.project, progress_callback=progress,
        )

    return stream(work)


class DocsRequest(BaseModel):
    project: str
    model: str
    file: str
    kind: str = Field(pattern="^(summary|functions|classes|issues|improvements)$")


def generate_docs(body: DocsRequest) -> str:
    docs = get_all_chunks(collection=body.project, filename=body.file)
    if not docs:
        raise HTTPException(404, "File not found in this project.")
    code = "\n\n".join(d.page_content for d in docs)
    gen = CodeDocGenerator(body.model)
    proj = body.project

    if body.kind == "summary":
        return gen.summarize_file(code, body.file, docs[0].metadata.get("language", ""), collection=proj)
    if body.kind == "issues":
        return gen.find_issues(code, body.file, collection=proj)
    if body.kind == "improvements":
        return gen.suggest_improvements(code, body.file, collection=proj)

    # Per-function or per-class docs, capped to keep response time reasonable.
    chunk_type, limit, document, title, plural = (
        ("function", 8, gen.document_function, "`{}()`", "functions")
        if body.kind == "functions"
        else ("class", 5, gen.document_class, "Class `{}`", "classes")
    )
    parts = []
    for d in [d for d in docs if d.metadata.get("chunk_type") == chunk_type][:limit]:
        name = d.metadata.get("name") or "unknown"
        parts.append(f"### {title.format(name)}\n\n"
                     + document(d.page_content, name, body.file, collection=proj))
    return "\n\n---\n\n".join(parts) or f"No {plural} found in this file."


@app.post("/api/docs")
def docs_endpoint(body: DocsRequest):
    try:
        return {"markdown": generate_docs(body)}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, safe_error(e))


class ReviewRequest(BaseModel):
    code: str = Field(min_length=1)
    filename: str = "snippet.py"
    model: str
    kind: str = Field(pattern="^(issues|improvements)$")


@app.post("/api/review")
def review(body: ReviewRequest):
    try:
        gen = CodeDocGenerator(body.model)
        run = gen.find_issues if body.kind == "issues" else gen.suggest_improvements
        return {"markdown": run(body.code, body.filename, collection="pasted-snippet")}
    except Exception as e:
        raise HTTPException(502, safe_error(e))


@app.post("/api/readme")
def readme(body: OverviewRequest):
    docs = get_all_chunks(collection=body.project)
    if not docs:
        raise HTTPException(400, "Nothing is indexed for this project.")
    try:
        files = sorted({d.metadata["source"] for d in docs if d.metadata.get("source")})
        markdown = CodeDocGenerator(body.model).generate_readme(
            build_codebase_summary(docs),
            "\n".join(f"- {f}" for f in files),
            collection=body.project,
        )
    except Exception as e:
        raise HTTPException(502, safe_error(e))
    return {"markdown": markdown}


@app.get("/api/usage")
def usage(project: str | None = None):
    return get_usage_stats(project)


# Must stay last: it catches every path the routes above did not.
if os.path.isdir(DIST_DIR):
    app.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="web")


if __name__ == "__main__":
    import uvicorn

    # 127.0.0.1 only: never expose this on the network.
    uvicorn.run(app, host="127.0.0.1", port=8000)
