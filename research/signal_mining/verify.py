"""Second, separate read of 30 random prop-table rows from the raw odds files and nflverse (imports nothing from
build.py / factors.py; it only reads their outputs to compare).

    python -m research.signal_mining.verify [--n 30] [--seed 20261214]
"""
from __future__ import annotations

import argparse, csv, glob, json, pickle, random, re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path("/tmp/nfl_cache")
OUT = Path("/tmp/signal_mining")
KEY = {"rec": "player_receptions", "rec_yds": "player_reception_yds", "rush_yds": "player_rush_yds", "pass_yds": "player_pass_yds"}
COL = {"rec": "receptions", "rec_yds": "receiving_yards", "rush_yds": "rushing_yards", "pass_yds": "passing_yards"}


def rows(p):
    return list(csv.DictReader(open(p, encoding="utf-8-sig")))


def num(x):
    return float(x) if x not in (None, "") else None


def nm(s):
    s = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s.lower())
    s = re.sub(r"[^a-z ]", "", s).split()
    return (s[0][0], "".join(s[1:])) if s else ("", "")


def implied(price):
    return -price / (-price + 100) if price < 0 else 100 / (price + 100)


GAMES = {r["game_id"]: r for r in rows(CACHE / "games.csv")}
STATS = {(s, int(r["week"]), r["player_id"]): r for s in (2022, 2023, 2024, 2025, 2026)
         for r in rows(CACHE / f"stats_{s}.csv") if r["season_type"] == "REG"}
PFR = {}
for s in (2022, 2023, 2024, 2025, 2026):
    for r in rows(CACHE / f"roster_{s}.csv"):
        if r.get("gsis_id") and r.get("pfr_id"):
            PFR[r["gsis_id"]] = r["pfr_id"]
SNAPS = {(s, int(r["week"]), r["pfr_player_id"]): r for s in (2022, 2023, 2024, 2025, 2026)
         for r in rows(CACHE / f"snaps_{s}.csv") if r["game_type"] == "REG"}
CAPS = defaultdict(list)
for r in rows(ROOT / "data" / "prop_captures.csv"):
    if r["pull_type"] == "pregame" and r["captured_utc"] < r["kickoff_utc"] and r["book"] in ("draftkings", "fanduel"):
        CAPS[(r["game_id"], r["gsis_id"], r["market"])].append(r)


def raw_line(season, gid, pid, name, mid):
    """(book, line, over, under, timestamp) straight from the raw files, or None."""
    if season == 2026:
        c = CAPS.get((gid, pid, KEY[mid]), [])
        for book in ("draftkings", "fanduel"):
            b = [r for r in c if r["book"] == book]
            if b:
                r = min(b, key=lambda r: r["captured_utc"])      # the app grades each book's first pregame (~3 h) capture
                return book, num(r["line"]), num(r["over_price"]), num(r["under_price"]), r["captured_utc"]
        return None
    books = []
    for sub in ("odds", "odds_rec"):
        p = ROOT / "data" / f"history_{season}" / sub / f"{gid}.json"
        if p.exists():
            a = json.load(open(p))["response"]
            books += [(b, a.get("timestamp", "")) for b in a["data"].get("bookmakers", [])]
    for book in ("draftkings", "fanduel"):
        pts = defaultdict(dict)
        for b, ts in books:
            if b["key"] != book:
                continue
            for m in b["markets"]:
                if m["key"] == KEY[mid]:
                    for o in m["outcomes"]:
                        if nm(o["description"]) == nm(name) or (nm(name)[1] == nm(o["description"])[1] and o["description"][:3] == name[:3]):
                            pts[o["point"]][o["name"]] = o["price"]
                            stamp = ts
        if pts:
            both = {k: v for k, v in pts.items() if len(v) == 2} or pts
            k = min(both, key=lambda k: (abs(implied(both[k].get("Over", -110)) - implied(both[k].get("Under", -110))), k))
            return book, float(k), both[k].get("Over"), both[k].get("Under"), stamp
    return None


def played(pid, s, w):
    st = STATS.get((s, w, pid))
    sn = SNAPS.get((s, w, PFR.get(pid, "")))
    snaps = float(sn["offense_snaps"] or 0) if sn else 0
    if st is None and snaps <= 0:
        return None
    return dict(season=s, wk=w, st=st, snap=100 * float(sn["offense_pct"] or 0) if sn and snaps > 0 else None)


def log_before(pid, s, w):
    out = []
    for y in range(2022, s + 1):
        for k in range(1, 19):
            if (y, k) < (s, w):
                e = played(pid, y, k)
                if e:
                    out.append(e)
    return out


def stat(e, col):
    return float(e["st"][col] or 0) if e["st"] else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=30)
    ap.add_argument("--seed", type=int, default=20261214)
    a = ap.parse_args()
    d = pickle.load(open(OUT / "table.pkl", "rb"))
    m = pickle.load(open(OUT / "matrix.pkl", "rb"))
    g = d["graded"]
    col = {f[0]: m["M"][i] for i, f in enumerate(m["meta"])}
    bad, checks = [], 0
    for n, i in enumerate(sorted(random.Random(a.seed).sample(range(len(g)), a.n)), 1):
        p = g[i]
        s, w, gid, pid, mid = p["season"], p["wk"], p["gid"], p["pid"], p["mid"]
        G = GAMES[gid]
        home = p["team"] == G["home_team"]
        raw = raw_line(s, gid, pid, p["name"], mid)
        st = STATS.get((s, w, pid))
        act = float(st[COL[mid]] or 0) if st else 0.0 if played(pid, s, w) else None
        res = None if act is None or raw is None else "over" if act > raw[1] else "under" if act < raw[1] else "push"
        total, spread = num(G["total_line"]), num(G["spread_line"])
        fav = spread if home else -spread
        h = log_before(pid, s, w)
        prev = None
        for k in range(w - 1, 0, -1):
            pg = next((x for x, r in GAMES.items() if r["season"] == str(s) and r["week"] == str(k) and r["game_type"] == "REG"
                       and p["team"] in (r["home_team"], r["away_team"])), None)
            # a traded player's earlier line sits under his old team's game
            games_k = [pg] if pg else []
            games_k += [x for x, r in GAMES.items() if r["season"] == str(s) and r["week"] == str(k) and r["game_type"] == "REG" and x != pg
                        and played(pid, s, k) and played(pid, s, k)["st"] and played(pid, s, k)["st"]["team"] in (r["home_team"], r["away_team"])]
            prev = next((r for x in games_k if (r := raw_line(s, x, pid, p["name"], mid))), None)
            if prev:
                break
        mine = {
            "tot_gt50": total > 50, "tot_gt47": total > 47, "tot_lt41": total < 41,
            "fav3": fav >= 3, "dog3": fav <= -3, "imp_ge24": total / 2 + fav / 2 >= 24,
            "home": home and G["location"] != "Neutral", "rest_short": int(G["home_rest" if home else "away_rest"]) <= 6,
            "division": G["div_game"] == "1", "thursday": G["weekday"] == "Thursday",
            "indoors": G["roof"] in ("dome", "closed"),
            "over_juiced": raw is not None and raw[2] is not None and raw[2] <= -130,
            "under_juiced": raw is not None and raw[3] is not None and raw[3] <= -130,
            "lm_up10": bool(raw and prev and (raw[1] - prev[1]) / prev[1] >= 0.0999999),
            "lm_dn10": bool(raw and prev and (raw[1] - prev[1]) / prev[1] <= -0.0999999),
            "zero5": mid in ("rec", "rec_yds") and len(h) >= 5 and any(stat(e, "receptions") == 0 for e in h[-5:]),
            "tsh_hi": mid in ("rec", "rec_yds") and len(h) >= 3 and sum(100 * stat(e, "target_share") for e in h[-3:]) / 3 >= 25,
            "snap_hi": len([e for e in h[-3:] if e["snap"] is not None]) > 0 and len(h) >= 3 and
                       sum(x := [e["snap"] for e in h[-3:] if e["snap"] is not None]) / len(x) >= 75,
            "clear1": bool(raw and len(h) >= 5 and sum(stat(e, COL[mid]) > raw[1] for e in h[-5:]) <= 1),
            "last_half": bool(raw and h and stat(h[-1], COL[mid]) / raw[1] <= 0.5),
        }
        # QB pass lines: highest raw pass-yards line on each side
        qb = {}
        for team in (p["team"], G["away_team"] if home else G["home_team"]):
            names = {(r["name"], r["pid"]) for r in d["props"] if r["gid"] == gid and r["team"] == team and r["mid"] == "pass_yds"}
            v = [x[1] for nm_, pid_ in names if (x := raw_line(s, gid, pid_, nm_, "pass_yds"))]
            qb[team] = max(v) if v else None
        a_, b_ = qb.values()
        mine["qbgap30"] = a_ is not None and b_ is not None and abs(a_ - b_) >= 30
        cmp = {"line": (raw and raw[1], p["line"]), "over": (raw and raw[2], p["op"]), "under": (raw and raw[3], p["up"]),
               "book": (raw and raw[0], p["book"]), "actual": (act, p["act"]), "result": (res, p["res"])}
        cmp.update({k: (bool(v), col[k][i]) for k, v in mine.items()})
        diff = {k: v for k, v in cmp.items() if v[0] != v[1]}
        checks += len(cmp)
        bad += [(n, k, v) for k, v in diff.items()]
        print(f"{n:2}. {s} wk{w:<2} {p['name']:22} {p['team']:3} {mid:8} {raw and raw[0][:5]} {raw and raw[1]} "
              f"({raw and raw[2]}/{raw and raw[3]}) @{raw and raw[4][5:16]}  actual {act}  total {total} fav {fav}  prev {prev and prev[1]}  "
              f"last5 {[int(stat(e, COL[mid])) for e in h[-5:]]}  qb {a_}/{b_}  yes: {','.join(k for k, v in mine.items() if v) or '-'}"
              + (f"  MISMATCH {diff}" if diff else ""))
    print(f"\n{a.n} rows, {checks} comparisons, {len(bad)} mismatches")
    for b in bad:
        print("  row", b[0], b[1], "raw/table:", b[2])


if __name__ == "__main__":
    main()
