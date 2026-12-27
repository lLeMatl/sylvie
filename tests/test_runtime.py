import json
import threading
import time
import unittest
import urllib.error
import urllib.request

from sylvie.api.server import make_server
from sylvie.core.http import HttpError
from sylvie.models.router import ModelRouter, NoProviderAvailable
from sylvie.scheduler.scheduler import next_run
from sylvie.telegram.bot import TelegramBot

from .helpers import OWNER_TOKEN, VIEW_TOKEN, FakeProvider, make_app


class RouterTests(unittest.TestCase):
    def test_retry_and_fallback(self):
        bad = FakeProvider([HttpError(500, "x")] * 3)
        bad.name = "bad"
        good = FakeProvider(["ok"])
        router = ModelRouter([bad, good], sleep=lambda s: None)
        self.assertEqual(router.chat([{"role": "user", "content": "q"}]).text, "ok")
        self.assertEqual(len(bad.calls), 3)

    def test_no_provider_is_explicit(self):
        with self.assertRaises(NoProviderAvailable):
            ModelRouter([]).chat([])


class OrchestratorTests(unittest.TestCase):
    def test_tool_loop_runs_real_sandbox(self):
        call = '```tool\n{"tool": "run_python", "args": {"code": "print(21*2)"}}\n```'
        app = make_app(self, replies=[call, "نتیجه ۴۲ است"])
        answer, kind = app.orchestrator.handle("write a python function and fix this bug", user="o", role="owner")
        self.assertEqual(kind, "coding")
        self.assertIn('\\"stdout\\": \\"42', json.dumps(app.router.providers["fake"].calls[-1][-1]["content"])
                      .replace('\\\\n', ''))
        self.assertIn("۴۲", answer)

    def test_multi_agent_plan_and_review(self):
        plan = '[{"agent":"research","instruction":"find"},{"agent":"coding","instruction":"build"}]'
        app = make_app(self, replies=[plan, "research done", "code done", "merged"])
        steps = []
        answer, _ = app.orchestrator.handle("Research the project architecture, then build it step by step",
                                            user="o", role="owner", progress=steps.append)
        self.assertEqual(answer, "merged")
        self.assertIn("step 2: coding", steps)


class TaskTests(unittest.TestCase):
    def test_lifecycle_cancel_resume_recover(self):
        app = make_app(self)
        task = app.tasks.submit("hello", "o", "owner")
        self.assertTrue(app.tasks.cancel(task))
        app.tasks.run_one(task)
        self.assertEqual(app.tasks.get(task)["status"], "cancelled")
        app.tasks.resume(task)
        app.tasks.run_one(task)
        self.assertEqual(app.tasks.get(task)["status"], "completed")
        crashed = app.tasks.submit("again", "o", "owner")
        app.db.execute("UPDATE tasks SET status='running' WHERE id=?", (crashed,))
        self.assertGreaterEqual(app.tasks.recover(), 1)
        app.tasks.start()
        for _ in range(100):
            if app.tasks.get(crashed)["status"] == "completed":
                break
            time.sleep(0.05)
        self.assertEqual(app.tasks.get(crashed)["status"], "completed")

    def test_scheduler(self):
        app = make_app(self)
        sid = app.scheduler.add("t", "every:60", "task", "ping")
        self.assertEqual(app.scheduler.tick(time.time() + 120), 1)
        self.assertEqual(app.tasks.list()[0]["prompt"], "ping")
        self.assertTrue(app.scheduler.remove(sid))
        with self.assertRaises(ValueError):
            next_run("every:1", 0)


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self)
        self.server = make_server(self.app, "127.0.0.1", 0, per_minute=1000)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}/api/v1"

    def call(self, method, path, token=None, body=None, headers=None):
        headers = dict(headers or {})
        if token:
            headers["authorization"] = f"Bearer {token}"
        if isinstance(body, dict):
            body, headers["content-type"] = json.dumps(body).encode(), "application/json"
        request = urllib.request.Request(self.base + path, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=10) as r:
                raw = r.read()
                return r.status, json.loads(raw) if "json" in r.headers["content-type"] else raw.decode()
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_auth_and_roles(self):
        self.assertEqual(self.call("GET", "/health")[0], 200)
        self.assertEqual(self.call("GET", "/agents")[0], 401)
        self.assertEqual(self.call("GET", "/agents", VIEW_TOKEN)[0], 200)
        self.assertEqual(self.call("POST", "/tasks", VIEW_TOKEN, {"prompt": "x"})[0], 403)
        self.assertIn("/api/v1/tasks", self.call("GET", "/openapi.json")[1]["paths"])

    def test_task_via_api_end_to_end(self):
        """Phase 1 acceptance: receive a task over the API and execute it with a model."""
        self.app.tasks.start()
        _, created = self.call("POST", "/tasks", OWNER_TOKEN, {"prompt": "سلام"})
        status, stream = self.call("GET", f"/tasks/{created['task_id']}/stream", OWNER_TOKEN)
        self.assertEqual(status, 200)
        self.assertIn("event: done", stream)
        _, task = self.call("GET", f"/tasks/{created['task_id']}", OWNER_TOKEN)
        self.assertEqual(task["status"], "completed")

    def test_upload_search_and_delete_needs_approval(self):
        status, report = self.call("POST", "/files", OWNER_TOKEN, "Zebra protocol uses port 7000".encode(),
                                   {"X-Filename": "notes.txt"})
        self.assertEqual(status, 200, report)
        _, found = self.call("GET", "/memory/search?q=zebra", OWNER_TOKEN)
        status, pending = self.call("DELETE", f"/memory/{found[0]['id']}", OWNER_TOKEN)
        self.assertEqual(status, 202)
        self.call("POST", f"/approvals/{pending['approval_id']}", OWNER_TOKEN, {"approve": True})
        self.assertEqual(self.call("DELETE", f"/memory/{found[0]['id']}", OWNER_TOKEN)[1], {"deleted": True})


class TelegramTests(unittest.TestCase):
    def setUp(self):
        self.app = make_app(self)
        self.sent = []
        self.bot = TelegramBot(self.app, "t", {1: "owner"},
                               transport=lambda m, p: self.sent.append(p) or {"result": []})

    def message(self, text, uid=1, chat="private"):
        self.bot.handle({"message": {"chat": {"id": uid, "type": chat}, "from": {"id": uid}, "text": text}})
        return self.sent[-1]["text"] if self.sent else None

    def test_strangers_and_groups_ignored(self):
        self.assertIsNone(self.message("/tasks", uid=999))
        self.assertIsNone(self.message("/tasks", chat="group"))

    def test_non_owner_cannot_see_or_cancel_others_tasks(self):
        task = self.message("secret plan").split()[-1]
        self.bot.users[2] = "operator"
        self.assertEqual(self.message(f"/status {task}", uid=2), "پیدا نشد")
        self.assertEqual(self.message(f"/cancel {task}", uid=2), "پیدا نشد")
        self.assertNotIn(task, self.message("/tasks", uid=2))

    def test_create_track_cancel(self):
        reply = self.message("یک کار انجام بده")
        task = reply.split()[-1]
        self.assertIn("queued", self.message(f"/status {task}"))
        self.assertEqual(self.message(f"/cancel {task}"), "انجام شد")
        self.assertIn("cancelled", self.message(f"/status {task}"))

    def test_result_delivery_and_approval_flow(self):
        task = self.message("سلام").split()[-1]
        self.bot.send = lambda chat, text: self.sent.append({"text": text})
        self.app.tasks.listeners.append(self.bot.on_task_done)
        self.app.tasks.run_one(task)
        self.assertIn("✅", self.sent[-1]["text"])
        self.app.memory.remember("temporary")
        reply = self.message("/forget 1")
        self.assertIn("/approve", reply)
