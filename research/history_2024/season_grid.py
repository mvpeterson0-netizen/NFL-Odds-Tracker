"""Season-by-market grid for the Signal check pop-up (Michael 2026-12-13, "Option B"): for each signal that bets receptions
and/or receiving yards, the Under ROI in 2024, 2025 and 2026 before the freeze, split by market.

    python -m research.three_season.refresh --seed 0 --out <dir>      # or build /tmp/three_season.pkl as blind_rec.py says
    SEED2223=0 python -m research.history_2024.season_grid            # writes site/data/season_grid.json

Same rule definitions as blind_rec.py (research/three_season/rules.py, not re-implemented); same 1 unit at the saved price,
regular season, pushes pay 0. No intervals: this is a display grid, the tests live elsewhere. The 2026 cut is the week before
each signal's forward window starts, or before its first partly-forward week (fwdFrom and partial in site/data/ledger.json). The forward column is not here: the page computes it
live from the ledger bets.

Seen flag: false where the signal was not found on that season (research/three_season/found.py), and always for 2024
receptions, which were pulled after every signal was chosen."""
import json
from pathlib import Path

import numpy as np

from research.three_season import found

ROOT = Path(__file__).resolve().parents[2]
src = (ROOT / "research/three_season/rules.py").read_text().split("# ================================================================= statistics")[0]
g = {"__name__": "research.three_season.rules_defs", "__package__": "research.three_season"}
exec(compile(src, "rules.py", "exec"), g)
R = {r[0]: r for r in g["R"]}
F, S, WK, MID, UN = (g[k] for k in ("F", "S", "WK", "MID", "UNITS"))
RES = g["RES"]

wr = np.isin(F["pos"], ("WR", "TE"))
wx = F["outdoor"] & (F["wind"] >= 18) & wr & np.isin(MID, ("rec", "rec_yds"))
# ledger id -> mask (same as blind_rec.py SIGS; L10 is not on the Signal check screen so it is left out)
MASK = {"Catch ↑": R["Catch Up"][3], "CU-aDOT": R["CU-aDOT"][3], "CU-WOPR": R["CU-WOPR"][3], "RP1": R["RP1"][3], "SP2": R["SP2"][3],
        "TR-UP3": R["TR-UP3"][3], "TR-UP3-R": R["TR-UP3-R"][3], "NQB-2": R["NQB-2"][3], "NQB-1": R["NQB-1"][3], "WX-W": wx}

ledger = {r["id"]: r for r in json.load(open(ROOT / "site/data/ledger.json"))["rules"]}


def cell(mask):
    n = int(mask.sum())
    if not n:
        return None
    u = float(UN["U"][mask].sum())
    w = int((RES[mask] == "under").sum())
    p = int((RES[mask] == "push").sum())
    return {"w": w, "l": n - w - p, "u": round(u, 2), "roi": round(100 * u / n, 1)}


out = {"run_date": "2026-12-13", "note": "Under ROI by season and market, research code (research/three_season/rules.py). 2026 = weeks 1 to cut.", "rules": {}}
for rid, m in MASK.items():
    lr = ledger[rid]
    cut = min([int(lr["fwdFrom"])] + [int(w) for w in lr["partial"]]) - 1   # stop before any partly-forward week, so no overlap with Forward
    r = {"cut": cut, "y": {}}
    for yr in (2024, 2025, 2026):
        ym = m & (S == yr) & ((WK <= cut) if yr == 2026 else True)
        for mk in ("rec_yds", "rec"):
            c = cell(ym & (MID == mk))
            if c:
                f = found.FOUND.get(rid, found.ALL3)          # WX-W: thresholds set on all three seasons
                if yr not in f or (yr == 2024 and mk == "rec"):
                    c["seen"] = False
                r["y"].setdefault(str(yr), {})[mk] = c
    out["rules"][rid] = r
(ROOT / "site/data/season_grid.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
for rid, r in out["rules"].items():
    print(rid, "cut", r["cut"])
    for yr, d in r["y"].items():
        print("  ", yr, {k: f'{v["w"]}-{v["l"]} {v["roi"]:+.1f}%' for k, v in d.items()})
