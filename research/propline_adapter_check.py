"""Live check of pipeline/odds_propline.py (read-only, prints only): one PropLine request through the real adapter, then
(1) every upcoming game in data/schedule.csv must match a PropLine event (odds.match_event),
(2) the generated bet-slip links are compared character-for-character with the links The Odds API stored in data/prop_links.csv."""
import csv, json, os, sys
from collections import Counter
from datetime import datetime, timezone

sys.path.insert(0, os.getcwd())
from pipeline import odds, odds_propline as pl  # noqa: E402
from pipeline.common import norm_name, parse_iso  # noqa: E402

key = os.environ.get("PROPLINE_API_KEY") or sys.exit("Missing PROPLINE_API_KEY")
meta, h = pl.fetch_events(key)
print("events:", len(meta), "credit headers:", h, "event keys sample:", meta[0] if meta else None)

now = datetime.now(timezone.utc)
games = [g for g in csv.DictReader(open("data/schedule.csv")) if (parse_iso(g.get("kickoff_utc", "")) or now) > now]
games = [g for g in games if (parse_iso(g["kickoff_utc"]) - now).days < 3]
miss = [g["game_id"] for g in games if odds.match_event(g, meta) is None]
print(f"games kicking off within 3 days: {len(games)}; matched to a PropLine event: {len(games) - len(miss)}; unmatched: {miss}")

stored = {}
for r in csv.DictReader(open("data/prop_links.csv")):
    try:
        stored[(r["game_id"], r["book"], r["market"], norm_name(r["player_book_name"]), r["side"], float(r["point"]))] = r
    except ValueError:
        pass
c = Counter()
shown = 0
for g in games:
    e = odds.match_event(g, meta)
    if not e:
        continue
    body, hh, st = pl.fetch_event_odds(e["id"])
    import json
    ev = json.loads(body)
    ko = parse_iso(g["kickoff_utc"])
    for r in odds._link_rows(ev, g["game_id"], "track", now, ko, {}):
        if r["book"] not in odds.BOOKS:
            continue
        c[(r["book"], "with_link")] += 1 if r["outcome_link"] else 0
        c[(r["book"], "rows")] += 1
        try:
            k = (g["game_id"], r["book"], r["market"], norm_name(r["player_book_name"]), r["side"], float(r["point"]))
        except (TypeError, ValueError):
            continue
        s = stored.get(k)
        if not s:
            continue
        c[(r["book"], "joined")] += 1
        if s["outcome_link"] == r["outcome_link"]:
            c[(r["book"], "link_identical")] += 1
        elif r["outcome_link"] and shown < 6:
            shown += 1
            print("  DIFF", r["book"], r["player_book_name"], r["market"], r["side"], r["point"], "\n    stored:", s["outcome_link"], "\n    new   :", r["outcome_link"])
multi = Counter()
for g in games:
    e = odds.match_event(g, meta)
    if e:
        ev = json.loads(pl.fetch_event_odds(e["id"])[0])
        pts = {}
        for bk in ev["bookmakers"]:
            for m in bk["markets"]:
                for o in m["outcomes"]:
                    pts.setdefault((bk["key"], m["key"], o.get("description")), set()).add(o["point"])
        for k, v in pts.items():
            if k[0] in odds.BOOKS:
                multi[(k[0], "player_markets")] += 1
                multi[(k[0], "with_more_than_one_line")] += len(v) > 1
print("lines per player-market:", dict(multi))
for b in ("draftkings", "fanduel"):
    print(b, {k[1]: v for k, v in c.items() if k[0] == b})
