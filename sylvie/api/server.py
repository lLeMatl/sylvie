"""Public REST API (stdlib). Bearer tokens with roles, rate limiting, size limits, SSE task stream.

Bind to 127.0.0.1 and expose it only through TLS (Caddy/nginx or a Cloudflare Tunnel).
"""
from __future__ import annotations

import hmac
import json
import re
import secrets
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .. import __version__
from ..agents.registry import AGENTS
from ..permissions.engine import ApprovalRequired, Level, PermissionDenied
from ..tasks.manager import FINAL

MAX_BODY = 10 * 1024 * 1024
ROUTES: list = []


def route(method: str, pattern: str, level: Level | None, summary: str):
    def wrap(fn):
        regex = re.compile("^" + re.sub(r"\{(\w+)\}", r"(?P<\1>[\\w-]+)", pattern) + "$")
        ROUTES.append((method, pattern, regex, level, summary, fn))
        return fn
    return wrap


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


@route("GET", "/api/v1/health", None, "Liveness (public, minimal)")
def health(app, req):
    return {"status": "ok", "version": __version__}


@route("GET", "/api/v1/openapi.json", None, "OpenAPI description")
def openapi(app, req):
    paths: dict = {}
    for method, pattern, _, level, summary, _fn in ROUTES:
        op = {"summary": summary, "responses": {"200": {"description": "OK"}}}
        if level:
            op["security"] = [{"bearer": []}]
            op["x-permission"] = level.value
        params = re.findall(r"\{(\w+)\}", pattern)
        if params:
            op["parameters"] = [{"name": p, "in": "path", "required": True, "schema": {"type": "string"}} for p in params]
        paths.setdefault(pattern, {})[method.lower()] = op
    return {"openapi": "3.1.0", "info": {"title": "Sylvie API", "version": __version__}, "paths": paths,
            "components": {"securitySchemes": {"bearer": {"type": "http", "scheme": "bearer"}}}}


@route("GET", "/api/v1/status", Level.EXECUTE, "Resources, providers, sandbox")
def status(app, req):
    return app.health.snapshot()


@route("POST", "/api/v1/tasks", Level.EXECUTE, "Create an async task")
def create_task(app, req):
    body = req["json"]
    return {"task_id": app.tasks.submit(str(body.get("prompt", "")), req["user"], req["role"],
                                        app.projects.create(body.get("project", "global"))["name"])}


@route("GET", "/api/v1/tasks", Level.EXECUTE, "List tasks")
def list_tasks(app, req):
    return app.tasks.list(50, None if req["role"] == "owner" else req["user"])


def _own_task(app, req) -> dict:
    task = app.tasks.get(req["params"]["task_id"])
    if not task or (req["role"] != "owner" and task["user"] != req["user"]):
        raise ApiError(404, "task not found")
    return task


@route("GET", "/api/v1/tasks/{task_id}", Level.EXECUTE, "Task status, events and result")
def get_task(app, req):
    return _own_task(app, req)


@route("POST", "/api/v1/tasks/{task_id}/cancel", Level.EXECUTE, "Cancel a task")
def cancel_task(app, req):
    return {"cancelled": app.tasks.cancel(_own_task(app, req)["id"])}


@route("POST", "/api/v1/tasks/{task_id}/resume", Level.EXECUTE, "Resume a task")
def resume_task(app, req):
    return {"resumed": app.tasks.resume(_own_task(app, req)["id"])}


@route("POST", "/api/v1/tasks/{task_id}/feedback", Level.EXECUTE, "Rate a result (1-5)")
def feedback(app, req):
    return app.experience.feedback(_own_task(app, req)["id"], int(req["json"].get("score", 0)),
                                   str(req["json"].get("comment", "")))


@route("POST", "/api/v1/chat", Level.EXECUTE, "Synchronous chat with conversation memory")
def chat(app, req):
    body = req["json"]
    message = str(body.get("message", "")).strip()
    if not message:
        raise ApiError(400, "message is required")
    conversation = f"{req['user']}:{body.get('conversation') or secrets.token_hex(6)}"
    answer, kind = app.orchestrator.handle(message, user=req["user"], role=req["role"], conversation=conversation)
    return {"answer": answer, "agent": kind, "conversation": conversation.split(":", 1)[1]}


@route("GET", "/api/v1/agents", Level.READ, "Specialist agents")
def agents(app, req):
    return [{"name": a.name, "mission": a.mission, "tools": a.tools} for a in AGENTS.values()]


@route("GET", "/api/v1/models", Level.READ, "Providers and health")
def models(app, req):
    return app.router.status()


@route("GET", "/api/v1/skills", Level.READ, "Skill registry")
def skills(app, req):
    return app.skills.list()


@route("GET", "/api/v1/memory/search", Level.MODIFY, "Search memory: ?q=&project=")
def memory_search(app, req):
    return app.memory.search(req["query"].get("q", ""), req["query"].get("project", "global"))


@route("DELETE", "/api/v1/memory/{memory_id}", Level.DELETE, "Permanently delete a memory (approval)")
def memory_delete(app, req):
    return {"deleted": app.memory.forget(int(req["params"]["memory_id"]))}


@route("POST", "/api/v1/files", Level.MODIFY, "Upload and learn a file (raw body, X-Filename)")
def upload(app, req):
    name = Path(urllib.parse.unquote(req["headers"].get("x-filename", ""))).name
    if not name:
        raise ApiError(400, "X-Filename header is required")
    path = app.settings.data_dir / "files" / f"{secrets.token_hex(8)}-{name}"
    path.write_bytes(req["raw"])
    return app.learning.learn(str(path), app.projects.create(req["query"].get("project", "global"))["name"])


@route("POST", "/api/v1/learn", Level.MODIFY, "Learn from an https URL or repository")
def learn(app, req):
    source = str(req["json"].get("source", ""))
    if not source.startswith("https://"):
        raise ApiError(400, "only https sources are accepted over the API")
    return app.learning.learn(source, app.projects.create(req["json"].get("project", "global"))["name"])


@route("GET", "/api/v1/projects", Level.EXECUTE, "Projects")
def projects(app, req):
    return app.projects.list()


@route("GET", "/api/v1/approvals", Level.MODIFY, "Pending approvals")
def approvals(app, req):
    return app.permissions.pending()


@route("POST", "/api/v1/approvals/{approval_id}", Level.MODIFY, "Owner decision {approve: bool}")
def approve(app, req):
    ok = app.permissions.decide_request(req["params"]["approval_id"], req["json"].get("approve") is True,
                                        req["user"], req["role"])
    return {"updated": ok}


@route("GET", "/api/v1/metrics", Level.EXECUTE, "Metrics of the last 24h")
def metrics(app, req):
    return app.metrics.summary()


@route("GET", "/api/v1/audit/verify", Level.MODIFY, "Verify the audit hash chain")
def audit_verify(app, req):
    ok, count = app.audit.verify()
    return {"intact": ok, "entries": count}


@route("GET", "/dashboard", None, "Owner dashboard HTML shell (data endpoints need auth)")
def dashboard(app, req):
    from .dashboard import PAGE
    return PAGE  # served as JSON by _json; the shell is only markup


@route("GET", "/api/v1/dashboard", Level.EXECUTE, "Dashboard data: health, tasks, memory, skills, kg, tools")
def dashboard_data(app, req):
    s = app.health.snapshot()
    m = app.metrics.summary()
    total = {row["name"]: row["n"] for row in m}
    kg = app.knowledge.stats("global")
    return {"version": __version__, "ts": time.time(), "health": s,
            "tasks_done": int(total.get("task.completed", 0)), "tasks_failed": int(total.get("task.failed", 0)),
            "models": app.router.status(), "tasks": app.tasks.list(10),
            "skills": app.skills.list(), "skills_enabled": sum(1 for x in app.skills.list() if x["status"] == "enabled"),
            "kg": kg, "tools": app.acquire.status(), "phones": app.phones.list(),
            "metrics": m}


@route("GET", "/api/v1/kg", Level.READ, "Knowledge graph stats and top entities (?q= neighbors)")
def kg_view(app, req):
    query = req["query"].get("q", "")
    if query:
        return app.knowledge.neighbors(query, req["query"].get("project", "global"), depth=1)
    return {"stats": app.knowledge.stats(req["query"].get("project", "global")),
            "top": app.knowledge.top_entities(req["query"].get("project", "global"))}


@route("GET", "/api/v1/kg/contradictions", Level.READ, "Open contradictions")
def kg_contra(app, req):
    return app.knowledge.open(req["query"].get("project", "global"))


@route("POST", "/api/v1/kg/contradictions/{cid}", Level.MODIFY, "Resolve a contradiction {status}")
def kg_resolve(app, req):
    return {"updated": app.knowledge.resolve(int(req["params"]["cid"]), str(req["json"].get("status", "ignored")),
                                             req["user"])}


@route("GET", "/api/v1/phones", Level.MODIFY, "Phone book (masked numbers)")
def phones_list(app, req):
    return app.phones.list()


@route("POST", "/api/v1/phones", Level.MODIFY, "Add a phone number {label, number}")
def phones_add(app, req):
    return app.phones.add(str(req["json"].get("label", "")), str(req["json"].get("number", "")),
                          str(req["json"].get("note", "")))


@route("DELETE", "/api/v1/phones/{phone_id}", Level.DELETE, "Delete a phone number")
def phones_del(app, req):
    return {"deleted": app.phones.delete(int(req["params"]["phone_id"]))}


@route("POST", "/api/v1/phones/{phone_id}/verify", Level.EXECUTE, "Start phone verification (sends code)")
def phones_verify(app, req):
    return app.phones.start_verification(int(req["params"]["phone_id"]))


@route("POST", "/api/v1/phones/{phone_id}/confirm", Level.EXECUTE, "Confirm the code {code}")
def phones_confirm(app, req):
    return {"verified": app.phones.confirm_verification(int(req["params"]["phone_id"]),
                                                        str(req["json"].get("code", "")))}


@route("GET", "/api/v1/tools", Level.READ, "System tool detection + free-API registry")
def tools_status(app, req):
    return {"system": app.acquire.status(), "apis": app.hunter.history()}


@route("POST", "/api/v1/tools/hunt", Level.EXECUTE, "Probe the free-API catalog")
def tools_hunt(app, req):
    return app.hunter.hunt()


@route("POST", "/api/v1/tools/install", Level.INSTALL, "Install a system tool (owner approval)")
def tools_install(app, req):
    name = str(req["json"].get("tool", ""))
    return {"message": app.acquire.install_tool(name, req["user"], req["role"],
                                                app.permissions, app.audit)}


@route("POST", "/api/v1/finetune/dataset", Level.MODIFY, "Build a fine-tuning dataset from rated tasks")
def finetune_dataset(app, req):
    from ..machine_learning.finetune import build_dataset
    return build_dataset(app.db, app.settings.data_dir / "models" / "finetune.jsonl",
                         min_score=int(req["json"].get("min_score", 4)))


@route("POST", "/api/v1/finetune/start", Level.PUBLISH, "Start a fine-tuning job (costs money, owner approval)")
def finetune_start(app, req):
    from ..machine_learning.finetune import build_and_start
    base_model = str(req["json"].get("base_model", "")).strip()
    if not base_model:
        raise ApiError(400, "base_model is required")
    return build_and_start(app.http, app.db, base_model, app.settings.data_dir / "models",
                           str(req["json"].get("suffix", "sylvie")))


class RateLimiter:
    def __init__(self, per_minute: int = 90):
        self.rate, self.buckets, self.lock = per_minute, {}, threading.Lock()

    def allow(self, key: str) -> bool:
        with self.lock:
            now = time.monotonic()
            tokens, last = self.buckets.get(key, (self.rate, now))
            tokens = min(self.rate, tokens + (now - last) * self.rate / 60)
            if len(self.buckets) > 10000:
                self.buckets.clear()
            self.buckets[key] = (tokens - 1 if tokens >= 1 else tokens, now)
            return tokens >= 1


def make_server(app, host: str, port: int, per_minute: int = 90) -> ThreadingHTTPServer:
    limiter = RateLimiter(per_minute)

    class Handler(BaseHTTPRequestHandler):
        server_version = "Sylvie"
        sys_version = ""
        timeout = 30

        def log_message(self, fmt, *args):  # access log without query strings or headers
            pass

        def _json(self, status: int, data) -> None:
            body = json.dumps(data, ensure_ascii=False, default=str).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(body)))
            self.send_header("x-content-type-options", "nosniff")
            self.send_header("cache-control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _auth(self) -> tuple[str, str] | None:
            header = self.headers.get("authorization", "")
            token = header[7:] if header.startswith("Bearer ") else ""
            for known, (role, user) in app.settings.api_tokens.items():
                if hmac.compare_digest(known.encode(), token.encode()):
                    return f"api:{user}", role
            return None

        def _stream(self, task_id: str, user: str, role: str) -> None:
            task = app.tasks.get(task_id)
            if not task or (role != "owner" and task["user"] != user):
                raise ApiError(404, "task not found")
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("cache-control", "no-store")
            self.end_headers()
            sent, deadline = 0, time.monotonic() + 600
            while time.monotonic() < deadline:
                task = app.tasks.get(task_id)
                for event in task["events"][sent:]:
                    self.wfile.write(f"data: {json.dumps(event, ensure_ascii=False)}\n\n".encode())
                sent = len(task["events"])
                if task["status"] in FINAL or task["status"] == "waiting_for_input":
                    done = {k: task[k] for k in ("status", "result", "error")}
                    self.wfile.write(f"event: done\ndata: {json.dumps(done, ensure_ascii=False)}\n\n".encode())
                    return
                self.wfile.flush()
                time.sleep(0.5)

        def _handle(self, method: str) -> None:
            try:
                url = urllib.parse.urlsplit(self.path)
                if not limiter.allow(self.client_address[0]):
                    raise ApiError(429, "rate limit exceeded")
                stream = re.match(r"^/api/v1/tasks/([\w-]+)/stream$", url.path)
                if stream and method == "GET":
                    identity = self._auth()
                    if not identity:
                        raise ApiError(401, "missing or invalid token")
                    return self._stream(stream.group(1), *identity)
                for verb, _, regex, level, _, fn in ROUTES:
                    match = regex.match(url.path)
                    if verb != method or not match:
                        continue
                    req = {"params": match.groupdict(), "query": dict(urllib.parse.parse_qsl(url.query)),
                           "headers": self.headers, "json": {}, "raw": b"", "user": "anonymous", "role": "none"}
                    if level:
                        identity = self._auth()
                        if not identity:
                            app.audit.record(self.client_address[0], "api.auth_failed", url.path)
                            raise ApiError(401, "missing or invalid token")
                        req["user"], req["role"] = identity
                        app.permissions.require(req["user"], req["role"], level, f"api:{method} {url.path}")
                        length = int(self.headers.get("content-length") or 0)
                        if length < 0 or length > MAX_BODY:
                            raise ApiError(413, "body too large")
                        req["raw"] = self.rfile.read(length)
                        if req["raw"] and "json" in self.headers.get("content-type", ""):
                            req["json"] = json.loads(req["raw"])
                            if not isinstance(req["json"], dict):
                                raise ApiError(400, "JSON object expected")
                    if url.path == "/dashboard":
                        body = fn(app, req).encode()
                        self.send_response(200)
                        self.send_header("content-type", "text/html; charset=utf-8")
                        self.send_header("content-length", str(len(body)))
                        self.send_header("x-content-type-options", "nosniff")
                        self.end_headers()
                        return self.wfile.write(body)
                    return self._json(200, fn(app, req))
                raise ApiError(404, "not found")
            except ApiError as exc:
                self._json(exc.status, {"error": str(exc)})
            except ApprovalRequired as exc:
                self._json(202, {"status": "approval_required", "approval_id": exc.approval_id})
            except PermissionDenied as exc:
                self._json(403, {"error": str(exc)})
            except (ValueError, KeyError) as exc:
                self._json(400, {"error": str(exc)})
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception as exc:
                app.metrics.record("api.error", 1, type(exc).__name__)
                self._json(503, {"error": f"{type(exc).__name__}: request failed"})

        def do_GET(self):
            self._handle("GET")

        def do_POST(self):
            self._handle("POST")

        def do_DELETE(self):
            self._handle("DELETE")

    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    return server
