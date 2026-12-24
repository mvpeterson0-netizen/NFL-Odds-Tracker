#!/usr/bin/env python3
"""Read-only probe (2026-12-24): what does PropLine return for college football (NCAAF)? Prints counts only; writes nothing to data/.
Costs at most ~4 of the 1,000 free requests a day. No Stix production imports."""
import gzip, json, os, sys, urllib.error, urllib.parse, urllib.request
from collections import Counter, defaultdict

KEY = os.environ.get("PROPLINE_API_KEY") or sys.exit("Missing PROPLINE_API_KEY")
ROOT = "https://api.prop-line.com/v1"
MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions", "player_rush_attempts",
           "player_pass_attempts", "player_pass_completions", "player_anytime_td"]


def get(path, params=None):
    url = ROOT + path + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"X-API-Key": KEY, "Accept-Encoding": "gzip", "User-Agent": "nfl-odds-tracker/1.0 (+probe)"})
    try:
        with urllib.request.urlopen(req, timeout=90) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding", "").lower() == "gzip":
                raw = gzip.decompress(raw)
            return r.status, json.loads(raw.decode()), {k.lower(): v for k, v in r.headers.items()}
    except urllib.error.HTTPError as e:
        return e.code, None, {}


st, sports, h = get("/sports")
print("GET /sports status", st)
keys = []
if sports:
    items = sports if isinstance(sports, list) else sports.get("sports", sports.get("data", []))
    for s in items:
        k = s.get("key") if isinstance(s, dict) else str(s)
        if k and ("foot" in k.lower() or "ncaa" in k.lower() or "cfb" in k.lower()):
            keys.append(k)
    print("football-like sport keys:", keys)
cands = [k for k in keys if "ncaaf" in k.lower() or "college" in k.lower()] or ["football_ncaaf", "americanfootball_ncaaf"]
for sk in cands[:3]:
    st, body, h = get(f"/sports/{sk}/odds", {"markets": ",".join(MARKETS), "includeLinks": "true", "includeBookIds": "true",
                                              "bookmakers": "draftkings,fanduel,betmgm,betrivers,hardrock,ballybet,fliff,pinnacle,novig"})
    print(f"\n== {sk}: status {st}; daily-remaining {h.get('x-daily-remaining')}")
    if st != 200 or body is None:
        continue
    events = body if isinstance(body, list) else body.get("events", body.get("data", []))
    print("events:", len(events))
    mk = Counter(); bk = Counter(); links = Counter(); per_game = []
    for ev in events:
        n = 0
        for b in ev.get("bookmakers", []):
            for m in b.get("markets", []):
                if not m.get("key", "").startswith("player_"):
                    continue
                for o in m.get("outcomes", []):
                    if o.get("point") is None:
                        continue
                    mk[m["key"]] += 1; bk[b["key"]] += 1; n += 1
                    if b["key"] in ("draftkings", "fanduel"):
                        links[(b["key"], bool(o.get("book_outcome_id")))] += 1
        per_game.append((n, ev.get("away_team"), ev.get("home_team"), ev.get("commence_time")))
    print("player-prop rows by market:", dict(mk))
    print("player-prop rows by book:", dict(bk))
    print("DK/FD rows with book ids (book, has_id):", dict(links))
    print("games with player props:", sum(1 for g in per_game if g[0]), "of", len(per_game))
    for g in sorted(per_game, reverse=True)[:12]:
        print("  ", g)
    if mk:
        break
