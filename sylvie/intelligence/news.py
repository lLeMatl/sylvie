"""News Intelligence from RSS/Atom feeds: dedup, source, publish date, corroboration count."""
from __future__ import annotations

import hashlib
import time
import urllib.parse
from xml.etree import ElementTree

from ..memory.manager import terms


def parse_feed(xml: str) -> list[dict]:
    if "<!ENTITY" in xml or "<!DOCTYPE" in xml[:2000]:
        raise ValueError("feeds with DTD/entities are rejected")
    root = ElementTree.fromstring(xml.encode())
    items = []
    for node in root.iter():
        if node.tag.split("}")[-1] not in ("item", "entry"):
            continue
        fields = {}
        for child in node:
            tag = child.tag.split("}")[-1]
            fields.setdefault(tag, (child.text or child.get("href") or "").strip())
        if fields.get("title"):
            items.append({"title": fields["title"], "link": fields.get("link", ""),
                          "published": fields.get("pubDate") or fields.get("published") or fields.get("updated", "")})
    return items


class NewsMonitor:
    def __init__(self, db, web, feeds: list[str]):
        self.db, self.web, self.feeds = db, web, feeds

    def poll(self) -> list[dict]:
        fresh = []
        recent = self.db.query("SELECT hash,title,source FROM news_items WHERE fetched>?", (time.time() - 3 * 86400,))
        for feed in self.feeds:
            source = urllib.parse.urlsplit(feed).hostname or feed
            body, _ = self.web.fetch(feed)
            for item in parse_feed(body)[:30]:
                words = set(terms(item["title"]))
                digest = hashlib.sha256((source + item["title"]).encode()).hexdigest()
                if self.db.one("SELECT 1 x FROM news_items WHERE hash=?", (digest,)):
                    continue
                similar = next((r for r in recent if words and
                                len(words & set(terms(r["title"]))) / len(words | set(terms(r["title"]))) >= 0.5), None)
                if similar and similar["source"] != source:
                    self.db.execute("UPDATE news_items SET corroboration=corroboration+1 WHERE hash=?", (similar["hash"],))
                self.db.execute("INSERT INTO news_items VALUES(?,?,?,?,?,?,1)",
                                (digest, item["title"], item["link"], source, item["published"], time.time()))
                recent.append({"hash": digest, "title": item["title"], "source": source})
                if not similar:
                    fresh.append({**item, "source": source})
        return fresh

    def digest(self, hours: int = 24) -> str:
        rows = self.db.query("SELECT * FROM news_items WHERE fetched>? ORDER BY corroboration DESC, fetched DESC LIMIT 15",
                             (time.time() - hours * 3600,))
        if not rows:
            return "خبر جدیدی ثبت نشده است (SYLVIE_NEWS_FEEDS را تنظیم کنید)."
        return "\n".join(
            f"• {r['title']}\n  منبع: {r['source']} | انتشار: {r['published'] or 'نامشخص'} | "
            f"{'چند منبع' if r['corroboration'] > 1 else 'تک‌منبع (تأییدنشده)'}\n  {r['link']}" for r in rows)
