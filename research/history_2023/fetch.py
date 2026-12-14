"""One-off 2023 archive: receptions + receiving-yards props, kickoff minus 3 hours (Michael approved the spend 2026-12-14).

Runs only from the history-2023-rec branch's own workflow; never touches live captures, site data or main.
Writes data/history_2023/{schedule.json, events/, odds/<game_id>.json, state.json}. See PREREG.md.

Credits: a free balance check before every paid call; refused if it would pass CAP or take the key below FLOOR.
No retries, ever: a game that was attempted (saved, error or not found) is never asked for again.
"""
from collections import Counter
from datetime import timedelta
import json
import os
import sys
from pathlib import Path

ROOT_REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT_REPO))

from pipeline.common import DATA, NFLVERSE, http_get, iso, kickoff_utc, parse_iso, read_csv_bytes, read_json, \
    utcnow, write_json  # noqa: E402
from pipeline.odds import API, SPORT, BOOKS, EXTRA_BOOKS, match_event  # noqa: E402

SEASON = "2023"
ROOT = DATA / "history_2023"
STATE = ROOT / "state.json"
HIST = f"{API}/historical/sports/{SPORT}"
MARKETS = ["player_receptions", "player_reception_yds"]
BOOKMAKERS = BOOKS + EXTRA_BOOKS
CAP, FLOOR = 6200, 3000
PROBE = "2023_01_DET_KC"
EXPECTED = {"REG": 272, "WC": 6, "DIV": 4, "CON": 2, "SB": 1}


class Stop(Exception):
    pass


def schedule():
    path = ROOT / "schedule.json"
    if path.exists():
        return read_json(path, [])
    body, _, status = http_get(f"{NFLVERSE}/schedules/games.csv", timeout=60)
    if status != 200:
        raise Stop(f"nflverse schedule HTTP {status}")
    games = []
    for r in read_csv_bytes(body):
        if r.get("season") != SEASON:
            continue
        ko = kickoff_utc(r["gameday"], r["gametime"])
        if ko is None:
            raise Stop(f"missing kickoff for {r['game_id']}")
        games.append({**r, "kickoff_utc": iso(ko)})
    counts = dict(Counter(g["game_type"] for g in games))
    if counts != EXPECTED:
        raise Stop(f"unexpected 2023 schedule counts {counts}")
    games.sort(key=lambda g: (g["kickoff_utc"], g["game_id"]))
    write_json(path, games)
    return games


def balance(key):
    _, h, status = http_get(f"{API}/sports", {"apiKey": key})  # free
    rem = h.get("x-requests-remaining", "")
    if status != 200 or not rem.isdigit():
        raise Stop(f"cannot verify balance (HTTP {status})")
    return int(rem)


def paid(key, state, url, params, max_cost):
    """One paid call, one attempt. Returns (json or None, cost, http status)."""
    bal = balance(key)
    state.setdefault("balance_before", bal)
    state["balance"] = bal
    if bal - max_cost < FLOOR:
        raise Stop(f"floor {FLOOR} protected: balance {bal}, next request up to {max_cost}")
    if state["credits_spent"] + max_cost > CAP:
        raise Stop(f"cap {CAP} protected: spent {state['credits_spent']}, next request up to {max_cost}")
    try:
        body, h, status = http_get(url, {**params, "apiKey": key}, retries=1)
    except Exception as ex:  # no response: may have been charged, so count the worst case and stop
        state["credits_spent"] += max_cost
        raise Stop(f"no response from a paid call ({type(ex).__name__}); counted {max_cost} credits; not retried")
    last = h.get("x-requests-last", "")
    cost = int(last) if last.isdigit() else max_cost
    state["credits_spent"] += cost
    rem = h.get("x-requests-remaining", "")
    if rem.isdigit():
        state["balance"] = int(rem)
    if status in (401, 403, 429):
        raise Stop(f"API refused request (HTTP {status})")
    return (json.loads(body) if status == 200 else None), cost, status


def run(key):
    state = read_json(STATE, {}) or {}
    state.update({"season": SEASON, "markets": MARKETS, "bookmakers": BOOKMAKERS, "snapshot": "kickoff - 3h",
                  "cap": CAP, "floor": FLOOR})
    state.setdefault("games", {})
    state.setdefault("credits_spent", 0)
    errors = 0
    try:
        if state.get("stopped"):
            raise Stop("a previous run stopped (" + state["stopped"] + "); needs a new decision")
        games = schedule()
        games.sort(key=lambda g: g["game_id"] != PROBE)   # probe first, rest stay in date order
        for g in games:
            gid = g["game_id"]
            if gid in state["games"]:
                continue
            ko = parse_iso(g["kickoff_utc"])
            date = iso(ko - timedelta(hours=3))
            cache = ROOT / "events" / (date.replace(":", "-") + ".json")
            events = read_json(cache, None)
            ev_cost = 0
            if events is None:
                events, ev_cost, status = paid(key, state, f"{HIST}/events", {
                    "date": date, "dateFormat": "iso",
                    "commenceTimeFrom": iso(ko - timedelta(hours=1)),
                    "commenceTimeTo": iso(ko + timedelta(hours=1))}, 1)
                if events is None:
                    state["games"][gid] = {"status": "error", "note": f"events HTTP {status}"}
                    errors += 1
                else:
                    write_json(cache, events)
            event = match_event(g, events.get("data", [])) if events else None
            if events and event is None:
                state["games"][gid] = {"status": "not_found", "requested_snapshot": date}
            odds_cost, have = 0, {}
            if event:
                snap, odds_cost, status = paid(key, state, f"{HIST}/events/{event['id']}/odds", {
                    "date": date, "dateFormat": "iso", "oddsFormat": "american", "regions": "us",
                    "bookmakers": ",".join(BOOKMAKERS), "markets": ",".join(MARKETS)}, 10 * len(MARKETS))
                if snap is None:
                    state["games"][gid] = {"status": "error", "note": f"odds HTTP {status}", "cost": odds_cost}
                    errors += 1
                else:
                    books = (snap.get("data") or {}).get("bookmakers") or []
                    write_json(ROOT / "odds" / f"{gid}.json", {
                        "game_id": gid, "game_type": g["game_type"], "event_id": event["id"],
                        "requested_snapshot": date, "downloaded_utc": iso(utcnow()),
                        "markets": MARKETS, "response": snap})
                    have = {b["key"]: sorted(m["key"] for m in b.get("markets", []) if m.get("outcomes")) for b in books}
                    state["games"][gid] = {"status": "saved" if books else "saved_no_books", "cost": odds_cost,
                                           "snapshot": snap.get("timestamp"), "books": sorted(have)}
            write_json(STATE, state)
            if gid == PROBE:
                both = [b for b in ("draftkings", "fanduel") if set(MARKETS) <= set(have.get(b, []))]
                state["probe"] = {"game": gid, "events_cost": ev_cost, "odds_cost": odds_cost, "books_with_both": both,
                                  "books": have, "passed": bool(both) and ev_cost == 1 and odds_cost == 20}
                write_json(STATE, state)
                if not state["probe"]["passed"]:
                    raise Stop(f"probe failed: books with both {both}, cost {ev_cost} + {odds_cost}")
            if errors >= 3:
                raise Stop("3 failed requests")
    except Stop as ex:
        state["stopped"] = str(ex)
    finally:
        state["complete"] = len(state["games"]) == sum(EXPECTED.values())
        state["updated_utc"] = iso(utcnow())
        try:
            state["balance_after"] = balance(key)
        except Exception:
            pass
        write_json(STATE, state)
    print(f"2023: {dict(Counter(x['status'] for x in state['games'].values()))}; spent {state['credits_spent']}; "
          f"balance {state.get('balance_after', '?')}; {state.get('stopped', '')}")


if __name__ == "__main__":
    key = os.environ.get("ODDS_API_KEY_20K", "")
    if not key:
        sys.exit("no key")
    run(key)
