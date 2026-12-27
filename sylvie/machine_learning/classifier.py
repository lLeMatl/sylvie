"""Real (small) machine learning: multinomial Naive Bayes that routes tasks to agents.

Trained from seed examples plus owner-approved experience; a new version is promoted
only if its leave-one-out accuracy does not drop.
"""
from __future__ import annotations

import json
import math
import time
from collections import Counter, defaultdict
from pathlib import Path

from ..memory.manager import terms

SEED = {
    "coding": ["write a python function", "fix this bug in my code", "refactor the class and add unit tests",
               "create a react component", "یک تابع پایتون بنویس", "باگ این کد را رفع کن", "برنامه و API بساز", "کد را بازنویسی کن"],
    "research": ["research the latest information about", "search the web and compare sources", "find articles documentation",
                 "درباره این موضوع تحقیق کن", "در اینترنت جستجو کن و مقایسه کن", "مقاله و منبع پیدا کن"],
    "security": ["audit this server for vulnerabilities", "harden ssh and firewall", "security review of the api threat model",
                 "امنیت سرور را بررسی کن", "آسیب‌پذیری ها را پیدا کن", "ممیزی امنیتی انجام بده"],
    "system": ["check cpu ram and disk usage", "restart the service and read the logs", "server is slow monitor processes",
               "وضعیت سرور و رم را بررسی کن", "لاگ سرویس را بخوان", "فضای دیسک چقدر است"],
    "analyst": ["analyze this csv data", "calculate statistics and trends", "summarize the sales numbers",
                "داده ها را تحلیل کن", "آمار و روند را محاسبه کن", "نمودار فروش"],
    "general": ["hello how are you", "explain this concept to me", "give me ideas", "سلام حالت چطوره",
                "این مفهوم را توضیح بده", "یک ایده بده"],
}

EXTRA_SEED = {
    "coding": ['implement a python script', 'write code for a rest api endpoint', 'debug the javascript error', 'add tests to the function', 'یک اسکریپت کدنویسی کن', 'این تابع خطا دارد درستش کن', 'یک سایت با پایتون برنامه نویسی کن', 'تست برای کد بنویس'],
    "research": ['search for recent news and sources', 'research and compare the alternatives', 'what do the latest articles say', 'find the official documentation online', 'تحقیق کن و منابع را مقایسه کن', 'آخرین اخبار را جستجو کن', 'مستندات رسمی را پیدا کن', 'در وب تحقیق کن'],
    "security": ['check the server for security vulnerabilities', 'audit the api authentication', 'review firewall and ssh security', 'find secrets leaked in the code security', 'امنیت سایت را ممیزی کن', 'فایروال سرور را امن کن', 'آسیب\u200cپذیری امنیتی کد را بررسی کن', 'امنیت ورود و احراز هویت'],
    "system": ['check server memory usage', 'show disk space and cpu load', 'is the service running check logs', 'restart nginx service', 'مصرف رم و پردازنده سرور', 'سرویس را ریستارت کن', 'فضای دیسک سرور را نشان بده', 'پردازش های سرور را بررسی کن'],
    "analyst": ['analyze the data in this file', 'compute the average and statistics', 'analyze sales trends csv', 'make a report from the numbers data', 'این داده ها را تحلیل آماری کن', 'میانگین اعداد فایل را محاسبه کن', 'روند فروش را تحلیل کن', 'گزارش آماری از داده'],
    "general": ['hello good morning', 'explain what is this idea', 'tell me a story', 'what do you think, give advice', 'سلام صبح بخیر', 'برایم توضیح بده این چیست', 'یک داستان بگو', 'نظرت چیست مشورت بده'],
}
for _label, _texts in EXTRA_SEED.items():
    SEED[_label] = SEED[_label] + _texts


def features(text: str) -> list[str]:
    """Words plus character trigrams (robust to Persian suffixes and English inflection)."""
    words = terms(text)
    return words + [f"#{w[i:i + 3]}" for w in words for i in range(max(len(w) - 2, 0))]


class NaiveBayes:
    def __init__(self, examples: list[tuple[str, str]]):
        self.word_counts: dict[str, Counter] = defaultdict(Counter)
        self.doc_counts: Counter = Counter()
        for text, label in examples:
            self.doc_counts[label] += 1
            self.word_counts[label].update(features(text))
        self.vocab = {w for c in self.word_counts.values() for w in c}

    def predict(self, text: str) -> tuple[str, float]:
        words = [w for w in features(text) if w in self.vocab]
        if not words:
            return "general", 0.0
        total = sum(self.doc_counts.values())
        scores = {}
        for label, docs in self.doc_counts.items():
            denom = sum(self.word_counts[label].values()) + len(self.vocab)
            scores[label] = math.log(docs / total) + sum(
                math.log((self.word_counts[label][w] + 1) / denom) for w in words)
        best = max(scores, key=scores.get)
        norm = sum(math.exp(s - scores[best]) for s in scores.values())
        return best, 1 / norm


def leave_one_out(examples: list[tuple[str, str]]) -> float:
    hits = sum(NaiveBayes(examples[:i] + examples[i + 1:]).predict(t)[0] == l for i, (t, l) in enumerate(examples))
    return hits / len(examples) if examples else 0.0


class TaskClassifier:
    def __init__(self, directory: Path | None = None):
        self.file = directory / "task_classifier.json" if directory else None
        self.extra: list[tuple[str, str]] = []
        self.version = 1
        if self.file and self.file.exists():
            data = json.loads(self.file.read_text(encoding="utf-8"))
            self.extra, self.version = [tuple(e) for e in data["examples"]], data["version"]
        self.model = NaiveBayes(self.examples())

    def examples(self, extra=None) -> list[tuple[str, str]]:
        seed = [(t, label) for label, texts in SEED.items() for t in texts]
        return seed + (self.extra if extra is None else extra)

    def predict(self, text: str) -> str:
        label, confidence = self.model.predict(text)
        return label if confidence >= 0.4 else "general"

    def add_example(self, text: str, label: str) -> bool:
        if label not in SEED:
            return False
        candidate = self.extra + [(text[:500], label)]
        before, after = leave_one_out(self.examples()), leave_one_out(self.examples(candidate))
        if after < before - 0.02:
            return False
        self.extra, self.version = candidate, self.version + 1
        self.model = NaiveBayes(self.examples())
        if self.file:
            self.file.write_text(json.dumps({"version": self.version, "trained": time.time(), "accuracy": after,
                                             "examples": self.extra}, ensure_ascii=False), encoding="utf-8")
        return True
