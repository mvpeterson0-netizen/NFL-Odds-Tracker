"""Matchup view data: where a player gets his work against how this season's defenses rank there.

Sources: nflverse play-by-play (CC-BY 4.0), weekly rosters (CC-BY 4.0) and FTN charting via nflverse (CC-BY-SA 4.0: blitz,
play action, defenders in the box). Saved to site/data/matchup.json; the app draws the sheet from it (site/matchup.js).
Rewritten only when nflverse republishes play-by-play or charting. Failures are logged and never stop a run.

Season to date, regular season. Display only: nothing here is a tested signal (see the 2026-12-28 factor test).
Ranks: a defense's 1st = allows the fewest (yards per game for field zones and run holes, EPA per play for situations);
a player's 1st = highest EPA among qualified players; "how often" 1st = most often.
"""
from __future__ import annotations

import csv
import gzip
import io
import json

from . import pbp as pbp_source
from .common import NFLVERSE, SEASON, SITE, http_get, iso, read_json, utcnow, write_json

PATH = SITE / "data" / "matchup.json"
VERSION = 1
ZONES = [f"{d} {s}" for d in ("deep", "medium", "short") for s in ("left", "middle", "right")]
LANES = ["LE", "LT", "LG", "M", "RG", "RT", "RE"]
MIN_TARGETS, MIN_CARRIES, MIN_DROPBACKS = 12, 20, 50  # below these a player gets no matchup view
QUAL_QB, QUAL_RB = 14, 6.25  # per team game, to be ranked among players
# situation: (test on a play, fewest plays for a player to be ranked in it)
QB_SITS = {"nb": (lambda p: p["blitz"] is False, 25), "bz": (lambda p: p["blitz"] is True, 25), "pa": (lambda p: p["pa"] is True, 25)}
RB_SITS = {"lt": (lambda p: p["box"] is not None and p["box"] <= 6, 20), "b7": (lambda p: p["box"] == 7, 20),
           "st": (lambda p: p["box"] is not None and p["box"] >= 8, 15)}


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _bool(v):
    s = str(v or "").strip().upper()
    return True if s in ("TRUE", "1") else False if s in ("FALSE", "0") else None


def rank_low(values: dict, key):
    """1 = lowest value; ties share a rank."""
    v = values.get(key)
    return None if v is None else 1 + sum(1 for x in values.values() if x < v)


def rank_high(values: dict, key):
    v = values.get(key)
    return None if v is None else 1 + sum(1 for x in values.values() if x > v)


def _mean(xs):
    return sum(xs) / len(xs) if xs else None


def _group(plays, key):
    out: dict = {}
    for p in plays:
        out.setdefault(p[key], []).append(p)
    return out


def _charting(rows) -> dict:
    out = {}
    for r in rows:
        play = _num(r.get("nflverse_play_id"))
        if play is None:
            continue
        blitzers = _num(r.get("n_blitzers"))
        box = _num(r.get("n_defense_box"))
        out[(r.get("nflverse_game_id"), int(play))] = {
            "blitz": None if blitzers is None else blitzers > 0,
            "box": None if box is None or box <= 0 else box,
            "pa": _bool(r.get("is_play_action")),
        }
    return out


def compute(pbp_rows, ftn_rows, positions: dict) -> dict:
    """pbp_rows, ftn_rows: CSV dicts. positions: gsis id -> roster position."""
    chart = _charting(ftn_rows)
    targets, runs, drops = [], [], []
    team_games: dict = {}  # offense -> games
    def_games: dict = {}   # defense -> games
    for r in pbp_rows:
        if r.get("season_type") != "REG" or _num(r.get("two_point_attempt")) == 1 or not r.get("defteam") or not r.get("posteam"):
            continue
        gid, off, de = r["game_id"], r["posteam"], r["defteam"]
        team_games.setdefault(off, set()).add(gid)
        def_games.setdefault(de, set()).add(gid)
        play = _num(r.get("play_id"))
        ft = chart.get((gid, int(play)), {}) if play is not None else {}
        base = {"off": off, "de": de, "epa": _num(r.get("epa")), "blitz": ft.get("blitz"), "box": ft.get("box"), "pa": ft.get("pa")}
        rec, loc, air = r.get("receiver_player_id"), r.get("pass_location"), _num(r.get("air_yards"))
        if _num(r.get("pass_attempt")) == 1 and _num(r.get("sack")) != 1 and rec and loc and air is not None:
            depth = "short" if air < 10 else "medium" if air < 20 else "deep"
            targets.append(dict(base, pid=rec, zone=f"{depth} {loc}", yds=_num(r.get("receiving_yards")) or 0))
        rusher = r.get("rusher_player_id")
        if _num(r.get("rush_attempt")) == 1 and _num(r.get("qb_kneel")) != 1 and rusher and positions.get(rusher) != "QB":
            run_loc, gap = r.get("run_location") or "", r.get("run_gap") or ""
            lane = "M" if run_loc == "middle" else (run_loc[:1] + gap[:1]).upper()
            runs.append(dict(base, pid=rusher, lane=lane if lane in LANES else None, yds=_num(r.get("rushing_yards")) or 0))
        passer = r.get("passer_id")
        if _num(r.get("qb_dropback")) == 1 and passer:
            drops.append(dict(base, pid=passer, hit=_num(r.get("qb_hit")) == 1 or _num(r.get("sack")) == 1))

    teams = sorted(def_games)
    defense = {t: {} for t in teams}

    # field zones and run holes: yards allowed per game
    for key, names, plays, field in (("z", ZONES, targets, "zone"), ("l", LANES, runs, "lane")):
        total = {n: {t: 0.0 for t in teams} for n in names}
        for p in plays:
            if p[field] in total:
                total[p[field]][p["de"]] += p["yds"]
        per = {n: {t: total[n][t] / len(def_games[t]) for t in teams} for n in names}
        for t in teams:
            defense[t][key] = [rank_low(per[n], t) for n in names]

    def defense_epa(plays, test):
        g = _group([p for p in plays if test(p) and p["epa"] is not None], "de")
        return {t: _mean([p["epa"] for p in ps]) for t, ps in g.items()}

    def defense_share(plays, known, test):
        g = _group([p for p in plays if p[known] is not None], "de")
        return {t: sum(1 for p in ps if test(p)) / len(ps) for t, ps in g.items()}

    qb_epa = {k: defense_epa(drops, test) for k, (test, _) in QB_SITS.items()}
    rb_epa = {k: defense_epa(runs, test) for k, (test, _) in RB_SITS.items()}
    blitz_often = defense_share(drops, "blitz", lambda p: p["blitz"])
    no_blitz_often = {t: 1 - v for t, v in blitz_often.items()}
    box_often = {k: defense_share(runs, "box", test) for k, (test, _) in RB_SITS.items()}
    hit_often = {t: _mean([1.0 if p["hit"] else 0.0 for p in ps]) for t, ps in _group(drops, "de").items()}
    for t in teams:
        defense[t]["s"] = {
            "nb": [rank_low(qb_epa["nb"], t), rank_high(no_blitz_often, t)],
            "bz": [rank_low(qb_epa["bz"], t), rank_high(blitz_often, t)],
            "pa": [rank_low(qb_epa["pa"], t), None],
            "hit": [None, rank_high(hit_often, t)],
            **{k: [rank_low(rb_epa[k], t), rank_high(box_often[k], t)] for k in RB_SITS},
        }

    players: dict = {}

    for pid, ps in _group(targets, "pid").items():
        if len(ps) >= MIN_TARGETS and positions.get(pid) in ("WR", "TE"):
            players[pid] = {"z": [round(sum(1 for p in ps if p["zone"] == z) / len(ps), 3) for z in ZONES]}

    def qualified(plays, per_game, ok=lambda pid: True):
        counts: dict = {}
        for p in plays:
            counts[(p["pid"], p["off"])] = counts.get((p["pid"], p["off"]), 0) + 1
        return {pid for (pid, team), n in counts.items() if n >= per_game * len(team_games[team]) and ok(pid)}

    def player_ranks(plays, sits, qual):
        out = {}
        for k, (test, floor) in sits.items():
            mine = _group([p for p in plays if test(p) and p["epa"] is not None], "pid")
            out[k] = ({pid: _mean([p["epa"] for p in ps]) for pid, ps in mine.items() if pid in qual and len(ps) >= floor},
                      {pid: len(ps) for pid, ps in mine.items()})
        return out

    def entry(ranks, k, pid, total):
        means, n = ranks[k]
        return {"r": rank_high(means, pid), "of": len(means), "share": round(n.get(pid, 0) / total, 3)}

    rbs = qualified(runs, QUAL_RB, lambda pid: positions.get(pid) in ("RB", "FB", "HB"))
    rb_ranks = player_ranks(runs, RB_SITS, rbs)
    for pid, ps in _group(runs, "pid").items():
        if positions.get(pid) not in ("RB", "FB", "HB"):
            continue
        laned = [p for p in ps if p["lane"]]
        yards = sum(p["yds"] for p in laned)
        if len(laned) < MIN_CARRIES or yards <= 0:
            continue
        ent = {"l": [round(sum(p["yds"] for p in laned if p["lane"] == n) / yards, 3) for n in LANES]}
        boxed = sum(1 for p in ps if p["box"] is not None)
        if boxed >= MIN_CARRIES:
            ent["box"] = {k: entry(rb_ranks, k, pid, boxed) for k in RB_SITS}
        players[pid] = ent

    qbs = qualified(drops, QUAL_QB)
    qb_ranks = player_ranks(drops, QB_SITS, qbs)
    charted: dict = {}  # QB -> share of charted dropbacks that were play action
    for pid, ps in _group(drops, "pid").items():
        known = [p for p in ps if p["pa"] is not None]
        if pid in qbs and known:
            charted[pid] = sum(1 for p in known if p["pa"]) / len(known)
    for pid, ps in _group(drops, "pid").items():
        known = sum(1 for p in ps if p["blitz"] is not None)
        if positions.get(pid) != "QB" or len(ps) < MIN_DROPBACKS or not known:
            continue
        ent = {k: entry(qb_ranks, k, pid, known) for k in QB_SITS}
        ent["pa"]["often"] = rank_high(charted, pid)
        ent["pa"]["often_of"] = len(charted)
        players[pid] = {"q": ent}

    return {"def": defense, "p": players}


def _timestamp(tag):
    try:
        body, _, status = http_get(f"{NFLVERSE}/{tag}/timestamp.json", timeout=30)
        return json.loads(body).get("last_updated") if status == 200 else None
    except (RuntimeError, ValueError, AttributeError):
        return None


def _csv(tag, name):
    body, _, status = http_get(f"{NFLVERSE}/{tag}/{name}", timeout=240)
    if status != 200:
        raise RuntimeError(f"{name}: HTTP {status}")
    return csv.DictReader(io.StringIO(body.decode("utf-8-sig")))


def refresh(log: list) -> bool:
    """Recompute when nflverse has newer play-by-play or charting. Returns True if the file changed."""
    old = read_json(PATH, {}) or {}
    pbp_ts, ftn_ts = pbp_source.remote_timestamp(), _timestamp("ftn_charting")
    if not pbp_ts or not ftn_ts:
        log.append("matchup: nflverse timestamp unavailable; kept previous")
        return False
    if old.get("v") == VERSION and old.get("pbp_updated") == pbp_ts and old.get("ftn_updated") == ftn_ts:
        return False
    body, _ = pbp_source.download(SEASON, pbp_ts)
    positions = {r["gsis_id"]: r["position"] for r in _csv("weekly_rosters", f"roster_weekly_{SEASON}.csv") if r.get("gsis_id")}
    out = compute(csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8"))),
                  _csv("ftn_charting", f"ftn_charting_{SEASON}.csv"), positions)
    write_json(PATH, {"v": VERSION, "pbp_updated": pbp_ts, "ftn_updated": ftn_ts, "fetched_utc": iso(utcnow()), **out}, compact=True)
    log.append(f"matchup: {len(out['p'])} players from nflverse play-by-play and FTN charting")
    return True
