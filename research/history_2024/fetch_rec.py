"""One-off 2024 archive add-on: receptions props (Michael's OK 2026-12-13, "Go get A").

For every game already in data/history_2024/odds, asks for player_receptions at the SAME event id and snapshot
time as the rush/rec-yds pull (so no events lookups). Writes data/history_2024/odds_rec/<game_id>.json and
never touches the existing files. 10 credits per game that returns the market; 10 books = 1 region.
"""
import json
import os
import sys
from pathlib import Path

ROOT_REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT_REPO))

from pipeline.common import DATA, http_get, iso, read_json, utcnow, write_json  # noqa: E402
from pipeline.odds import API, SPORT, BOOKS, EXTRA_BOOKS  # noqa: E402

ROOT = DATA / "history_2024"
OUT = ROOT / "odds_rec"
STATE = ROOT / "state_rec.json"
MARKET = "player_receptions"
BOOKMAKERS = BOOKS + EXTRA_BOOKS
FLOOR = 8000       # never take the shared key below this (live NFL/CFB pulls)
MAX_SPEND = 2900   # hard cap for this job (estimate 2,850)


class Stop(Exception):
    pass


def balance(key):
    _, h, status = http_get(f"{API}/sports", {"apiKey": key})  # free
    rem = h.get("x-requests-remaining", "")
    if status != 200 or not rem.isdigit():
        raise Stop(f"cannot verify balance (HTTP {status})")
    return int(rem)


def run(key):
    state = read_json(STATE, {}) or {}
    state.update({"market": MARKET, "bookmakers": BOOKMAKERS, "floor": FLOOR, "max_spend": MAX_SPEND})
    state.setdefault("games", {})
    state.setdefault("credits_spent", 0)
    state.pop("stopped", None)
    files = sorted((ROOT / "odds").glob("*.json"))
    seen = main_book = 0
    try:
        for f in files:
            old = read_json(f, None)
            gid = old["game_id"]
            if (OUT / f.name).exists():
                continue
            if state["credits_spent"] + 10 > MAX_SPEND:
                raise Stop(f"spend cap {MAX_SPEND} reached")
            bal = balance(key)
            if bal - 10 < FLOOR:
                raise Stop(f"floor {FLOOR} protected: balance {bal}")
            date = old["requested_snapshot"]
            body, h, status = http_get(f"{API}/historical/sports/{SPORT}/events/{old['event_id']}/odds", {
                "apiKey": key, "date": date, "dateFormat": "iso", "oddsFormat": "american", "regions": "us",
                "bookmakers": ",".join(BOOKMAKERS), "markets": MARKET}, retries=1)
            state["credits_spent"] += int(h.get("x-requests-last", "0") or "0")
            rem = h.get("x-requests-remaining", "")
            if rem.isdigit():
                state["balance"] = int(rem)
            if status in (401, 403, 429):
                raise Stop(f"API refused request (HTTP {status})")
            if status != 200:
                state["games"][gid] = {"status": "error", "note": f"HTTP {status}: {body[:200]!r}"}
                write_json(STATE, state)
                continue
            snap = json.loads(body)
            books = (snap.get("data") or {}).get("bookmakers") or []
            write_json(OUT / f.name, {"game_id": gid, "game_type": old["game_type"], "event_id": old["event_id"],
                                      "requested_snapshot": date, "downloaded_utc": iso(utcnow()),
                                      "markets": [MARKET], "response": snap})
            keys = [b["key"] for b in books]
            state["games"][gid] = {"status": "saved" if books else "saved_no_books",
                                   "snapshot": snap.get("timestamp"), "books": keys}
            write_json(STATE, state)
            seen += 1
            main_book += any(k in ("draftkings", "fanduel") for k in keys)
            if seen == 16 and main_book == 0:
                raise Stop("no DraftKings/FanDuel receptions in the first 16 games")
    except Stop as ex:
        state["stopped"] = str(ex)
    finally:
        done = sum(1 for f in files if (OUT / f.name).exists())
        state.update({"saved_games": done, "complete": done == len(files), "updated_utc": iso(utcnow())})
        write_json(STATE, state)
    print(f"receptions 2024: {done}/{len(files)} saved; spent {state['credits_spent']}; "
          f"balance {state.get('balance', '?')}; {state.get('stopped', '')}")


if __name__ == "__main__":
    key = os.environ.get("ODDS_API_KEY_20K", "")
    if not key:
        sys.exit("no key")
    run(key)
