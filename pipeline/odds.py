"""Pre-game player prop pulls from The Odds API (https://the-odds-api.com).

One successful pull per game, targeted 2.5-3.5 hours before kickoff. If no run
lands in that window, the next run before kickoff takes it and the real capture
time is recorded. Nothing is ever pulled at or after kickoff.

Quota guard (free plan, 500 credits/month per key): the 5 core markets are always
requested. The 2 optional QB markets are added only when the remaining credits
(summed across all keys) still cover the core markets for every remaining game
this month plus a reserve.

Several API keys can be supplied (ODDS_API_KEY, ODDS_API_KEY_2 ... _6). Each run
checks every key's remaining credits with the free events call, then uses the
first key that has enough for the pull; if a key is rejected or runs dry, the
next key is tried. Keys are never logged; the pull log notes which key number
was used.

Snapshot pulls (line movement; displayed, never graded), per NFL week, Central time:
  mon  - from Monday 8:00 AM, every hour until the books return props
  thu  - Thursday 2:00 PM (retried hourly, up to 3 tries, if nothing comes back)
  sun  - Sunday 8:00 AM (same retry rule)
Each applies to that week's games that have not kicked off. Snapshot pulls only
spend credits that are not needed for the remaining pre-game pulls this month.
Since 2026-10-29 (Michael) the Monday pull retries every 15 minutes instead of hourly (empty answers cost 0). Once it
returns lines it is not repeated (Michael 2026-12-14; the old 12-hour fill-in for thin games was removed).

Line checks (pull type "track", Michael 2026-10-29): once a game has lines from any pull, it is pulled again
  - before game day, once a day at 2:00 PM Central (Michael 2026-12-14),
  - on game day, 8:00 AM, 2:00 PM and 8:00 PM Central until 4 hours before kickoff,
  - then at 4:00 and 2:30 before kickoff (every 90 min), 2:00 (Michael 2026-11-19: the pull his "2-hour lines are
    live" alert is sent for, see notify.two_hour_run), and 1:00 and 0:30 before kickoff.
A check is skipped when the game was already pulled (any type) since that time, so the Mon/Thu/Sun snapshots,
the graded ~3 h pre-game pull and the sweeps count toward it. Line checks are never graded; their lines go to
data/line_checks/week_NN.csv (one file per NFL week), not prop_captures.csv. Same credit guard as snapshots.
"""
from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from . import kalshi, odds_propline, odds_td
from .credit_policy import floor_for, pick_live
from .common import (DATA, TEAM_NAME_TO_ABBR, append_csv, http_get, iso, norm_name, parse_iso, read_csv,
                     redact, to_float, utcnow, write_csv, write_json, COLLECTION_START_UTC)

API = "https://api.the-odds-api.com/v4"
SPORT = "americanfootball_nfl"
BOOKS = ["draftkings", "fanduel"]  # stored in this order of preference
# Other books (Michael 2026-10-29): asked for in the same request at no extra credit cost (The Odds API counts every
# group of 10 bookmakers as 1 region; probe 2026-10-29: 10 books cost 7 credits, same as DK+FD). Their lines are kept
# in data/other_books/week_NN.csv only; prop_captures.csv, grading and the pull rules stay DraftKings/FanDuel only.
EXTRA_BOOKS = ["betmgm", "williamhill_us", "fanatics", "betrivers", "espnbet", "hardrockbet", "ballybet", "fliff"]
assert len(BOOKS) + len(EXTRA_BOOKS) <= 10  # more than 10 books would count as a second region (double cost)
# NFL pulls (Michael 2026-11-17): Novig, a peer-to-peer exchange, replaces Caesars (williamhill_us returned no player props
# in the 2026-10-29 books probe). Kept as a separate list because EXTRA_BOOKS is also used by the CFB code and the 2025
# history, which must not change. Still 10 books = 1 request group. Probe 2026-11-17: novig+draftkings+fanduel, 7 markets
# = 7 credits (same as DK+FD alone); cost with the full 10 not yet observed.
NOVIG = "novig"
# Pinnacle (Michael 2026-12-09) replaces Fanatics in NFL pulls: Fanatics returned the fewest rows of any book (180-1,938 a
# week in data/other_books, weeks 8-14). Probe 2026-12-09 (branch probe/pinnacle-props): pinnacle returns all 7 prop markets;
# pinnacle+draftkings cost 7 credits, same as one book. Pinnacle is a sharp reference (not open to US bettors), so the
# Arbitrage tab, arbitrage alerts and the player-page best-price stars leave it out. CFB keeps EXTRA_BOOKS unchanged.
PINNACLE = "pinnacle"
NFL_EXTRA_BOOKS = [NOVIG if b == "williamhill_us" else PINNACLE if b == "fanatics" else b for b in EXTRA_BOOKS]
assert len(BOOKS) + len(NFL_EXTRA_BOOKS) <= 10
OTHER_DIR = DATA / "other_books"
# One-time catch-up: games that already had lines get one line check after this time, so other books show up
# without waiting for the next scheduled check.
BOOKS_ADDED_UTC = datetime(2026, 10, 30, 4, 15, tzinfo=ZoneInfo("UTC"))
CORE = ["player_pass_yds", "player_rush_attempts", "player_rush_yds", "player_receptions", "player_reception_yds"]
OPTIONAL = ["player_pass_attempts", "player_pass_completions"]
WINDOW_OPEN = timedelta(hours=3, minutes=30)
WINDOW_CLOSE = timedelta(hours=2, minutes=30)
RESERVE_CREDITS = 15
MAX_ATTEMPTS = 4

CT = ZoneInfo("America/Chicago")
# Credit-saving week (Michael, 2026-11-27): games whose id starts with one of these get ONLY the ~3 h graded
# pre-game pull. Snapshots (Mon/Thu/Sun), sweeps and line checks are skipped for them. Remove to restore.
GRADED_ONLY_PREFIXES = ("2026_12_",)


def graded_only(g):
    return str(g.get("game_id", "")).startswith(GRADED_ONLY_PREFIXES)


# pull type -> (label, days after the week's Monday, hour, minute) in Central time
SNAPSHOTS = {"mon": ("Mon", 0, 8, 0), "thu": ("Thu", 3, 14, 0), "sun": ("Sun AM", 6, 8, 0)}
SNAP_RETRY = timedelta(hours=1)
# Runs start every ~30 min and each attempt is logged a few seconds into its run, so the run an hour later
# is a few seconds short of a full hour. Allow this much slack so the retry lands every hour, not every 90 min.
RETRY_SLACK = timedelta(minutes=5)
SNAP_MAX_TRIES = 3  # for thu/sun; mon keeps trying until it gets props (or the thu pull starts)
MON_RETRY = timedelta(minutes=15)  # Monday "waiting for lines" retry (Michael 2026-10-29); one run per ~15 min
# Starters checked by the pre-kickoff sweeps below.
FILL_SLOTS = ("QB1", "RB1", "WR1", "WR2", "TE1")
SLOTS_PATH = DATA / "slots.csv"
# Pre-kickoff sweeps: after the ~3 h pre-game pull, check again in these windows (time before kickoff).
# If any starter (FILL_SLOTS) still has no pre-game line, pull the game again. Lines captured at ~3 h
# stay the graded ones; a sweep only adds lines for players who had none.
SWEEP_WINDOWS = [(timedelta(minutes=75), timedelta(minutes=40)), (timedelta(minutes=25), timedelta(minutes=5))]
# Sweeps also cover tracked backups who play a real role: average offensive snap share at or above this (%).
SWEEP_MIN_SNAP = 25.0

CAPTURES_PATH = DATA / "prop_captures.csv"
# Line checks (see module docstring): Central-time daily slots, the cut-over to kickoff-relative checks, and those checks.
TRACK_DAILY_CT = [(8, 0), (14, 0), (20, 0)]
TRACK_DAILY_UNTIL = timedelta(hours=4)
TRACK_EARLY_CT = [(14, 0)]  # days before game day (Central): one check a day
TRACK_OFFSETS = [timedelta(minutes=m) for m in (240, 150, 120, 60, 30)]  # before kickoff, largest first (120 added 2026-11-19)
TRACK_DIR = DATA / "line_checks"
# 15-minute polls (Michael 2026-12-19, ODDS_PROVIDER=propline only): PropLine returns every game in one request, so a pull for
# every upcoming game costs 1 request per run (96 a day at 15 min of the 1,000 free). Poll lines go to the same files as line
# checks (data/line_checks, data/other_books) but ONLY the player-markets whose line or prices changed since their last stored
# row are appended (a player-market whose line disappeared gets one marker row with a blank line). prop_captures.csv is never
# touched by a poll, and neither are the week_NN.csv files: polls go to one file per Central-time day, week_NN_poll_YYYY-MM-DD.csv
# in the same two folders (poll_path). Readers take "the latest row per player-market" as the current state (build.book_lines).
POLL_INTERVAL = timedelta(minutes=15)
POLL_SLACK = timedelta(minutes=3)  # runs start on a ~5 min grid; a poll is due once this much of the interval has passed
# Game day: polled every 15 minutes like any other day (Michael 2026-12-25; it was 5). When any game is due, every upcoming
# game is polled in that run, so they share one 15-minute clock (one request covers all of them). Polls save only
# DraftKings/FanDuel; other books are saved by each game's first pull of every half hour (first_in_half_hour), Kalshi by the run
# at the start of it (other_books_due).
GAMEDAY_INTERVAL = timedelta(minutes=15)
OTHER_EVERY_MIN, OTHER_GRACE_MIN = 30, 5
PREGAME_RETRY = timedelta(minutes=30)  # empty/failed pre-game pulls wait this long, so MAX_ATTEMPTS still spans the window


def poll_interval(ko, now):
    return GAMEDAY_INTERVAL if ko.astimezone(CT).date() == now.astimezone(CT).date() else POLL_INTERVAL


def other_books_due(now):
    """True for runs in the first few minutes of each half hour (:00-:04 and :30-:34)."""
    return now.minute % OTHER_EVERY_MIN < OTHER_GRACE_MIN


def last_pulls():
    """Each game's latest successful or empty pull of any type, from the pull log."""
    last = {}
    for r in read_csv(PULL_LOG_PATH):
        if r.get("status") in ("ok", "empty") and (t := parse_iso(r.get("attempted_utc", ""))):
            last[r["game_id"]] = max(t, last.get(r["game_id"], t))
    return last


def first_in_half_hour(last, now):
    """True when a game has had no pull yet since the last :00 or :30, so this one saves the other books too. (Runs in the first
    minutes of the half hour are not enough: 15-minute polls can settle at :10, :25, :40 and :55 and never land there.)"""
    return last is None or last < now.replace(minute=now.minute - now.minute % OTHER_EVERY_MIN, second=0, microsecond=0)


def track_path(g):
    return TRACK_DIR / f"week_{int(g['week']):02d}.csv"


def other_path(g):
    return OTHER_DIR / f"week_{int(g['week']):02d}.csv"
PULL_LOG_PATH = DATA / "pull_log.csv"
# Bet-slip links (experiment, 2026-10-23): ask The Odds API for bookmaker links / source ids with each pull
# (includeLinks / includeSids) and keep the latest ones for upcoming games in their own file. This never changes
# what goes into prop_captures.csv or pull_log.csv. Set LINKS_ENABLED = False to stop asking for links.
LINKS_ENABLED = True
LINKS_PATH = DATA / "prop_links.csv"
LINK_FIELDS = ["game_id", "event_id", "pull_type", "captured_utc", "kickoff_utc", "book", "market",
               "player_book_name", "gsis_id", "side", "point", "price", "outcome_link", "outcome_sid",
               "market_link", "market_sid", "book_link", "book_sid"]
CAPTURE_FIELDS = ["game_id", "event_id", "pull_type", "captured_utc", "kickoff_utc", "minutes_before_kickoff",
                  "in_window", "book", "market", "player_book_name", "gsis_id", "line", "over_price",
                  "under_price", "book_last_update", "source"]
PULL_FIELDS = ["game_id", "event_id", "pull_type", "status", "attempted_utc", "kickoff_utc",
               "minutes_before_kickoff", "in_window", "markets", "outcomes", "credits_last", "credits_remaining",
               "note"]


def _num(v):
    f = to_float(v)
    return None if f is None else round(f, 4)


def _pm_key(r):
    return (r.get("book", ""), r.get("market", ""), r.get("player_book_name", ""))


def _sig(r):
    return (_num(r.get("line")), _num(r.get("over_price")), _num(r.get("under_price")))


_state_cache: dict = {}


def poll_path(directory, g, captured):
    """Where a 15-minute poll's rows go: one file per Central-time day (data/line_checks/week_15_poll_2026-12-21.csv, and the same
    in data/other_books), so no single file grows past GitHub's 50 MiB warning / 100 MiB block. The week_NN.csv files are never
    written by a poll."""
    return directory / f"week_{int(g['week']):02d}_poll_{captured.astimezone(CT).strftime('%Y-%m-%d')}.csv"


def week_files(directory, g):
    """Every stored file for one game's week in a directory: the week file, then its daily poll files."""
    wk = f"week_{int(g['week']):02d}"
    return [directory / f"{wk}.csv"] + sorted(directory.glob(f"{wk}_poll_*.csv"))


def stored_state(paths, game_id):
    """Latest stored state of each player-market of one game across a week's files (week file + daily poll files):
    {(book, market, player name): (captured_utc, {(line, over, under), ...}, gsis_id)}. A marker row (blank line) = empty set.
    The files are read once per run."""
    key = tuple(str(p) for p in paths)
    if key not in _state_cache:
        by_game = defaultdict(dict)
        for path in paths:
            for r in read_csv(path):
                k, cap = _pm_key(r), r.get("captured_utc", "")
                cur = by_game[r.get("game_id", "")].get(k)
                if cur is None or cap > cur[0]:
                    cur = by_game[r.get("game_id", "")][k] = (cap, set(), r.get("gsis_id", ""))
                if cap == cur[0] and _num(r.get("line")) is not None:
                    cur[1].add(_sig(r))
        _state_cache[key] = by_game
    return _state_cache[key].get(game_id, {})


def changed_rows(rows, paths, game_id):
    """Rows of a poll worth storing: every row of a player-market whose line/prices differ from its latest stored state (or
    that has none), plus one marker row (blank line and prices) for a stored player-market that this pull no longer returns,
    but only for books+markets the pull did return (a whole book missing is an outage, not a removal).
    Returns (rows to append, unchanged rows skipped, markers added)."""
    state = stored_state(paths, game_id)
    by = defaultdict(list)
    for r in rows:
        by[_pm_key(r)].append(r)
    out, skipped = [], 0
    for k, rs in by.items():
        old = state.get(k)
        if old is not None and old[1] == {_sig(r) for r in rs}:
            skipped += len(rs)
        else:
            out += rs
    present = {(b, m) for (b, m, _p) in by}
    markers = 0
    if rows:
        for k, (_cap, sigs, gsis) in state.items():
            if k in by or not sigs or (k[0], k[1]) not in present:
                continue
            out.append({**rows[0], "book": k[0], "market": k[1], "player_book_name": k[2], "gsis_id": gsis, "line": "",
                        "over_price": "", "under_price": "", "book_last_update": "line removed"})
            markers += 1
    return out, skipped, markers


def ptype(r):
    return r.get("pull_type") or "pregame"


def _pulls_by_game(pull_type="pregame"):
    out = defaultdict(list)
    for r in read_csv(PULL_LOG_PATH):
        if ptype(r) == pull_type:
            out[r["game_id"]].append(r)
    return out


def week_monday(week_games):
    """8:00 AM Central on the Monday on or before the week's first kickoff."""
    first = min(parse_iso(g["kickoff_utc"]) for g in week_games).astimezone(CT)
    d = first.date() - timedelta(days=first.weekday())
    return datetime(d.year, d.month, d.day, 8, 0, tzinfo=CT)


def snapshot_anchor(week_games, t):
    _label, days, hh, mm = SNAPSHOTS[t]
    mon = week_monday(week_games)
    d = (mon + timedelta(days=days)).date()
    return datetime(d.year, d.month, d.day, hh, mm, tzinfo=CT)


def _sweep_player(r):
    if r.get("slot") in FILL_SLOTS:
        return True
    try:
        return float(r.get("snap_avg") or "") >= SWEEP_MIN_SNAP
    except ValueError:
        return False


def missing_starters(pull_type="pregame", include_backups=True):
    """{game_id: [names of starters (and, if include_backups, tracked backups averaging >= SWEEP_MIN_SNAP%
    of snaps) with no line of this pull type]} for games that have such players."""
    starters = defaultdict(set)
    names = {}
    for r in read_csv(SLOTS_PATH):
        if r.get("gsis_id") and (r.get("slot") in FILL_SLOTS or (include_backups and _sweep_player(r))):
            starters[(str(int(r["week"])), r["team"])].add(r["gsis_id"])
            names[r["gsis_id"]] = r.get("player", r["gsis_id"])
    have = defaultdict(set)
    for c in read_csv(CAPTURES_PATH):
        if ptype(c) == pull_type and c.get("gsis_id"):
            have[c["game_id"]].add(c["gsis_id"])
    from .nflverse import schedule
    out = {}
    for g in schedule():
        ids = starters.get((g["week"], g["home_team"]), set()) | starters.get((g["week"], g["away_team"]), set())
        if ids:
            out[g["game_id"]] = sorted(names.get(i, i) for i in ids - have.get(g["game_id"], set()))
    return out


def plan_sweeps(games, now=None):
    """Return [(game, note)] for games that had a pre-game pull but still miss a starter's line, inside a sweep window."""
    now = now or utcnow()
    pulls = _pulls_by_game()
    miss = None
    due = []
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        if ko is None or ko <= now or ko < COLLECTION_START_UTC:
            continue
        rows = pulls.get(g["game_id"], [])
        if not _has_ok(rows):
            continue  # the normal pre-game pull handles this game
        for start, end in SWEEP_WINDOWS:
            if not (ko - start <= now <= ko - end):
                continue
            # one attempt per window
            if any((p := parse_iso(r.get("attempted_utc", ""))) and ko - start <= p <= ko - end for r in rows):
                continue
            if miss is None:
                miss = missing_starters("pregame")
            names = miss.get(g["game_id"], [])
            if names:
                due.append((g, f"sweep {int(start.total_seconds() // 60)}-{int(end.total_seconds() // 60)} min: "
                               f"{len(names)} player(s) had no line: {', '.join(names)}"))
    return due


def plan_snapshots(games, now=None):
    """Return [(game, pull_type)] snapshot pulls due now."""
    now = now or utcnow()
    by_week = defaultdict(list)
    for g in games:
        if parse_iso(g.get("kickoff_utc", "")) and g.get("week"):
            by_week[g["week"]].append(g)
    logs = {t: _pulls_by_game(t) for t in SNAPSHOTS}
    due = []
    for wk, wg in by_week.items():
        anchors = {t: snapshot_anchor(wg, t) for t in SNAPSHOTS}
        for g in wg:
            ko = parse_iso(g["kickoff_utc"])
            if ko <= now or ko < COLLECTION_START_UTC:
                continue
            for t in SNAPSHOTS:
                if now < anchors[t]:
                    continue
                if t == "mon" and now >= anchors["thu"]:
                    continue  # the Thursday pull takes over
                if t == "thu" and now >= anchors["sun"] and ko > anchors["sun"]:
                    continue  # Sunday pull takes over for Sunday/Monday games
                rows = logs[t].get(g["game_id"], [])
                if _has_ok(rows):
                    continue
                tries = [r for r in rows if r["status"] in ("empty", "error")]
                if tries:
                    last = parse_iso(tries[-1].get("attempted_utc", ""))
                    if last and now - last < (MON_RETRY if t == "mon" else SNAP_RETRY) - RETRY_SLACK:
                        continue
                    if t != "mon" and len(tries) >= SNAP_MAX_TRIES:
                        continue
                due.append((g, t))
    return due


def _has_ok(rows):
    return any(r["status"] == "ok" for r in rows)


def track_target(ko, now):
    """The scheduled line-check time that most recently passed for a game kicking off at ko (None before kickoff
    phases start)."""
    if ko - now > TRACK_DAILY_UNTIL:
        local = now.astimezone(CT)
        game_day = ko.astimezone(CT).date()
        for back in (0, 1):
            d = (local - timedelta(days=back)).date()
            for hh, mm in reversed(TRACK_DAILY_CT if d == game_day else TRACK_EARLY_CT):
                t = datetime(d.year, d.month, d.day, hh, mm, tzinfo=CT)
                if t <= now:
                    return t
        return None
    passed = [ko - off for off in TRACK_OFFSETS if ko - off <= now]
    return max(passed) if passed else None


def plan_tracking(games, now=None, skip=()):
    """Return [game] line checks due now: games that already have lines (any ok pull) whose latest scheduled check
    time has passed with no pull of any type (ok or empty) since then. Games in skip are pulled this run anyway."""
    now = now or utcnow()
    by_game = defaultdict(list)
    for r in read_csv(PULL_LOG_PATH):
        by_game[r["game_id"]].append(r)
    due = []
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        if ko is None or ko <= now or ko < COLLECTION_START_UTC or g["game_id"] in skip or not g.get("week"):
            continue
        rows = by_game.get(g["game_id"], [])
        if not _has_ok(rows):
            continue  # no lines yet: the Monday / Thursday / Sunday rules keep looking
        target = track_target(ko, now)
        if BOOKS_ADDED_UTC <= now and (target is None or target < BOOKS_ADDED_UTC):
            target = BOOKS_ADDED_UTC  # one-time other-books catch-up
        if target is None:
            continue
        last = max((p for r in rows if r["status"] in ("ok", "empty") and (p := parse_iso(r.get("attempted_utc", "")))),
                   default=None)
        if last is None or last < target:
            due.append(g)
    return due


def plan_polls(games, now=None, skip=()):
    """15-minute polls (ODDS_PROVIDER=propline only): upcoming games whose last successful or empty pull of any type was at
    least POLL_INTERVAL minus POLL_SLACK ago; if any game is due, all of them are returned, so they stay on one clock (games with no such pull yet are left to the other rules). Games in skip are pulled this run anyway. A game PropLine has
    no event for is dropped silently when the events list arrives."""
    if not odds_propline.active():
        return []
    now = now or utcnow()
    last_by = last_pulls()
    due, ready = False, []
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        if ko is None or ko <= now or ko < COLLECTION_START_UTC or g["game_id"] in skip or not g.get("week"):
            continue
        last = last_by.get(g["game_id"])
        # A game with no successful pull yet is left to the Mon/Thu/Sun and pre-game rules (so a future week with no lines
        # never makes a run spend a request).
        if last is not None:
            ready.append(g)
            due = due or now - last >= poll_interval(ko, now) - POLL_SLACK
    return ready if due else []


def plan(games, now=None):
    """Return (due_games, newly_missed_games)."""
    now = now or utcnow()
    pulls = _pulls_by_game()
    due, missed = [], []
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        if ko is None or ko < COLLECTION_START_UTC:
            continue
        rows = pulls.get(g["game_id"], [])
        if _has_ok(rows):
            continue
        if ko <= now:
            if not any(r["status"] in ("missed", "no_props") for r in rows):
                missed.append(g)
            continue
        if ko - now <= WINDOW_OPEN:
            attempts = sum(1 for r in rows if r["status"] in ("empty", "error", "late", "quota"))
            failed = [t for r in rows if r["status"] in ("empty", "error", "late", "quota")
                      and (t := parse_iso(r.get("attempted_utc", "")))]
            if attempts < MAX_ATTEMPTS and not (failed and now - max(failed) < PREGAME_RETRY - RETRY_SLACK):
                due.append(g)
    return due, missed


def _headers_credits(h):
    return h.get("x-requests-last", ""), h.get("x-requests-remaining", "")


def fetch_events(key):
    body, h, status = http_get(f"{API}/sports/{SPORT}/events", {"apiKey": key, "dateFormat": "iso"})
    if status != 200:
        raise RuntimeError(f"Odds API events HTTP {status}: {body[:200]!r}")
    return json.loads(body), h


def _provider_events(key):
    """The upcoming-games list for this run's NFL pre-game pulls from the selected provider. (fetch_events itself stays
    Odds API only: the 2025 history code imports it.)"""
    if odds_propline.active():
        return odds_propline.fetch_events(key)
    return fetch_events(key)


def _event_odds(e, params):
    """One game's odds from the selected provider: (body bytes, headers, status)."""
    if odds_propline.active():
        return odds_propline.fetch_event_odds(e["id"])
    return http_get(f"{API}/sports/{SPORT}/events/{e['id']}/odds", params)


def match_event(game, events):
    ko = parse_iso(game["kickoff_utc"])
    for e in events:
        home = TEAM_NAME_TO_ABBR.get(e.get("home_team", ""))
        away = TEAM_NAME_TO_ABBR.get(e.get("away_team", ""))
        ct = parse_iso(e.get("commence_time", ""))
        if ct is None or abs((ct - ko).total_seconds()) > 6 * 3600:
            continue
        if {home, away} == {game["home_team"], game["away_team"]}:
            return e
    return None


def _main_line_rows(event, game_id, pull_type, captured, ko, mins, in_window, name_index, source="The Odds API"):
    """Flatten bookmaker outcomes into one row per (book, market, player, line)."""
    rows = []
    for bk in event.get("bookmakers", []):
        for m in bk.get("markets", []):
            if m.get("key") == odds_td.MARKET:
                continue  # touchdown prices have their own files (odds_td.py)
            grouped = defaultdict(dict)
            for o in m.get("outcomes", []):
                player = o.get("description", "")
                point = o.get("point")
                side = (o.get("name") or "").lower()
                if not player or point is None or side not in ("over", "under"):
                    continue
                grouped[(player, point)][side] = o.get("price")
            for (player, point), sides in grouped.items():
                rows.append({
                    "game_id": game_id, "event_id": event.get("id", ""), "pull_type": pull_type,
                    "captured_utc": iso(captured), "kickoff_utc": iso(ko), "minutes_before_kickoff": mins,
                    "in_window": in_window, "book": bk.get("key", ""), "market": m.get("key", ""),
                    "player_book_name": player, "gsis_id": name_index.get(norm_name(player), ""),
                    "line": point, "over_price": sides.get("over", ""), "under_price": sides.get("under", ""),
                    "book_last_update": m.get("last_update", ""), "source": source,
                })
    return rows


def _implied(price):
    """American odds -> implied probability (None if not a number)."""
    try:
        a = float(price)
    except (TypeError, ValueError):
        return None
    if a == 0:
        return None
    return 100.0 / (a + 100.0) if a > 0 else -a / (-a + 100.0)


def narrow_novig(rows):
    """Novig quotes a ladder of lines per player (probe 2026-11-17: median 8 rungs, up to 22; thin rungs have both sides
    at -150 to -220). Keep, per (market, player), only the two-sided rungs that match a DraftKings/FanDuel line from the
    same pull, plus Novig's tightest two-sided rung (lowest combined implied probability). Prices stay American, exactly
    as The Odds API returns them. Other books' rows pass through untouched."""
    ref = defaultdict(set)    # (market, player) -> lines DraftKings/FanDuel offered
    ladder = defaultdict(list)
    out = []
    key = lambda r: (r["market"], r.get("gsis_id") or norm_name(r.get("player_book_name", "")))
    for r in rows:
        if r["book"] == NOVIG:
            if r.get("over_price") not in ("", None) and r.get("under_price") not in ("", None):
                ladder[key(r)].append(r)
        else:
            out.append(r)
            if r["book"] in BOOKS:
                ref[key(r)].add(r["line"])
    for k, rungs in ladder.items():
        scored = [(((_implied(x["over_price"]) or 9) + (_implied(x["under_price"]) or 9)), x) for x in rungs]
        tight = min(scored, key=lambda t: t[0])[1]
        keep = [x for x in rungs if x["line"] in ref.get(k, ())]
        if tight not in keep:
            keep.append(tight)
        out.extend(keep)
    return out


def _link_rows(event, game_id, pull_type, captured, ko, name_index):
    """One row per (book, market, player, side, point) outcome that came back with a link or source id."""
    rows = []
    for bk in event.get("bookmakers", []):
        for m in bk.get("markets", []):
            for o in m.get("outcomes", []):
                if not any(x.get(k) for x in (o, m, bk) for k in ("link", "sid")):
                    continue
                player = o.get("description", "")
                rows.append({
                    "game_id": game_id, "event_id": event.get("id", ""), "pull_type": pull_type,
                    "captured_utc": iso(captured), "kickoff_utc": iso(ko), "book": bk.get("key", ""),
                    "market": m.get("key", ""), "player_book_name": player,
                    "gsis_id": name_index.get(norm_name(player), "") if player else "",
                    "side": (o.get("name") or "").lower(), "point": o.get("point", ""), "price": o.get("price", ""),
                    "outcome_link": o.get("link") or "", "outcome_sid": o.get("sid") or "",
                    "market_link": m.get("link") or "", "market_sid": m.get("sid") or "",
                    "book_link": bk.get("link") or "", "book_sid": bk.get("sid") or "",
                })
    return rows


def save_links(game_id, rows, now):
    """Keep only the latest pull's links for each game, and only for games that haven't kicked off
    (links are only useful before kickoff). The file is rewritten, never appended to."""
    keep = [r for r in read_csv(LINKS_PATH)
            if r["game_id"] != game_id and (parse_iso(r.get("kickoff_utc", "")) or now) > now]
    write_csv(LINKS_PATH, keep + rows, LINK_FIELDS)


# One-time link test (Michael, 2026-10-23): pull this one game once, outside the schedule, to see what bet-slip
# links The Odds API returns. Saves links only (prop_links.csv), never lines, and writes a marker so it runs once.
# Set LINK_TEST_GAME = "" to disable.
LINK_TEST_GAME = "2026_07_KC_SEA"
LINK_TEST_MARKER = DATA / "link_test.json"


def link_test(keys, games, name_index_for_game, log):
    if not LINK_TEST_GAME or LINK_TEST_MARKER.exists():
        return False
    g = next((x for x in games if x["game_id"] == LINK_TEST_GAME), None)
    now = utcnow()
    result = {"game_id": LINK_TEST_GAME, "attempted_utc": iso(now)}
    try:
        if g is None or parse_iso(g["kickoff_utc"]) <= now:
            result["status"] = "skipped: game not found or already started"
        else:
            markets = CORE + OPTIONAL
            ev, e, key_no, status, body, h = None, None, None, None, b"", {}
            for i, k in enumerate(keys, 1):
                try:
                    ev, hh = fetch_events(k)
                except RuntimeError:
                    continue
                _l, rem = _headers_credits(hh)
                if not rem.isdigit() or int(rem) < len(markets) + max(RESERVE_CREDITS, floor_for(k)):
                    continue
                e = match_event(g, ev)
                if e is None:
                    break
                params = {"apiKey": k, "bookmakers": ",".join(BOOKS), "markets": ",".join(markets),
                          "oddsFormat": "american", "dateFormat": "iso", "includeLinks": "true", "includeSids": "true"}
                body, h, status = http_get(f"{API}/sports/{SPORT}/events/{e['id']}/odds", params)
                key_no = i
                break
            if e is None:
                result["status"] = "skipped: event not found or no key with enough credits"
            else:
                last, remaining = _headers_credits(h)
                result.update({"http_status": status, "credits_last": last, "credits_remaining_on_key": remaining,
                               "key": f"#{key_no}", "markets": " ".join(markets)})
                if status == 200:
                    event = json.loads(body)
                    captured = utcnow()
                    rows = _link_rows(event, g["game_id"], "linktest", captured, parse_iso(g["kickoff_utc"]),
                                      name_index_for_game(g))
                    save_links(g["game_id"], rows, captured)
                    books = defaultdict(lambda: {"outcomes": 0, "outcome_links": 0, "outcome_ids": 0,
                                                 "market_links": 0, "book_links": 0})
                    for bk in event.get("bookmakers", []):
                        for m in bk.get("markets", []):
                            for o in m.get("outcomes", []):
                                b = books[bk.get("key", "")]
                                b["outcomes"] += 1
                                b["outcome_links"] += 1 if o.get("link") else 0
                                b["outcome_ids"] += 1 if o.get("sid") else 0
                                b["market_links"] += 1 if m.get("link") else 0
                                b["book_links"] += 1 if bk.get("link") else 0
                    result.update({"status": "ok", "link_rows_saved": len(rows), "by_book": books})
                else:
                    result["status"] = f"error: {body[:150].decode('utf-8', 'replace')}"
    except Exception as ex:
        result["status"] = f"error: {type(ex).__name__}: {str(ex)[:120]}"
    write_json(LINK_TEST_MARKER, result)  # written even on failure, so the test never repeats
    log.append(f"odds: link test {LINK_TEST_GAME}: {result.get('status')} (cost {result.get('credits_last', '0')})")
    return True


def run(keys, games, name_index_for_game, log):
    """Execute due pulls. Returns True if any data/log rows were written."""
    if odds_propline.active():  # ODDS_PROVIDER=propline: its one key replaces the Odds API keys for this run
        keys = odds_propline.keys()
        log.append("odds: provider PropLine")
    if isinstance(keys, str):
        keys = [keys]
    keys = [k for k in (keys or []) if k]
    if not keys:
        log.append("odds: no API keys configured; skipped")
        return False
    test_wrote = False
    kalshi_cache = {}  # Kalshi markets, fetched once per run
    try:  # the one-time link test must never stop the regular pulls
        test_wrote = False if odds_propline.active() else link_test(keys, games, name_index_for_game, log)
    except Exception as ex:
        log.append(f"odds: link test skipped ({type(ex).__name__})")
    now = utcnow()
    due, missed = plan(games, now)
    wrote = False
    for g in missed:
        append_csv(PULL_LOG_PATH, [{
            "game_id": g["game_id"], "pull_type": "pregame", "status": "missed", "attempted_utc": iso(now),
            "kickoff_utc": g["kickoff_utc"], "note": "no successful pull before kickoff",
        }], PULL_FIELDS)
        log.append(f"odds: {g['game_id']} kicked off with no pre-game line (logged as missed)")
        wrote = True
    snaps = [(g, t) for g, t in plan_snapshots(games, now) if not graded_only(g)]
    try:
        sweeps = [(g, n) for g, n in plan_sweeps(games, now) if not graded_only(g)]
    except Exception as ex:  # a sweep problem must never block the main pre-game pull
        sweeps = []
        log.append(f"odds: sweep check skipped ({type(ex).__name__}: {str(ex)[:80]})")
    busy = {g["game_id"] for g in due} | {g["game_id"] for g, _t in snaps} | {g["game_id"] for g, _n in sweeps}
    try:
        tracks = [g for g in plan_tracking(games, now, skip=busy) if not graded_only(g)]
    except Exception as ex:  # a line-check problem must never block the other pulls
        tracks = []
        log.append(f"odds: line check planning skipped ({type(ex).__name__}: {str(ex)[:80]})")
    _state_cache.clear()
    polls = []
    if odds_propline.active():
        try:  # the 15-minute polls must never block the other pulls
            polls = [g for g in plan_polls(games, now, skip=busy | {g["game_id"] for g in tracks}) if not graded_only(g)]
        except Exception as ex:
            log.append(f"odds: poll planning skipped ({type(ex).__name__}: {str(ex)[:80]})")
    if not due and not snaps and not sweeps and not tracks and not polls:
        return wrote or test_wrote

    # Check every key (the events call is free). Keep the events list from the first key that works.
    events, left = None, {}
    for i, k in enumerate(keys, 1):
        try:
            ev, h = _provider_events(k)
        except RuntimeError as ex:
            log.append(f"odds: key #{i} events call failed ({str(ex)[:80]})")
            continue
        _l, rem = _headers_credits(h)
        left[i] = int(rem) if rem.isdigit() else None
        if events is None:
            events = ev
    if events is None:
        raise RuntimeError("Odds API events call failed with every key")
    log.append("odds: credits left " + ", ".join(f"key #{i}={v if v is not None else '?'}" for i, v in left.items()))

    def total_left():
        known = [max(0, v - floor_for(keys[i - 1])) for i, v in left.items() if v is not None]
        return sum(known) if known else None

    remaining_n = total_left()
    pulls, before = _pulls_by_game(), last_pulls()

    sweep_note = {g["game_id"]: note for g, note in sweeps}
    due_ids = {g["game_id"] for g in due}
    jobs = [(g, "pregame") for g in sorted(due, key=lambda x: x["kickoff_utc"])] + \
           [(g, "pregame") for g, _n in sorted(sweeps, key=lambda x: x[0]["kickoff_utc"]) if g["game_id"] not in due_ids] + \
           sorted(snaps, key=lambda x: x[0]["kickoff_utc"]) + \
           [(g, "track") for g in sorted(tracks, key=lambda x: x["kickoff_utc"])] + \
           [(g, "poll") for g in sorted(polls, key=lambda x: x["kickoff_utc"])]
    for g, pt in jobs:
        ko = parse_iso(g["kickoff_utc"])
        now = utcnow()
        if ko <= now:
            continue
        e = match_event(g, events)
        base = {"game_id": g["game_id"], "pull_type": pt, "attempted_utc": iso(now),
                "kickoff_utc": g["kickoff_utc"]}
        if e is None and pt == "poll":
            continue  # a poll never logs an error for a game the provider has no event for (lines not posted yet)
        if e is None:
            append_csv(PULL_LOG_PATH, [{**base, "status": "error", "note": "event not found in " + ("PropLine" if odds_propline.active() else "Odds API") + " events list"}],
                       PULL_FIELDS)
            log.append(f"odds: {g['game_id']} not found in events list")
            wrote = True
            continue

        # Quota guard
        markets = list(CORE)
        is_sweep = pt == "pregame" and g["game_id"] in sweep_note and g["game_id"] not in due_ids
        if pt != "pregame" or is_sweep:
            # Snapshots only use credits the remaining pre-game pulls this month don't need.
            if remaining_n is not None:
                month = ko.strftime("%Y-%m")
                later = [x for x in games if x.get("kickoff_utc", "")[:7] == month
                         and parse_iso(x["kickoff_utc"]) > now and not _has_ok(pulls.get(x["game_id"], []))]
                spare = remaining_n - (len(CORE) * len(later) + RESERVE_CREDITS)
                if spare >= len(CORE) + len(OPTIONAL):
                    markets += OPTIONAL
                elif spare < len(CORE):
                    log.append(f"odds: {g['game_id']} {'sweep' if is_sweep else 'line check' if pt == 'track' else pt + ' snapshot'} skipped to protect pre-game pulls "
                               f"({remaining_n} credits left)")
                    continue
            else:
                markets += OPTIONAL
        elif remaining_n is not None:
            month = ko.strftime("%Y-%m")
            later = [x for x in games if x["game_id"] != g["game_id"] and x.get("kickoff_utc", "")[:7] == month
                     and parse_iso(x["kickoff_utc"]) > now and not _has_ok(pulls.get(x["game_id"], []))]
            need_core = len(CORE) * len(later) + RESERVE_CREDITS
            if remaining_n - (len(CORE) + len(OPTIONAL)) >= need_core:
                markets += OPTIONAL
            elif remaining_n < len(CORE):
                append_csv(PULL_LOG_PATH, [{**base, "event_id": e["id"], "status": "quota",
                                            "credits_remaining": remaining_n,
                                            "note": "not enough API credits left this month"}], PULL_FIELDS)
                log.append(f"odds: {g['game_id']} skipped, quota ({remaining_n} left)")
                wrote = True
                continue

        if len(markets) > len(CORE):
            markets.append(odds_td.MARKET)  # never at the cost of a core market
        tried = []
        while True:
            ki, count = pick_live(left, keys, len(markets), len(CORE), skip=tried)
            if ki is not None and count == len(CORE):
                markets = list(CORE)
            if ki is None:
                break
            tried.append(ki)
            if floor_for(keys[ki - 1]):
                # NBA shares the paid key: refresh immediately before a paid NFL request.
                try:
                    _, fresh = fetch_events(keys[ki - 1])
                    rem = fresh.get("x-requests-remaining", "")
                    left[ki] = int(rem) if rem.isdigit() else None
                except RuntimeError:
                    left[ki] = None
                if left[ki] is None or left[ki] - len(markets) < floor_for(keys[ki - 1]):
                    continue
            params = {"apiKey": keys[ki - 1], "bookmakers": ",".join(BOOKS + NFL_EXTRA_BOOKS), "markets": ",".join(markets),
                      "oddsFormat": "american", "dateFormat": "iso"}
            if LINKS_ENABLED:
                params.update({"includeLinks": "true", "includeSids": "true"})
            body, h, status = _event_odds(e, params)
            if LINKS_ENABLED and status not in (200, 401, 429):
                # The link options must never cost us a line: if the request fails with them, ask again without.
                log.append(f"odds: request with link options failed (HTTP {status}); retrying without links")
                for k in ("includeLinks", "includeSids"):
                    params.pop(k, None)
                body, h, status = _event_odds(e, params)
            _last, rem = _headers_credits(h)
            if rem.isdigit():
                left[ki] = int(rem)
            if status in (401, 429):  # key rejected or out of credits: try the next one
                left[ki] = 0
                log.append(f"odds: key #{ki} rejected (HTTP {status}); trying next key")
                continue
            break
        if not tried:
            append_csv(PULL_LOG_PATH, [{**base, "event_id": e["id"], "status": "quota",
                                        "credits_remaining": total_left() or 0,
                                        "note": "no API key has enough credits left"}], PULL_FIELDS)
            log.append(f"odds: {g['game_id']} skipped, no key has credits")
            wrote = True
            continue
        captured = utcnow()
        last, remaining = _headers_credits(h)
        remaining_n = total_left()
        remaining = "" if remaining_n is None else str(remaining_n)
        mins = round((ko - captured).total_seconds() / 60)
        in_window = ("yes" if WINDOW_CLOSE <= (ko - captured) <= WINDOW_OPEN else "no") if pt == "pregame" else "n/a"
        row = {**base, "event_id": e["id"], "markets": " ".join(markets), "credits_last": last,
               "credits_remaining": remaining, "minutes_before_kickoff": mins, "in_window": in_window,
               "attempted_utc": iso(captured)}
        keynote = f"key #{tried[-1]}" + (f" ({left[tried[-1]]} left on it)" if left.get(tried[-1]) is not None else "")
        if status != 200:
            append_csv(PULL_LOG_PATH, [{**row, "status": "error",
                                        "note": f"HTTP {status}: {body[:150].decode('utf-8', 'replace')}; {keynote}"}],
                       PULL_FIELDS)
            log.append(f"odds: {g['game_id']} HTTP {status}")
            wrote = True
            continue
        if captured >= ko:
            append_csv(PULL_LOG_PATH, [{**row, "status": "late", "note": "response arrived after kickoff; discarded"}],
                       PULL_FIELDS)
            wrote = True
            continue
        event = json.loads(body)
        all_caps = _main_line_rows(event, g["game_id"], pt, captured, ko, mins, in_window,
                                   name_index_for_game(g), odds_propline.SOURCE if odds_propline.active() else "The Odds API")
        all_caps = narrow_novig(all_caps)  # Novig only: its ladder of lines cut to the useful rungs
        caps = [c for c in all_caps if c["book"] in BOOKS]  # DraftKings/FanDuel: unchanged destination and rules
        others = [c for c in all_caps if c["book"] not in BOOKS]
        try:  # Kalshi comes from its own public API (pipeline/kalshi.py); a problem there never costs the other lines
            others += kalshi.rows(g, caps, name_index_for_game(g), pt, captured, mins, in_window, kalshi_cache)
        except Exception as ex:
            log.append(f"odds: Kalshi skipped ({type(ex).__name__}: {str(ex)[:80]})")
        other_note = ""
        poll_note = ""
        if pt == "poll" and not first_in_half_hour(before.get(g["game_id"]), captured):
            others = []
        if pt == "poll" and others:  # a poll stores only the player-markets that changed (see POLL_INTERVAL)
            try:
                others, o_skip, o_mark = changed_rows(others, week_files(OTHER_DIR, g), g["game_id"])
                poll_note = f"; poll: other books {o_skip} unchanged rows skipped" + (f", {o_mark} removed" if o_mark else "")
            except Exception as ex:
                log.append(f"odds: poll change check (other books) skipped ({type(ex).__name__}: {str(ex)[:80]})")
        if others:
            try:  # other books are extra: a problem here must never cost the DK/FD lines
                append_csv(poll_path(OTHER_DIR, g, captured) if pt == "poll" else other_path(g), others, CAPTURE_FIELDS)
                cnt = defaultdict(int)
                for c in others:
                    cnt[c["book"]] += 1
                other_note = "; other books: " + ", ".join(f"{b} {n}" for b, n in sorted(cnt.items()))
            except Exception as ex:
                log.append(f"odds: other books save skipped ({type(ex).__name__}: {str(ex)[:80]})")
        try:  # anytime-touchdown prices: own files, and a problem here never costs the other lines
            td_note = odds_td.save(event, g, pt, captured, ko, mins, in_window, name_index_for_game(g),
                                   odds_propline.SOURCE if odds_propline.active() else "The Odds API",
                                   pt != "poll" or first_in_half_hour(before.get(g["game_id"]), captured))
        except Exception as ex:
            td_note = ""
            log.append(f"odds: anytime TD save skipped ({type(ex).__name__}: {str(ex)[:80]})")
        if not caps:
            append_csv(PULL_LOG_PATH, [{**row, "status": "empty", "outcomes": 0,
                                        "note": ("no DraftKings/FanDuel player prop outcomes returned" + other_note + (
                                            "; " + sweep_note[g["game_id"]] if pt == "pregame" and g["game_id"] in sweep_note
                                            and g["game_id"] not in due_ids else ""))}], PULL_FIELDS)
            log.append(f"odds: {g['game_id']} {pt} returned no props (cost {last})")
            wrote = True
            continue
        if pt == "poll":
            try:
                stored, d_skip, d_mark = changed_rows(caps, week_files(TRACK_DIR, g), g["game_id"])
            except Exception as ex:  # never lose a poll: if the change check fails, store the full snapshot
                stored, d_skip, d_mark = caps, 0, 0
                log.append(f"odds: poll change check failed, full snapshot stored ({type(ex).__name__}: {str(ex)[:80]})")
            append_csv(poll_path(TRACK_DIR, g, captured), stored, CAPTURE_FIELDS)
            poll_note = f"; poll: DK/FD {len(stored) - d_mark} changed rows stored, {d_skip} unchanged skipped" + \
                        (f", {d_mark} removed" if d_mark else "") + poll_note.replace("; poll: ", "; ")
        else:
            append_csv(track_path(g) if pt == "track" else CAPTURES_PATH, caps, CAPTURE_FIELDS)
        if LINKS_ENABLED:
            try:  # links are an experiment: any problem here is logged and ignored
                lrows = [r for r in _link_rows(event, g["game_id"], pt, captured, ko, name_index_for_game(g))
                         if r["book"] in BOOKS]  # bet-slip links stay DraftKings/FanDuel
                save_links(g["game_id"], lrows, captured)
                by_book = defaultdict(lambda: [0, 0])
                for r in lrows:
                    by_book[r["book"]][0] += 1 if r["outcome_link"] else 0
                    by_book[r["book"]][1] += 1 if r["outcome_sid"] else 0
                log.append(f"odds: {g['game_id']} links: " + (", ".join(
                    f"{b} {v[0]} outcome links / {v[1]} outcome ids" for b, v in sorted(by_book.items())) or "none returned"))
            except Exception as ex:
                log.append(f"odds: link save skipped ({type(ex).__name__}: {str(ex)[:80]})")
        books = sorted({c["book"] for c in caps})
        unmatched = sorted({c["player_book_name"] for c in caps if not c["gsis_id"]})
        note = f"books: {','.join(books)}{other_note}{poll_note}{td_note}; {keynote}"
        if pt == "pregame" and g["game_id"] in sweep_note and g["game_id"] not in due_ids:
            note = sweep_note[g["game_id"]] + "; " + note
        if unmatched:
            note += f"; unmatched names: {', '.join(unmatched)}"
        append_csv(PULL_LOG_PATH, [{**row, "status": "ok", "outcomes": len(caps), "note": note}], PULL_FIELDS)
        if pt == "pregame":
            pulls[g["game_id"]].append({"status": "ok"})
        log.append(f"odds: {g['game_id']} {pt} captured {len(caps)} lines {mins} min before kickoff "
                   f"(cost {last}, remaining {remaining})")
        wrote = True
    return wrote or test_wrote
