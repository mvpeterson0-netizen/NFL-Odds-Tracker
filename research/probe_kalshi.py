"""Throwaway probe (2026-12-13, Michael): does The Odds API return Kalshi NFL player props?
One game, Kalshi only (7 markets). Writes nothing to the repo. Prints counts and samples only; never the key."""
import json, os, urllib.request, urllib.parse
from datetime import datetime, timezone
API = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl"
MARKETS = ["player_pass_yds", "player_rush_attempts", "player_rush_yds", "player_receptions",
           "player_reception_yds", "player_pass_attempts", "player_pass_completions"]
key = os.environ.get("ODDS_API_KEY_20K") or os.environ["ODDS_API_KEY"]

def get(url, params):
    q = urllib.parse.urlencode({"apiKey": key, **params})
    with urllib.request.urlopen(f"{url}?{q}", timeout=30) as r:
        h = {k: r.headers.get(k) for k in ("x-requests-last", "x-requests-remaining")}
        return json.load(r), h

events, _ = get(f"{API}/events", {})
now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
ev = next(e for e in sorted(events, key=lambda e: e["commence_time"]) if e["commence_time"] > now)
print(f"{ev['away_team']} at {ev['home_team']}  kickoff {ev['commence_time']}")
d, h = get(f"{API}/events/{ev['id']}/odds", {"bookmakers": "kalshi", "markets": ",".join(MARKETS), "oddsFormat": "american"})
print("credits:", h)
if not d.get("bookmakers"):
    print("no Kalshi data returned")
for bm in d.get("bookmakers", []):
    for m in bm["markets"]:
        oc = m["outcomes"]
        rungs = {(o.get("description"), o.get("point")) for o in oc}
        two = sum(1 for r in rungs if {o["name"] for o in oc if (o.get("description"), o.get("point")) == r} >= {"Over", "Under"})
        print(f"{m['key']}: {len({r[0] for r in rungs})} players, {len(rungs)} lines, {two} with both sides")
        for o in oc[:6]:
            print(f"    {o.get('description')} {o['name']} {o.get('point')} {o['price']}")

print("\n--- direct Kalshi read (no key) ---")
try:
    u = "https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=KXNFLRECYDS&status=open&limit=5"
    with urllib.request.urlopen(u, timeout=30) as r:
        for m in json.load(r).get("markets", []):
            print(m.get("title"), "| bid", m.get("yes_bid_dollars", m.get("yes_bid")), "ask", m.get("yes_ask_dollars", m.get("yes_ask")))
except Exception as ex:
    print("failed:", type(ex).__name__, str(ex)[:150])
