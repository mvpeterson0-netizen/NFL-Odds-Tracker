"""Pace of each player's most recent finished game, from nflverse play-by-play (CC-BY 4.0).

For every player who was involved in a regular-season game (threw, carried or was targeted) we keep ONLY his most recent
finished game, and for each market he had events in that game, the running total after each event:
  rec   each catch   [game seconds elapsed, receiving yards so far]   (catch count = position in the list)
  rush  each carry   [game seconds elapsed, rushing yards so far]     (carry count = position in the list)
  pass  each completion [game seconds elapsed, passing yards so far]  (completion count = position in the list)
Saved to site/data/pace.json (served to the app; the app draws the animation in the browser when a player's game is tapped).
Derived data only: it can be rebuilt from nflverse at any time. Rewritten whenever nflverse republishes the file (checked via
its timestamp.json). Failures are logged and never stop a run (the previous file is kept). Nothing is guessed: a game that
nflverse has not published yet has no entry, and lateral plays are not counted, so the last point can differ from the app's
total by a few yards in rare games; the app's own number is always the one shown.

KEEP_PREV players also keep the game before it, under "prev" (same shape): the welcome page shows a player's last full week until
the Board moves on (Tuesday), so his newer game must not replace it before then.
"""
from __future__ import annotations

import csv
import gzip
import io
import json

from .common import NFLVERSE, SEASON, SITE, http_get, iso, read_json, utcnow, write_json

PATH = SITE / "data" / "pace.json"
TAG = "pbp"
VERSION = 2  # 2: "prev" for KEEP_PREV
KEEP_PREV = ("00-0038543",)  # Jaxon Smith-Njigba, the welcome page player (site/welcome.js)
OT_SECONDS = 600  # regular-season overtime length


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _elapsed(r):
    """Game seconds elapsed at the start of the play (overtime continues past 3600), or None if the clock is missing."""
    gsr, qtr = _num(r.get("game_seconds_remaining")), _num(r.get("qtr"))
    if gsr is None or qtr is None:
        return None
    t = 3600 - gsr if qtr <= 4 else 3600 + OT_SECONDS - gsr
    return max(0, int(round(t)))


def _yards(v):
    y = _num(v)
    return 0 if y is None else (int(y) if float(y).is_integer() else y)


def compute(rows) -> dict:
    """rows: play-by-play dicts -> {player_id: {"g": game_id, "rec": [[t, yds]...], "rush": [...], "pass": [...]}}.
    Same play filters as the app's own yards: regular season, no 2-point tries, catches and completions are pass plays that
    are not sacks. Only plays from finished games (nflverse fills `result` once a game is final) are used."""
    ev: dict = {}       # (player, game) -> {"rec": [...], "rush": [...], "pass": [...]}
    seen: dict = {}     # (player, game) -> involved at all (thrown to, threw, or carried)
    for r in rows:
        if r.get("season_type") != "REG" or _num(r.get("two_point_attempt")) == 1 or _num(r.get("result")) is None:
            continue
        t = _elapsed(r)
        if t is None:
            continue
        gid = r["game_id"]
        completed = _num(r.get("complete_pass")) == 1 and _num(r.get("sack")) != 1
        rec_id, qb_id, rush_id = r.get("receiver_player_id"), r.get("passer_player_id"), r.get("rusher_player_id")
        if rec_id:
            seen[(rec_id, gid)] = True
            if completed:
                ev.setdefault((rec_id, gid), {}).setdefault("rec", []).append((t, _yards(r.get("receiving_yards"))))
        if qb_id and _num(r.get("pass_attempt")) == 1:
            seen[(qb_id, gid)] = True
            if completed:
                ev.setdefault((qb_id, gid), {}).setdefault("pass", []).append((t, _yards(r.get("passing_yards"))))
        if rush_id and _num(r.get("rush_attempt")) == 1:
            seen[(rush_id, gid)] = True
            ev.setdefault((rush_id, gid), {}).setdefault("rush", []).append((t, _yards(r.get("rushing_yards"))))
    latest: dict = {}
    for (pid, gid) in seen:
        wk = int(gid.split("_")[1])
        if pid not in latest or wk > latest[pid][0]:
            latest[pid] = (wk, gid)

    def entry_for(pid, gid):
        e = ev.get((pid, gid))
        if not e:
            return None
        entry = {"g": gid}
        for mk, plays in e.items():
            total, series = 0, []
            for t, y in plays:  # file order is play order
                total += y
                series.append([t, int(total) if float(total).is_integer() else total])
            entry[mk] = series
        return entry

    out: dict = {}
    for pid, (wk, gid) in latest.items():
        entry = entry_for(pid, gid)
        before = [g for (p, g) in seen if p == pid and int(g.split("_")[1]) < wk] if pid in KEEP_PREV else []
        prev = entry_for(pid, max(before, key=lambda g: int(g.split("_")[1]))) if before else None
        if prev:
            entry = entry or {"g": gid}  # no catches in the newest game: still keep the one before it
            entry["prev"] = prev
        if entry:
            out[pid] = entry
    return out


def _remote_ts():
    body, _, status = http_get(f"{NFLVERSE}/{TAG}/timestamp.json", timeout=30)
    if status != 200:
        return None
    try:
        return json.loads(body).get("last_updated")
    except (ValueError, AttributeError):
        return None


def refresh(log: list) -> bool:
    """Re-download and recompute when nflverse has a newer play-by-play file. Returns True if the file changed."""
    old = read_json(PATH, {}) or {}
    ts = _remote_ts()
    if not ts:
        log.append("pace: nflverse play-by-play timestamp unavailable; kept previous")
        return False
    if old.get("source_updated") == ts and old.get("v") == VERSION:
        return False
    body, _, status = http_get(f"{NFLVERSE}/{TAG}/play_by_play_{SEASON}.csv.gz", timeout=240)
    if status != 200:
        log.append(f"pace: play-by-play download failed (HTTP {status}); kept previous")
        return False
    players = compute(csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8"))))
    write_json(PATH, {"v": VERSION, "source_updated": ts, "fetched_utc": iso(utcnow()),
                      "url": f"https://github.com/nflverse/nflverse-data/releases/tag/{TAG}", "players": players}, compact=True)
    log.append(f"pace: {len(players)} players' latest games from nflverse play-by-play ({ts})")
    return True
