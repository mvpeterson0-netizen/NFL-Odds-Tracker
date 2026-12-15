"""Time the search engine on RANDOM outcomes (real prices, coin-flip results), so no real win rate or ROI is computed.

    python -m research.signal_mining.timing [--floor 20] [--maxk 5] [--target-seconds 40] [--vec 1]

For each slice a random share of the branches is run and the time is scaled up; the share is raised until the run
takes long enough to be a fair sample.
"""
from __future__ import annotations

import argparse, json, pickle, subprocess
from pathlib import Path

import numpy as np

from research.signal_mining.build import OUT

HERE = Path(__file__).resolve().parent
REC = ("rec", "rec_yds")
SLICES = [(f"{m} {p}", mk, ps) for m, mk in (("rec", ("rec",)), ("rec_yds", ("rec_yds",)), ("rec+rec_yds", REC))
          for p, ps in (("WR", ("WR",)), ("TE", ("TE",)), ("RB", ("RB",)), ("all", ("WR", "TE", "RB")))]
SLICES += [("rush_yds RB", ("rush_yds",), ("RB",)), ("rush_yds QB", ("rush_yds",), ("QB",)),
           ("rush_yds all", ("rush_yds",), ("QB", "RB", "WR", "TE")), ("pass_yds QB", ("pass_yds",), ("QB",))]


def write(path, graded, meta, M, mk, ps, floor, nvec, seed=1):
    idx = [i for i, p in enumerate(graded) if p["mid"] in mk and p["pos"] in ps]
    n = len(idx)
    W = (((n + 63) // 64) + 7) // 8 * 8
    A = np.array(M, dtype=bool)[:, idx]
    keep, seen = [], set()
    for j in range(len(meta)):          # drop factors too rare here, always true here, or identical to an earlier one
        k = int(A[j].sum())
        key = A[j].tobytes()
        if k < floor or k == n or key in seen:
            continue
        seen.add(key)
        keep.append(j)
    fams = {f: i for i, f in enumerate(sorted({meta[j][2] for j in keep}))}
    bits = np.zeros((len(keep), W * 64), dtype=np.uint8)
    bits[:, :n] = A[keep]
    masks = np.packbits(bits, axis=1, bitorder="little")
    rng = np.random.default_rng(seed)
    pay = lambda price: 0.0 if price is None else (price / 100 if price > 0 else 100 / -price)
    po = np.array([pay(graded[i]["op"]) for i in idx]); pu = np.array([pay(graded[i]["up"]) for i in idx])
    over = np.zeros((nvec, W * 64), np.float32); under = np.zeros((nvec, W * 64), np.float32)
    for v in range(nvec):
        hit = rng.random(n) < 0.48                                   # made-up results
        over[v, :n] = np.where(po == 0, 0, np.where(hit, po, -1))
        under[v, :n] = np.where(pu == 0, 0, np.where(~hit, pu, -1))
    with open(path, "wb") as f:
        np.array([n, len(keep), nvec, floor], np.int32).tofile(f)
        np.array([fams[meta[j][2]] for j in keep], np.int32).tofile(f)
        masks.tofile(f); over.tofile(f); under.tofile(f)
    return n, len(keep)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--floor", type=int, default=20)
    ap.add_argument("--maxk", type=int, default=5)
    ap.add_argument("--target-seconds", type=float, default=30)
    ap.add_argument("--vec", type=int, default=1, help="outcome vectors scored per rule (shuffle runs can share the masks)")
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    d = pickle.load(open(OUT / "table.pkl", "rb"))
    m = pickle.load(open(OUT / "matrix.pkl", "rb"))
    exe = OUT / "search"
    subprocess.run(["gcc", "-O3", "-march=native", "-fopenmp", str(HERE / "search.c"), "-o", str(exe)], check=True)
    tot_s = tot_r = 0.0
    print(f"floor {a.floor} props, up to {a.maxk} factors, {a.vec} outcome vector(s)")
    for name, mk, ps in SLICES:
        if a.only and name not in a.only.split(","):
            continue
        n, nf = write(OUT / "slice.bin", d["graded"], m["meta"], m["M"], mk, ps, a.floor, a.vec)
        sample = 0.001
        while True:
            r = json.loads(subprocess.run([str(exe), str(OUT / "slice.bin"), str(a.maxk), str(sample)],
                                          check=True, capture_output=True, text=True).stdout)
            if sample >= 1 or r["seconds"] >= a.target_seconds / 3:
                break
            sample = min(1.0, sample * max(2.0, min(10.0, a.target_seconds / 2 / max(r["seconds"], 0.01))))
        share = r["pairs_run"]
        full = json.loads(subprocess.run([str(exe), str(OUT / "slice.bin"), "2", "1"], check=True, capture_output=True, text=True).stdout)
        scale = 1.0 if sample >= 1 else full["pairs_run"] / share
        sec, rules = r["seconds"] * scale, r["rules_scored"] * scale
        tot_s += sec; tot_r += rules
        print(f"{name:18} props {n:6} factors {nf:3}  share run {min(sample,1):.4f}  measured {r['seconds']:6.1f}s  "
              f"full estimate {sec:8.1f} s  rules {rules:.2e}", flush=True)
    print(f"TOTAL one pass: {tot_s:.0f} s, {tot_r:.2e} rules scored")


if __name__ == "__main__":
    main()
