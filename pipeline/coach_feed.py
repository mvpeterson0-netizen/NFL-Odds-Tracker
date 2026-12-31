"""Coach quote signals (NFL side, 2026-12-31): add newly read quotes to data/coach_flags.json.

The quote job publishes coach_signal_quotes.json on the coach-quotes-data branch, after each quote has been read and
confirmed. An entry is taken only for the current week and only before that player's kickoff, so a signal can never gain
a bet after the game started. The first quote logged for a player-week is kept; later uploads never change it.
"""
from __future__ import annotations

import json
import re

from .common import DATA, http_get, iso, parse_iso, read_json, write_json

FEED_URL = ("https://raw.githubusercontent.com/mvpeterson0-netizen/nfl-odds-tracker/"
            "coach-quotes-data/coach_signal_quotes.json")
FLAGS_PATH = DATA / "coach_flags.json"
SIGS = {"crit": "cqcrit", "rbplay": "cqrb"}


def merge(flags: dict, feed: dict, players: dict, games: list, cur: int, now) -> int:
    """Add the feed's usable entries to flags in place. Returns how many were added."""
    kickoff = {}
    for g in games:
        if cur is not None and int(g["week"]) == cur:
            kickoff[g["home_team"]] = kickoff[g["away_team"]] = parse_iso(g["kickoff_utc"])
    added = 0
    for pid, weeks in (feed.get("players") or {}).items():
        p = players.get(pid)
        ko = kickoff.get(p["team"]) if p else None
        if ko is None or now >= ko:
            continue
        for q in weeks.get(str(cur)) or []:
            rule = SIGS.get(q.get("sig"))
            if not rule or (rule == "cqrb" and p["pos"] != "RB"):
                continue
            coach, date, text = q.get("c"), str(q.get("d") or ""), q.get("t")
            url = str(q.get("u") or "")
            if not (coach and text and re.fullmatch(r"\d{4}-\d{2}-\d{2}", date) and date <= iso(now)[:10]):
                continue
            if not re.match(r"https://www\.youtube\.com/watch\?v=[\w-]{11}", url):
                continue
            key = f"{cur}|{pid}"
            group = flags.setdefault(rule, {})
            if key in group:
                continue
            group[key] = {"coach": coach, "date": date, "quote": text, "url": url, "logged": iso(now)}
            added += 1
    return added


def update(players: dict, games: list, cur: int, now, log: list) -> dict:
    """Read the feed, save anything new and return the flags the app should show."""
    flags = read_json(FLAGS_PATH, {})
    body, _, status = http_get(FEED_URL, timeout=20, retries=1)
    if status == 200:
        added = merge(flags, json.loads(body.decode("utf-8")), players, games, cur, now)
        if added:
            write_json(FLAGS_PATH, flags)
            log.append(f"build: {added} coach quote signal flag(s) added")
    return flags
