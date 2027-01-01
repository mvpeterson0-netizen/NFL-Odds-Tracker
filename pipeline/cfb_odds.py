"""College football (Power 4) player-prop lines from The Odds API, stored in Supabase (see cfb_store.py).

Michael's rules (2026-11-01):
  * Only passing, rushing and receiving yards (3 markets). DraftKings + FanDuel + the 8 extra books NFL uses.
  * Starting about 3.75 days before kickoff (around Wednesday for Saturday games) check every run until lines post.
    A check that comes back with no props costs 0 credits (same as NFL), so it is repeated every run.
  * Pull once when lines first post ("first"), then not again until about 1 hour before kickoff ("pregame").
    The pregame pull is the graded line.
Credits: one event-odds request costs 1 credit per market that returns data (3 at most, for one group of up to 10 books).
Stops for the run on a bad key, rate limit or low balance. Never touches the NFL logic.
"""
from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from .common import http_get, iso, norm_name, parse_iso, utcnow
from .cfb_store import Store
from .odds import API, BOOKS, EXTRA_BOOKS
from . import odds_propline

SPORT = "americanfootball_ncaaf"
MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds"]
CHECK_HORIZON = timedelta(days=3, hours=18)
PREGAME_MIN, PREGAME_MAX = 45, 75            # minutes before kickoff in which the graded pull is made
CREDIT_FLOOR = 5                             # stop a key here; low so the 500-credit free keys are used before the paid one (Michael 2027-01-01)
MATCH_TOLERANCE = timedelta(hours=6)
# Credit-saving weekend (Michael, 2026-11-27): until this time CFB makes ONLY the graded pregame pull (45-75 min before
# kickoff, no early "first" pull) and its credit floor is lowered, so one pull per game fits the small balance left
# before the monthly reset. After it, the normal rules and CREDIT_FLOOR apply again automatically.
WEEKEND_FROM = datetime(2026, 11, 28, 0, 0, tzinfo=timezone.utc)
WEEKEND_UNTIL = datetime(2026, 11, 29, 12, 0, tzinfo=timezone.utc)
WEEKEND_FLOOR = 1000
# Bet-slip links (Michael, 2026-11-28): ask The Odds API for each outcome's bookmaker link and keep the latest FanDuel and
# DraftKings ones in cfb_links (supabase/018_cfb_links.sql), so the CFB Signals page can open a book with the bet on the slip.
# This never changes what goes into cfb_lines. Set LINKS_ENABLED = False to stop asking for links.
LINKS_ENABLED = True
LINK_BOOKS = ("fanduel", "draftkings")


def weekend_mode(now) -> bool:
    return WEEKEND_FROM <= now < WEEKEND_UNTIL


def credit_floor(now) -> int:
    return WEEKEND_FLOOR if weekend_mode(now) else CREDIT_FLOOR


class Stop(Exception):
    pass


def _get(url, params):
    return http_get(url, params, timeout=60)


def match_event(game: dict, events: list[dict]) -> dict | None:
    ko = parse_iso(game["kickoff"])
    want = {norm_name(game["home_team"]), norm_name(game["away_team"])}
    for e in events:
        ct = parse_iso(e.get("commence_time", ""))
        if ct is None or abs(ct - ko) > MATCH_TOLERANCE:
            continue
        if {norm_name(e.get("home_team", "")), norm_name(e.get("away_team", ""))} == want:
            return e
    return None


def parse_lines(event: dict, game_id: str, pull_type: str, captured, mins: int, source: str = "The Odds API") -> list[dict]:
    """One cfb_lines row per (book, market, player, line)."""
    rows = []
    for bk in event.get("bookmakers") or []:
        for m in bk.get("markets") or []:
            if m.get("key") not in MARKETS:
                continue
            grouped = defaultdict(dict)
            for o in m.get("outcomes") or []:
                player, point = (o.get("description") or "").strip(), o.get("point")
                side = (o.get("name") or "").lower()
                if player and point is not None and side in ("over", "under"):
                    grouped[(player, point)][side] = o.get("price")
            for (player, point), sides in grouped.items():
                rows.append({"game_id": game_id, "pull_type": pull_type, "captured_utc": iso(captured),
                             "minutes_before_kickoff": mins, "book": bk.get("key", ""), "market": m["key"],
                             "player_name": player, "line": point, "over_price": sides.get("over"),
                             "under_price": sides.get("under"), "book_last_update": m.get("last_update") or None,
                             "source": source})
    return rows


def parse_links(event: dict, game_id: str, captured) -> list[dict]:
    """One cfb_links row per (book, market, player, side): FanDuel and DraftKings outcomes that came with a link."""
    rows = {}
    for bk in event.get("bookmakers") or []:
        if bk.get("key") not in LINK_BOOKS:
            continue
        for m in bk.get("markets") or []:
            if m.get("key") not in MARKETS:
                continue
            for o in m.get("outcomes") or []:
                player, point, link = (o.get("description") or "").strip(), o.get("point"), o.get("link") or ""
                side = (o.get("name") or "").lower()
                if player and point is not None and link and side in ("over", "under"):
                    rows[(bk["key"], m["key"], player, side)] = {
                        "game_id": game_id, "book": bk["key"], "market": m["key"], "player_name": player, "side": side,
                        "line": point, "price": o.get("price"), "link": link, "captured_utc": iso(captured)}
    return list(rows.values())


def choose_pull(game: dict, state: dict, now) -> tuple[str, int] | None:
    """('first' | 'pregame', minutes before kickoff) when a request should be made now, else None."""
    ko = parse_iso(game["kickoff"])
    mins = int((ko - now).total_seconds() // 60)
    if game["status"] != "scheduled" or mins < 5 or ko - now > CHECK_HORIZON:
        return None
    in_window = PREGAME_MIN <= mins <= PREGAME_MAX
    if weekend_mode(now):
        return ("pregame", mins) if in_window and not state.get("pregame_ok_utc") else None
    if not state.get("first_ok_utc"):
        return ("pregame" if in_window else "first"), mins
    if in_window and not state.get("pregame_ok_utc"):
        return "pregame", mins
    return None


def pick_key(keys: list[str], get=_get, now=None):
    """First key (free ones first) whose balance is above the floor. Returns (key, events, remaining)."""
    last_err = None
    for k in keys:
        body, h, status = get(f"{API}/sports/{SPORT}/events", {"apiKey": k, "dateFormat": "iso"})
        if status != 200:
            last_err = f"events HTTP {status}"
            continue
        try:
            left = int(h.get("x-requests-remaining", ""))
        except ValueError:
            continue    # unknown balance never authorises spending
        if left > credit_floor(now or utcnow()):
            return k, json.loads(body), left
    raise Stop(last_err or "no key above the credit floor")


def run(store: Store, keys: list[str], games: list[dict], log: list[str], now, get=_get) -> int:
    """Check/pull lines for upcoming games. Returns the number of lines stored."""
    if propline_active():    # CFB_ODDS_PROVIDER=propline: PropLine's key replaces the Odds API keys for CFB lines
        return run_propline(store, odds_propline.keys(), games, log, now)
    todo = [g for g in games if g["status"] == "scheduled" and 0 < (parse_iso(g["kickoff"]) - now).total_seconds() <= CHECK_HORIZON.total_seconds()]
    if not todo or not keys:
        return 0
    ids = ",".join(g["game_id"] for g in todo)
    states = {r["game_id"]: r for r in store.select("cfb_pull_state", {"game_id": f"in.({ids})"})}
    plans = [(g, choose_pull(g, states.get(g["game_id"]) or {}, now)) for g in todo]
    plans = [(g, p) for g, p in plans if p]
    if not plans:
        return 0
    try:
        key, events, left = pick_key(keys, get, now)
    except Stop as ex:
        log.append(f"cfb odds: no pull ({ex})")
        return 0
    books = ",".join((BOOKS + EXTRA_BOOKS)[:10])
    stored = checked = empty = 0
    for g, (ptype, mins) in plans:
        ev = match_event(g, events)
        if ev is None:
            continue    # the books haven't listed this game yet; costs nothing to look again next run
        st = states.get(g["game_id"]) or {}
        base = {"game_id": g["game_id"], "empty_checks": st.get("empty_checks") or 0, "last_check_utc": st.get("last_check_utc"),
                "first_ok_utc": st.get("first_ok_utc"), "pregame_ok_utc": st.get("pregame_ok_utc"),
                "results_fetched_utc": st.get("results_fetched_utc")}
        if g.get("odds_event_id") != ev["id"]:
            g["odds_event_id"] = ev["id"]
            store.upsert("cfb_games", [{k: v for k, v in g.items()}], "game_id")
        if left <= credit_floor(now) + 3:
            log.append("cfb odds: stopped at the credit floor")
            break
        params = {"apiKey": key, "bookmakers": books, "markets": ",".join(MARKETS), "oddsFormat": "american", "dateFormat": "iso"}
        if LINKS_ENABLED:
            params.update({"includeLinks": "true", "includeSids": "true"})
        body, h, status = get(f"{API}/sports/{SPORT}/events/{ev['id']}/odds", params)
        if LINKS_ENABLED and status not in (200, 401, 403, 429):
            # The link options must never cost us a line: if the request fails with them, ask again without.
            log.append(f"cfb odds: request with link options failed (HTTP {status}); retrying without links")
            params = {k: v for k, v in params.items() if k not in ("includeLinks", "includeSids")}
            body, h, status = get(f"{API}/sports/{SPORT}/events/{ev['id']}/odds", params)
        captured = now
        if status in (401, 403, 429):
            log.append(f"cfb odds: stopped (HTTP {status})")
            break
        used, remaining = h.get("x-requests-last", ""), h.get("x-requests-remaining", "")
        if status != 200:
            store.insert("cfb_pulls", [{"game_id": g["game_id"], "pull_type": ptype, "status": "error", "attempted_utc": iso(now),
                                        "minutes_before_kickoff": mins, "note": f"HTTP {status}"}])
            continue
        doc = json.loads(body)
        rows = parse_lines(doc, g["game_id"], ptype, captured, mins)
        checked += 1
        try:
            left = int(remaining)
        except ValueError:
            pass
        if not rows:
            empty += 1
            store.upsert("cfb_pull_state", [{**base, "empty_checks": base["empty_checks"] + 1, "last_check_utc": iso(now),
                                             "updated_at": iso(now)}], "game_id")
            continue
        store.insert_ignore("cfb_lines", rows, "game_id,pull_type,captured_utc,book,market,player_name,line")
        if LINKS_ENABLED:
            try:    # links are optional: a problem here must never stop the lines from being recorded
                links = parse_links(doc, g["game_id"], captured)
                if links:
                    store.upsert("cfb_links", links, "game_id,book,market,player_name,side")
            except Exception as ex:
                log.append(f"cfb odds: links not saved ({type(ex).__name__}: {str(ex)[:80]})")
        store.insert("cfb_pulls", [{"game_id": g["game_id"], "pull_type": ptype, "status": "ok", "attempted_utc": iso(now),
                                    "minutes_before_kickoff": mins, "outcomes": len(rows),
                                    "credits_last": int(used) if used.isdigit() else None,
                                    "credits_remaining": left}])
        upd = {**base, "last_check_utc": iso(now), "first_ok_utc": base["first_ok_utc"] or iso(now), "updated_at": iso(now)}
        if ptype == "pregame":
            upd["pregame_ok_utc"] = iso(now)
        store.upsert("cfb_pull_state", [upd], "game_id")
        stored += len(rows)
    if checked:
        log.append(f"cfb odds: {checked} request(s), {empty} empty, {stored} lines stored")
    return stored


# ---------------------------------------------------------------------------------------------------------------------------
# PropLine for college football (Michael, 2026-12-24): switched on with the repository variable CFB_ODDS_PROVIDER=propline
# (default oddsapi, so nothing changes until it is set). Separate from the NFL switch ODDS_PROVIDER. Only upcoming games are
# pulled here; CFB history/back-fill (cfb_history.py) stays on The Odds API. PropLine has NO DraftKings college props (probe
# 2026-12-24), so DraftKings lines/links are simply absent from CFB while this is on; FanDuel and the other PropLine books stay.
# One PropLine request returns every upcoming game and counts as 1 of the 1,000 free requests a day shared with the NFL pull,
# so a request is made at most once per PROPLINE_MIN_GAP and only when a game's check is due.
# ---------------------------------------------------------------------------------------------------------------------------
PROPLINE_MIN_GAP = timedelta(minutes=12)
PROPLINE_FLOOR = 25      # stop for the run when fewer than this many of today's requests are left


def propline_active() -> bool:
    return os.environ.get("CFB_ODDS_PROVIDER", "oddsapi").strip().lower() == "propline"


def _team_keys(full: str, short: str) -> set:
    return {k for k in (norm_name(full), norm_name(short)) if k}


def _same_team(event_name: str, full: str, short: str) -> bool:
    """PropLine writes 'Miami FL' / 'Utah' where ESPN says 'Miami Hurricanes' / 'Utah Utes': equal, or one is the other plus words."""
    n = norm_name(event_name)
    if not n:
        return False
    for k in _team_keys(full, short):
        if n == k or k.startswith(n + " ") or n.startswith(k + " "):
            return True
    return False


def match_event_propline(game: dict, events: list[dict]) -> dict | None:
    ko = parse_iso(game["kickoff"])
    for e in events:
        ct = parse_iso(e.get("commence_time", ""))
        if ct is None or abs(ct - ko) > MATCH_TOLERANCE:
            continue
        h, a = e.get("home_team", ""), e.get("away_team", "")
        if (_same_team(h, game["home_team"], game.get("home_short", "")) and _same_team(a, game["away_team"], game.get("away_short", ""))) or \
           (_same_team(a, game["home_team"], game.get("home_short", "")) and _same_team(h, game["away_team"], game.get("away_short", ""))):
            return e
    return None


def run_propline(store: Store, keys: list[str], games: list[dict], log: list[str], now, fetch=None) -> int:
    """Same rules as run() (when to check, first/pregame pulls, what is stored) with PropLine as the source. Returns lines stored."""
    todo = [g for g in games if g["status"] == "scheduled" and 0 < (parse_iso(g["kickoff"]) - now).total_seconds() <= CHECK_HORIZON.total_seconds()]
    if not todo or not keys:
        return 0
    ids = ",".join(g["game_id"] for g in todo)
    states = {r["game_id"]: r for r in store.select("cfb_pull_state", {"game_id": f"in.({ids})"})}
    plans = [(g, choose_pull(g, states.get(g["game_id"]) or {}, now)) for g in todo]
    plans = [(g, p) for g, p in plans if p]

    def due(g):
        last = parse_iso((states.get(g["game_id"]) or {}).get("last_check_utc") or "")
        return last is None or now - last >= PROPLINE_MIN_GAP
    plans = [(g, p) for g, p in plans if due(g)]
    if not plans:
        return 0
    try:
        events, h = (fetch or odds_propline.fetch_ncaaf_events)(keys[0])
    except Exception as ex:
        log.append(f"cfb odds (PropLine): no pull ({type(ex).__name__}: {str(ex)[:80]})")
        return 0
    try:
        left = int(h.get("x-requests-remaining", ""))
    except (ValueError, AttributeError):
        left = None
    if left is not None and left < PROPLINE_FLOOR:
        log.append("cfb odds (PropLine): stopped, daily request allowance almost used")
        return 0
    stored = checked = empty = unlisted = 0
    first = True
    for g, (ptype, mins) in plans:
        st = states.get(g["game_id"]) or {}
        base = {"game_id": g["game_id"], "empty_checks": st.get("empty_checks") or 0, "last_check_utc": st.get("last_check_utc"),
                "first_ok_utc": st.get("first_ok_utc"), "pregame_ok_utc": st.get("pregame_ok_utc"),
                "results_fetched_utc": st.get("results_fetched_utc")}
        ev = match_event_propline(g, events)
        if ev is None:    # not listed yet: remember the check so it is not repeated every 5 minutes (a request is not free here)
            unlisted += 1
            store.upsert("cfb_pull_state", [{**base, "last_check_utc": iso(now), "updated_at": iso(now)}], "game_id")
            continue
        rows = parse_lines(ev, g["game_id"], ptype, now, mins, odds_propline.SOURCE)
        checked += 1
        if not rows:
            empty += 1
            store.upsert("cfb_pull_state", [{**base, "empty_checks": base["empty_checks"] + 1, "last_check_utc": iso(now),
                                             "updated_at": iso(now)}], "game_id")
            continue
        store.insert_ignore("cfb_lines", rows, "game_id,pull_type,captured_utc,book,market,player_name,line")
        if LINKS_ENABLED:
            try:
                links = parse_links(ev, g["game_id"], now)
                if links:
                    store.upsert("cfb_links", links, "game_id,book,market,player_name,side")
            except Exception as ex:
                log.append(f"cfb odds (PropLine): links not saved ({type(ex).__name__}: {str(ex)[:80]})")
        store.insert("cfb_pulls", [{"game_id": g["game_id"], "pull_type": ptype, "status": "ok", "attempted_utc": iso(now),
                                    "minutes_before_kickoff": mins, "outcomes": len(rows),
                                    "credits_last": 1 if first else 0, "credits_remaining": left}])
        first = False
        upd = {**base, "last_check_utc": iso(now), "first_ok_utc": base["first_ok_utc"] or iso(now), "updated_at": iso(now)}
        if ptype == "pregame":
            upd["pregame_ok_utc"] = iso(now)
        store.upsert("cfb_pull_state", [upd], "game_id")
        stored += len(rows)
    log.append(f"cfb odds (PropLine): 1 request, {checked} game(s) listed, {empty} empty, {unlisted} not listed, {stored} lines stored")
    return stored
