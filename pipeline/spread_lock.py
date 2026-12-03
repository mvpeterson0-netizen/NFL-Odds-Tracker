"""Lock each game's point spread at the last update before kickoff (Michael 2026-12-03).

nflverse's spread_line can move during the week. Upcoming games show the latest value. Once a game has kicked off, the spread
rules use the value this file last read before kickoff, so a later change in the nflverse file cannot add or remove a past pick.
data/spread_locks.csv holds one row per game; a row is never changed after that game's kickoff. Rows for games that kicked off
between 2026-11-12 and this change were recovered from the repo's own history of data/schedule.csv and data/runs/.
"""
from __future__ import annotations

from datetime import timedelta

from .common import DATA, iso, parse_iso, read_csv, to_float, utcnow, write_csv

PATH = DATA / "spread_locks.csv"
FIELDS = ["game_id", "kickoff_utc", "spread_line", "read_utc"]
AHEAD = timedelta(days=8)          # games further out are not tracked yet
FINAL_HOUR = timedelta(minutes=60)  # inside this window the read time is refreshed on every run


def load() -> dict:
    return {r["game_id"]: r for r in read_csv(PATH)}


def update(games: list[dict], now=None) -> int:
    """Record the spread of games that have not kicked off. Call only right after the schedule was checked. -> rows written."""
    now = now or utcnow()
    rows, n = load(), 0
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        spread = g.get("spread_line", "")
        if ko is None or not now < ko <= now + AHEAD or to_float(spread) is None:
            continue  # kicked off (frozen), too far out, or no spread posted (an earlier reading is kept)
        old = rows.get(g["game_id"])
        if old and old["spread_line"] == spread and old["kickoff_utc"] == g["kickoff_utc"] and ko - now > FINAL_HOUR:
            continue
        rows[g["game_id"]] = {"game_id": g["game_id"], "kickoff_utc": g["kickoff_utc"], "spread_line": spread, "read_utc": iso(now)}
        n += 1
    if n:
        write_csv(PATH, sorted(rows.values(), key=lambda r: (r["kickoff_utc"], r["game_id"])), FIELDS)
    return n


def spread_for(game: dict, locks: dict, now=None):
    """The spread the app uses: the locked value once the game has kicked off, otherwise the latest schedule value."""
    ko = parse_iso(game.get("kickoff_utc", ""))
    lock = locks.get(game.get("game_id"))
    if lock and ko is not None and (now or utcnow()) >= ko:
        v = to_float(lock.get("spread_line"))
        if v is not None:
            return v
    return to_float(game.get("spread_line"))
