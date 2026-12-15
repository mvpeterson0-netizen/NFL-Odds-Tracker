"""Signal mining chat 3: scorecard, tiers and near-duplicate groups for results/candidates.csv.

    python -m research.signal_mining.review      # needs table.pkl and matrix.pkl in /tmp/signal_mining

Definitions fixed here before the scorecard was looked at:
  Tier A: beat the 95% line of the shuffled search (chat 2). Tier B: main list, not A, ROI above 0 in every season with 15+
  bets, and every testable nearby cut-off (30+ bets) keeps ROI above 0 and at least half the excess ROI. A rule with no
  numeric cut-off has nothing to vary and passes that part. Thin: under 60 bets, 30 games or 2 seasons. Other: the rest.
  Group: same side, and the shared bets are 50%+ of BOTH rules (compared with the group's best-ranked rule).
"""
from __future__ import annotations

import csv, json, pickle
from pathlib import Path
import numpy as np

from research.signal_mining.build import OUT
from research.signal_mining.run import Data, slice_rows
from research.signal_mining.timing import SLICES, HERE
from research.signal_mining.factors import LINE, BIG

d = pickle.load(open(OUT / "table.pkl", "rb"))
m = pickle.load(open(OUT / "matrix.pkl", "rb"))
D = Data()
g, ctx, meta = D.g, m["ctx"], m["meta"]
N = len(g)
FID = {x[0]: i for i, x in enumerate(meta)}

# ---- extra values needed to move window-type cut-offs ----
logs = d["logs"]
for p, c in zip(g, ctx):
    h = [e for e in logs.get(p["pid"], []) if (e["season"], e["wk"]) < (p["season"], p["wk"])]
    for k in (4, 5, 6):
        if len(h) >= k:
            c[f"zero{k}w"] = any(e["rec"] == 0 for e in h[-k:])
            c[f"notd{k}w"] = not any(e["td"] > 0 for e in h[-k:])
    for k in (2, 4):
        if len(h) >= k:
            c[f"nolong{k}w"] = not any(e["rec20"] > 0 for e in h[-k:])
    if len(h) >= 5:
        c["max5"] = max(e[p["mid"]] for e in h[-5:])


def num(key, op, v):
    def f(c, p):
        x = c.get(key)
        return x is not None and (x >= v if op == ">=" else x <= v if op == "<=" else x > v if op == ">" else x < v)
    return f


def shift(a, step):
    """move an American price by `step` cents (negative = worse for the bettor)."""
    x = (a - 100 if a >= 100 else a + 100) + step
    return x + 100 if x >= 0 else x - 100


NB = {}   # factor id -> [(label, fn(ctx, prop))]


def nb(fid, key, op, values):
    NB[fid] = [(f"{op}{v}", num(key, op, v)) for v in values]


for a in (("tot_gt50", "total", ">", (48, 52)), ("tot_gt47", "total", ">", (45, 49)), ("tot_lt41", "total", "<", (39, 43)),
          ("tot_lt38", "total", "<", (36, 40)), ("fav3", "fav", ">=", (2, 4)), ("fav7", "fav", ">=", (6, 8)),
          ("dog3", "fav", "<=", (-2, -4)), ("dog7", "fav", "<=", (-6, -8)), ("imp_ge26", "imp", ">=", (24.5, 27.5)),
          ("imp_ge24", "imp", ">=", (22.5, 25.5)), ("imp_le20", "imp", "<=", (18.5, 21.5)), ("imp_le17", "imp", "<=", (16, 19)),
          ("over_juiced", "op", "<=", (-125, -135)), ("over_plus", "op", ">=", (-105, 105)), ("under_juiced", "up", "<=", (-125, -135)),
          ("under_plus", "up", ">=", (-105, 105)), ("lm_up10", "lchg", ">=", (.05, .15)), ("lm_up20", "lchg", ">=", (.15, .25)),
          ("lm_dn10", "lchg", "<=", (-.05, -.15)), ("lm_dn20", "lchg", "<=", (-.15, -.25)), ("lm3_up15", "lchg3", ">=", (.10, .20)),
          ("lm3_dn15", "lchg3", "<=", (-.10, -.20)), ("vs_avg_hi", "lva", ">=", (.15, .25)), ("vs_avg_lo", "lva", "<=", (-.15, -.25)),
          ("qb_hi", "qbl", ">=", (239.5, 259.5)), ("qb_lo", "qbl", "<=", (189.5, 209.5)), ("oqb_hi", "oqbl", ">=", (239.5, 259.5)),
          ("oqb_lo", "oqbl", "<=", (189.5, 209.5)), ("qbgap_own30", "qgap", ">=", (25, 35)), ("qbgap_opp30", "qgap", "<=", (-25, -35)),
          ("qb_up15", "qchg", ">=", (10, 20)), ("qb_dn15", "qchg", "<=", (-10, -20)), ("qb_green", "qbstarts", "<", (6, 11)),
          ("qb_vet", "qbstarts", ">=", (40, 56)), ("snap_hi", "snap3", ">=", (70, 80)), ("snap_lo", "snap3", "<", (45, 55)),
          ("snap_up", "snaptr", ">=", (7, 13)), ("snap_dn", "snaptr", "<=", (-7, -13)), ("snap_drop", "snaplast", "<=", (-15, -25)),
          ("tsh_hi", "tsh3", ">=", (22, 28)), ("tsh_lo", "tsh3", "<=", (10, 14)), ("tsh_up", "tshtr", ">=", (6, 10)),
          ("tsh_dn", "tshtr", "<=", (-6, -10)), ("tgt_10", "tgt1", ">=", (9, 11)), ("tgt_2", "tgt1", "<=", (1, 3)),
          ("car_hi", "car3", ">=", (13, 17)), ("car_lo", "car3", "<=", (6, 8)), ("adot_hi", "adot", ">=", (11, 13)),
          ("adot_lo", "adot", "<=", (6, 8)), ("wopr_hi", "wopr", ">=", (.55, .65)), ("wopr_lo", "wopr", "<=", (.20, .30)),
          ("ypc_hi", "ypc", ">=", (12, 14)), ("ypc_lo", "ypc", "<=", (8, 10)), ("cr_hi", "crate", ">=", (.72, .78)),
          ("cr_lo", "crate", "<=", (.55, .61)), ("last_2x", "r1", ">=", (1.75, 2.25)), ("last_half", "r1", "<=", (.4, .6)),
          ("clear4", "clear5", ">=", (3, 5)), ("clear1", "clear5", "<=", (0, 2)), ("over2", "ostreak", ">=", (1, 3)),
          ("over3", "ostreak", ">=", (2, 4)), ("under2", "ustreak", ">=", (1, 3)), ("under3", "ustreak", ">=", (2, 4)),
          ("lp_beat50", "lpm", ">=", (.4, .6)), ("lp_miss50", "lpm", "<=", (-.4, -.6)), ("vet7", "exp", ">=", (6, 8)),
          ("age_le23", "age", "<", (23, 25)), ("age_ge30", "age", ">=", (29, 31)), ("back3", "missed", ">=", (2, 4)),
          ("mates_up", "mchg", ">=", (5, 15)), ("mates_dn", "mchg", "<=", (-5, -15)), ("opp_pa_hi", "opa", ">=", (24, 28)),
          ("opp_pa_lo", "opa", "<=", (17, 21)), ("tm_ps_hi", "tps", ">=", (24, 28)), ("tm_ps_lo", "tps", "<=", (17, 21)),
          ("tm_pass_hi", "tpa", ">=", (34, 38)), ("tm_pass_lo", "tpa", "<=", (27, 31)), ("won14", "prevm", ">=", (11, 17)),
          ("lost14", "prevm", "<=", (-11, -17)), ("rest_long", "rest", ">=", (9, 11)), ("wind10", "wind", ">=", (8, 12)),
          ("wind15", "wind", ">=", (13, 17)), ("cold40", "temp", "<=", (35, 45)), ("cold32", "temp", "<=", (28, 36)),
          ("warm75", "temp", ">=", (70, 80))):
    nb(*a)
NB["close"] = [(f"<={v}", (lambda v: lambda c, p: c.get("fav") is not None and abs(c["fav"]) <= v)(v)) for v in (1.5, 3.5)]
for fid, key in (("qbgap30", "qgap"),):
    NB[fid] = [(f">={v}", (lambda v: lambda c, p: c.get("qgap") is not None and abs(c["qgap"]) >= v)(v)) for v in (25, 35)]
NB["qbgap_small"] = [(f"<={v}", (lambda v: lambda c, p: c.get("qgap") is not None and abs(c["qgap"]) <= v)(v)) for v in (5, 15)]
STEP = {"rec": 1, "rec_yds": 5, "rush_yds": 5, "pass_yds": 10}
for j, fid in enumerate(("line_small", "line_mid", "line_high", "line_vhigh")):
    NB[fid] = [(f"{s:+d} step", (lambda j, s: lambda c, p: (c["line"] <= LINE[p["mid"]][0] + s * STEP[p["mid"]]) if j == 0 else
                                 (c["line"] >= LINE[p["mid"]][j] + s * STEP[p["mid"]]))(j, s)) for s in (-1, 1)]
NB["zero5"] = [(f"last {k}", (lambda k: lambda c, p: bool(c.get(f"zero{k}w")))(k)) for k in (4, 6)]
NB["notd5"] = [(f"last {k}", (lambda k: lambda c, p: bool(c.get(f"notd{k}w")))(k)) for k in (4, 6)]
NB["nolong3"] = [(f"last {k}", (lambda k: lambda c, p: bool(c.get(f"nolong{k}w")))(k)) for k in (2, 4)]
NB["huge5"] = [(f"{s:+d} step", (lambda s: lambda c, p: c.get("max5") is not None and
                                 c["max5"] >= BIG[p["mid"]] + s * {"rec": 1, "rec_yds": 15, "rush_yds": 15, "pass_yds": 25}[p["mid"]])(s))
               for s in (-1, 1)]
for fid, lo, hi in (("wk1_4", 1, 4), ("wk5_9", 5, 9), ("wk10_14", 10, 14), ("wk15_18", 15, 18)):
    NB[fid] = [(f"{s:+d} wk", (lambda lo, hi, s: lambda c, p: lo + s <= c["wk"] <= hi + s)(lo, hi, s)) for s in (-1, 1)]

NBCOL = {}


def nbcol(fid, i):
    if (fid, i) not in NBCOL:
        mkts, fn = meta[FID[fid]][4], NB[fid][i][1]
        NBCOL[fid, i] = np.array([p["mid"] in mkts and bool(fn(c, p)) for p, c in zip(g, ctx)])
    return NBCOL[fid, i]


# ---- outcomes ----
pay = lambda a: 0.0 if a is None else (a / 100 if a > 0 else 100 / -a)
hit = D.hit
ro, ru = D.payoffs(hit)
eo, eu = [np.asarray(x, float) for x in D.excess(hit)]
b10 = (np.array([pay(shift(p["op"], -10)) if p["op"] is not None else 0 for p in g]),
       np.array([pay(shift(p["up"], -10)) if p["up"] is not None else 0 for p in g]))
r10 = (np.where(b10[0] > 0, np.where(hit, b10[0], -1.0), 0), np.where(b10[1] > 0, np.where(hit, -1.0, b10[1]), 0))
RO, EX = (ro, ru), (eo, eu)
wkid = {k: i for i, k in enumerate(sorted({(p["season"], p["wk"]) for p in g}))}
week = np.array([wkid[p["season"], p["wk"]] for p in g])
gid = D.gid
SL = {}
for n, mk, ps in SLICES:
    a = np.zeros(N, bool); a[slice_rows(D, mk, ps)] = True; SL[n] = a

def build_sigs():
    """Bet lists of the existing signals, for the overlap columns. Needs the three-season pickles:
    /tmp/ts2426.pkl (research.three_season.data) and /tmp/ts23.pkl (the same with TS_SEASONS=2023, see history_2023/score.py)."""
    from research.history_2023.score import load
    ids = [i for i in json.load(open(HERE.parents[1] / "site/data/signal_tests.json"))["rules"] if i not in ("WX-W", "WX-R")]
    alias = {"QB-R4": "QBRu-25", "Catch \u2191": "Catch Up"}
    out = {i: set() for i in ids + ["WX-W"]}
    for path in ("/tmp/ts23.pkl", "/tmp/ts2426.pkl"):
        g = load(path, "1")
        F, R = g["F"], {x[0]: x for x in g["R"]}
        wx = F["outdoor"] & (F["wind"] >= 18) & np.isin(F["pos"], ("WR", "TE")) & np.isin(F["mid"], ("rec", "rec_yds"))
        for i in out:
            _, _, side, mask = ("", "", "U", wx) if i == "WX-W" else R[alias.get(i, i)][:4]
            out[i] |= {(int(F["season"][j]), str(F["gid"][j]), str(F["pid"][j]), str(F["mid"][j]), side) for j in np.flatnonzero(mask)}
    pickle.dump(out, open(OUT / "sigs.pkl", "wb"))


if not (OUT / "sigs.pkl").exists():
    build_sigs()
sigs = pickle.load(open(OUT / "sigs.pkl", "rb"))
keys = [(p["season"], p["gid"], p["pid"], p["mid"]) for p in g]
SIGM = {s: tuple(np.array([(*k, side) in v for k in keys]) for side in "OU") for s, v in sigs.items()}
ANY = tuple(np.logical_or.reduce([v[i] for v in SIGM.values()]) for i in (0, 1))

BOOT = {}


def interval(rows, v):
    w = week[rows]
    u, inv = np.unique(w, return_inverse=True)
    k = len(u)
    if k not in BOOT:
        BOOT[k] = np.random.default_rng(20261214).multinomial(k, [1 / k] * k, size=10000).astype(float)
    s, n = np.bincount(inv, v[rows], k), np.bincount(inv, None, k)
    b = (BOOT[k] @ s) / np.maximum(BOOT[k] @ n, 1)
    return float(np.percentile(b, 2.5)), float(np.percentile(b, 97.5))


def mask_of(sl, ids, sub=None):
    a = SL[sl].copy()
    for f in ids:
        a &= sub[1] if sub and sub[0] == f else D.A[FID[f]]
    return a


def main():
    C = list(csv.DictReader(open(HERE / "results" / "candidates.csv")))
    rows_of = []
    pct = lambda x: round(100 * float(x), 1)
    out = []
    for c in C:
        ids = c["rule"].split(" & ")
        s = 0 if c["side"] == "over" else 1
        mk = mask_of(c["slice"], ids)
        rows = np.flatnonzero(mk)
        assert len(rows) == int(c["bets"]), c["id"]
        ex = EX[s][rows].mean()
        lo, hi = interval(rows, RO[s]); elo, ehi = interval(rows, EX[s])
        # nearby cut-offs
        tested = held = small = 0; notes = []
        have = [f for f in ids if f in NB]
        for f in have:
            for i, (lab, _) in enumerate(NB[f]):
                r2 = np.flatnonzero(mask_of(c["slice"], ids, (f, nbcol(f, i))))
                if len(r2) < 30:
                    small += 1; notes.append(f"{f}{lab}: {len(r2)} bets"); continue
                tested += 1
                a, b = RO[s][r2].mean(), EX[s][r2].mean()
                ok = a > 0 and b >= 0.5 * ex
                held += ok
                notes.append(f"{f}{lab}: {100*a:+.0f}% ({len(r2)}){'' if ok else ' x'}")
        stable = "no cut-off" if not have else "untestable" if not tested else "yes" if held == tested else "no"
        adds, mins = [], []
        for f in ids:
            if len(ids) == 1:
                break
            r2 = np.flatnonzero(mask_of(c["slice"], [x for x in ids if x != f]))
            gain = ex - EX[s][r2].mean()
            mins.append(gain); adds.append(f"{f} {100*gain:+.0f} (without: {len(r2)} bets)")
        share = {k: float(v[s][rows].mean()) for k, v in SIGM.items()}
        top = max(share, key=share.get)
        won = hit[rows] != bool(s)
        bygame = np.bincount(gid[rows])
        seasons = {y: (int(c[f"n{y}"]), c[f"roi{y}"]) for y in (2023, 2024, 2025, 2026)}
        pos = all(float(v) > 0 for n, v in seasons.values() if n >= 15)
        tier = "A" if c["tier_a"] == "True" else "Thin" if c["list"] == "thin" else "B" if pos and stable in ("yes", "no cut-off") else "Other"
        r = dict(id=c["id"], tier=tier, group="", group_size=0, group_lead="", market_and_pos=c["slice"], side=c["side"].title(),
                 rule=c["rule"], conditions=c["conditions"], factors=len(ids), bets=len(rows), games=int(c["games"]),
                 weeks=int(c["weeks"]), most_bets_one_game=int(bygame.max()), wins=int(won.sum()), losses=int((~won).sum()),
                 win_pct=pct(won.mean()), roi=pct(RO[s][rows].mean()), excess_roi=pct(ex), roi_lo=pct(lo), roi_hi=pct(hi),
                 excess_lo=pct(elo), excess_hi=pct(ehi), roi_10c_worse=pct((r10[s][rows]).mean()), z=float(c["z"]),
                 p_shuffle=float(c["p_shuffle"]))
        for y, (n, v) in seasons.items():
            r[f"n{y}"] = n; r[f"roi{y}"] = pct(v) if v != "" else ""
        r.update(seasons_15plus=sum(n >= 15 for n, _ in seasons.values()), positive_every_season=pos, cutoffs_stable=stable,
                 cutoffs_held=f"{held}/{tested}" + (f" (+{small} too small)" if small else ""), cutoffs_detail="; ".join(notes),
                 factor_adds_excess_pts="; ".join(adds), weakest_factor_pts=pct(min(mins)) if mins else "",
                 signal_overlap_any=pct(ANY[s][rows].mean()), top_signal=top if share[top] > 0 else "",
                 top_signal_share=pct(share[top]), hindsight=c["hindsight"] == "True")
        out.append(r); rows_of.append(mk)
    # ranking and groups
    order = sorted(range(len(out)), key=lambda i: ({"A": 0}.get(out[i]["tier"], 1), out[i]["p_shuffle"], -out[i]["z"], out[i]["id"]))
    leads, M, S, n = [], np.zeros((0, N), np.float32), [], []
    for i in order:
        a = rows_of[i]; idx = np.flatnonzero(a); k = len(idx)
        found = None
        if leads:
            inter = M[:, idx].sum(1)
            ok = (inter >= 0.5 * np.maximum(np.array(n), k)) & (np.array(S) == out[i]["side"])
            if ok.any():
                found = int(np.argmax(np.where(ok, inter / np.maximum(np.array(n), k), -1)))
        if found is None:
            found = len(leads); leads.append(i); S.append(out[i]["side"]); n.append(k)
            M = np.vstack([M, a.astype(np.float32)])
        out[i]["group"] = found + 1
    for gn, i in enumerate(leads, 1):
        mem = [r for r in out if r["group"] == gn]
        for r in mem:
            r["group_size"] = len(mem); r["group_lead"] = out[i]["id"]
    for rank, i in enumerate(order, 1):
        out[i]["rank"] = rank
    out = [out[i] for i in order]
    json.dump(out, open(OUT / "review.json", "w"))
    import collections
    print(len(out), "candidates;", len(leads), "groups;", dict(collections.Counter(r["tier"] for r in out)))
    print("groups by tier of lead", dict(collections.Counter(out_r["tier"] for out_r in out if out_r["id"] == out_r["group_lead"])))
    for r in [r for r in out if r["id"] == r["group_lead"]][:25]:
        print(r["id"], r["tier"], f"g{r['group']}x{r['group_size']}", r["market_and_pos"], r["side"], f"[{r['rule']}]", f"{r['wins']}-{r['losses']}",
              f"roi {r['roi']} ex {r['excess_roi']} ci {r['roi_lo']}..{r['roi_hi']} m10 {r['roi_10c_worse']} p {r['p_shuffle']:.2f} cut {r['cutoffs_stable']} {r['cutoffs_held']} sig {r['signal_overlap_any']}/{r['top_signal']} {r['top_signal_share']}")


if __name__ == "__main__":
    main()
