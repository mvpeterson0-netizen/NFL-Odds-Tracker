"""Throwaway probe (2026-12-13, Michael: test Kalshi player matching). Public Kalshi market data only, no key.
Dumps open NFL player-prop markets to the run log as gzip+base64. Writes nothing to the repo."""
import base64, gzip, json, time, urllib.request, urllib.parse
API = "https://api.elections.kalshi.com/trade-api/v2"

def get(path, params):
    for i in range(5):
        try:
            with urllib.request.urlopen(f"{API}{path}?{urllib.parse.urlencode(params)}", timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as ex:
            if ex.code != 429 or i == 4:
                raise
            time.sleep(2 * (i + 1))

series = [s for s in get("/series", {"category": "Sports"}).get("series", []) if s["ticker"].startswith("KXNFL")]
words = ("yard", "reception", "rush", "completion", "attempt", "passing", "receiving")
props = [s for s in series if any(w in s.get("title", "").lower() for w in words)]
out = {"series": [[s["ticker"], s.get("title")] for s in props], "markets": {}, "sample": {}}
for s in props:
    ms, cur = [], ""
    while True:
        d = get("/markets", {"series_ticker": s["ticker"], "status": "open", "limit": 1000, **({"cursor": cur} if cur else {})})
        ms += d.get("markets", [])
        cur = d.get("cursor")
        time.sleep(0.3)
        if not cur:
            break
    if ms:
        out["sample"][s["ticker"]] = ms[0]
        out["markets"][s["ticker"]] = [[m.get("ticker"), m.get("title"), m.get("floor_strike"), m.get("yes_bid_dollars"),
            m.get("yes_ask_dollars"), m.get("no_bid_dollars"), m.get("no_ask_dollars"), m.get("yes_ask_size_fp"),
            m.get("yes_bid_size_fp"), m.get("volume_fp")] for m in ms]
    print(s["ticker"], len(ms), s.get("title"))
b = base64.b64encode(gzip.compress(json.dumps(out).encode())).decode()
for i in range(0, len(b), 4000):
    print("DUMP", b[i:i + 4000])
