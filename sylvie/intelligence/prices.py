"""Price Intelligence. Sources: {"BTC": {"url": "...json", "path": "data.price"}} with thresholds."""
from __future__ import annotations

import json
import time


def dig(data, path: str):
    for key in path.split("."):
        data = data[int(key)] if isinstance(data, list) else data[key]
    return float(str(data).replace(",", ""))


class PriceMonitor:
    def __init__(self, db, web, sources: dict):
        self.db, self.web, self.sources = db, web, sources

    def poll(self) -> list[str]:
        alerts = []
        for symbol, cfg in self.sources.items():
            body, _ = self.web.fetch(cfg["url"])
            price = dig(json.loads(body), cfg["path"])
            last = self.latest(symbol)
            self.db.execute("INSERT INTO price_points(symbol,price,source,ts) VALUES(?,?,?,?)",
                            (symbol, price, cfg["url"], time.time()))
            if "above" in cfg and price > cfg["above"] and (not last or last["price"] <= cfg["above"]):
                alerts.append(f"📈 {symbol} crossed above {cfg['above']}: {price}")
            if "below" in cfg and price < cfg["below"] and (not last or last["price"] >= cfg["below"]):
                alerts.append(f"📉 {symbol} fell below {cfg['below']}: {price}")
        return alerts

    def latest(self, symbol: str) -> dict | None:
        row = self.db.one("SELECT * FROM price_points WHERE symbol=? ORDER BY id DESC LIMIT 1", (symbol,))
        if row:
            row["stale"] = time.time() - row["ts"] > 3600
        return row
