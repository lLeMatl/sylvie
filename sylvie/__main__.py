"""CLI: python3 -m sylvie <command>"""
from __future__ import annotations

import argparse
import json
import secrets
from pathlib import Path

from .config.settings import Settings


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="sylvie", description="Sylvie multi-agent system")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("serve", help="run API, Telegram bot, workers and scheduler")
    sub.add_parser("token", help="generate a strong API token")
    sub.add_parser("health")
    p = sub.add_parser("chat"); p.add_argument("message")
    p = sub.add_parser("learn"); p.add_argument("source"); p.add_argument("--project", default="global")
    p = sub.add_parser("search"); p.add_argument("query"); p.add_argument("--project", default="global")
    p = sub.add_parser("skills"); p.add_argument("action", choices=["list", "sync", "enable", "disable"])
    p.add_argument("name", nargs="?", default="", help="skill name for enable/disable, e.g. godmode")
    sub.add_parser("bench", help="run offline benchmarks")
    sub.add_parser("backup")
    p = sub.add_parser("restore"); p.add_argument("file"); p.add_argument("destination")
    p = sub.add_parser("rollback"); p.add_argument("release")
    args = parser.parse_args(argv)

    if args.cmd == "token":
        print(secrets.token_urlsafe(32))
        return 0
    if args.cmd == "bench":
        from .evaluation.benchmarks import run_benchmarks
        print(json.dumps(run_benchmarks(), indent=2))
        return 0
    settings = Settings.load()
    if args.cmd == "restore":
        from .storage import backup
        print(backup.restore(Path(args.file), Path(args.destination)))
        return 0

    from .core.app import Sylvie
    app = Sylvie(settings)
    show = lambda data: print(json.dumps(data, ensure_ascii=False, indent=2, default=str))
    if args.cmd == "serve":
        app.serve()
    elif args.cmd == "health":
        show(app.health.snapshot())
    elif args.cmd == "chat":
        print(app.orchestrator.handle(args.message, user="cli", role="owner", conversation="cli")[0])
    elif args.cmd == "learn":
        show(app.learning.learn(args.source, args.project))
    elif args.cmd == "search":
        show(app.memory.search(args.query, args.project))
    elif args.cmd == "skills":
        if args.action in ("enable", "disable"):
            if not args.name:
                show({"error": "usage: sylvie skills enable|disable <name> (e.g. godmode)"})
                return 2
            matches = sorted((s for s in app.skills.list() if s["name"] == args.name),
                             key=lambda s: s["source"] != "builtin")
            if not matches:
                show({"error": f"unknown skill: {args.name}", "known": [s["name"] for s in app.skills.list()]})
                return 1
            target, status = matches[0], "enabled" if args.action == "enable" else "disabled"
            ok = app.skills.set_status(target["source"], target["name"], status)
            app.audit.record("cli", "skills.set_status", f"{target['source']}:{target['name']} -> {status}")
            show({"name": target["name"], "source": target["source"], "status": status, "ok": ok})
        else:
            show(app.skills.sync_external() if args.action == "sync" else app.skills.list())
    elif args.cmd == "backup":
        from .storage import backup
        print(backup.create(app.db, settings.data_dir))
    elif args.cmd == "rollback":
        app.evolution.rollback(args.release)
        print("rolled back")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
