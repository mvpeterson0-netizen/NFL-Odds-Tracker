"""One free PropLine request (counts as 1 of 1,000 a day): how anytime-touchdown prices are sent. Side branch only."""
import json, os, sys
from collections import Counter, defaultdict
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from pipeline import odds_propline as p
payload, h = p._request(p.keys()[0], markets=p.MARKETS + ["player_anytime_td"])
ev = payload if isinstance(payload, list) else payload.get("events", payload.get("data", []))
out = {"remaining": h.get("x-daily-remaining"), "events": len(ev), "sample": [], "counts": {}}
c, names = Counter(), defaultdict(Counter)
for e in ev:
    for b in e.get("bookmakers", []):
        for m in b.get("markets", []):
            c[f"{b['key']}|{m['key']}"] += len(m.get("outcomes", []))
    td = {**{k: v for k, v in e.items() if k != "bookmakers"}, "bookmakers": [
        {**{k: v for k, v in b.items() if k != "markets"}, "markets": [m for m in b.get("markets", []) if "td" in m["key"]]}
        for b in e.get("bookmakers", [])]}
    if any(b["markets"] for b in td["bookmakers"]):
        out["sample"].append(td)
out["counts"] = dict(c)
Path("research/td_probe/out.json").write_text(json.dumps(out))
