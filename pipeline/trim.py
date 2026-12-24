"""Keep stored line history small (Michael 2026-12-24). Applies to data/line_checks and data/other_books only;
data/prop_captures.csv and data/pull_log.csv are never touched.

Once a day (first run of a new Central day):
  - finished day: per game, book, market and player keep at most 3 pulls of that day: the first, the last and the one
    whose line was furthest from the first.
  - finished week (every game kicked off at least a day ago): keep 3 pulls for the whole week: the open, the close (last
    before kickoff) and the one whose line was furthest from the open (highest or lowest).
Other books' pre-game rows are kept as they are (research/three_season/shop.py reads them). Kept rows are never edited."""
from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime, timedelta

from .common import DATA, parse_iso, read_csv, read_json, to_float, utcnow, write_csv, write_json
from .odds import CAPTURE_FIELDS, CAPTURES_PATH, CT, OTHER_DIR, TRACK_DIR

FROM_WEEK = 17  # earlier weeks are left alone unless Michael says to trim them too
STATE_PATH = DATA / "trim_state.json"
WEEK_DONE_AFTER = timedelta(days=1)


def _key(r):
    return (r.get("game_id"), r.get("book"), r.get("market"), r.get("player_book_name"))


def _line(rows):
    """The main line of one pull: the two-sided rung priced closest to even. None for a 'line removed' marker."""
    def gap(r):
        o, u = to_float(r.get("over_price")), to_float(r.get("under_price"))
        return abs(o - u) if o is not None and u is not None else float("inf")
    real = [r for r in rows if to_float(r.get("line")) is not None]
    return to_float(min(real, key=gap)["line"]) if real else None


def _pick(caps, by_cap, open_line=None):
    """caps = capture times in order. Returns the ones to keep: first, last and furthest line from the open."""
    real = [c for c in caps if _line(by_cap[c]) is not None]
    if not real:
        return {caps[-1]}
    base = open_line if open_line is not None else _line(by_cap[real[0]])
    keep = {real[0], real[-1]}
    far = max(real, key=lambda c: abs(_line(by_cap[c]) - base))
    if _line(by_cap[far]) != base:
        keep.add(far)
    return keep


def _groups(rows):
    out = defaultdict(lambda: defaultdict(list))
    for r in rows:
        out[_key(r)][r.get("captured_utc", "")].append(r)
    return out


def trim_day(rows, day):
    """Rows of one week's files with the given finished Central day cut to 3 pulls per player-market. Each game's latest
    full (non-poll) pull is left whole: the app builds current lines on top of it."""
    base = {}
    for r in rows:
        if r.get("pull_type") != "poll":
            base[r["game_id"]] = max(base.get(r["game_id"], ""), r.get("captured_utc", ""))

    def in_scope(r):
        t = parse_iso(r.get("captured_utc", ""))
        return (t is not None and t.astimezone(CT).date() == day and r.get("pull_type") != "pregame"
                and r.get("captured_utc") != base.get(r["game_id"]))

    drop = set()
    for by_cap in _groups([r for r in rows if in_scope(r)]).values():
        caps = sorted(by_cap)
        keep = _pick(caps, by_cap)
        if _line(by_cap[caps[-1]]) is None:
            keep.add(caps[-1])  # a removal after the last kept line still counts
        drop.update(id(r) for c in caps if c not in keep for r in by_cap[c])
    return [r for r in rows if id(r) not in drop]


def trim_week(rows, opens):
    """opens = {key: line} of the earliest graded-file capture, which may be older than anything in these files."""
    scope = [r for r in rows if r.get("pull_type") != "pregame"
             and r.get("captured_utc", "") < r.get("kickoff_utc", "")]
    keep = {id(r) for r in rows if r.get("pull_type") == "pregame"}
    for k, by_cap in _groups(scope).items():
        for c in _pick(sorted(by_cap), by_cap, opens.get(k)):
            keep.update(id(r) for r in by_cap[c])
    return [r for r in rows if id(r) in keep]


def _opens():
    by = _groups(read_csv(CAPTURES_PATH))
    return {k: _line(v[min(v)]) for k, v in by.items()}


def _week_of(path):
    m = re.match(r"week_(\d+)", path.name)
    return int(m.group(1)) if m else 0


def apply(games, now, from_week=FROM_WEEK, days=None, write=True):
    """Trim both folders. Returns (rows before, rows after, bytes of files changed). write=False is a dry run."""
    today = now.astimezone(CT).date()
    kickoffs = defaultdict(list)
    for g in games:
        ko = parse_iso(g.get("kickoff_utc", ""))
        if ko and g.get("week"):
            kickoffs[int(g["week"])].append(ko)
    opens, before, after = None, 0, 0
    for folder in (TRACK_DIR, OTHER_DIR):
        files = defaultdict(list)
        for p in sorted(folder.glob("week_*.csv")):
            files[_week_of(p)].append(p)
        for week, paths in files.items():
            if week < from_week or not kickoffs.get(week):
                continue
            data = {p: read_csv(p) for p in paths}
            rows = [r for p in paths for r in data[p]]
            if max(kickoffs[week]) + WEEK_DONE_AFTER <= now:
                if opens is None:
                    opens = _opens()
                kept = trim_week(rows, opens)
            else:
                kept = rows
                for d in (days if days is not None else [today - timedelta(days=1)]):
                    if d < today:
                        kept = trim_day(kept, d)
            before += len(rows)
            after += len(kept)
            ids = {id(r) for r in kept}
            for p in paths:
                left = [r for r in data[p] if id(r) in ids]
                if write and len(left) != len(data[p]):
                    write_csv(p, left, CAPTURE_FIELDS)
    return before, after


def run(games, log, now=None):
    now = now or utcnow()
    today = now.astimezone(CT).date()
    state = read_json(STATE_PATH, {}) or {}
    if state.get("day") == today.isoformat():
        return False
    # every finished day since the last trim (a week back at most), so a missed day is not skipped
    last = state.get("day")
    start = datetime.fromisoformat(last).date() if last else today - timedelta(days=1)
    start = max(start, today - timedelta(days=7))
    days = [start + timedelta(days=i) for i in range((today - start).days)]
    before, after = apply(games, now, days=days)
    write_json(STATE_PATH, {"day": today.isoformat()})
    if before != after:
        log.append(f"trim: {before - after} of {before} stored line rows removed")
    return before != after
