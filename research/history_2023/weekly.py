"""2023 results by week for every receiving signal, so the weekly research run can use 2023 without re-downloading it
(Michael 2026-12-14). 2023 never changes; run once:

    python -m research.history_2023.weekly /tmp/ts23.pkl      # writes research/history_2023/weekly.json

Same rule definitions and masks as score.py (regular season, 1 unit at the saved price, push 0)."""
import json, sys
from pathlib import Path

from research.history_2023.score import ROOT, RULES, bets, load, masks

g = load(sys.argv[1], "1")   # Low YPC career catches = 2022 (seed) + 2023 games before the bet, as in the 2023 back test
M = masks(g)
# YAC-LD (2026-12-14) is not in score.py's back test (it was chosen after 2023 was seen); it needs 2023 weeks only for the Seasons test.
R = {r[0]: r for r in g["R"]}
M["YAC-LD"] = (R["YAC-LD"][3], R["YAC-LD"][2])
out = {}
for name, rid in [*RULES.items(), ("YAC-LD", "YAC-LD")]:
    if rid is None:
        continue
    mask, side = M[name]
    wk = {}
    for _, w, _, u, res in bets(g, mask & (g["WK"] <= 18), side):
        e = wk.setdefault(str(w), [0.0, 0, 0, 0])   # units, bets, wins, pushes
        e[0] += u; e[1] += 1; e[2] += res == "w"; e[3] += res == "p"
    out[rid] = {k: [round(v[0], 4), *v[1:]] for k, v in sorted(wk.items(), key=lambda x: int(x[0]))}
(ROOT / "research/history_2023/weekly.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
print(len(out), "rules written")
