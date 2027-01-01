"""Every signal, run twice on the same code: without and with the 2027-01-01 lines. Plan: PREREG.md.

    python -m research.history_unseen.grade          # graded tables in out/
    python -m research.history_unseen.evaluate       # needs the nflverse files in /tmp/nfl_cache (see three_season/refresh.py)
"""
import csv, json, os, subprocess, sys
from pathlib import Path

import numpy as np

from research.history_2023.score import ROOT, conditions, load, verdict
from research.three_season import found

OUT = Path(__file__).resolve().parent / "out"
AUDIT, LEAD = {2025: 18, 2026: 9}, {2026: 7}
FOUND = {**found.FOUND, "SP4": AUDIT, "L1": LEAD, "L2": LEAD, "L4": LEAD, "L6": LEAD, "L7": LEAD, "L10": LEAD, "QB-R4 40+": AUDIT, "QB-R4": AUDIT, "Catch ↑": found.FOUND["Catch Up"]}
# shown name -> rules.py id
RULES = {"QB-R4": "QBRu-25", "QB-R4 40+": "QB-R4-40+-U", "QB-R1": "QB-R1", "QB-R2": "QB-R2", "CM1-TE": "CM1-TE", "CM1-20": "CM1-20",
         "SC1": "SC1", "SC2": "SC2", "QBCH": "QBCH", "GR1": "GR1", "GR1-D": "GR1-D", "SP1": "SP1", "SP2": "SP2", "SP3": "SP3",
         "SP4": "SP4", "SP5": "SP5", "SP6": "SP6", "L9": "L9", "L10": "L10", "S03": "S03", "SY-YPC": "SY-YPC", "SY-R25": "SY-R25",
         "SY-NL": "SY-NL", "SY-c40": "SY-c40", "SY-L45+": "SY-L45+", "FH-R30": "FH-R30", "FH-NL": "FH-NL", "BL-200": "BL-200",
         "NL-U20": "NL-U20", "TR-UP3": "TR-UP3", "TR-UP3-R": "TR-UP3-R", "Catch ↑": "Catch Up", "CU-aDOT": "CU-aDOT",
         "CU-WOPR": "CU-WOPR", "RP1": "RP1", "NQB-2": "NQB-2", "NQB-1": "NQB-1", "YAC-LD": "YAC-LD",
         "L1": "L1", "L2": "L2", "L4": "L4", "L6": "L6", "L7": "L7"}


def pickle_for(tag, seasons, props):
    """data.py with the graded tables swapped."""
    code = ("import sys,runpy; sys.argv=['data','/tmp/nfl_cache']; from pathlib import Path; import research.three_season.data as d; "
            f"d.PROPS={{{', '.join(f'{y}: Path({str(p)!r})' for y, p in props.items())}}}; d.main()")
    env = dict(os.environ, TS_SEASONS=seasons, TS_OUT=f"/tmp/u_{tag}.pkl", SEED_DIR="/tmp/nflverse_2223", SEED2223="0")
    if seasons == "2023":
        env["TS_PROPS"] = str(props[2023])
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
    return f"/tmp/u_{tag}.pkl"


def collect():
    old_t, new_t = ROOT / "data/history_graded", OUT
    runs = {"old23": load(pickle_for("old23", "2023", {2023: old_t / "props_2023.csv"}), "1"),
            "new23": load(pickle_for("new23", "2023", {2023: new_t / "props_2023.csv"}), "1"),
            "old46": load(pickle_for("old46", "2024,2025,2026", {2024: old_t / "props_2024.csv", 2025: old_t / "props_2025.csv"}), "0"),
            "new46": load(pickle_for("new46", "2024,2025,2026", {2024: new_t / "props_2024.csv", 2025: old_t / "props_2025.csv"}), "0")}
    cuts = found.cuts()
    data = {}
    for tag, g in runs.items():
        F = g["F"]
        rows = {}
        masks = {r[0]: (r[3], r[2]) for r in g["R"]}
        for name, rid in RULES.items():
            mask, side = masks[rid]
            cut = cuts.get("QBRu-25" if name.startswith("QB-R4") else rid, cuts.get(name, 11))
            keep = mask & (F["wk"] <= 18) & ~((g["S"] == 2026) & (g["WK"] > cut))
            rows[name] = {(int(F["season"][i]), int(F["wk"][i]), str(F["pid"][i]), str(F["mid"][i])):
                          (float(g["UNITS"][side][i]), str(F["res"][i]), side) for i in np.flatnonzero(keep)}
        base = {}
        for side in "UO":
            for s in np.unique(g["S"]):
                for m in np.unique(F["mid"]):
                    k = (g["S"] == s) & (F["mid"] == m) & (F["wk"] <= 18)
                    if k.any():
                        base[(side, int(s), str(m))] = float(g["UNITS"][side][k].mean())
        data[tag] = (rows, base)
    merged = {}
    for when in ("old", "new"):
        a, b = data[when + "23"], data[when + "46"]
        merged[when] = ({n: {**a[0][n], **b[0][n]} for n in RULES}, {**a[1], **b[1]})
    return merged


def stat(bets, base=None):
    """bets: {(season, week, pid, market): (units, result, side)}"""
    n = len(bets)
    if not n:
        return None
    u = np.array([v[0] for v in bets.values()])
    w = sum(v[1] == {"U": "under", "O": "over"}[v[2]] for v in bets.values())
    p = sum(v[1] == "push" for v in bets.values())
    keys = np.array([k[0] * 100 + k[1] for k in bets])
    ks = np.unique(keys)
    cu = np.array([u[keys == k].sum() for k in ks])
    cn = np.array([(keys == k).sum() for k in ks], float)
    W = np.random.default_rng(20270101).multinomial(len(ks), [1 / len(ks)] * len(ks), size=20000).astype(float)
    b = (W @ cu) / np.maximum(W @ cn, 1)
    out = {"n": n, "w": int(w), "l": int(n - w - p), "p": int(p), "units": round(float(u.sum()), 2),
           "roi": round(100 * float(u.sum()) / n, 1), "lo": round(100 * float(np.percentile(b, 2.5)), 1),
           "hi": round(100 * float(np.percentile(b, 97.5)), 1), "pv": round(float((b <= 0).mean()), 4)}
    if base:
        out["base"] = round(100 * float(np.mean([base[(v[2], k[0], k[3])] for k, v in bets.items()])), 1)
    return out


def main():
    m = collect()
    (old, _), (new, base) = m["old"], m["new"]
    res = {"rules": {}}
    for name in RULES:
        o, x = old[name], new[name]
        added = {k: v for k, v in x.items() if k not in o}
        removed = {k: v for k, v in o.items() if k not in x}
        unseen = {k: v for k, v in added.items() if not (k[0] in FOUND[name] and k[1] <= FOUND[name][k[0]])}
        res["rules"][name] = {
            "added": len(added), "removed": len(removed), "added_unseen": stat(unseen, base),
            "verdict": verdict(stat(unseen)) if unseen else "",
            "by": {f"{y} {mk}": stat({k: v for k, v in added.items() if k[0] == y and k[3] == mk}, base)
                   for y in (2023, 2024, 2025, 2026) for mk in ("rush_yds", "pass_yds", "rec", "rec_yds")
                   if any(k[0] == y and k[3] == mk for k in added)},
            "before": stat(o), "after": stat(x, base),
            "before_yr": {y: stat({k: v for k, v in o.items() if k[0] == y}) for y in (2023, 2024, 2025, 2026)},
            "after_yr": {y: stat({k: v for k, v in x.items() if k[0] == y}) for y in (2023, 2024, 2025, 2026)}}
    # Benjamini-Hochberg q across the signals with 30+ new unseen bets
    ps = sorted((v["added_unseen"] for v in res["rules"].values() if v["added_unseen"] and v["added_unseen"]["n"] >= 30), key=lambda x: x["pv"])
    q = 1.0
    for i in range(len(ps) - 1, -1, -1):
        q = min(q, ps[i]["pv"] * len(ps) / (i + 1))
        ps[i]["q"] = round(q, 3)
    # rushing player signals (PS rows), on 2023
    src = (ROOT / "site/research.js").read_text().split("const PS = [")[1].split("\n  ];")[0]
    ps = [json.loads(x.rstrip(",")) for x in (ln.strip() for ln in src.splitlines()) if x.startswith("[")]
    games = {r["game_id"]: r for r in csv.DictReader(open("/tmp/nfl_cache/games.csv")) if r["season"] == "2023"}
    props = [r for r in csv.DictReader(open(OUT / "props_2023.csv"))
             if r["game_type"] == "REG" and r["result"] in ("over", "under", "push") and r["market"] in ("rush_yds", "pass_yds")]
    pooled, players = {}, []
    for sid, pid, name, pos, mkt, cond, side, *_ in ps:
        if mkt not in ("rush_yds", "pass_yds"):
            continue
        bets = {}
        for r in props:
            if r["pid"] != pid or r["market"] != mkt or conditions(games[r["gid"]], r["team"], r["ha"])[cond] is not True:
                continue
            price = float(r["under_price" if side == "u" else "over_price"])
            result = r["result"]
            unit = 0.0 if result == "push" else (price / 100 if price > 0 else 100 / -price) if result[0] == side else -1.0
            bets[(2023, int(r["week"]), pid, mkt)] = (unit, result, side.upper())
        players.append({"id": sid, "name": name, "cond": cond, "side": side, "s": stat(bets)})
        pooled.update({(k[0], k[1], sid, k[3]): v for k, v in bets.items()})
    res["players"], res["players_pooled"] = players, stat(pooled, base)
    res["base"] = {f"{s} {y} {mk}": round(100 * v, 1) for (s, y, mk), v in base.items()}
    (OUT / "results.json").write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n")

    f = lambda x: "-" if not x else f"{x['w']}-{x['l']} {x['roi']:+.1f}% [{x['lo']},{x['hi']}]" + (f" base {x['base']:+.1f}" if "base" in x else "")
    print("CHANGED")
    for k, v in res["rules"].items():
        if v["added"] or v["removed"]:
            print(f"{k:10} +{v['added']} -{v['removed']} | unseen {f(v['added_unseen'])} {v['verdict']} p={v['added_unseen'] and v['added_unseen']['pv']}")
            print(f"{'':11}before {f(v['before'])} -> after {f(v['after'])}")
            print(f"{'':11}" + " ; ".join(f"{a}: {f(b)}" for a, b in v["by"].items()))
    print("UNCHANGED", [k for k, v in res["rules"].items() if not (v["added"] or v["removed"])])
    ss = [p["s"] for p in players if p["s"]]
    print("players", len(players), "with 2023 bets", len(ss), "winning", sum(x["units"] > 0 for x in ss), "pooled", f(res["players_pooled"]))
    print({k: v for k, v in res["base"].items() if k.startswith("U") and ("rush" in k or "pass" in k)})


if __name__ == "__main__":
    main()
