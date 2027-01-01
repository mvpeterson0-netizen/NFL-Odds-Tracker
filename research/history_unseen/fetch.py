"""One-off: the market lines 2023 and 2024 were missing (Michael approved the spend 2027-01-01, about 8,550 credits).

2023 rushing + passing yards, 2024 passing yards, regular season and playoffs, at the same snapshot (kickoff - 3 h) and the
same bookmakers as the lines already held. Runs only from its own branch workflow; never touches live captures or site data.

Writes data/history_2023/odds_rush_pass/ + state_rush_pass.json and data/history_2024/odds_pass/ + state_pass.json.
Event ids come from the files already bought, so no events lookup is paid for those games.

Credits: a free balance check before every paid call; refused if it would pass CAP or take the key below FLOOR.
One attempt per paid call. A game already attempted is never asked for again.
"""
import json
import os
import sys
from collections import Counter
from datetime import timedelta
from pathlib import Path

ROOT_REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT_REPO))

from pipeline.common import DATA, http_get, iso, parse_iso, read_json, utcnow, write_json  # noqa: E402
from pipeline.odds import API, SPORT, match_event  # noqa: E402

HIST = f"{API}/historical/sports/{SPORT}"
CAP, FLOOR = 8600, 1000
JOBS = (  # season, output folder, state file, markets
    ("2023", "odds_rush_pass", "state_rush_pass.json", ["player_rush_yds", "player_pass_yds"]),
    ("2024", "odds_pass", "state_pass.json", ["player_pass_yds"]),
)


class Stop(Exception):
    pass


class Spend:
    def __init__(self, key, spent):
        self.key, self.spent, self.errors, self.before, self.left = key, spent, 0, None, None

    def balance(self):
        _, h, status = http_get(f"{API}/sports", {"apiKey": self.key})  # free
        rem = h.get("x-requests-remaining", "")
        if status != 200 or not rem.isdigit():
            raise Stop(f"cannot verify balance (HTTP {status})")
        self.left = int(rem)
        if self.before is None:
            self.before = self.left
        return self.left

    def paid(self, url, params, max_cost):
        """(json or None, cost, http status)."""
        left = self.balance()
        if left - max_cost < FLOOR:
            raise Stop(f"floor {FLOOR} protected: balance {left}, next request up to {max_cost}")
        if self.spent + max_cost > CAP:
            raise Stop(f"cap {CAP} protected: spent {self.spent}, next request up to {max_cost}")
        try:
            body, h, status = http_get(url, {**params, "apiKey": self.key}, retries=1)
        except Exception as ex:  # may have been charged: count the worst case and stop
            self.spent += max_cost
            raise Stop(f"no response from a paid call ({type(ex).__name__}); counted {max_cost}; not retried")
        last = h.get("x-requests-last", "")
        cost = int(last) if last.isdigit() else max_cost
        self.spent += cost
        if status in (401, 403, 429):
            raise Stop(f"API refused request (HTTP {status})")
        if status != 200:
            self.errors += 1
            return None, cost, status
        return json.loads(body), cost, status


def job(spend, season, folder, state_name, markets, states):
    root = DATA / f"history_{season}"
    state = states[season]
    schedule = read_json(root / "schedule.json", [])
    if not schedule:
        raise Stop(f"{season}: no schedule.json")
    for g in sorted(schedule, key=lambda g: (g["kickoff_utc"], g["game_id"])):
        gid = g["game_id"]
        out = root / folder / f"{gid}.json"
        if gid in state["games"] or out.exists():
            continue
        date = iso(parse_iso(g["kickoff_utc"]) - timedelta(hours=3))
        held = read_json(root / "odds" / f"{gid}.json", None)
        event_id = held.get("event_id") if held else None
        if not event_id:
            events = read_json(root / "events" / (date.replace(":", "-") + ".json"), None)
            if events is None:
                ko = parse_iso(g["kickoff_utc"])
                events, _, status = spend.paid(f"{HIST}/events", {
                    "date": date, "dateFormat": "iso", "commenceTimeFrom": iso(ko - timedelta(hours=1)),
                    "commenceTimeTo": iso(ko + timedelta(hours=1))}, 1)
            ev = match_event(g, events.get("data", [])) if events else None
            event_id = ev["id"] if ev else None
        if not event_id:
            state["games"][gid] = {"status": "not_found", "requested_snapshot": date}
        else:
            snap, cost, status = spend.paid(f"{HIST}/events/{event_id}/odds", {
                "date": date, "dateFormat": "iso", "oddsFormat": "american", "regions": "us",
                "bookmakers": ",".join(state["bookmakers"]), "markets": ",".join(markets)}, 10 * len(markets))
            if snap is None:
                state["games"][gid] = {"status": "error", "note": f"odds HTTP {status}", "cost": cost}
            else:
                books = (snap.get("data") or {}).get("bookmakers") or []
                write_json(out, {"game_id": gid, "game_type": g["game_type"], "event_id": event_id,
                                 "requested_snapshot": date, "downloaded_utc": iso(utcnow()),
                                 "markets": markets, "response": snap})
                have = {b["key"]: sorted(m["key"] for m in b.get("markets", []) if m.get("outcomes")) for b in books}
                state["games"][gid] = {"status": "saved" if books else "saved_no_books", "cost": cost,
                                       "snapshot": snap.get("timestamp"), "books": sorted(have)}
                if not state.get("probe"):  # the first game must look right before the rest are bought
                    ok = any(set(markets) <= set(have.get(b, [])) for b in ("draftkings", "fanduel"))
                    state["probe"] = {"game": gid, "cost": cost, "books": have,
                                      "passed": ok and cost == 10 * len(markets)}
                    if not state["probe"]["passed"]:
                        write_json(root / state_name, state)
                        raise Stop(f"{season} probe failed on {gid}: cost {cost}, books {have}")
        write_json(root / state_name, state)
        if spend.errors >= 3:
            raise Stop("3 failed requests")


def run(key):
    states, spent = {}, 0
    for season, folder, state_name, markets in JOBS:
        root = DATA / f"history_{season}"
        state = read_json(root / state_name, {}) or {}
        state.setdefault("games", {})
        state.update({"season": season, "markets": markets, "snapshot": "kickoff - 3h",
                      "bookmakers": read_json(root / "state.json", {})["bookmakers"]})
        spent += sum(x.get("cost", 0) for x in state["games"].values())
        states[season] = state
    spend = Spend(key, spent)
    stopped = ""
    try:
        if any(s.get("stopped") for s in states.values()):
            raise Stop("a previous run stopped; needs a new decision")
        print(f"balance before: {spend.balance()}")
        for season, folder, state_name, markets in JOBS:
            job(spend, season, folder, state_name, markets, states)
    except Stop as ex:
        stopped = str(ex)
    finally:
        try:
            spend.balance()
        except Exception:
            pass
        for season, folder, state_name, markets in JOBS:
            state = states[season]
            if stopped:
                state["stopped"] = stopped
            state.update({"balance_before": spend.before, "balance_after": spend.left, "updated_utc": iso(utcnow()),
                          "credits_spent": sum(x.get("cost", 0) for x in state["games"].values())})
            write_json(DATA / f"history_{season}" / state_name, state)
            print(f"{season}: {dict(Counter(x['status'] for x in state['games'].values()))}; "
                  f"spent {state['credits_spent']}")
    print(f"total counted {spend.spent}; balance {spend.left}; {stopped}")
    if stopped:
        sys.exit(1)


if __name__ == "__main__":
    key = os.environ.get("ODDS_API_KEY_20K", "").strip()
    if not key:
        sys.exit("no key")
    run(key)
