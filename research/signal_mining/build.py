"""Prop table + pre-game inputs for multi-factor signal mining (study doc: claude/signal-mining-plan-2026-12-14.md).

    python -m research.signal_mining.build            # writes /tmp/signal_mining/table.pkl and props.csv

One row per graded regular-season prop (pushes and voids excluded). A few props have a price on one side only;
they stay, and the search counts a bet only on a side that has a price. Line history uses every posted line, voids and
pushes included. Every input is dated before the game except those marked hindsight in factors.py.
No outcome is aggregated here: `res` is carried per row and is read by nothing in factors.py for the current game.
"""
from __future__ import annotations

import csv, gzip, io, json, pickle
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path("/tmp/nfl_cache")
OUT = Path("/tmp/signal_mining")
SEASONS = (2023, 2024, 2025, 2026)
HIST = (2022, *SEASONS)
MAXWK26 = 14
MKTS = ("rec", "rec_yds", "rush_yds", "pass_yds")
STATCOL = {"rec": "receptions", "rec_yds": "receiving_yards", "rush_yds": "rushing_yards", "pass_yds": "passing_yards"}
POS = ("QB", "RB", "WR", "TE")


def fl(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def rd(p):
    with open(p, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def load_games():
    games = {}
    wx = {r["game_id"]: r for r in rd(ROOT / "data" / "weather.csv")}
    for r in rd(CACHE / "games.csv"):
        s, w = int(r["season"]), int(r["week"])
        if s not in HIST or r["game_type"] != "REG":
            continue
        temp, wind = fl(r["temp"]), fl(r["wind"])
        if s == 2026 and r["roof"] in ("outdoors", "open"):      # nflverse is mostly blank for 2026: app's observed values
            o = wx.get(r["game_id"], {})
            temp = temp if temp is not None else fl(o.get("obs_temp_f"))
            wind = wind if wind is not None else fl(o.get("obs_wind_mph"))
        games[r["game_id"]] = dict(season=s, wk=w, home=r["home_team"], away=r["away_team"], hs=fl(r["home_score"]),
                                   as_=fl(r["away_score"]), spread=fl(r["spread_line"]), total=fl(r["total_line"]),
                                   roof=r["roof"], surface=r["surface"].strip(), stadium=r["stadium_id"], temp=temp,
                                   wind=wind, weekday=r["weekday"], gametime=r["gametime"], neutral=r["location"] == "Neutral",
                                   div=r["div_game"] == "1", home_rest=fl(r["home_rest"]), away_rest=fl(r["away_rest"]),
                                   home_qb=r["home_qb_id"], away_qb=r["away_qb_id"])
    # surface is blank for many 2026 rows: take the latest value recorded at the same stadium
    known = {}
    for g in sorted(games.values(), key=lambda g: (g["season"], g["wk"])):
        if g["surface"]:
            known[g["stadium"]] = g["surface"]
    for g in games.values():
        g["surface"] = g["surface"] or known.get(g["stadium"], "")
    return games


def load_logs(games):
    """pid -> list of games PLAYED (stat line or an offensive snap), oldest first; plus roster facts per (season, pid)."""
    by_team_week = {}
    for gid, g in games.items():
        by_team_week[(g["season"], g["home"], g["wk"])] = gid
        by_team_week[(g["season"], g["away"], g["wk"])] = gid
    logs, rost, pfr = defaultdict(dict), {}, {}
    for s in HIST:
        for r in rd(CACHE / f"roster_{s}.csv"):
            pid = r.get("gsis_id")
            if not pid or r.get("game_type", "REG") != "REG":
                continue
            if r.get("pfr_id"):
                pfr[(s, r["pfr_id"])] = pid
            rost[(s, pid)] = dict(birth=r.get("birth_date") or "", exp=fl(r.get("years_exp")))
    anypfr = {k[1]: v for k, v in pfr.items()}
    blank = dict(snap=None, offsnaps=0.0, tgt=0.0, tshare=0.0, car=0.0, ay=0.0, wopr=None, td=0.0, rec20=0.0, att=0.0,
                 rec=0.0, rec_yds=0.0, rush_yds=0.0, pass_yds=0.0)
    for s in HIST:
        for r in rd(CACHE / f"snaps_{s}.csv"):
            if r["game_type"] != "REG" or not (fl(r["offense_snaps"]) or 0) > 0:
                continue
            pid = pfr.get((s, r["pfr_player_id"])) or anypfr.get(r["pfr_player_id"])
            w = int(r["week"])
            if pid and (s, r["team"], w) in by_team_week:
                e = logs[pid].setdefault((s, w), dict(blank, season=s, wk=w, team=r["team"], gid=by_team_week[(s, r["team"], w)]))
                e["snap"] = 100 * (fl(r["offense_pct"]) or 0)
                e["offsnaps"] = fl(r["offense_snaps"])
        for r in rd(CACHE / f"stats_{s}.csv"):
            if r["season_type"] != "REG":
                continue
            w, pid = int(r["week"]), r["player_id"]
            if (s, r["team"], w) not in by_team_week:
                continue
            e = logs[pid].setdefault((s, w), dict(blank, season=s, wk=w, team=r["team"], gid=by_team_week[(s, r["team"], w)]))
            e.update(team=r["team"], gid=by_team_week[(s, r["team"], w)], rpos="RB" if r["position"] == "FB" else r["position"],
                     tgt=fl(r["targets"]) or 0.0, tshare=100 * (fl(r["target_share"]) or 0.0), car=fl(r["carries"]) or 0.0,
                     ay=fl(r.get("receiving_air_yards")) or 0.0, wopr=fl(r.get("wopr")), att=fl(r.get("attempts")) or 0.0,
                     td=(fl(r.get("receiving_tds")) or 0) + (fl(r.get("rushing_tds")) or 0),
                     rec20=fl(r.get("receiving_20")) or 0.0,
                     **{m: fl(r[c]) or 0.0 for m, c in STATCOL.items()})
    return {p: [v[k] for k in sorted(v)] for p, v in logs.items()}, rost


def load_props(games):
    """Every posted main line (DK, else FD), including voids and pushes."""
    out = []
    for s in (2023, 2024, 2025):
        for r in rd(ROOT / "data" / "history_graded" / f"props_{s}.csv"):
            if r["game_type"] != "REG" or r["gid"] not in games:
                continue
            out.append(dict(season=s, wk=int(r["week"]), gid=r["gid"], pid=r["pid"], name=r["name"], pos=r["pos"],
                            team=r["team"], mid=r["market"], line=fl(r["line"]), op=fl(r["over_price"]),
                            up=fl(r["under_price"]), book=r["book"], act=fl(r["actual"]), res=r["result"] or "void"))
    D = json.load(open(ROOT / "site" / "data" / "data.json"))
    info = {p["id"]: p for p in D["players"]}
    seen = set()
    for pid, rows in D["rows"].items():
        p = info.get(pid)
        if not p or p["pos"] not in POS:
            continue
        for r in rows:
            g = games.get(r.get("gid"))
            if not r.get("final") or not g or g["season"] != 2026 or g["wk"] > MAXWK26:
                continue
            for mid in MKTS:
                m = (r.get("m") or {}).get(mid)
                if not m or m.get("lstat") != "ok" or m.get("line") is None or (pid, r["gid"], mid) in seen:
                    continue
                seen.add((pid, r["gid"], mid))
                res = "void"
                if r.get("played") is True and m.get("act") is not None:
                    res = "over" if m["act"] > m["line"] else "under" if m["act"] < m["line"] else "push"
                out.append(dict(season=2026, wk=g["wk"], gid=r["gid"], pid=pid, name=p["name"], pos=p["pos"], team=r["team"],
                                mid=mid, line=float(m["line"]), op=fl(m.get("op")), up=fl(m.get("up")),
                                book=(m.get("book") or "").lower(), act=m.get("act"), res=res))
    best = {}
    for p in out:   # one row per player, game, market: the books can spell a name two ways (Cam / Cameron Ward in 2025)
        p["pos"] = "RB" if p["pos"] == "FB" else p["pos"]
        k = (p["pid"], p["gid"], p["mid"])
        if k not in best or (best[k]["book"] != "draftkings" and p["book"] == "draftkings"):
            best[k] = p
    return list(best.values())


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    games = load_games()
    logs, rost = load_logs(games)
    props = load_props(games)
    graded = [p for p in props if p["res"] in ("over", "under") and (p["op"] is not None or p["up"] is not None) and p["pos"] in POS]
    pickle.dump(dict(games=games, logs=logs, rost=rost, props=props, graded=graded), open(OUT / "table.pkl", "wb"))
    keys = ("season", "wk", "gid", "pid", "name", "pos", "team", "mid", "line", "op", "up", "book", "act", "res")
    with open(OUT / "props.csv", "w", newline="") as f:
        w = csv.DictWriter(f, keys)
        w.writeheader()
        w.writerows(graded)
    import collections
    print(len(props), "posted lines;", len(graded), "graded props")
    for k, v in sorted(collections.Counter((p["season"], p["mid"]) for p in graded).items()):
        print(k, v)


if __name__ == "__main__":
    main()
