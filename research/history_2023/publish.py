"""Write the 2023 results into what the site shows (Michael 2026-12-14). Reads results.json (score.py); writes
site/data/backtest_2023.json and updates the multi-season figures (STUDY and R3 tables) in site/research.js.

  python -m research.history_2023.score && python -m research.history_2023.publish
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
R = json.loads((ROOT / "research/history_2023/results.json").read_text())
# research.js signal id -> results.json rule
APP = {"sy25": "SY-R25", "synl": "SY-NL", "syc40": "SY-c40", "syl45": "SY-L45+", "syypc": "SY-YPC", "fhr30": "FH-R30", "fhnl": "FH-NL",
       "bl200": "BL-200", "nlu20": "NL-U20", "wx18": "WX-W", "tr3r": "TR-UP3-R", "tr3": "TR-UP3", "rp1": "RP1", "nqb2": "NQB-2",
       "nqb1": "NQB-1", "cuadot": "CU-aDOT", "cuwopr": "CU-WOPR", "rrwt": "Catch ↑", "sp6": "SP6", "sp2": "SP2", "sc1": "SC1",
       "qbch": "QBCH", "l9": "L9", "s03": "S03", "sp1": "SP1"}


def pick(x):
    return None if not x else {k: x[k] for k in ("w", "l", "roi", "lo", "hi")}


def backtest_file():
    base = {m: pick(R["base"][f"{m}-U"]) for m in ("rec_yds", "rec")}
    rules = {}
    for app, rid in APP.items():
        v = R["rules"][rid]
        rules[rid] = {"app": app, "verdict": v["verdict"], "all": pick(v["reg"]),
                      "mkt": {m: pick(x) for m, x in v["mkt"].items() if x}, "post": pick(v["post"])}
    players = {k: pick(v["s"]) for k, v in R["players"].items() if v["s"]}
    out = {"run_date": R["run_date"], "season": 2023, "note": "Regular season; playoffs in 'post'. Bought after every signal was chosen.",
           "base": base, "rules": rules, "players": players}
    (ROOT / "site/data/backtest_2023.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
    return out


def rec(x):
    return f'"{x["w"]}–{x["l"]}"'


def num(v):
    return "null" if v is None else f"{v:.1f}"


def patch_js():
    path = ROOT / "site/research.js"
    src = path.read_text()
    report = []
    for app, rid in APP.items():
        v = R["rules"][rid]
        new = v["new"]
        yrs = [v["reg"]["roi"]] + [v["old_yr"][y]["roi"] for y in ("2024", "2025", "2026") if v["old_yr"][y]]
        yr = "[" + ", ".join(num(y) for y in yrs) + "]"
        m = re.search(rf'(?<![\w.]){app}: mk3\("([^"]+)", ([-\d.]+), ([-\d.]+), ([-\d.]+), \[([^\]]*)\]', src)
        if m:   # R3 row: mk3(rec, roi, lo, hi, yr, found, approx) -> mk4 adds 2023
            report.append((app, rid, m.group(1), m.group(2), m.group(3), m.group(4), m.group(5), new, yr))
            src = src[:m.start()] + f'{app}: mk4({rec(new)}, {num(new["roi"])}, {num(new["lo"])}, {num(new["hi"])}, {yr}' + src[m.end():]
            continue
        pat = re.compile(rf'((?:STUDY\.{app} = |(?<![\w.]){app}: ))\{{ rec: "([^"]+)", roi: ([-\d.]+), lo: ([-\d.]+), hi: ([-\d.]+), yr: \[([^\]]*)\], '
                         r'yrl: (\[[^\]]*\]|Y3), win: ("[^"]*"|W3)')
        m = pat.search(src)
        if not m:
            raise SystemExit(f"no table row found for {app} (already published?)")
        yrl = "Y4" if len(yrs) == 4 else None
        if yrl is None:
            raise SystemExit(f"{app}: expected four seasons, got {yrs}")
        win = m.group(8)
        win = "W4" if win == "W3" else win.replace('"2024 + 2025', '"2023 + 2024 + 2025').replace('"2024–2026', '"2023–2026')
        if app == "wx18":
            win = '"2023–2026 · wind measured after the game in 2023 to 2025"'
        report.append((app, rid, m.group(2), m.group(3), m.group(4), m.group(5), m.group(6), new, yr))
        src = src[:m.start()] + (f'{m.group(1)}{{ rec: {rec(new)}, roi: {num(new["roi"])}, lo: {num(new["lo"])}, hi: {num(new["hi"])}, '
                                 f'yr: {yr}, yrl: {yrl}, win: {win}') + src[m.end():]
    path.write_text(src)
    return report


if __name__ == "__main__":
    backtest_file()
    for app, rid, o_rec, o_roi, o_lo, o_hi, o_yr, new, yr in patch_js():
        print(f"{rid:9} {o_rec} {o_roi}% [{o_lo},{o_hi}] [{o_yr}]  ->  {new['w']}–{new['l']} {new['roi']}% [{new['lo']},{new['hi']}] {yr}")
