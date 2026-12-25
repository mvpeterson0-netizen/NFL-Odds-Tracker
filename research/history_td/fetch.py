"""One-off: anytime-touchdown prices for weeks 11-15 of 2026, 10 minutes before kickoff (Michael approved the spend 2026-12-24).

Runs only from the research/td-odds-backfill branch's own workflow; never touches live captures, site data or main.
Writes data/history_td/{odds/<game_id>.json, state.json}. One market, one group of 10 books = 10 credits a game, 74 games = 740.
One test game first; the rest only run if it cost 10 or less and returned DraftKings or FanDuel. A free balance check runs before
every paid call. No retries: a game that was attempted is never asked for again.
"""
from collections import Counter
from datetime import timedelta
import json
import os
import sys
from pathlib import Path

ROOT_REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT_REPO))

from pipeline.common import DATA, http_get, iso, parse_iso, read_csv, read_json, utcnow, write_json  # noqa: E402
from pipeline.odds import API, SPORT, BOOKS, NFL_EXTRA_BOOKS  # noqa: E402

WEEKS = {"11", "12", "13", "14", "15"}
MARKET = "player_anytime_td"
ROOT = DATA / "history_td"
STATE = ROOT / "state.json"
CAP, FLOOR, COST = 740, 1000, 10
PROBE = "2026_15_CHI_BUF"
BOOKMAKERS = BOOKS + NFL_EXTRA_BOOKS


class Stop(Exception):
    pass


def balance(key):
    _, h, status = http_get(f"{API}/sports", {"apiKey": key})  # free
    rem = h.get("x-requests-remaining", "")
    if status != 200 or not rem.isdigit():
        raise Stop(f"cannot verify balance (HTTP {status})")
    return int(rem)


def event_ids():
    return {r["game_id"]: r["event_id"] for r in read_csv(DATA / "prop_captures.csv")
            if r.get("source") == "The Odds API" and len(r.get("event_id", "")) == 32}


def run(key):
    state = read_json(STATE, {}) or {}
    state.setdefault("games", {})
    state.setdefault("credits_spent", 0)
    state.update({"market": MARKET, "bookmakers": BOOKMAKERS, "snapshot": "kickoff - 10 min", "cap": CAP})
    ids = event_ids()
    games = [g for g in read_csv(DATA / "schedule.csv") if g["week"] in WEEKS and g["game_type"] == "REG"]
    games.sort(key=lambda g: (g["game_id"] != PROBE, g["kickoff_utc"], g["game_id"]))
    errors = 0
    try:
        if state.get("stopped"):
            raise Stop("a previous run stopped (" + state["stopped"] + ")")
        for g in games:
            gid = g["game_id"]
            if gid in state["games"]:
                continue
            if gid not in ids:
                state["games"][gid] = {"status": "no_event_id"}
                continue
            bal = balance(key)
            state.setdefault("balance_before", bal)
            if bal - COST < FLOOR or state["credits_spent"] + COST > CAP:
                raise Stop(f"limit protected: balance {bal}, spent {state['credits_spent']}")
            date = iso(parse_iso(g["kickoff_utc"]) - timedelta(minutes=10))
            try:
                body, h, status = http_get(f"{API}/historical/sports/{SPORT}/events/{ids[gid]}/odds", {
                    "apiKey": key, "date": date, "dateFormat": "iso", "oddsFormat": "american",
                    "bookmakers": ",".join(BOOKMAKERS), "markets": MARKET}, retries=1)
            except Exception as ex:
                state["credits_spent"] += COST
                raise Stop(f"no response from a paid call ({type(ex).__name__}); counted {COST} credits; not retried")
            last = h.get("x-requests-last", "")
            cost = int(last) if last.isdigit() else COST
            state["credits_spent"] += cost
            if status in (401, 403, 429):
                raise Stop(f"API refused request (HTTP {status})")
            if status != 200:
                state["games"][gid] = {"status": "error", "note": f"HTTP {status}", "cost": cost}
                errors += 1
            else:
                snap = json.loads(body)
                books = (snap.get("data") or {}).get("bookmakers") or []
                write_json(ROOT / "odds" / f"{gid}.json", {"game_id": gid, "event_id": ids[gid], "kickoff_utc": g["kickoff_utc"],
                                                           "requested_snapshot": date, "downloaded_utc": iso(utcnow()), "response": snap})
                n = {b["key"]: sum(len(m.get("outcomes", [])) for m in b.get("markets", [])) for b in books}
                state["games"][gid] = {"status": "saved" if n else "saved_no_books", "cost": cost, "snapshot": snap.get("timestamp"), "books": n}
            write_json(STATE, state)
            if gid == PROBE:
                n = state["games"][gid].get("books") or {}
                ok = cost <= COST and any(n.get(b) for b in BOOKS)
                state["probe"] = {"game": gid, "cost": cost, "passed": ok}
                if not ok:
                    raise Stop(f"test game failed: cost {cost}, books {n}")
            if errors >= 3:
                raise Stop("3 failed requests")
    except Stop as ex:
        state["stopped"] = str(ex)
    finally:
        state["complete"] = all(g["game_id"] in state["games"] for g in games)
        state["updated_utc"] = iso(utcnow())
        try:
            state["balance_after"] = balance(key)
        except Exception:
            pass
        write_json(STATE, state)
    print(f"{dict(Counter(x['status'] for x in state['games'].values()))}; spent {state['credits_spent']}; "
          f"balance {state.get('balance_after', '?')}; {state.get('stopped', '')}")


if __name__ == "__main__":
    k = os.environ.get("ODDS_API_KEY_20K", "").strip()
    if not k:
        sys.exit("no key")
    run(k)
