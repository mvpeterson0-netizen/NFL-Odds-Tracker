"""2024 receptions blind back test (Michael 2026-12-13): every signal that bets receptions, scored on the 2024 receptions
lines pulled 2026-12-13, which did not exist when any of them was chosen.

    python -m research.three_season.refresh --seed 0 --latest --out <dir>   # builds /tmp/three_season.pkl
    python -m research.history_2024.blind_rec [--study]                     # writes site/data/blind_2024_rec.json

Rules are the ones in research/three_season/rules.py (not re-implemented). 1 unit at the saved price, regular season,
95% interval and p by resampling whole weeks (20,000). --study also prints the three-season figures used in site/research.js."""
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
src = (ROOT / "research/three_season/rules.py").read_text().split("# ================================================================= statistics")[0]
g = {"__name__": "research.three_season.rules_defs", "__package__": "research.three_season"}
exec(compile(src, "rules.py", "exec"), g)
R = {r[0]: r for r in g["R"]}
F, S, WK, MID, UN, RES = (g[k] for k in ("F", "S", "WK", "MID", "UNITS", "RES"))
rng = np.random.default_rng(20261213)


def st(mask, side="U"):
    u, n = UN[side][mask], int(mask.sum())
    if not n:
        return None
    win = {"U": "under", "O": "over"}[side]
    w, p = int((RES[mask] == win).sum()), int((RES[mask] == "push").sum())
    keys = S[mask] * 100 + WK[mask]
    ks = np.unique(keys)
    cu = np.array([u[keys == k].sum() for k in ks])
    cn = np.array([(keys == k).sum() for k in ks], float)
    W = rng.multinomial(len(ks), [1 / len(ks)] * len(ks), size=20000).astype(float)
    b = (W @ cu) / np.maximum(W @ cn, 1)
    return {"w": w, "l": n - w - p, "units": round(float(u.sum()), 2), "roi": round(100 * float(u.sum()) / n, 1),
            "lo": round(100 * float(np.percentile(b, 2.5)), 1), "hi": round(100 * float(np.percentile(b, 97.5)), 1),
            "p": round(float((b <= 0).mean()), 4)}


wr = np.isin(F["pos"], ("WR", "TE"))
wx = F["outdoor"] & (F["wind"] >= 18) & wr & np.isin(MID, ("rec", "rec_yds"))
# ledger id -> (app signal id, mask, what was already seen when it was chosen)
FULL = "full"   # picked with no 2024 data of any kind on this market
PART = "part"   # the signal was studied on 2024 receiving yards (same games), never on 2024 receptions
SIGS = {"Catch ↑": ("rrwt", R["Catch Up"][3], FULL), "CU-aDOT": ("cuadot", R["CU-aDOT"][3], FULL), "CU-WOPR": ("cuwopr", R["CU-WOPR"][3], FULL),
        "RP1": ("rp1", R["RP1"][3], FULL), "SP2": ("sp2", R["SP2"][3], PART), "L10": ("l10", R["L10"][3], FULL),
        "TR-UP3": ("tr3", R["TR-UP3"][3], PART), "TR-UP3-R": ("tr3r", R["TR-UP3-R"][3], PART), "NQB-2": ("nqb2", R["NQB-2"][3], PART),
        "NQB-1": ("nqb1", R["NQB-1"][3], PART), "WX-W": ("wx18", wx, PART)}


def verdict(x):
    if x["w"] + x["l"] < 30:
        return "Too few bets"
    if x["roi"] > 0 and x["p"] < 0.05:
        return "Held up"
    if x["roi"] > 2:
        return "Positive, not proven"
    if x["hi"] < 0:
        return "Failed"
    if x["roi"] >= -2:
        return "About break even"
    return "Lost money"


out = {"run_date": "2026-12-13", "season": 2024, "market": "receptions", "rules": {}}
for rid, (app, mask, clean) in SIGS.items():
    x = st(mask & (S == 2024) & (MID == "rec"))
    out["rules"][rid] = {"app": app, "clean": clean, **x, "verdict": verdict(x)}
base = wr & (MID == "rec") & (S == 2024)
out["base"] = {"label": "Every 2024 WR/TE receptions Under", **st(base)}
(ROOT / "site/data/blind_2024_rec.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
for k, v in out["rules"].items():
    print(f"{k:10} {v['w']}-{v['l']} {v['roi']:+.1f}% [{v['lo']},{v['hi']}] p {v['p']}  {v['verdict']}")
if "--study" in sys.argv:
    STUDY = {}
    for rid, (app, mask, clean) in SIGS.items():
        cut = 8 if rid.startswith("CU-") else 11
        win = mask & ((S < 2026) | (WK <= cut))
        STUDY[app] = {"all": st(win), "yr": [st(win & (S == y))["roi"] if (win & (S == y)).any() else None for y in (2024, 2025, 2026)]}
    Path("/tmp/study_new.json").write_text(json.dumps(STUDY))
