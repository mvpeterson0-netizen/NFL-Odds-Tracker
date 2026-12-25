"""Anytime-touchdown prices (Michael 2026-12-24), saved with every pull that already happens: no request of their own.

PropLine: the same one request per run, so still 1 of the 1,000 free a day. The Odds API (the backup): one more market in the
same request, so 1 more credit per game. Same timing as the other markets: DraftKings/FanDuel on every pull, other books on
the half-hour ones (odds.other_books_due). Only prices that changed since the last stored row are saved, a price that is taken
down gets one marker row, and pipeline/trim.py thins them out the same way.

Rows go to data/td_odds only (week_NN.csv = bought history, week_NN_poll_DATE.csv = daily files), never to prop_captures.csv,
data/line_checks or data/other_books. Same columns as those files: line is always 0.5, over_price is the price to score and
under_price the price not to (most books don't offer one)."""
from __future__ import annotations

import re

from .common import DATA, append_csv, iso, norm_name, to_float

MARKET = "player_anytime_td"
DIR = DATA / "td_odds"
NOT_A_PLAYER = re.compile(r"\bD/?ST\b|\bdefen[sc]e\b|\bno (?:anytime )?(?:touchdown|td)\b", re.I)


def side(outcome):
    """'yes', 'no' or None. Books send the same bet as Yes/No, as Over/Under 0.5, or with the player's own name."""
    name, point = (outcome.get("name") or "").strip().lower(), to_float(outcome.get("point"))
    if point is not None and point != 0.5:
        return None  # 2+ touchdowns
    if name in ("yes", "over"):
        return "yes"
    if name in ("no", "under"):
        return "no"
    return "yes" if name and name == (outcome.get("description") or "").strip().lower() else None


def rows(event, game_id, pull_type, captured, kickoff, mins, in_window, name_index, source):
    """One row per book and player."""
    out = {}
    for bk in event.get("bookmakers", []):
        for m in bk.get("markets", []):
            if m.get("key") != MARKET:
                continue
            for o in m.get("outcomes", []):
                player, s = o.get("description") or "", side(o)
                if not player or s is None or o.get("price") in (None, "") or NOT_A_PLAYER.search(player):
                    continue
                r = out.setdefault((bk.get("key", ""), player), {
                    "game_id": game_id, "event_id": event.get("id", ""), "pull_type": pull_type, "captured_utc": iso(captured),
                    "kickoff_utc": iso(kickoff), "minutes_before_kickoff": mins, "in_window": in_window, "book": bk.get("key", ""),
                    "market": MARKET, "player_book_name": player, "gsis_id": name_index.get(norm_name(player), ""), "line": 0.5,
                    "over_price": "", "under_price": "", "book_last_update": m.get("last_update", ""), "source": source})
                r["over_price" if s == "yes" else "under_price"] = o["price"]
    return [r for r in out.values() if r["over_price"] != ""]


def save(event, g, pull_type, captured, kickoff, mins, in_window, name_index, source, with_other_books):
    """Store the changed prices of one game's pull. Returns a short note for the pull log ('' when there are none)."""
    from .odds import BOOKS, CAPTURE_FIELDS, changed_rows, poll_path, week_files
    got = [r for r in rows(event, g["game_id"], pull_type, captured, kickoff, mins, in_window, name_index, source)
           if with_other_books or r["book"] in BOOKS]
    if not got:
        return ""
    keep, skipped, _gone = changed_rows(got, week_files(DIR, g), g["game_id"])
    if keep:
        append_csv(poll_path(DIR, g, captured), keep, CAPTURE_FIELDS)
    return f"; anytime TD: {len(keep)} changed, {skipped} same"
