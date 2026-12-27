"""Telegram Control Center (long polling, no public port). Only configured user IDs are served."""
from __future__ import annotations

import json
import secrets
import threading
import time
from pathlib import Path

from ..core.http import HttpError
from ..permissions.engine import ApprovalRequired, Level, PermissionDenied

HELP = """سلام، من Sylvie هستم 🌱 (هوش مصنوعی)
هر پیام عادی = وظیفه جدید
/task متن — وظیفه جدید   /tasks — فهرست
/status id   /cancel id   /resume id
/feedback id 1-5 توضیح
/learn url — یادگیری (یا فایل بفرستید)
/memory عبارت   /forget شماره
/approvals   /approve id   /deny id
/skills   /models   /health   /accounts
/persona نام   /project نام
/schedule every:3600 task متن   /schedules   /unschedule n
/sh دستور   /screenshot url   /news
/image توضیح — تولید تصویر   /speak متن — پیام صوتی
/kg عبارت — گراف دانش   /kgc — تناقض‌های باز
/phones — دفترچه شماره (API)"""


SEND_META = {"sendDocument": ("document", "application/octet-stream"),
             "sendPhoto": ("photo", "image/png"),
             "sendVoice": ("voice", "audio/ogg"),
             "sendAudio": ("audio", "audio/mpeg")}


class TelegramBot:
    def __init__(self, app, token: str, users: dict, transport=None):
        self.app, self.token, self.users = app, token, users
        self.api = app.settings.telegram_api.rstrip("/")
        self.transport = transport or self._call
        self.projects: dict[int, str] = {}
        self._stop = threading.Event()

    # --- transport -------------------------------------------------------
    def _call(self, method: str, payload: dict) -> dict:
        return self.app.http.json("POST", f"{self.api}/bot{self.token}/{method}", payload,
                                  service="telegram", timeout=70)

    def send(self, chat: int, text: str) -> None:
        if len(text) > 12000:
            self.send_file(chat, "result.md", text.encode())
            return
        for i in range(0, max(len(text), 1), 4000):
            self.transport("sendMessage", {"chat_id": chat, "text": text[i:i + 4000] or "(empty)"})

    def send_file(self, chat: int, name: str, data: bytes, method: str = "sendDocument") -> None:
        field, ctype = SEND_META.get(method, SEND_META["sendDocument"])
        boundary = "sylvie" + secrets.token_hex(12)
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n{chat}\r\n"
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{name}\"\r\n"
                f"Content-Type: {ctype}\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
        with self.app.http.open("POST", f"{self.api}/bot{self.token}/{method}",
                                {"content-type": f"multipart/form-data; boundary={boundary}"}, body, service="telegram"):
            pass

    def download(self, file_id: str) -> bytes:
        info = self.transport("getFile", {"file_id": file_id})["result"]
        if info.get("file_size", 0) > 20 * 1024 * 1024:
            raise ValueError("file larger than 20 MB (Telegram bot limit)")
        with self.app.http.open("GET", f"{self.api}/file/bot{self.token}/{info['file_path']}",
                                service="telegram") as response:
            return response.read(21 * 1024 * 1024)

    # --- handling --------------------------------------------------------
    def handle(self, update: dict) -> None:
        msg = update.get("message") or {}
        chat = msg.get("chat", {})
        sender = msg.get("from", {})
        uid = sender.get("id")
        role = self.users.get(uid)
        if chat.get("type") != "private" or not role:
            # Fallback: if sender id is unknown or user sends as channel/anonymous, check chat id directly
            if chat.get("id") in self.users:
                role = self.users[chat["id"]]
                uid = chat["id"]
        if chat.get("type") != "private" or not role:  # groups and strangers are ignored
            if uid or chat.get("id"):
                self.app.audit.record(f"tg:{uid or chat.get('id')}", "telegram.rejected", f"{chat.get('type')}: not in {list(self.users.keys())}")
            return
        cid, user = chat["id"], f"tg:{uid}"
        try:
            reply = self._dispatch(msg, cid, user, role)
        except ApprovalRequired as exc:
            reply = f"⏳ نیاز به تأیید مالک: /approve {exc.approval_id}\nسپس دستور را دوباره بفرستید."
        except PermissionDenied as exc:
            reply = f"⛔ {exc}"
        except Exception as exc:
            reply = f"❌ {type(exc).__name__}: {exc}"
        if reply:
            self.send(cid, reply)

    def _dispatch(self, msg: dict, cid: int, user: str, role: str) -> str | None:
        app, project = self.app, self.projects.get(cid, "global")
        if doc := msg.get("document"):
            app.permissions.require(user, role, Level.MODIFY, "learn.file", doc.get("file_name", ""))
            name = Path(doc.get("file_name", "file.txt")).name
            path = app.settings.data_dir / "files" / f"{secrets.token_hex(8)}-{name}"
            path.write_bytes(self.download(doc["file_id"]))
            return "📚 یاد گرفتم:\n" + json.dumps(app.learning.learn(str(path), project), ensure_ascii=False, indent=1)
        if voice := msg.get("voice") or msg.get("audio"):
            app.permissions.require(user, role, Level.EXECUTE, "task.voice")
            text = app.router.transcribe(self.download(voice["file_id"]), "voice.ogg")
            return f"🎙 «{text}»\nوظیفه: {app.tasks.submit(text, user, role, project)}"
        if msg.get("photo"):
            app.permissions.require(user, role, Level.EXECUTE, "vision.photo")
            from ..media.vision import describe_image
            photo = msg["photo"][-1]  # largest size variant
            answer = describe_image(app.router, app.download(photo["file_id"]), "",
                                    "Describe this image for the owner. Be honest about uncertainty.")
            return f"👁 {answer}"
        if msg.get("video"):
            app.permissions.require(user, role, Level.EXECUTE, "vision.video")
            from ..media.vision import describe_video
            path = app.settings.data_dir / "files" / f"{secrets.token_hex(8)}-video.mp4"
            path.write_bytes(self.download(msg["video"]["file_id"]))
            try:
                report = describe_video(app.router, path)
            except RuntimeError as exc:  # usually ffmpeg missing
                return f"❌ {exc}"
            finally:
                path.unlink(missing_ok=True)
            return f"🎬 {report['summary']}\n({report['frames']} فریم نمونه‌برداری شد)"
        text = (msg.get("text") or "").strip()
        if not text:
            return None
        if not text.startswith("/"):
            app.permissions.require(user, role, Level.EXECUTE, "task.create")
            return f"🆗 {app.tasks.submit(text, user, role, project)}"
        command, _, arg = text.partition(" ")
        command, arg = command.split("@")[0], arg.strip()
        need = lambda level: app.permissions.require(user, role, level, f"telegram{command}", arg)
        if command in ("/start", "/help"):
            return HELP
        if command in ("/status", "/cancel", "/resume", "/feedback") and role != "owner":
            target = app.tasks.get(arg.split()[0]) if arg else None
            if not target or target["user"] != user:
                return "پیدا نشد"
        if command == "/task":
            need(Level.EXECUTE)
            return f"🆗 {app.tasks.submit(arg, user, role, project)}"
        if command == "/tasks":
            mine = app.tasks.list(15, None if role == "owner" else user)
            return "\n".join(f"{t['id']} {t['status']}: {t['prompt'][:60]}" for t in mine) or "خالی"
        if command == "/status":
            t = app.tasks.get(arg)
            if not t:
                return "پیدا نشد"
            events = "\n".join(e["message"] for e in t["events"][-5:])
            return f"{t['id']} — {t['status']}\n{events}\n{t['result'] or t['error'] or ''}"
        if command in ("/cancel", "/resume"):
            need(Level.EXECUTE)
            ok = app.tasks.cancel(arg) if command == "/cancel" else app.tasks.resume(arg)
            return "انجام شد" if ok else "ممکن نیست"
        if command == "/feedback":
            need(Level.EXECUTE)
            task_id, score, *comment = arg.split(maxsplit=2)
            app.experience.feedback(task_id, int(score), " ".join(comment))
            return "ممنون، از آن یاد گرفتم ✅"
        if command == "/learn":
            need(Level.MODIFY)
            if not arg.startswith("https://"):
                return "فقط آدرس https یا ارسال فایل"
            return json.dumps(app.learning.learn(arg, project), ensure_ascii=False, indent=1)
        if command == "/memory":
            need(Level.MODIFY)
            found = app.memory.search(arg, project)
            return "\n\n".join(f"#{m['id']} [{m['source']}] {m['content'][:300]}" for m in found) or "چیزی نیافتم"
        if command == "/forget":
            need(Level.DELETE)
            return "حذف شد" if app.memory.forget(int(arg)) else "پیدا نشد"
        if command == "/approvals":
            need(Level.MODIFY)
            return "\n".join(f"{a['id']}: {a['action']} {a['detail'][:100]}" for a in app.permissions.pending()) or "موردی نیست"
        if command in ("/approve", "/deny"):
            ok = app.permissions.decide_request(arg, command == "/approve", user, role)
            return "ثبت شد" if ok else "پیدا نشد"
        if command == "/skills":
            skills = app.skills.list()
            enabled = sum(s["status"] == "enabled" for s in skills)
            return f"{len(skills)} مهارت ثبت‌شده، {enabled} فعال"
        if command == "/models":
            return json.dumps(app.router.status(), indent=1) if app.router.providers else "Providerی تنظیم نشده"
        if command == "/health":
            need(Level.EXECUTE)
            return json.dumps(app.health.snapshot(), indent=1)
        if command == "/accounts":
            need(Level.MODIFY)
            from ..accounts.manager import status
            return "\n".join(f"{'✅' if s['configured'] else '➖'} {s['connector']}" for s in status())
        if command == "/persona":
            need(Level.MODIFY)
            app.orchestrator.set_persona(arg)
            return f"شخصیت: {arg}"
        if command == "/project":
            need(Level.MODIFY)
            app.projects.create(arg)
            self.projects[cid] = arg
            return f"پروژه فعال: {arg}"
        if command == "/schedule":
            need(Level.MODIFY)
            spec, action, *rest = arg.split(maxsplit=2)
            return f"ثبت شد #{app.scheduler.add(action, spec, action, ' '.join(rest))}"
        if command == "/schedules":
            return "\n".join(f"#{s['id']} {s['spec']} {s['action']} {s['arg'][:60]}" for s in app.scheduler.list()) or "خالی"
        if command == "/unschedule":
            need(Level.MODIFY)
            return "حذف شد" if app.scheduler.remove(int(arg)) else "پیدا نشد"
        if command == "/sh":
            need(Level.EXECUTE)
            return app.broker.run(arg, user, role)
        if command == "/screenshot":
            need(Level.EXECUTE)
            shot = Path(app.browser.visit(arg, screenshot=True)["screenshot"])
            try:
                self.send_file(cid, "screenshot.png", shot.read_bytes(), "sendPhoto")
            finally:
                shot.unlink(missing_ok=True)
            return None
        if command == "/news":
            need(Level.EXECUTE)
            app.news.poll()
            return app.news.digest()
        if command == "/image":
            need(Level.EXECUTE)
            if not arg:
                return "توضیح تصویر را بنویسید: /image ...\u200c"
            from ..media import generative
            path = generative.generate(app.router, arg, app.settings.data_dir / "files")
            try:
                self.send_file(cid, path.name, path.read_bytes(), "sendPhoto")
            finally:
                path.unlink(missing_ok=True)
            return None
        if command == "/speak":
            need(Level.EXECUTE)
            if not arg:
                return "متنی برای گفتن بفرستید: /speak ...\u200c"
            from ..media import generative
            audio = generative.speak(app.router, arg, app.settings.tts_voice,
                                     app.settings.data_dir / "files", fmt="opus")
            try:
                self.send_file(cid, "voice.ogg", audio.read_bytes(), "sendVoice")
            finally:
                audio.unlink(missing_ok=True)
            return None
        if command == "/kg":
            need(Level.MODIFY)
            app.knowledge.sync_all(project)
            if arg:
                return json.dumps(app.knowledge.neighbors(arg, project, depth=1), ensure_ascii=False, indent=1)
            return json.dumps(app.knowledge.stats(project), ensure_ascii=False, indent=1)
        if command == "/kgc":
            need(Level.MODIFY)
            rows = app.knowledge.open(project)
            return "\n".join(f"#{c['id']}: {c['reason']}" for c in rows) or "تناقض بازی نیست"
        if command == "/phones":
            need(Level.MODIFY)
            return "\n".join(f"{'✅' if p['verified'] else '➖'} #{p['id']} {p['label']}: {p['number']}"
                             for p in app.phones.list()) or "شماره‌ای ثبت نشده"
        return HELP

    def notify_owner(self, text: str) -> None:
        for uid, role in self.users.items():
            if role == "owner":
                try:
                    self.send(uid, text)
                except HttpError:
                    pass

    def on_task_done(self, task: dict) -> None:
        if task["user"].startswith("tg:"):
            icon = {"completed": "✅", "failed": "❌", "cancelled": "⏹", "waiting_for_input": "⏳"}[task["status"]]
            self.send(int(task["user"][3:]), f"{icon} {task['id']}\n{task['result'] or task['error'] or ''}")

    def poll_forever(self) -> None:
        backoff = 1
        row = self.app.db.one("SELECT value FROM kv WHERE key='tg_offset'")
        offset = int(row["value"]) if row else 0
        while not self._stop.is_set():
            try:
                updates = self.transport("getUpdates", {"offset": offset, "timeout": 50,
                                                        "allowed_updates": ["message"]})["result"]
                backoff = 1
                for update in updates:
                    offset = update["update_id"] + 1
                    self.app.db.execute("INSERT OR REPLACE INTO kv VALUES('tg_offset', ?)", (str(offset),))
                    self.handle(update)
            except Exception as exc:
                self.app.metrics.record("telegram.error", 1, type(exc).__name__)
                print(f"[TelegramBot] polling error: {type(exc).__name__}: {exc}", flush=True)
                time.sleep(backoff)
                backoff = min(backoff * 2, 60)

    def stop(self) -> None:
        self._stop.set()
