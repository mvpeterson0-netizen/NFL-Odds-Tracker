"""PropLine as an alternative odds provider (https://prop-line.com), switched on with ODDS_PROVIDER=propline.

The Odds API stays the default and is never touched by this file. When PropLine is selected, pipeline/odds.py asks this module
for the same two things it normally gets from The Odds API: the upcoming-games list and one game's odds. Both come back in The
Odds API's own JSON shape, so every line of the pull, capture, grading and link code after the fetch is shared by both providers.

PropLine returns every upcoming game in ONE request (counts as 1 of 1,000 free requests a day), so the whole run caches that
one response. Bet-slip links are built from the book's own ids that PropLine returns (checked 2026-12-19 against the links The
Odds API had returned for the same bets: DraftKings outcome ids matched 738 of 768, FanDuel selection and market ids 782 of 782).
Nothing is built from a guess: if an id is missing, the outcome simply has no link."""
from __future__ import annotations

import gzip
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from . import odds_td

ROOT = "https://api.prop-line.com/v1/sports/football_nfl/odds"
NCAAF_ROOT = "https://api.prop-line.com/v1/sports/football_ncaaf/odds"   # college football (cfb_odds.py); not used by the NFL pull
CFB_MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds"]
SOURCE = "PropLine"
MARKETS = ["player_pass_yds", "player_rush_attempts", "player_rush_yds", "player_receptions", "player_reception_yds",
           "player_pass_attempts", "player_pass_completions"]
# PropLine book key -> the key The Odds API (and so data/other_books) already uses. Books not listed here are dropped.
BOOK_MAP = {"draftkings": "draftkings", "fanduel": "fanduel", "betmgm": "betmgm", "betrivers": "betrivers",
            "hardrock": "hardrockbet", "ballybet": "ballybet", "fliff": "fliff", "pinnacle": "pinnacle", "novig": "novig"}
DK_ID = re.compile(r"^0QA\d+#[^&\s]+$")
FD_SELECTION = re.compile(r"^(?:[\d.]+:)?(\d+)$")
FD_MARKET = re.compile(r"^\d+\.\d+$")

_cache: dict = {}


def active() -> bool:
    return os.environ.get("ODDS_PROVIDER", "oddsapi").strip().lower() == "propline"


def keys() -> list:
    k = os.environ.get("PROPLINE_API_KEY", "").strip()
    return [k] if k else []


def dk_link(outcome_id: str) -> str:
    return "https://sportsbook.draftkings.com/?outcomes=" + urllib.parse.quote(outcome_id, safe="")


def fd_link(market_id: str, selection_id: str) -> str:
    return f"https://sportsbook.fanduel.com/addToBetslip?marketId={market_id}&selectionId={selection_id}"


def convert_event(ev: dict, markets: list = None) -> dict:
    """One PropLine event -> The Odds API event shape (books renamed, only wanted books, bet-slip links added)."""
    out = {k: v for k, v in ev.items() if k != "bookmakers"}
    out["id"] = str(ev.get("id") or ev.get("event_id") or "")
    out["bookmakers"] = []
    for bk in ev.get("bookmakers", []):
        key = BOOK_MAP.get(bk.get("key"))
        if not key:
            continue
        nb = {k: v for k, v in bk.items() if k != "markets"}
        nb["key"] = key
        nb["markets"] = []
        for m in bk.get("markets", []):
            if m.get("key") not in (markets or MARKETS + [odds_td.MARKET]):
                continue
            td = m.get("key") == odds_td.MARKET
            nm = {k: v for k, v in m.items() if k != "outcomes"}
            nm.setdefault("last_update", bk.get("last_update", ""))
            nm["outcomes"] = []
            for o in m.get("outcomes", []):
                # Only Over/Under outcomes with a line are ever used (milestone ladders like "30+ Passing Attempts" carry no
                # line and would only bloat data/prop_links.csv).
                if not td and ((o.get("name") or "").lower() not in ("over", "under") or o.get("point") is None):
                    continue
                if td and odds_td.side(o) is None:
                    continue
                o = dict(o)
                if td:
                    o["name"] = odds_td.side(o)  # books name this bet three different ways
                bid = str(o.get("book_outcome_id") or "")
                if key == "draftkings" and DK_ID.match(bid):
                    o["sid"], o["link"] = bid, dk_link(bid)
                elif key == "fanduel":
                    sel = FD_SELECTION.match(bid)
                    mk = str(o.get("book_market_id") or "")
                    if sel and FD_MARKET.match(mk):
                        o["sid"], o["link"] = sel.group(1), fd_link(mk, sel.group(1))
                nm["outcomes"].append(o)
            nb["markets"].append(nm)
        out["bookmakers"].append(nb)
    return out


def _request(key: str, root: str = None, markets: list = None):
    params = urllib.parse.urlencode({"markets": ",".join(markets or MARKETS + [odds_td.MARKET]), "bookmakers": ",".join(BOOK_MAP),
                                     "includeLinks": "true", "includeBookIds": "true"})
    req = urllib.request.Request((root or ROOT) + "?" + params, headers={
        "X-API-Key": key, "Accept-Encoding": "gzip", "User-Agent": "nfl-odds-tracker/1.0 (+github actions)"})
    last = None
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding", "").lower() == "gzip":
                    raw = gzip.decompress(raw)
                return json.loads(raw.decode("utf-8")), {k.lower(): v for k, v in r.headers.items()}
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 429) or attempt:
                raise RuntimeError(f"PropLine odds HTTP {e.code}")
            last = e
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = e
        time.sleep(3)
    raise RuntimeError(f"PropLine odds request failed: {type(last).__name__}")


def _credit_headers(h: dict) -> dict:
    """The Odds API's names for 'cost of this call' and 'calls left' (here: requests today)."""
    return {"x-requests-last": "1", "x-requests-remaining": str(h.get("x-daily-remaining", ""))}


def fetch_events(key: str):
    """Same contract as odds.fetch_events: (list of {id, home_team, away_team, commence_time}, headers). One request per run."""
    payload, h = _request(key)
    events = payload if isinstance(payload, list) else payload.get("events", payload.get("data", []))
    _cache.clear()
    meta = []
    for ev in events:
        ce = convert_event(ev)
        _cache[ce["id"]] = (ce, _credit_headers(h))
        meta.append({k: ce.get(k) for k in ("id", "home_team", "away_team", "commence_time")})
    return meta, _credit_headers(h)


def fetch_event_odds(event_id: str):
    """Same contract as http_get for one game's odds: (body bytes, headers, status). Served from the run's one request."""
    hit = _cache.get(str(event_id))
    if not hit:
        return b"", {}, 404
    return json.dumps(hit[0]).encode("utf-8"), hit[1], 200


def fetch_ncaaf_events(key: str):
    """College football: ONE request returns every upcoming game. Returns ([events in The Odds API's shape], credit headers).
    Only the 3 yardage markets cfb_odds.py stores. Own list, never the NFL cache, so the NFL pull is untouched."""
    payload, h = _request(key, NCAAF_ROOT, CFB_MARKETS)
    events = payload if isinstance(payload, list) else payload.get("events", payload.get("data", []))
    return [convert_event(ev, CFB_MARKETS) for ev in events], _credit_headers(h)
