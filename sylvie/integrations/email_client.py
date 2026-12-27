"""Email via IMAP/SMTP over TLS (app password). Sending is a PUBLISH action and needs approval."""
from __future__ import annotations

import email
import imaplib
import os
import re
import smtplib
import ssl
from email.header import decode_header, make_header
from email.message import EmailMessage

from ..permissions.engine import Level


def looks_like_phishing(sender: str, body: str) -> bool:
    urgent = re.search(r"(?i)verify your account|password expires|urgent|فوری|حساب شما مسدود", body)
    ip_link = re.search(r"https?://\d{1,3}(\.\d{1,3}){3}", body)
    return bool(ip_link or (urgent and re.search(r"https?://", body)))


class Mailbox:
    def __init__(self, permissions):
        self.permissions = permissions
        self.user = os.environ.get("SYLVIE_EMAIL_USER", "")
        self.password = os.environ.get("SYLVIE_EMAIL_PASSWORD", "")
        self.imap_host = os.environ.get("SYLVIE_IMAP_HOST", "")
        self.smtp_host = os.environ.get("SYLVIE_SMTP_HOST", "")

    def recent(self, limit: int = 10) -> list[dict]:
        if not (self.user and self.password and self.imap_host):
            raise RuntimeError("email is not configured")
        with imaplib.IMAP4_SSL(self.imap_host, ssl_context=ssl.create_default_context()) as box:
            box.login(self.user, self.password)
            box.select("INBOX", readonly=True)
            _, data = box.search(None, "ALL")
            out = []
            for num in reversed(data[0].split()[-limit:]):
                _, parts = box.fetch(num, "(BODY.PEEK[]<0.20000>)")
                msg = email.message_from_bytes(parts[0][1])
                body = "".join(p.get_payload(decode=True).decode("utf-8", "replace")
                               for p in msg.walk() if p.get_content_type() == "text/plain")
                sender = str(make_header(decode_header(msg.get("From", ""))))
                out.append({"from": sender, "subject": str(make_header(decode_header(msg.get("Subject", "")))),
                            "date": msg.get("Date"), "suspicious": looks_like_phishing(sender, body)})
            return out

    def send(self, to: str, subject: str, body: str, user: str, role: str) -> None:
        self.permissions.require(user, role, Level.PUBLISH, "email.send", f"{to} | {subject}")
        self._transmit(to, subject, body)

    def _send_audit_only(self, to: str, subject: str, body: str, actor: str = "scheduler") -> None:
        """Scheduled digests only: the schedule is the owner's standing decision.
        Still audited; never reachable from agents or chat (those go through send())."""
        self._transmit(to, subject, body)
        self.permissions.audit.record(actor, "email.digest", f"{to} | {subject}")

    def _transmit(self, to: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"], message["To"], message["Subject"] = self.user, to, subject
        message.set_content(body)
        with smtplib.SMTP_SSL(self.smtp_host, context=ssl.create_default_context(), timeout=30) as smtp:
            smtp.login(self.user, self.password)
            smtp.send_message(message)
