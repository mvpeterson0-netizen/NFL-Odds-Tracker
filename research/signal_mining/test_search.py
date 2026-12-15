"""Engine check on made-up outcomes: rule counts and best 2- and 3-factor scores must equal a plain numpy brute force.

    python -m research.signal_mining.test_search
"""
import json, pickle, subprocess

import numpy as np

from research.signal_mining.build import OUT
from research.signal_mining.timing import HERE, write


def main():
    d = pickle.load(open(OUT / "table.pkl", "rb"))
    m = pickle.load(open(OUT / "matrix.pkl", "rb"))
    exe, path = OUT / "search", OUT / "test.bin"
    subprocess.run(["gcc", "-O3", "-march=native", "-fopenmp", str(HERE / "search.c"), "-o", str(exe)], check=True)
    for mk, ps, floor in ((("pass_yds",), ("QB",), 60), (("rush_yds",), ("RB",), 60)):
        write(path, d["graded"], m["meta"], m["M"], mk, ps, floor, 1)
        with open(path, "rb") as f:
            n, nf, _, _ = np.fromfile(f, np.int32, 4)
            W = ((n + 63) // 64 + 7) // 8 * 8
            fam = np.fromfile(f, np.int32, nf)
            B = np.unpackbits(np.fromfile(f, np.uint8, nf * W * 8).reshape(nf, W * 8), axis=1, bitorder="little")[:, :n].astype(bool)
            over = np.fromfile(f, np.float32, W * 64)[:n].astype(float)
            under = np.fromfile(f, np.float32, W * 64)[:n].astype(float)
        count, best = [0, 0], [0.0, 0.0]

        def see(rows, size):
            k = int(rows.sum())
            if k >= floor:
                count[size - 2] += 1
                best[size - 2] = max(best[size - 2], over[rows].sum() / k, under[rows].sum() / k)
            return k >= floor

        for i in range(nf):
            for j in range(i + 1, nf):
                if fam[i] != fam[j] and see(B[i] & B[j], 2):
                    ij = B[i] & B[j]
                    for q in j + 1 + np.flatnonzero((B[j + 1:] & ij).sum(1) >= floor):
                        if fam[q] not in (fam[i], fam[j]):
                            see(ij & B[q], 3)
        r = json.loads(subprocess.run([str(exe), str(path), "3"], check=True, capture_output=True, text=True).stdout)
        same = r["by_size"][:2] == count and np.allclose(r["best_on_this_input"], best, atol=1e-4)
        print(mk[0], "counts", count, r["by_size"][:2], "best", [round(x, 5) for x in best], r["best_on_this_input"], "OK" if same else "FAIL")
        assert same


if __name__ == "__main__":
    main()
