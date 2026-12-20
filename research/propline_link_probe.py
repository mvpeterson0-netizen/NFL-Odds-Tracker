"""Read-only probe: does PropLine supply what Stix's FanDuel/DraftKings bet buttons need?

One PropLine request (DraftKings + FanDuel, includeLinks + includeBookIds), compared against the bet-slip links
already stored in data/prop_links.csv (which came from The Odds API). Prints results to the run log only.
Writes nothing to the repo. Does not touch production code or data."""
import csv, gzip, json, os, re, sys, urllib.parse, urllib.request
from collections import Counter, defaultdict

KEY = os.environ.get("PROPLINE_API_KEY")
if not KEY:
    sys.exit("Missing PROPLINE_API_KEY")
BASE = "https://api.prop-line.com/v1/sports/football_nfl/odds"
MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds", "player_receptions",
           "player_rush_attempts", "player_pass_attempts", "player_pass_completions"]


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower().replace("jr.", "").replace("sr.", ""))


def get(include_links=True):
    q = {"markets": ",".join(MARKETS), "bookmakers": "draftkings,fanduel", "includeBookIds": "true"}
    if include_links:
        q["includeLinks"] = "true"
    req = urllib.request.Request(BASE + "?" + urllib.parse.urlencode(q),
                                 headers={"X-API-Key": KEY, "Accept-Encoding": "gzip", "User-Agent": "Stix-link-probe/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
        if r.headers.get("Content-Encoding", "").lower() == "gzip":
            raw = gzip.decompress(raw)
        hdr = {k.lower(): v for k, v in r.headers.items() if k.lower().startswith(("x-daily", "ratelimit"))}
        return json.loads(raw.decode()), hdr


payload, hdr = get()
events = payload if isinstance(payload, list) else payload.get("events", payload.get("data", []))
print("quota headers:", hdr)
print("events:", len(events))

stored = defaultdict(list)  # (book, market, player, side, point) -> rows
for r in csv.DictReader(open("data/prop_links.csv")):
    try:
        pt = float(r["point"])
    except ValueError:
        continue
    stored[(r["book"], r["market"], norm(r["player_book_name"]), r["side"], pt)].append(r)

shown = set()
stats = defaultdict(Counter)
event_links = defaultdict(Counter)
for ev in events:
    for bk in ev.get("bookmakers", []):
        book = bk.get("key")
        if book not in ("draftkings", "fanduel"):
            continue
        event_links[book]["blocks"] += 1
        for k in ("link", "app_link", "book_event_id"):
            if bk.get(k):
                event_links[book][k] += 1
        if ("bk", book) not in shown:
            shown.add(("bk", book))
            print(f"SAMPLE {book} bookmaker block keys:", sorted(bk.keys()),
                  "link=", bk.get("link"), "book_event_id=", bk.get("book_event_id"))
        for m in bk.get("markets", []):
            for o in m.get("outcomes", []):
                if ("o", book) not in shown:
                    shown.add(("o", book))
                    print(f"SAMPLE {book} outcome:", json.dumps(o)[:600])
                side = (o.get("name") or "").lower()
                player = o.get("description") or o.get("player") or ""
                try:
                    pt = float(o.get("point"))
                except (TypeError, ValueError):
                    continue
                st = stats[book]
                st["outcomes"] += 1
                if o.get("book_outcome_id") not in (None, ""):
                    st["has_book_outcome_id"] += 1
                rows = stored.get((book, m.get("key"), norm(player), side, pt))
                if not rows:
                    continue
                st["joined_to_stored"] += 1
                bid = str(o.get("book_outcome_id") or "")
                r = rows[0]
                sid, link = r["outcome_sid"], r["outcome_link"]
                if bid and bid == sid:
                    st["id_equals_stored_sid"] += 1
                elif bid and (bid in link or bid in sid or sid.endswith(bid)):
                    st["id_inside_stored_link"] += 1
                elif book == "fanduel" and bid.split(":")[-1] == sid:
                    st["fd_selection_equals_stored"] += 1
                    mk = (o.get("book_market_id") or "")
                    st["fd_market_equals_stored" if mk and ("marketId=" + mk) in link else "fd_market_differs"] += 1
                else:
                    st["id_differs"] += 1
                    if st["id_differs"] <= 4:
                        print(f"  DIFF {book} {m.get('key')} {player} {side} {pt}: propline={bid!r} stored_sid={sid!r} stored_link={link!r}")
                if st["joined_to_stored"] <= 2:
                    print(f"  JOIN {book} {player} {side} {pt}: propline id={bid!r} price={o.get('price')} | stored price={r['price']} sid={sid!r}")
print("\nSUMMARY per book:")
for b in ("draftkings", "fanduel"):
    print(b, dict(stats[b]), "event-level:", dict(event_links[b]))
