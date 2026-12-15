"""Signal mining chat 2: one resumable driver (study doc claude/signal-mining-plan-2026-12-14.md).

    python -m research.signal_mining.run all        # after build + factors; rerun to resume
    python -m research.signal_mining.run time       # sample timing only

Outcome vectors scored together: 0 real, then price-matched shuffles, plain shuffles (the plan's original method),
and planted-signal worlds. Finished (slice, first factor) units are kept in /tmp/signal_mining/run and skipped.
"""
from __future__ import annotations

import csv, json, pickle, subprocess, sys, time
from collections import defaultdict
from pathlib import Path

import numpy as np

from research.signal_mining.build import OUT
from research.signal_mining.timing import HERE, SLICES

RUN = OUT / "run"
RES = HERE / "results"
FLOOR, K = 30, 5
NSTRAT, NPLAIN = 200, 110
PLANTS = [(sl, size, edge) for sl, size in (("rec_yds WR", 150), ("rec+rec_yds all", 2000), ("rush_yds RB", 500))
          for edge in (0.08, 0.15, 0.25)]
REC_T = np.dtype({"names": ["z", "ex", "n", "games", "hash", "f", "side", "size", "list", "kind"],
                  "formats": ["<f4", "<f4", "<i4", "<i4", "<u8", ("u1", 5), "u1", "u1", "u1", "u1"],
                  "offsets": [0, 4, 8, 12, 16, 24, 29, 30, 31, 32], "itemsize": 40})


def imp(a):
    return -a / (-a + 100) if a < 0 else 100 / (a + 100)


class Data:
    def __init__(self):
        d = pickle.load(open(OUT / "table.pkl", "rb"))
        m = pickle.load(open(OUT / "matrix.pkl", "rb"))
        g = self.g = d["graded"]
        self.meta, self.A = m["meta"], np.array(m["M"], dtype=bool)
        n = len(g)
        self.season = np.array([p["season"] - 2023 for p in g], np.int32)
        gids = {x: i for i, x in enumerate(sorted({p["gid"] for p in g}))}
        self.gid = np.array([gids[p["gid"]] for p in g], np.int32)
        self.mid = np.array([p["mid"] for p in g])
        self.pos = np.array([p["pos"] for p in g])
        self.hit = np.array([p["res"] == "over" for p in g])
        pay = lambda x: 0.0 if x is None else (x / 100 if x > 0 else 100 / -x)
        self.bo = np.array([pay(p["op"]) for p in g]); self.bu = np.array([pay(p["up"]) for p in g])
        q = []
        for p in g:
            if p["op"] is not None and p["up"] is not None:
                a, b = imp(p["op"]), imp(p["up"]); q.append(a / (a + b))
            else:
                q.append(imp(p["op"]) if p["op"] is not None else 1 - imp(p["up"]))
        self.q = np.array(q)
        self.vo = np.where(self.bo > 0, self.q * (1 - self.q) * (1 + self.bo) ** 2, 0).astype(np.float32)
        self.vu = np.where(self.bu > 0, self.q * (1 - self.q) * (1 + self.bu) ** 2, 0).astype(np.float32)
        keys = {}
        self.cell = np.array([keys.setdefault((p["season"], p["pos"], p["mid"]), len(keys)) for p in g])
        self.ncell = len(keys)

    def payoffs(self, hit):
        o = np.where(self.bo > 0, np.where(hit, self.bo, -1.0), 0.0)
        u = np.where(self.bu > 0, np.where(hit, -1.0, self.bu), 0.0)
        return o, u

    def excess(self, hit, rows=None):
        """Payoff minus the same side on every prop of that season, position and market."""
        out = []
        for pay, b in zip(self.payoffs(hit), (self.bo, self.bu)):
            ok = (b > 0) if rows is None else (b > 0) & rows
            tot = np.bincount(self.cell[ok], pay[ok], self.ncell); cnt = np.bincount(self.cell[ok], None, self.ncell)
            base = tot / np.maximum(cnt, 1)
            out.append(np.where(ok, pay - base[self.cell], 0.0).astype(np.float32))
        return out

    def shuffle_groups(self, price_matched):
        """Player-games that may swap results: same season, week, position and set of markets (+ receptions price bin)."""
        pg = defaultdict(dict)
        for i, p in enumerate(self.g):
            pg[(p["season"], p["wk"], p["pos"], p["pid"], p["gid"])][p["mid"]] = i
        grp = defaultdict(list)
        for (s, w, pos, _, _), m in pg.items():
            mids = tuple(sorted(m))
            b = int(np.searchsorted([0.46, 0.54], self.q[m["rec"]])) if price_matched and "rec" in m else 1
            grp[(s, w, pos, mids, b)].append([m[x] for x in mids])
        return [np.array(v) for v in grp.values()]

    def shuffled(self, groups, rng):
        hit = self.hit.copy()
        for g in groups:
            if len(g) > 1:
                hit[g] = self.hit[g[rng.permutation(len(g))]]
        return hit


def slice_rows(D, mk, ps):
    return np.flatnonzero(np.isin(D.mid, mk) & np.isin(D.pos, ps))


def slice_factors(D, idx):
    keep, seen = [], set()
    A = D.A[:, idx]
    for j in range(len(D.meta)):
        k = int(A[j].sum())
        key = (D.meta[j][2], A[j].tobytes())
        if k < FLOOR or k == len(idx) or key in seen:
            continue
        seen.add(key); keep.append(j)
    return keep


def write_slice(D, path, idx, EO, EU):
    keep = slice_factors(D, idx)
    n, W, V = len(idx), (len(idx) + 63) // 64, EO.shape[1]
    fams = {f: i for i, f in enumerate(sorted({D.meta[j][2] for j in keep}))}
    bits = np.zeros((len(keep), W * 64), np.uint8); bits[:, :n] = D.A[keep][:, idx]
    ro, ru = D.payoffs(D.hit)
    nseas = min(2, len(set(D.season[idx].tolist())))
    with open(path, "wb") as f:
        np.array([n, len(keep), V, FLOOR, nseas], np.int32).tofile(f)
        np.array([fams[D.meta[j][2]] for j in keep], np.int32).tofile(f)
        D.gid[idx].tofile(f); D.season[idx].tofile(f)
        for a in (D.vo, D.vu, ro.astype(np.float32), ru.astype(np.float32)):
            a[idx].tofile(f)
        np.packbits(bits, axis=1, bitorder="little").tofile(f)
        EO[idx].tofile(f); EU[idx].tofile(f)
    return keep


def build_worlds(D):
    rng = np.random.default_rng(20261214)
    strat, plain = D.shuffle_groups(True), D.shuffle_groups(False)
    worlds = [D.hit] + [D.shuffled(strat, rng) for _ in range(NSTRAT)] + [D.shuffled(plain, rng) for _ in range(NPLAIN)]
    plants = []
    names = {n: (mk, ps) for n, mk, ps in SLICES}
    for sl, size, edge in PLANTS:
        idx = slice_rows(D, *names[sl])
        keep = slice_factors(D, idx)
        while True:                                     # a random 3-factor rule of about the wanted size
            f = sorted(rng.choice(keep, 3, replace=False).tolist())
            if len({D.meta[j][2] for j in f}) == 3:
                rows = idx[D.A[f][:, idx].all(0)]
                if 0.85 * size <= len(rows) <= 1.15 * size and len(set(D.season[rows].tolist())) >= 2 \
                        and len(set(D.gid[rows].tolist())) >= 30:
                    break
        hit = D.shuffled(strat, rng)
        losers = rng.permutation(rows[(~hit[rows]) & (D.bo[rows] > 0)])
        for i in losers:
            if D.excess(hit)[0][rows].mean() >= edge:
                break
            hit[i] = True
        worlds.append(hit)
        plants.append(dict(slice=sl, edge=edge, factors=[D.meta[j][0] for j in f], n=len(rows), rows=rows.tolist()))
    while len(worlds) % 64:
        worlds.append(worlds[1])
    return worlds, plants


def run_slice(D, name, idx, EO, EU, out, units=None):
    out.mkdir(parents=True, exist_ok=True)
    path = OUT / "slice.bin"
    keep = write_slice(D, path, idx, EO, EU)
    json.dump(dict(name=name, keep=keep, V=EO.shape[1], n=len(idx)), open(out / "slice.json", "w"))
    cmd = [str(OUT / "mine"), str(path), str(out)] + ([str(units)] if units else [])
    subprocess.run(cmd, check=True, capture_output=True)
    return keep


def read_unit(path, V):
    b = open(path, "rb").read()
    o = 0
    def take(dtype, count):
        nonlocal o
        a = np.frombuffer(b, dtype, count, o); o += a.nbytes
        return a
    r = dict(rules=take("<i8", K), bz=take("<f4", K * 2 * V).reshape(K, 2, V), be=take("<f4", K * 2 * V).reshape(K, 2, V),
             cnt=take("<i4", K * 3 * V).reshape(K, 3, V), arg=take("u1", K * 2 * V * (K + 1)).reshape(K, 2, V, K + 1))
    r["heap"] = np.frombuffer(b, REC_T, -1, o)
    return r


def merge(dirs):
    M = None
    heaps = []
    for d in dirs:
        info = json.load(open(d / "slice.json"))
        V = info["V"]
        for f in sorted(d.glob("*.unit")):
            u = read_unit(f, V)
            if M is None:
                M = dict(rules=u["rules"].copy(), bz=u["bz"].copy(), be=u["be"].copy(), cnt=u["cnt"].astype(np.int64),
                         arg=u["arg"].copy(), argsl=np.full((K, 2, V), info["name"], dtype=object))
                M["argf"] = np.full((K, 2, V, K), -1)
                better = u["bz"] > -1e8
            else:
                M["rules"] += u["rules"]; M["cnt"] += u["cnt"]; M["be"] = np.maximum(M["be"], u["be"])
                better = u["bz"] > M["bz"]
                M["bz"] = np.maximum(M["bz"], u["bz"])
                M["argsl"][better] = info["name"]
                M["arg"][better] = u["arg"][better]
            keep = np.array(info["keep"] + [-1] * (256 - len(info["keep"])))
            ids = keep[u["arg"][..., :K]]
            M["argf"][better] = ids[better]
            for h in u["heap"]:
                heaps.append((info["name"], [info["keep"][i] for i in h["f"] if i != 255], h))
    return M, heaps


def jaccard(a, b):
    a, b = set(a), set(b)
    return len(a & b) / max(1, len(a | b))


def main(mode):
    t0 = time.time()
    subprocess.run(["gcc", "-O3", "-march=native", "-fopenmp", str(HERE / "mine.c"), "-o", str(OUT / "mine"), "-lm"], check=True)
    D = Data()
    RUN.mkdir(parents=True, exist_ok=True)
    if (RUN / "worlds.pkl").exists():
        worlds, plants = pickle.load(open(RUN / "worlds.pkl", "rb"))
    else:
        worlds, plants = build_worlds(D)
        pickle.dump((worlds, plants), open(RUN / "worlds.pkl", "wb"))
    V = len(worlds)
    EO = np.empty((len(D.g), V), np.float32); EU = np.empty_like(EO)
    for v, hit in enumerate(worlds):
        EO[:, v], EU[:, v] = D.excess(hit)
    if mode == "time":
        for name, mk, ps in SLICES:
            if name in ("rec+rec_yds all", "rush_yds RB"):
                t = time.time()
                run_slice(D, name, slice_rows(D, mk, ps), EO, EU, OUT / "timing" / name.replace(" ", "_"), units=12)
                print(name, "sample units", len(list((OUT / "timing" / name.replace(" ", "_")).glob("*.unit"))), round(time.time() - t, 1), "s")
        return
    for name, mk, ps in SLICES:
        run_slice(D, name, slice_rows(D, mk, ps), EO, EU, RUN / "main" / name.replace(" ", "_"))
        print(f"{name} done {time.time() - t0:.0f}s", flush=True)
    for tag, train, test in (("rot25", (0, 1), 2), ("rot26", (0, 1, 2), 3)):
        rows = np.isin(D.season, train)
        eo, eu = D.excess(D.hit, rows)
        e1, e2 = np.repeat(eo[:, None], 64, 1), np.repeat(eu[:, None], 64, 1)
        for name, mk, ps in SLICES:
            idx = slice_rows(D, mk, ps); idx = idx[rows[idx]]
            if len(idx) >= FLOOR and (D.season[slice_rows(D, mk, ps)] == test).any():
                run_slice(D, name, idx, e1, e2, RUN / tag / name.replace(" ", "_"))
        print(f"{tag} done {time.time() - t0:.0f}s", flush=True)
    print(f"ALL SEARCHES DONE {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main(sys.argv[1])
