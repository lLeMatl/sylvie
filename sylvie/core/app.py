"""Core Engine: wires every module through explicit interfaces (modular monolith)."""
from __future__ import annotations

import json
import os
import threading
import time

from ..accounts.phones import PhoneBook
from ..agents.registry import AGENTS
from ..browser.adapter import BrowserAdapter
from ..config.settings import Settings
from ..database.db import Database
from ..execution.broker import CommandBroker
from ..execution.sandbox import Sandbox
from ..integrations.github import GitHub
from ..intelligence.news import NewsMonitor
from ..intelligence.prices import PriceMonitor
from ..knowledge.graph import KnowledgeGraph
from ..learning.experience import ExperienceEngine
from ..learning.ingest import LearningEngine
from ..machine_learning.classifier import TaskClassifier
from ..memory.manager import MemoryManager
from ..models.router import ModelRouter, build_providers
from ..monitoring.metrics import Health, Metrics
from ..orchestrator.orchestrator import Orchestrator
from ..permissions.engine import PermissionEngine
from ..projects.manager import ProjectManager
from ..scheduler.scheduler import Scheduler
from ..security.audit import AuditLog
from ..self_evolution.engine import EvolutionEngine
from ..skills.manager import SkillManager
from ..storage import backup
from ..skills.autogen import AutoSkillFactory
from ..tasks.manager import TaskManager
from ..tools.acquire import register_api_tools
from ..tools.hunter import ApiHunter
from ..tools import acquire
from ..tools.registry import ToolRegistry, register_builtin
from ..tools.web import WebClient
from .http import HttpClient


class Sylvie:
    def __init__(self, settings: Settings, providers=None):
        s = self.settings = settings
        s.ensure_dirs()
        self.db = Database(s.data_dir / "sylvie.db")
        self.audit = AuditLog(self.db, s.data_dir)
        self.metrics = Metrics(self.db)
        self.permissions = PermissionEngine(self.db, self.audit)
        self.http = HttpClient(s.request_timeout, s.gateway_url, s.gateway_secret)
        self.router = ModelRouter(build_providers(self.http) if providers is None else providers,
                                  self.metrics, s.max_parallel_requests)
        self.memory = MemoryManager(self.db, self.router)
        self.web = WebClient()
        self.learning = LearningEngine(self.memory, self.web)
        self.classifier = TaskClassifier(s.data_dir / "models")
        self.experience = ExperienceEngine(self.db, self.memory, self.classifier)
        self.skills = SkillManager(self.db, self.audit, s.data_dir)
        self.sandbox = Sandbox(s.allow_weak_sandbox)
        self.health = Health(self.db, s.data_dir, self.router, self.sandbox)
        self.broker = CommandBroker(self.permissions, self.audit)
        self.browser = BrowserAdapter(self.web, s.data_dir / "workspace")
        self.knowledge = KnowledgeGraph(self.db)
        self.phones = PhoneBook(self.db, self.audit)
        self.hunter = ApiHunter(self.db, self.web)
        self.acquire = acquire
        self.tools = ToolRegistry(self.permissions, self.audit, self.metrics)
        register_builtin(self.tools, memory=self.memory, web=self.web, browser=self.browser, sandbox=self.sandbox,
                         broker=self.broker, workspace=s.data_dir / "workspace", health=self.health,
                         router=self.router, data_dir=s.data_dir, knowledge=self.knowledge)
        register_api_tools(self.tools, self.db, self.web)
        self.autogen = AutoSkillFactory(self.db, s.data_dir / "skills", self.skills)
        self.orchestrator = Orchestrator(self.router, self.memory, self.skills, self.tools, self.classifier, s.persona)
        self.tasks = TaskManager(self.db, self._run_task, self.experience, self.metrics, s.workers)
        self.projects = ProjectManager(self.db)
        self.github = GitHub(os.environ.get("GITHUB_TOKEN", ""), self.http)
        self.news = NewsMonitor(self.db, self.web,
                                [f for f in os.environ.get("SYLVIE_NEWS_FEEDS", "").split(",") if f])
        self.prices = PriceMonitor(self.db, self.web, json.loads(os.environ.get("SYLVIE_PRICE_SOURCES", "{}")))
        self.evolution = EvolutionEngine(self)
        self.bot = None
        self.scheduler = Scheduler(self.db, {
            "task": lambda arg: self.tasks.submit(arg, "scheduler", "operator"),
            "news": lambda arg: self.news.poll() and self.notify(self.news.digest()),
            "prices": lambda arg: [self.notify(a) for a in self.prices.poll()],
            "backup": lambda arg: (backup.create(self.db, s.data_dir), backup.prune(s.data_dir)),
            "report": lambda arg: self.notify(self.report()),
            "selfcheck": lambda arg: [self.notify(f"🔎 {w['title']}") for w in self.evolution.detect_weaknesses()],
            "prune": lambda arg: self.metrics.prune(),
            "kg": lambda arg: self._knowledge_maintenance(),
            "digest": lambda arg: self.email_digest(),
        }, self.notify)
        self.tasks.listeners.append(self._webhook)
        self._stop = threading.Event()

    def _run_task(self, task: dict, cancel, progress):
        answer = self.orchestrator.handle(task["prompt"], user=task["user"], role=task["role"],
                                          project=task["project"], cancel=cancel, progress=progress)
        try:  # graph + contradiction mining must never fail the task itself
            self.knowledge.sync_all(task["project"], limit=40)
        except Exception as exc:
            self.metrics.record("knowledge.error", 1, type(exc).__name__)
        return answer

    def _knowledge_maintenance(self) -> str:
        """Scheduled: sync the graph, mine contradictions from fresh memories, draft auto-skills."""
        synced = self.knowledge.sync_all("global", limit=100)
        fresh = self.db.query("SELECT id FROM memory WHERE superseded=0 AND created>? AND flags='' LIMIT 60",
                              (time.time() - 26 * 3600,))
        found = sum(len(self.knowledge.check_contradictions(row["id"])) for row in fresh)
        drafts = self.autogen.run()
        return f"graph: {synced} memories synced, {found} contradictions, {len(drafts)} skill drafts"

    def email_digest(self, to: str = "") -> str:
        """Scheduled news+price digest over email (PUBLISH policy is bypassed on purpose:
        the schedule itself is the owner's explicit prior decision, and every send is audited)."""
        from ..integrations.email_client import Mailbox

        to = to or os.environ.get("SYLVIE_DIGEST_TO", "")
        if not to or not os.environ.get("SYLVIE_EMAIL_USER"):
            return "email digest skipped (SYLVIE_DIGEST_TO or email config missing)"
        self.news.poll()
        [a for a in self.prices.poll()]  # record fresh points; alerts go via Telegram anyway
        mailbox = Mailbox(self.permissions)
        body = "خلاصه خبر و قیمت — Sylvie\n\n" + self.news.digest() + "\n\n" + self.report()
        mailbox._send_audit_only(to, f"Sylvie digest {time.strftime('%Y-%m-%d')}", body)
        return f"digest sent to {to}"

    def _webhook(self, task: dict) -> None:
        if self.settings.webhook_url and self.settings.gateway_secret:
            from .http import sign_request
            body = json.dumps({"task_id": task["id"], "status": task["status"]}).encode()
            headers = {"content-type": "application/json",
                       **sign_request(self.settings.gateway_secret, "POST", "/webhook", body)}
            with self.http.open("POST", self.settings.webhook_url, headers, body, timeout=15):
                pass

    def notify(self, message: str) -> None:
        if self.bot:
            self.bot.notify_owner(message)

    def report(self) -> str:
        done = self.metrics.total("task.completed", 86400)
        failed = self.metrics.total("task.failed", 86400)
        return (f"📊 گزارش ۲۴ ساعت: {done:.0f} موفق، {failed:.0f} ناموفق، "
                f"{self.metrics.total('llm.tokens', 86400):.0f} توکن، ${self.metrics.total('llm.cost', 86400):.4f}")

    def supervise(self) -> None:
        """Self-healing loop: restart dead workers, alert once per new problem."""
        known: set[str] = set()
        while not self._stop.wait(30):
            if self.tasks.ensure_workers():
                self.metrics.record("selfheal.worker_restart", 1)
            current = set(self.health.problems())
            for problem in current - known:
                self.notify(f"⚠️ {problem}")
            known = current

    def serve(self) -> None:
        from ..api.server import make_server
        from ..telegram.bot import TelegramBot
        s = self.settings
        if s.telegram_token and s.telegram_owner_id:
            self.bot = TelegramBot(self, s.telegram_token, s.telegram_users)
            self.tasks.listeners.append(self.bot.on_task_done)
            threading.Thread(target=self.bot.poll_forever, daemon=True).start()
        self.tasks.start()
        self.scheduler.start()
        threading.Thread(target=self.supervise, daemon=True).start()
        server = make_server(self, s.api_host, s.api_port)
        self.audit.record("system", "start", f"api={s.api_host}:{s.api_port} telegram={bool(self.bot)}")
        print(f"Sylvie ready: http://{s.api_host}:{s.api_port}/api/v1/health | agents={len(AGENTS)} "
              f"providers={len(self.router.providers)} telegram={'on' if self.bot else 'off'}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()
            self.close()

    def close(self) -> None:
        self._stop.set()
        self.scheduler.stop()
        if self.bot:
            self.bot.stop()
        self.tasks.stop()
