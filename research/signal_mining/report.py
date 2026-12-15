"""Read the finished units and write results/ (summary.json, candidates.csv, rotation.csv). No search is run here.

    python -m research.signal_mining.report
"""
import csv, json, pickle
import numpy as np
from research.signal_mining.run import *

KEEP = 300


class Look:
    def __init__(self, D):
        self.D = D
        self.sl = {n: slice_rows(D, mk, ps) for n, mk, ps in SLICES}
        self.ids = {m[0]: i for i, m in enumerate(D.meta)}

    def rows(self, sl, f, seasons=None):
        idx = self.sl[sl]
        r = idx[self.D.A[f][:, idx].all(0)]
        return r if seasons is None else r[np.isin(self.D.season[r], seasons)]


def main():
    D = Data(); L = Look(D); RES.mkdir(exist_ok=True)
    worlds, plants = pickle.load(open(RUN / "worlds.pkl", "rb"))
    dirs = [RUN / "main" / n.replace(" ", "_") for n, _, _ in SLICES]
    units = [(len(list(d.glob("*.unit"))), len(json.load(open(d / "slice.json"))["keep"])) for d in dirs]
    assert all(a == b for a, b in units), units
    M, heaps = merge(dirs)
    st, pl = slice(1, 1 + NSTRAT), slice(1 + NSTRAT, 1 + NSTRAT + NPLAIN)
    pv = 1 + NSTRAT + NPLAIN
    S = dict(floor=FLOOR, matched_shuffles=NSTRAT, plain_shuffles=NPLAIN, units=sum(a for a, _ in units),
             rules_by_size=[int(x) for x in M["rules"]], rules_total=int(M["rules"].sum()), sizes=[], planted=[])
    q = {}
    print("RULES", S["rules_total"], S["rules_by_size"], "units", S["units"])
    print("size list | z: real  shuf-med shuf-95 p | plain-95 | excessROI: real shuf-95 p")
    for d in range(K):
        for li, lab in enumerate(("main", "thin")):
            r = dict(size=d + 1, list=lab)
            for key, a in (("z", M["bz"][d, li]), ("ex", M["be"][d, li])):
                r[key] = dict(real=float(a[0]), med=float(np.median(a[st])), q95=float(np.quantile(a[st], .95)),
                              max=float(a[st].max()), p=float((a[st] >= a[0]).mean()),
                              plain_q95=float(np.quantile(a[pl], .95)), plain_p=float((a[pl] >= a[0]).mean()))
            q[(d + 1, li)] = r["z"]["q95"]
            S["sizes"].append(r)
            z, e = r["z"], r["ex"]
            print(f"{d+1} {lab} | {z['real']:5.2f} {z['med']:5.2f} {z['q95']:5.2f} {z['p']:.2f} | {z['plain_q95']:5.2f} | "
                  f"{e['real']:+.3f} {e['q95']:+.3f} {e['p']:.2f}")
    print("COUNT of rules with z>=3/4/5: real, shuffle median, shuffle 95th, share of shuffles >= real")
    S["counts"] = []
    for d in range(K):
        out = []
        for t in range(3):
            a = M["cnt"][d, t]
            out.append([int(a[0]), float(np.median(a[st])), float(np.quantile(a[st], .95)), float((a[st] >= a[0]).mean())])
        S["counts"].append(out)
        print(d + 1, "  ".join(f"z{3+t}: {o[0]} / {o[1]:.0f} / {o[2]:.0f} / {o[3]:.2f}" for t, o in enumerate(out)))

    # ---- planted edges ----
    print("PLANTED slice edge n | planted z, roi | best search z (size,list) overlap | found")
    for i, p in enumerate(plants):
        v = pv + i
        rows = np.array(p["rows"]); eo, _ = D.excess(worlds[v])
        pz = float(eo[rows].sum() / np.sqrt(D.vo[rows].sum()))
        li = 0 if len(rows) >= 60 else 1
        best = None
        for d in range(K):
            f = [x for x in M["argf"][d, li, v] if x >= 0]
            z = float(M["bz"][d, li, v])
            found_rows = L.rows(M["argsl"][d, li, v], f)
            c = dict(size=d + 1, z=z, above=z > q[(d + 1, li)], overlap=jaccard(found_rows, rows),
                     rule=M["argsl"][d, li, v] + ": " + " & ".join(D.meta[x][0] for x in f))
            if best is None or (c["above"], c["z"] - q[(c["size"], li)]) > (best["above"], best["z"] - q[(best["size"], li)]):
                best = c
        found = bool(best["above"] and best["overlap"] >= 0.5)
        S["planted"].append(dict(slice=p["slice"], edge=p["edge"], n=p["n"], rule=p["factors"], planted_z=pz,
                                 planted_roi=float(eo[rows].mean()), threshold_z3=q[(3, li)], best=best, found=found))
        print(f"{p['slice']:16} {p['edge']:.2f} {p['n']:5} | {pz:5.2f} {eo[rows].mean():+.3f} (need >{q[(3,li)]:.2f}) | "
              f"{best['z']:5.2f} size{best['size']} {best['overlap']:.2f} | {found}")

    # ---- candidates ----
    groups = defaultdict(list)
    for sl, f, h in heaps:
        groups[(int(h["size"]), int(h["list"]))].append((float(h["z"]), sl, f, int(h["side"])))
    eo, eu = D.excess(D.hit); ro, ru = D.payoffs(D.hit)
    matched = {(d + 1, li): M["bz"][d, li, st] for d in range(K) for li in (0, 1)}
    plain = {(d + 1, li): M["bz"][d, li, pl] for d in range(K) for li in (0, 1)}
    cands, lowest = [], {}
    for key in sorted(groups):
        seen, n_kept = set(), 0
        for z, sl, f, side in sorted(groups[key], key=lambda x: (-x[0], x[1], x[2])):
            r = L.rows(sl, f)
            k = (side, r.tobytes())
            if k in seen:
                continue
            seen.add(k)
            e, ro_, v, b = (eu, ru, D.vu, D.bu) if side else (eo, ro, D.vo, D.bo)
            assert abs(e[r].sum() / np.sqrt(v[r].sum()) - z) < 0.01, (sl, f, z)
            won = (D.hit[r] != bool(side))
            c = dict(id=f"S{key[0]}{'MT'[key[1]]}{n_kept+1:03d}", size=key[0], list=("main", "thin")[key[1]], slice=sl,
                     side=("over", "under")[side], rule=" & ".join(D.meta[x][0] for x in f),
                     conditions="; ".join(D.meta[x][3] for x in f), bets=len(r), games=len(set(D.gid[r])),
                     weeks=len({(D.g[i]["season"], D.g[i]["wk"]) for i in r}), wins=int(won.sum()), losses=int((~won).sum()),
                     roi=round(float(ro_[r].mean()), 4), excess_roi=round(float(e[r].mean()), 4), z=round(z, 3),
                     p_shuffle=float((matched[key] >= z).mean()), p_plain=float((plain[key] >= z).mean()),
                     tier_a=bool(z > q[key]), hindsight=any(D.meta[x][5] for x in f))
            pos_all = True
            for s in range(4):
                m = D.season[r] == s
                c[f"n{2023+s}"] = int(m.sum())
                c[f"roi{2023+s}"] = round(float(ro_[r][m].mean()), 4) if m.any() else ""
                pos_all &= not (m.sum() >= 15 and ro_[r][m].sum() <= 0)
            c["positive_all_15"] = bool(pos_all)
            cands.append(c)
            lowest[key] = z
            n_kept += 1
            if n_kept == KEEP:
                break
    with open(RES / "candidates.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, list(cands[0])); w.writeheader(); w.writerows(cands)
    A = [c for c in cands if c["tier_a"]]
    S["candidates"] = len(cands); S["tier_a"] = len(A)
    S["tier_a_capped"] = [list(k) for k, v in lowest.items() if v > q[k]]
    S["expected_by_luck_tier_a"] = "about 5% of size/list cells (0.5 of 10) exceed their line with no real signal"
    print("CANDIDATES", len(cands), "tier A", len(A), "positive every season", sum(c["positive_all_15"] for c in cands),
          "cells where tier A list hit the cap", S["tier_a_capped"])
    top = sorted(cands, key=lambda c: (not c["tier_a"], c["p_shuffle"], -c["z"]))[:8]
    for c in top:
        print(f"{c['id']} {c['slice']} {c['side']} [{c['rule']}] n={c['bets']} g={c['games']} {c['wins']}-{c['losses']} "
              f"roi={c['roi']:+.3f} ex={c['excess_roi']:+.3f} z={c['z']} p={c['p_shuffle']:.3f} A={c['tier_a']} posAll={c['positive_all_15']}")

    # ---- season rotation ----
    rot = []
    for tag, train, test in (("rot25", (0, 1), 2), ("rot26", (0, 1, 2), 3)):
        _, hp = merge(sorted(p for p in (RUN / tag).iterdir()))
        rows_tr = np.isin(D.season, train)
        tro, tru = D.excess(D.hit, rows_tr); teo, teu = D.excess(D.hit, D.season == test)
        for li in (0, 1):
            for size in range(1, K + 1):
                seen, got = set(), 0
                for z, sl, f, side in sorted(((float(h["z"]), sl, f, int(h["side"])) for sl, f, h in hp
                                              if h["size"] == size and h["list"] == li), key=lambda x: (-x[0], x[1], x[2])):
                    a, b = L.rows(sl, f, train), L.rows(sl, f, [test])
                    k = (side, a.tobytes())
                    if k in seen:
                        continue
                    seen.add(k); got += 1
                    rot.append(dict(rotation=tag, size=size, list=("main", "thin")[li], rank=got, slice=sl,
                                    side=("over", "under")[side], rule=" & ".join(D.meta[x][0] for x in f), train_bets=len(a),
                                    train_excess=round(float((tru if side else tro)[a].mean()), 4), test_bets=len(b),
                                    test_excess=round(float((teu if side else teo)[b].mean()), 4) if len(b) else ""))
                    if got == 100:
                        break
    with open(RES / "rotation.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, list(rot[0])); w.writeheader(); w.writerows(rot)
    S["rotation"] = []
    print("ROTATION top100 per size: mean train excess -> later-season excess (bets-weighted), share of rules positive later")
    for tag in ("rot25", "rot26"):
        for lab in ("main", "thin"):
            line = []
            for size in range(1, K + 1):
                x = [r for r in rot if r["rotation"] == tag and r["list"] == lab and r["size"] == size and r["test_bets"]]
                if not x:
                    continue
                tr = float(np.mean([r["train_excess"] for r in x]))
                te = float(sum(r["test_excess"] * r["test_bets"] for r in x) / sum(r["test_bets"] for r in x))
                sh = float(np.mean([r["test_excess"] > 0 for r in x]))
                S["rotation"].append(dict(rotation=tag, list=lab, size=size, rules=len(x), train=tr, test=te, share_positive=sh,
                                          median_test_bets=float(np.median([r["test_bets"] for r in x]))))
                line.append(f"{size}: {tr:+.2f}->{te:+.3f} ({sh:.0%})")
            print(tag, lab, " | ".join(line))
    json.dump(S, open(RES / "summary.json", "w"), indent=1)


if __name__ == "__main__":
    main()
