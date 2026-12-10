"""Throwaway probe (2026-12-09, Michael): does The Odds API return Pinnacle NFL player props?
Reads nothing from data/ and writes nothing to the repo. Prints counts and samples only; never the key."""
import json, os, urllib.request, urllib.parse
API = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl"
MARKETS = ["player_pass_yds", "player_rush_attempts", "player_rush_yds", "player_receptions",
           "player_reception_yds", "player_pass_attempts", "player_pass_completions"]
key = os.environ.get("ODDS_API_KEY_20K") or os.environ["ODDS_API_KEY"]

def get(url, params):
    q = urllib.parse.urlencode({"apiKey": key, **params})
    with urllib.request.urlopen(f"{url}?{q}", timeout=30) as r:
        h = {k: r.headers.get(k) for k in ("x-requests-last", "x-requests-used", "x-requests-remaining")}
        return json.load(r), h

events, h = get(f"{API}/events", {})
print("events listed:", len(events), "| credits:", h)
for ev in events[:2]:
    print(f"\n=== {ev['away_team']} at {ev['home_team']}  kickoff {ev['commence_time']}")
    for books in ("pinnacle", "pinnacle,draftkings"):
        d, h = get(f"{API}/events/{ev['id']}/odds", {"bookmakers": books, "markets": ",".join(MARKETS),
                                                     "oddsFormat": "american"})
        print(f"-- bookmakers={books}  credits: {h}")
        bms = d.get("bookmakers", [])
        if not bms:
            print("   no bookmakers returned")
        for bm in bms:
            print(f"   {bm['key']}: {len(bm['markets'])} markets")
            for m in bm["markets"]:
                oc = m["outcomes"]
                players = {o.get("description") for o in oc}
                print(f"     {m['key']}: {len(players)} players, {len(oc)} outcomes, last_update {m.get('last_update')}")
                for o in oc[:2]:
                    print(f"       e.g. {o.get('description')} {o['name']} {o.get('point')} {o['price']}")
        if books == "pinnacle" and not bms:
            break  # nothing for Pinnacle on this game; skip the paired request
