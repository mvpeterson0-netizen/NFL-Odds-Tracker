"""mine.c against a numpy brute force (sizes 1-3): rule counts, best main/thin z and excess, z>=3 counts.

    python -m research.signal_mining.test_mine
"""
import pickle
import numpy as np
from research.signal_mining.run import *


def main():
    D = Data()
    worlds, _ = pickle.load(open(RUN / "worlds.pkl", "rb"))
    V = 64
    EO, EU = (np.stack(x, 1) for x in zip(*[D.excess(w) for w in worlds[:V]]))
    for name, mk, ps in (("pass_yds QB", ("pass_yds",), ("QB",)), ("rush_yds RB", ("rush_yds",), ("RB",))):
        idx = slice_rows(D, mk, ps); out = OUT / "test" / name.replace(" ", "_")
        for f in out.glob("*.unit"):
            f.unlink()
        keep = run_slice(D, name, idx, EO, EU, out)
        M, _ = merge([out])
        A = D.A[keep][:, idx]; fam = [D.meta[j][2] for j in keep]
        eo, eu, vo, vu = EO[idx].astype(float), EU[idx].astype(float), D.vo[idx].astype(float), D.vu[idx].astype(float)
        gid, ssn = D.gid[idx], D.season[idx]; nseas = min(2, len(set(ssn.tolist())))
        rules = [0, 0, 0]; bz = np.full((3, 2, V), -1e9); be = bz.copy(); c3 = np.zeros((3, V), int)

        def see(rows, d):
            r = np.flatnonzero(rows); n = len(r)
            rules[d] += 1
            lst = 0 if n >= 60 and len(set(gid[r])) >= 30 and len(set(ssn[r])) >= nseas else 1
            for e, v in ((eo, vo), (eu, vu)):
                w = v[r].sum()
                if w <= 0:
                    continue
                s = e[r].sum(0); z = s / np.sqrt(w)
                c3[d] += z >= 3
                bz[d, lst] = np.maximum(bz[d, lst], z); be[d, lst] = np.maximum(be[d, lst], s / n)

        for i in range(len(keep)):
            if A[i].sum() < FLOOR:
                continue
            see(A[i], 0)
            for j in range(i + 1, len(keep)):
                ij = A[i] & A[j]
                if fam[i] == fam[j] or ij.sum() < FLOOR:
                    continue
                see(ij, 1)
                for q in j + 1 + np.flatnonzero((A[j + 1:] & ij).sum(1) >= FLOOR):
                    if fam[q] not in (fam[i], fam[j]):
                        see(ij & A[q], 2)
        fix = lambda a: np.where(a < -1e8, 0, a)
        ok = [list(M["rules"][:3]) == rules, np.allclose(fix(M["bz"][:3]), fix(bz), atol=2e-3),
              np.allclose(fix(M["be"][:3]), fix(be), atol=1e-3), int(np.abs(M["cnt"][:3, 0] - c3).sum()) <= 3]
        print(name, "rules", rules, list(M["rules"]), "checks count/z/excess/z3:", ok)
        assert all(ok)


if __name__ == "__main__":
    main()
