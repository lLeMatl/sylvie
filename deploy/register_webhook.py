#!/usr/bin/env python3
import json
import sys
import urllib.request

def main():
    if len(sys.argv) < 3:
        print("Usage: reg_webhook.py <TELEGRAM_BOT_TOKEN> <WORKER_URL>")
        return
    token = sys.argv[1].strip()
    worker_url = sys.argv[2].strip()
    if not token or not worker_url:
        print("Missing token or worker_url")
        return
    payload = {
        "url": worker_url,
        "drop_pending_updates": True,
        "allowed_updates": ["message", "edited_message"]
    }
    url = f"https://api.telegram.org/bot{token}/setWebhook"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "Sylvie/0.2"}
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            print("setWebhook status:", resp.status, resp.read().decode())
    except Exception as e:
        print("setWebhook error:", e)

if __name__ == "__main__":
    main()
