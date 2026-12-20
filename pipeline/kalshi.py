"""Kalshi NFL player prop prices as one more book (Michael 2026-12-13), read from Kalshi's public market-data API.

Fetched in the same pull as the other books and stored with them in data/other_books (same captured_utc), so the app
treats Kalshi like any other book. Prices are shown AFTER Kalshi's taker fee:
    cost = ask + multiplier x 0.07 x ask x (1 - ask)      (fee schedule effective 2026-07-07; no settlement fee)
and turned into American odds, rounded against the buyer. The multiplier is read from each series.
A Kalshi "50+" contract is Over 49.5 (yes) / Under 49.5 (no). One line is kept per player and market: DraftKings'
line if Kalshi has it, else FanDuel's, else the one nearest 50/50. Quotes whose two asks add to more than 106 cents
are skipped as too thin.
"""
from __future__ import annotations

import json
import math
import time

from .common import DATA, http_get, iso, norm_name, parse_iso, read_csv, utcnow, write_csv

API = "https://api.elections.kalshi.com/trade-api/v2"
BOOK = "kalshi"
LATEST_PATH = DATA / "kalshi_latest.csv"  # newest prices only, rewritten every run (Michael 2026-12-13); not history
REFRESH_DAYS = 7  # games kicking off within this many days
SERIES = {"KXNFLPASSYDS": "player_pass_yds", "KXNFLRSHATT": "player_rush_attempts",
          "KXNFLRSHYDS": "player_rush_yds", "KXNFLREC": "player_receptions", "KXNFLRECYDS": "player_reception_yds",
          "KXNFLPASSATT": "player_pass_attempts", "KXNFLPASSCOMP": "player_pass_completions"}
TEAM_CODES = {"JAX": "JAC", "LA": "LAR"}  # nflverse -> Kalshi, where they differ
FEE_RATE = 0.07
MAX_SPREAD = 0.06
MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()


def _get(path, params=None):
    body, _h, status = http_get(f"{API}{path}", params or {}, timeout=20, retries=2)
    if status != 200:
        raise RuntimeError(f"Kalshi HTTP {status}")
    return json.loads(body)


def load_markets(cache):
    """{series: (fee multiplier, open markets)}, fetched once per pipeline run. A failure is remembered, so a Kalshi
    outage costs one slow attempt per run, not one per game."""
    if "failed" in cache:
        raise RuntimeError(cache["failed"])
    if not cache:
        out = {}
        try:
            for s in SERIES:
                mult = _get(f"/series/{s}").get("series", {}).get("fee_multiplier")
                markets, cursor = [], ""
                while True:
                    d = _get("/markets", {"series_ticker": s, "status": "open", "limit": 1000,
                                          **({"cursor": cursor} if cursor else {})})
                    markets += d.get("markets", [])
                    cursor = d.get("cursor")
                    time.sleep(0.2)  # stay under the public rate limit
                    if not cursor:
                        break
                out[s] = (1.0 if mult is None else float(mult), markets)
        except Exception as ex:
            cache["failed"] = f"{type(ex).__name__}: {str(ex)[:80]}"
            raise
        cache.update(out)
    return cache


def american(ask, mult=1.0):
    """American odds for buying at `ask` dollars, fee included; None if it can't pay out more than it costs."""
    cost = ask + mult * FEE_RATE * ask * (1 - ask)
    if not 0 < cost < 1:
        return None
    value = -100 * cost / (1 - cost) if cost >= 0.5 else 100 * (1 - cost) / cost
    return math.floor(round(value, 6))


def event_codes(game):
    """The ticker segment(s) Kalshi uses for this game, e.g. 26DEC13KCCIN."""
    y, m, d = game["gameday"].split("-")
    teams = [(game[k], TEAM_CODES.get(game[k], game[k])) for k in ("away_team", "home_team")]
    return {f"{y[2:]}{MONTHS[int(m) - 1]}{d}{a}{h}" for a in teams[0] for h in teams[1]}


def _price(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def rows(game, book_rows, name_index, pull_type, captured, mins, in_window, cache):
    """Capture rows for one game, in the same shape as the other books'. `book_rows` are this pull's Odds API rows."""
    codes = event_codes(game)
    ladders = {}  # (market, gsis_id) -> [(line, yes ask, no ask, multiplier, name)]
    for series, (mult, markets) in load_markets(cache).items():
        for m in markets:
            parts = str(m.get("ticker", "")).split("-")
            if len(parts) < 3 or parts[1] not in codes:
                continue
            name = str(m.get("title", "")).split(":")[0].strip()
            pid = name_index.get(norm_name(name), "")
            strike = m.get("floor_strike")
            yes, no = _price(m.get("yes_ask_dollars")), _price(m.get("no_ask_dollars"))
            if not pid or strike is None or not (0 < yes < 1 and 0 < no < 1) or yes + no - 1 > MAX_SPREAD + 1e-9:
                continue
            ladders.setdefault((SERIES[series], pid), []).append((float(strike), yes, no, mult, name))
    ref = {}
    for book in ("fanduel", "draftkings"):  # DraftKings last so it wins
        for r in book_rows:
            if r["book"] == book and r.get("gsis_id"):
                ref.setdefault((r["market"], r["gsis_id"]), {})[book] = float(r["line"])
    out = []
    ko = parse_iso(game["kickoff_utc"])
    for key, rungs in sorted(ladders.items()):
        lines = ref.get(key, {})
        pick = next((x for book in ("draftkings", "fanduel") for x in rungs if x[0] == lines.get(book)), None)
        if pick is None:
            pick = min(rungs, key=lambda x: (abs(x[1] - x[2]), x[0]))
        line, yes, no, mult, name = pick
        over, under = american(yes, mult), american(no, mult)
        if over is None or under is None:
            continue
        out.append({"game_id": game["game_id"], "event_id": "", "pull_type": pull_type, "captured_utc": iso(captured),
                    "kickoff_utc": iso(ko), "minutes_before_kickoff": mins, "in_window": in_window, "book": BOOK,
                    "market": key[0], "player_book_name": name, "gsis_id": key[1], "line": line, "over_price": over,
                    "under_price": under, "book_last_update": "", "source": "Kalshi API"})
    return out


def refresh(games, name_index_for_game, log, now=None):
    """Every pipeline run: rewrite LATEST_PATH with current Kalshi prices for upcoming games (free, no credits).
    Returns True if the file was written. On any Kalshi failure the old file stays, with its old time."""
    from .odds import CAPTURE_FIELDS, CAPTURES_PATH, TRACK_DIR
    now = now or utcnow()
    soon = [g for g in games if (ko := parse_iso(g.get("kickoff_utc", ""))) and 0 < (ko - now).total_seconds()
            <= REFRESH_DAYS * 86400]
    if not soon:
        return False
    newest = {}  # (game, book, market, player) -> latest sportsbook line, to choose which Kalshi line to show
    for f in [CAPTURES_PATH] + sorted(TRACK_DIR.glob("*.csv")):
        for r in read_csv(f):
            if r.get("line") in (None, ""):
                continue  # a 15-minute poll's "line removed" marker row
            k = (r.get("game_id"), r.get("book"), r.get("market"), r.get("gsis_id"))
            if k not in newest or r["captured_utc"] >= newest[k]["captured_utc"]:
                newest[k] = r
    cache, out = {}, []
    for g in soon:
        ref = [r for k, r in newest.items() if k[0] == g["game_id"]]
        mins = round((parse_iso(g["kickoff_utc"]) - now).total_seconds() / 60)
        out += rows(g, ref, name_index_for_game(g), "latest", now, mins, "n/a", cache)
    if not out:
        return False
    write_csv(LATEST_PATH, out, CAPTURE_FIELDS)
    log.append(f"kalshi: {len(out)} current lines")
    return True
