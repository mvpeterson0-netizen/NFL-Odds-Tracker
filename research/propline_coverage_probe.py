"""Read-only PropLine coverage probe (prints to run log only; no repo writes, no production code).
Checks: NFL coverage vs stored DK/FD links, books/markets PropLine returns, alt lines, NCAAF availability."""
import csv, gzip, json, os, re, sys, urllib.parse, urllib.request
from collections import Counter, defaultdict

KEY = os.environ.get("PROPLINE_API_KEY") or sys.exit("Missing PROPLINE_API_KEY")
ROOT = "https://api.prop-line.com/v1"
M7 = ["player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions",
      "player_rush_attempts", "player_pass_attempts", "player_pass_completions"]


def get(path, **q):
    req = urllib.request.Request(ROOT + path + ("?" + urllib.parse.urlencode(q) if q else ""),
                                 headers={"X-API-Key": KEY, "Accept-Encoding": "gzip", "User-Agent": "Stix-coverage/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding", "").lower() == "gzip":
                raw = gzip.decompress(raw)
            return json.loads(raw.decode()), r.headers.get("x-daily-used")
    except urllib.error.HTTPError as e:
        return {"error": e.code, "body": e.read()[:300].decode("utf8", "replace")}, None


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower().replace("jr.", "").replace("sr.", ""))


def evs(p):
    return p if isinstance(p, list) else p.get("events", p.get("data", [])) if isinstance(p, dict) else []


sports, used = get("/sports")
print("sports (keys):", [s.get("key") for s in sports] if isinstance(sports, list) else str(sports)[:300])

# ---- NFL, all books, all 7 markets
nfl, used = get("/sports/football_nfl/odds", markets=",".join(M7), includeBookIds="true")
E_ = evs(nfl)
print("NFL events:", len(E_), "daily used:", used)
books = Counter(); bm = defaultdict(set)
pl = defaultdict(set)      # (book, market) -> {(player, side-point)}
pts = defaultdict(set)     # (book, market, player) -> points
for ev in E_:
    for bk in ev.get("bookmakers", []):
        books[bk["key"]] += 1
        for m in bk.get("markets", []):
            bm[bk["key"]].add(m["key"])
            for o in m.get("outcomes", []):
                if o.get("point") is None:
                    continue
                pl[(bk["key"], m["key"])].add(norm(o.get("description")))
                pts[(bk["key"], m["key"], norm(o.get("description")))].add(o["point"])
print("PropLine books (event blocks):", dict(books))
for b in sorted(bm):
    print(" ", b, sorted(bm[b]))
alt = {k: v for k, v in pts.items() if k[0] in ("draftkings", "fanduel") and len(v) > 1}
print("DK/FD player-markets with >1 line (alt ladders):", len(alt), "of", sum(1 for k in pts if k[0] in ("draftkings", "fanduel")))

stored = defaultdict(set)
for r in csv.DictReader(open("data/prop_links.csv")):
    stored[(r["book"], r["market"])].add(norm(r["player_book_name"]))
print("\nCoverage vs stored Odds API links (players with a line, by book/market):")
for k in sorted(stored):
    s, p = stored[k], pl.get(k, set())
    print(f"  {k[0]:10} {k[1]:22} stored {len(s):3}  propline {len(p):3}  both {len(s & p):3}  only-stored {len(s - p):3}  only-propline {len(p - s):3}",
          ("missing e.g. " + ", ".join(sorted(s - p)[:4])) if s - p else "")

# ---- NCAAF
for key in ("football_ncaaf", "americanfootball_ncaaf"):
    c, used = get(f"/sports/{key}/odds", markets="player_pass_yds,player_rush_yds,player_reception_yds,player_receptions",
                  bookmakers="draftkings,fanduel", includeBookIds="true")
    if isinstance(c, dict) and c.get("error"):
        print(f"\nNCAAF {key}: error", c)
        continue
    ce = evs(c)
    bks = Counter(b["key"] for e in ce for b in e.get("bookmakers", []))
    mk = Counter(m["key"] for e in ce for b in e.get("bookmakers", []) for m in b.get("markets", []))
    print(f"\nNCAAF {key}: events {len(ce)} books {dict(bks)} markets {dict(mk)} daily used {used}")
    break
