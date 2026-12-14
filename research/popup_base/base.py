"""Whole-market baseline for the signal pop-up graph (2026-12-14, NFL side, display only).

For each signal: every line in the market(s) it bets, at the positions it bets, on its side, in the same seasons and weeks
as the figures on its graph, with no signal condition. Weighted to the signal's own mix (2026-12-14, the same rule as
Signal check's Baseline test): each season x position x market cell counts as often as the signal bet it. 1 unit at the saved
price, pushes 0, void left out. The two weather graphs (wx18, wxr3) stay unweighted: the research tables do not hold every bet on those graphs.

    python -m research.popup_base.base /tmp/three_season.pkl /tmp/ts23.pkl

Prints the `const MKT` line for site/research.js. The pickles come from research/three_season/data.py (ts23: see
research/history_2023/score.py)."""
import json, sys
import numpy as np
from research.history_2023.score import load

# the same bet table the signals themselves were scored from (research/three_season/rules.py)
G = [load(sys.argv[1], "0"), load(sys.argv[2], "1")]
cat = lambda f: np.concatenate([f(g) for g in G])
YR, WK, MID, RES = (cat(lambda g, k=k: g[k]) for k in ("S", "WK", "MID", "RES"))
POS = cat(lambda g: g["F"]["pos"])
U = {side: cat(lambda g, c=c: g["UNITS"][c]) for side, c in (("under", "U"), ("over", "O"))}

ALL, WT, SKILL = ("QB",), ("WR", "TE"), ("WR", "TE", "RB")
YDS, REC, RUSH, PASS, BOTH = ("rec_yds",), ("rec",), ("rush_yds",), ("pass_yds",), ("rec_yds", "rec")
Y4, Y3, Y2 = (2023, 2024, 2025, 2026), (2024, 2025, 2026), (2025, 2026)
# id: (markets, positions, side, seasons, last 2026 week)
S = {}
def add(ids, mk, pos, side, yrs, cut):
    for i in ids.split():
        S[i] = (mk, pos, side, yrs, cut)

add("qbru qbr1 qbr2 qbr4", RUSH, ALL, "under", Y3, 11)
add("sy25 synl syc40 syl45 syypc fhr30 fhnl bl200 nlu20 sp6 sp1", YDS, SKILL, "under", Y4, 11)
add("l9 s03", YDS, ("WR",), "under", Y4, 11)
add("sc1 qbch", YDS, WT, "under", Y4, 11)
add("sc2", RUSH, ("RB",), "under", Y3, 11)
add("sp5", RUSH, ("QB", "RB"), "under", Y3, 11)
add("gr1 gr1d", RUSH, ("QB", "RB"), "under", Y3, 11)
add("sp2", REC, SKILL, "under", Y4, 11)
add("tr3 tr3r", BOTH, SKILL, "under", Y4, 11)
add("rp1 rrwt", REC, WT, "under", Y4, 11)
add("cuadot cuwopr", REC, WT, "under", Y4, 8)
add("nqb2 nqb1", BOTH, WT, "under", Y4, 11)
add("wx18", BOTH, WT, "under", Y4, 12)
add("wxr3", BOTH, WT, "under", (2026,), 12)
add("wx1", YDS, SKILL, "under", (2024, 2025), 0)
add("cm1te", YDS, ("TE",), "under", Y2, 9)
add("cm120", YDS, SKILL, "under", Y2, 9)
add("sp3", PASS, ALL, "over", Y2, 9)
add("sp4", PASS, ALL, "under", Y2, 9)


# pop-up id -> research rule id (research/three_season/rules.py)
RULE = dict(zip("qbru qbr1 qbr2 qbr4 sy25 synl syc40 syl45 syypc fhr30 fhnl bl200 nlu20 sp6 sp1 l9 s03 sc1 qbch sc2 sp5 gr1 gr1d sp2 "
                "tr3 tr3r rp1 rrwt cuadot cuwopr nqb2 nqb1 wx1 cm1te cm120 sp3 sp4".split(),
                ["QBRu-25", "QB-R1", "QB-R2", "QBRu-25", "SY-R25", "SY-NL", "SY-c40", "SY-L45+", "SY-YPC", "FH-R30", "FH-NL", "BL-200",
                 "NL-U20", "SP6", "SP1", "L9", "S03", "SC1", "QBCH", "SC2", "SP5", "GR1", "GR1-D", "SP2", "TR-UP3", "TR-UP3-R", "RP1",
                 "Catch Up", "CU-aDOT", "CU-WOPR", "NQB-2", "NQB-1", "WX1", "CM1-TE", "CM1-20", "SP3", "SP4"]))


def rule_mask(g, rid):
    return {r[0]: r for r in g["R"]}[rid][3]


def roi(mask, side):
    n = int(mask.sum())
    return (round(100 * float(U[side][mask].sum()) / n, 1), n) if n else (None, 0)


def weighted(pool, sig, side):
    """Market ROI (%) with every season x position x market cell weighted by the signal's bet count in it."""
    bets = sig & pool
    cells, counts = np.unique(np.stack([YR[bets].astype(str), POS[bets], MID[bets]]), axis=1, return_counts=True)
    total = 0.0
    for (y, p, m), k in zip(cells.T, counts):
        cell = pool & (YR == int(y)) & (POS == p) & (MID == m)
        total += k * float(U[side][cell].mean())
    return (round(100 * total / int(bets.sum()), 1), int(bets.sum())) if bets.any() else (None, 0)


out = {}
for i, (mk, pos, side, yrs, cut) in S.items():
    pool = np.isin(MID, mk) & np.isin(POS, pos) & np.isin(YR, yrs) & (WK <= np.where(YR == 2026, cut, 18))
    if i == "wx18":   # the wx18 figures leave out 2024 receptions
        pool &= ~((YR == 2024) & (MID == "rec"))
    if i in RULE:
        sig = np.concatenate([rule_mask(g, RULE[i]) for g in G])
        f = lambda m: weighted(m, sig, side)
    else:
        f = lambda m: roi(m, side)
    per = [f(pool & (YR == y)) for y in yrs]
    per = [(v, n) if n else roi(pool & (YR == y), side) for (v, n), y in zip(per, yrs)]   # no bets that season: whole pool
    assert all(n for _, n in per), (i, per)
    t, n = f(pool)
    names = {"rec_yds": "rec yds", "rec": "receptions", "rush_yds": "rush yds", "pass_yds": "pass yds"}
    label = f"{'/'.join(pos)} {' + '.join(names[m] for m in mk)} {side.title()}s"
    label = ("same mix as this signal of " + label) if i in RULE else ("every " + label)
    out[i] = {"yr": [v for v, _ in per], "t": t, "m": label}
    print(f"{i:8} {side:5} {'+'.join(mk):14} {'/'.join(pos):9} " + " ".join(f"{y}:{v:+}({m})" for y, (v, m) in zip(yrs, per)) + f"  all:{t:+}({n})", file=sys.stderr)
print("  const MKT = " + json.dumps(out, separators=(",", ":")) + ";")
