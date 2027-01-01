"""2023 backward test of every signal that bets receptions or receiving yards (Michael 2026-12-14). Plan locked in PREREG.md.

  python -m research.history_2024.graded --season 2023 --cache /tmp/nflverse_2023 --out /tmp/history_2023_out   # -> data/history_graded/props_2023.csv
  python -m research.three_season.refresh --seed 0 --out /tmp/ref     # fills /tmp/nfl_cache and /tmp/three_season.pkl (2024-26, as published)
  TS_SEASONS=2023 TS_POST=1 TS_PROPS=data/history_graded/props_2023.csv TS_OUT=/tmp/ts23.pkl python -m research.three_season.data /tmp/nfl_cache
  python -m research.history_2023.score                                # writes research/history_2023/results.json

Rule definitions come from research/three_season/rules.py (not re-implemented). 1 unit at the saved price, push 0; interval and p by
resampling whole weeks (20,000). "Combined" = each signal's published window (2024, 2025, 2026 through its cut week) plus 2023 REG."""
import csv
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MK = ("rec_yds", "rec")
ALLMK = MK + ("rush_yds", "pass_yds")   # rushing and passing 2023 lines were bought 2027-01-01


def load(pkl, seed):
    """Run the rule definitions in rules.py over one pickle and return its namespace."""
    from research.three_season import features
    os.environ["SEED2223"] = seed
    orig = features.build
    features.build = lambda path=None: orig(pkl)
    try:
        src = (ROOT / "research/three_season/rules.py").read_text().split(
            "# ================================================================= statistics")[0]
        g = {"__name__": "research.three_season.rules_defs", "__package__": "research.three_season"}
        exec(compile(src, "rules.py", "exec"), g)
    finally:
        features.build = orig
    return g


# ledger / study id -> rules.py id
RULES = {"SC1": "SC1", "L9": "L9", "S03": "S03", "SP1": "SP1", "SP6": "SP6", "SY-c40": "SY-c40", "SY-L45+": "SY-L45+",
         "SY-YPC": "SY-YPC", "SY-R25": "SY-R25", "SY-NL": "SY-NL", "FH-R30": "FH-R30", "FH-NL": "FH-NL", "BL-200": "BL-200",
         "NL-U20": "NL-U20", "QBCH": "QBCH", "SP2": "SP2", "L10": "L10", "Catch ↑": "Catch Up", "CU-aDOT": "CU-aDOT",
         "CU-WOPR": "CU-WOPR", "RP1": "RP1", "TR-UP3": "TR-UP3", "TR-UP3-R": "TR-UP3-R", "NQB-2": "NQB-2", "NQB-1": "NQB-1",
         "WX-W": None, "L1": "L1", "L2": "L2", "L3": "L3", "L5": "L5", "L8": "L8", "WX1": "WX1",
         # need rushing or passing lines (tested since 2027-01-01)
         "QB-R4": "QBRu-25", "QB-R1": "QB-R1", "QB-R2": "QB-R2", "CM1-TE": "CM1-TE", "CM1-20": "CM1-20", "SC2": "SC2", "GR1": "GR1",
         "GR1-D": "GR1-D", "SP3": "SP3", "SP5": "SP5", "L4": "L4", "L6": "L6", "L7": "L7"}


def masks(g):
    F = g["F"]
    R = {r[0]: r for r in g["R"]}
    out = {}
    for name, rid in RULES.items():
        if rid is None:   # WX-W, as defined in research/history_2024/blind_rec.py
            m = F["outdoor"] & (F["wind"] >= 18) & np.isin(F["pos"], ("WR", "TE")) & np.isin(F["mid"], ("rec", "rec_yds"))
            out[name] = (np.asarray(m), "U")
        else:
            out[name] = (R[rid][3] & np.isin(F["mid"], ALLMK), R[rid][2])
    return out


def bets(g, mask, side):
    u = g["UNITS"][side][mask]
    res, F = g["RES"][mask], g["F"]
    win = {"U": "under", "O": "over"}[side]
    return [(int(s), int(w), str(m), float(x), "w" if r == win else "p" if r == "push" else "l")
            for s, w, m, x, r in zip(g["S"][mask], g["WK"][mask], g["MID"][mask], u, res)]


def stat(rows):
    n = len(rows)
    if not n:
        return None
    w, p = sum(r[4] == "w" for r in rows), sum(r[4] == "p" for r in rows)
    keys = np.array([r[0] * 100 + r[1] for r in rows])
    u = np.array([r[3] for r in rows])
    ks = np.unique(keys)
    cu = np.array([u[keys == k].sum() for k in ks])
    cn = np.array([(keys == k).sum() for k in ks], float)
    W = np.random.default_rng(20261214).multinomial(len(ks), [1 / len(ks)] * len(ks), size=20000).astype(float)
    b = (W @ cu) / np.maximum(W @ cn, 1)
    return {"w": w, "l": n - w - p, "p": p, "units": round(float(u.sum()), 2), "roi": round(100 * float(u.sum()) / n, 1),
            "lo": round(100 * float(np.percentile(b, 2.5)), 1), "hi": round(100 * float(np.percentile(b, 97.5)), 1),
            "pv": round(float((b <= 0).mean()), 4), "weeks": len(ks)}


def verdict(x):
    if not x or x["w"] + x["l"] < 30:
        return "Too few bets"
    if x["roi"] > 0 and x["pv"] < 0.05:
        return "Held up"
    if x["roi"] > 2:
        return "Positive, not proven"
    if x["hi"] < 0:
        return "Failed"
    if x["roi"] >= -2:
        return "About break even"
    return "Lost money"


# ---------------------------------------------------------------- player signals (PS rows in site/research.js)
PACIFIC = {"SEA", "SF", "LA", "LAR", "LAC", "LV"}
TURF = {"ATL", "CAR", "CIN", "DAL", "DET", "HOU", "IND", "LA", "LAR", "LAC", "MIN", "NE", "NO", "NYG", "NYJ", "SEA", "TEN", "BUF"}


def player_signals():
    src = (ROOT / "site/research.js").read_text()
    block = src.split("const PS = [")[1].split("\n  ];")[0]
    rows = [json.loads(x.rstrip(",")) for x in (ln.strip() for ln in block.splitlines()) if x.startswith("[")]
    return [r for r in rows if r[4] in ALLMK]


def conditions(g, team, ha):
    h, m = map(int, g["gametime"].split(":"))
    t = h + m / 60
    kw = "prime" if t >= 19 else "intl_am" if t < 11 else ("early" if t < 15 else "late") if g["weekday"] == "Sunday" else "day_other"
    home = ha == "home"
    sp = float(g["spread_line"]) if g["spread_line"] else None
    ts = None if sp is None else (-sp if home else sp)
    rest = g["home_rest"] if home else g["away_rest"]
    rest = float(rest) if rest else None
    outdoor = g["roof"] == "outdoors"
    temp = float(g["temp"]) if g.get("temp") else None
    wind = float(g["wind"]) if g.get("wind") else None
    turf = g["location"] != "Neutral" and g["home_team"] in TURF
    return {"home": home, "turf": turf, "dome": g["roof"] in ("dome", "closed"), "early": kw == "early", "late": kw == "late",
            "prime": kw == "prime", "thursday": g["weekday"] == "Thursday" and kw == "prime", "monday": g["weekday"] == "Monday",
            "division": g["div_game"] == "1", "favorite": None if ts is None else ts < 0, "big_dog": None if ts is None else ts >= 6.5,
            "short_rest": None if rest is None else rest <= 5, "off_bye": None if rest is None else rest >= 13,
            "high_total": float(g["total_line"]) >= 47 if g["total_line"] else None,
            "cold": False if not outdoor else None if temp is None else temp <= 40,
            "windy": False if not outdoor else None if wind is None else wind >= 15,
            "west_early_away": (not home) and team in PACIFIC and kw == "early"}


def wind_2026(cut=12):
    """WX-W 2026 bets as published: the app's stored wind reading (data.json), not the nflverse game file (blank for 2026)."""
    D = json.load(open(ROOT / "site/data/data.json"))
    pos = {p["id"]: p["pos"] for p in D["players"]}
    out = []
    for pid, rows in D["rows"].items():
        for r in rows:
            if pos.get(pid) not in ("WR", "TE") or not r.get("final") or r["wk"] > cut or r.get("played") is not True:
                continue
            w = D["games"][r["gid"]].get("wx") or {}
            v = next((w[k] for k in ("pre_wind_mph", "fc_wind_mph", "obs_wind_mph") if w.get(k) not in (None, "")), None)
            if w.get("roof") != "open" or v is None or float(v) < 18:
                continue
            for mk in MK:
                m = (r.get("m") or {}).get(mk)
                if not m or m.get("lstat") != "ok" or m.get("line") is None or m.get("act") is None:
                    continue
                a, ln, pr = m["act"], m["line"], m["up"]
                res = "p" if a == ln else "w" if a < ln else "l"
                u = 0.0 if res == "p" else (pr / 100 if pr > 0 else 100 / -pr) if res == "w" else -1.0
                out.append((2026, r["wk"], mk, float(u), res))
    return out


def main():
    g23 = load("/tmp/ts23.pkl", "1")          # 2023: Low YPC career = 2022 (seed) + 2023 games before the bet
    g46 = load("/tmp/three_season.pkl", "0")  # 2024-26: unchanged, as published
    m23, m46 = masks(g23), masks(g46)
    out = {"run_date": "2027-01-01", "rules": {}, "base": {}, "players": {}}
    F, W = g23["F"], g23["WK"]
    reg = W <= 18
    for name in RULES:
        mask, side = m23[name]
        r = {"side": side}
        all23 = bets(g23, mask & reg, side)
        r["reg"] = stat(all23)
        r["verdict"] = verdict(r["reg"])
        r["post"] = stat(bets(g23, mask & ~reg, side))
        r["mkt"] = {k: stat([b for b in all23 if b[2] == k]) for k in ALLMK}
        mask46, _ = m46[name]
        cut = 8 if name.startswith("CU-") else 12 if name == "WX-W" else 11
        keep = (g46["S"] < 2026) | (g46["WK"] <= cut)
        if name == "WX-W":   # the site's published wind window leaves out the 2024 receptions added 2026-12-13
            keep = keep & ~((g46["S"] == 2024) & (g46["F"]["mid"] == "rec"))
        old = bets(g46, mask46 & keep, side)
        if name == "WX-W":
            old = [b for b in old if b[0] < 2026] + wind_2026(cut)
        r["cut"] = cut
        r["old"], r["new"] = stat(old), stat(old + all23)
        r["old_mkt"] = {k: stat([b for b in old if b[2] == k]) for k in ALLMK}
        r["new_mkt"] = {k: stat([b for b in old + all23 if b[2] == k]) for k in ALLMK}
        r["old_yr"] = {y: stat([b for b in old if b[0] == y]) for y in (2024, 2025, 2026)}
        out["rules"][name] = r
    wr = np.isin(F["pos"], ("WR", "TE"))
    for k in MK:
        for side in "UO":
            out["base"][f"{k}-{side}"] = stat(bets(g23, wr & (g23["MID"] == k) & reg, side))
    for k in ("rush_yds", "pass_yds"):   # every player quoted in the market
        for side in "UO":
            out["base"][f"{k}-{side}"] = stat(bets(g23, (g23["MID"] == k) & reg, side))

    games = {r["game_id"]: r for r in csv.DictReader(open("/tmp/nfl_cache/games.csv")) if r["season"] == "2023"}
    props = [r for r in csv.DictReader(open(ROOT / "data/history_graded/props_2023.csv"))
             if r["game_type"] == "REG" and r["result"] in ("over", "under", "push") and r["market"] in ALLMK]
    pooled = []
    for sid, pid, name, pos, mkt, cond, side, *_ in player_signals():
        rows = []
        for r in props:
            if r["pid"] != pid or r["market"] != mkt:
                continue
            if conditions(games[r["gid"]], r["team"], r["ha"])[cond] is not True:
                continue
            price = float(r["under_price" if side == "u" else "over_price"])
            res = "p" if r["result"] == "push" else "w" if r["result"][0] == side else "l"
            unit = 0.0 if res == "p" else (price / 100 if price > 0 else 100 / -price) if res == "w" else -1.0
            rows.append((2023, int(r["week"]), mkt, unit, res))
        out["players"][sid] = {"name": name, "market": mkt, "cond": cond, "side": side, "s": stat(rows)}
        pooled += rows
    out["players_pooled"] = stat(pooled)
    (ROOT / "research/history_2023/results.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")

    fmt = lambda x: "none" if not x else f"{x['w']}-{x['l']} {x['roi']:+.1f}% [{x['lo']},{x['hi']}]"
    for k, v in out["rules"].items():
        print(f"{k:9}{v['side']} | 23 {fmt(v['reg'])} {v['verdict']} | yds {fmt(v['mkt']['rec_yds'])} | rec {fmt(v['mkt']['rec'])} | post {fmt(v['post'])}")
        print(f"{'':10} | old {fmt(v['old'])} -> {fmt(v['new'])} | yr {[x['roi'] if x else None for x in v['old_yr'].values()]}")
    print("base", {k: fmt(v) for k, v in out["base"].items()})
    ps = [v["s"] for v in out["players"].values() if v["s"]]
    print("players", len(out["players"]), "with 2023 bets", len(ps), "winning", sum(x["units"] > 0 for x in ps), "losing", sum(x["units"] < 0 for x in ps))
    print("pooled", fmt(out["players_pooled"]))


if __name__ == "__main__":
    main()
