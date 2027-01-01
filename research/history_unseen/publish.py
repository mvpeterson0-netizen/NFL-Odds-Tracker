"""Write the rushing/passing results into the signal pop-ups (site/research.js) and site/data/backtest_2023.json (Michael 2027-01-01).

    python -m research.history_2023.score                      # results.json (needs /tmp/ts23.pkl with TS_POST=1 and /tmp/three_season.pkl)
    python -m research.history_unseen.publish                  # run once
Same window as the other season pop-ups: 2023 + 2024 + 2025 + 2026 wk 1-11, 1 unit at the saved price, week-cluster 95% interval."""
import json
import re

import numpy as np

from research.history_2023 import publish as base23
from research.history_2023.score import ROOT, bets, load, stat

# pop-up id (and toggle) -> rules.py id
POP = {("qbru", 1): "QBRu-25", ("qbru", 2): "QB-R1", ("qbru", 3): "QB-R2", ("qbr1", None): "QB-R1", ("qbr2", 5): "QB-R2",
       ("qbr2", 7): "QB-R2+7", ("qbr4", 25): "QB-R4-25-39.5-U", ("qbr4", 40): "QB-R4-40+-U", ("sc2", None): "SC2", ("sp5", None): "SP5",
       ("qbch", None): "QBCH", ("cm1te", None): "CM1-TE", ("cm120", None): "CM1-20", ("sp3", None): "SP3", ("sp4", None): "SP4",
       ("gr1", None): "GR1", ("gr1d", None): "GR1-D"}
# backtest_2023.json: pop-up id -> ledger id, for signals that now have 2023 lines
BT = {"qbru": "QB-R4", "qbr1": "QB-R1", "qbr2": "QB-R2", "cm1te": "CM1-TE", "cm120": "CM1-20", "sc2": "SC2", "gr1": "GR1",
      "gr1d": "GR1-D", "sp3": "SP3", "sp5": "SP5"}


def figures():
    G = [load("/tmp/ts23.pkl", "1"), load("/tmp/three_season.pkl", "0")]
    out = {}
    for key, rid in POP.items():
        rows = []
        for g in G:
            rule = {r[0]: r for r in g["R"]}[rid]
            keep = rule[3] & (g["WK"] <= np.where(g["S"] == 2026, 11, 18))
            rows += bets(g, keep, rule[2])
        yr = [stat([b for b in rows if b[0] == y]) for y in (2023, 2024, 2025, 2026)]
        out[key] = (stat(rows), yr)
    return out


def js(x, yr):
    rec = f'"{x["w"]}–{x["l"]}"'
    return rec, f'{x["roi"]:.1f}', f'{x["lo"]:.1f}', f'{x["hi"]:.1f}', "[" + ", ".join(f'{y["roi"]:.1f}' for y in yr) + "]"


def patch(F):
    path = ROOT / "site/research.js"
    src = path.read_text()

    def sub(old, new, count=1):
        nonlocal src
        assert src.count(old) >= 1, old[:80]
        src = src.replace(old, new, count)

    def row(key, found, approx=None):
        rec, roi, lo, hi, yr = js(*F[key])
        return f"mkN({rec}, {roi}, {lo}, {hi}, {yr}, {found}{', ' + approx if approx else ''})"

    # R3: three-season audit/indicator rows become four-season rows
    start, end = src.index("  const R3 = {"), src.index("  const r3 = (t) =>")
    block = (
        "  const R3 = {\n"
        f"    qbru: {{ 1: {row(('qbru', 1), 'F_RUSH', 'A_SLOT')}, 2: {row(('qbru', 2), 'F_RUSH', 'A_SLOT')}, 3: {row(('qbru', 3), 'F_RUSH', 'A_SLOT')} }},\n"
        f"    qbr1: {row(('qbr1', None), 'F_RUSH', 'A_SLOT')},\n"
        f"    qbr2: {{ 5: {row(('qbr2', 5), 'F_RUSH', 'A_SLOT')}, 7: {row(('qbr2', 7), 'F_RUSH', 'A_SLOT')} }},\n"
        f"    qbr4: {{ 25: {row(('qbr4', 25), 'F_RUSH', chr(34) + ' Tested as lines of 25 to 39.5.' + chr(34))}, 40: {row(('qbr4', 40), 'F_RUSH')} }},\n"
    )
    old = src[start:end]
    keep = old[old.index("    sc1: mk4("):]
    keep = re.sub(r"sc2: mk3\([^\n]*?A_SLOT\),", lambda m: f"sc2: {row(('sc2', None), 'F_RUSH', 'A_SLOT')},", keep, count=1)
    keep = re.sub(r'qbch: mk4\([^\n]*?approximation\."\),', lambda m: f"qbch: {row(('qbch', None), 'F_LINES')},", keep, count=1)
    keep = re.sub(r"sp5: mk3\([^\n]*?A_SPREAD\),", lambda m: f"sp5: {row(('sp5', None), 'F_RUSH', 'A_SPREAD')},", keep, count=1)
    keep = keep.replace("\n  };\n", "\n    cm1te: " + row(("cm1te", None), "F_PASS") + ",\n    cm120: " + row(("cm120", None), "F_PASS")
                        + ",\n    sp3: " + row(("sp3", None), "F_PASS", "A_SPREAD") + ", sp4: " + row(("sp4", None), "F_PASS", "A_SPREAD") + ",\n  };\n")
    src = src[:start] + block + keep + src[end:]

    sub("  const r3 = (t) =>", "  const r3 = (t) =>")
    sub("  const R3 = {\n",
        '  // Rushing and passing lines for 2023, and passing lines for 2024, bought 2027-01-01 (research/history_unseen).\n'
        '  const F_BOUGHT = "Found on 2025 and 2026 weeks 1–9 (the 2026-11-11 audit). ";\n'
        '  const F_RUSH = F_BOUGHT + "2024 was not used to find it, and neither were the 2023 rushing lines, added 2027-01-01.";\n'
        '  const F_PASS = F_BOUGHT + "The 2023 lines and the 2024 passing lines, added 2027-01-01, were not used to find it.";\n'
        '  const F_LINES = F_BOUGHT + "2024 was not used to find it, nor was 2023. Passing lines added 2027-01-01 now show this game\'s QB for 2023 and 2024.";\n'
        '  const mkN = (rec, roi, lo, hi, yr, found, approx) => ({ rec, roi, lo, hi, yr, yrl: Y4, win: W4, found, approx });\n'
        "  const R3 = {\n")
    a = src.index("  // CSV (2024 + 2025 + 2026 wk 1-11, DraftKings main line")
    b = src.index('  const F_AUD = "', a)
    src = (src[:a] + "  // CSV (2023 to 2026 wk 1-11, DraftKings main line, 1 unit at the saved price, week-cluster 95% intervals). Shown in each tile's info\n"
           "  // popup in place of the 2025 + 2026 wk 1-9 audit figures; the tile's rule, list and live record are untouched.\n" + src[b:])

    # GR1 and GR1-D get a 2023 row
    for app in ("gr1", "gr1d"):
        rec, roi, lo, hi, yr = js(*F[(app, None)])
        m = re.search(rf'STUDY\.{app} = \{{ rec: "[^"]+", roi: [-\d.]+, lo: [-\d.]+, hi: [-\d.]+, yr: \[[^\]]*\], yrl: \[[^\]]*\], win: "', src)
        src = src[:m.start()] + f"STUDY.{app} = {{ rec: {rec}, roi: {roi}, lo: {lo}, hi: {hi}, yr: {yr}, yrl: Y4, win: \"2023 + " + src[m.end():]
    sub('const F_SPLIT = "Found in the situational-splits study on all three seasons, so no season is a clean out-of-sample test.";',
        'const F_SPLIT = "Found in the situational-splits study on 2024 to 2026. The 2023 rushing lines, added 2027-01-01, were not used to find it.";')
    sub("on the same three seasons, so the replay overstates it. All underdog rushing Unders: about +2.3%.",
        "on 2024 to 2026, so those seasons overstate it. The 2023 rushing lines, added 2027-01-01, were not used.")

    sub("Passing yards have no 2024 lines; 2024 receptions", "Passing yards are not in these figures; 2024 receptions")

    # player signals: 2023 for rushing rows too
    R = json.loads((ROOT / "research/history_2023/results.json").read_text())
    ps23 = {k: [v["s"]["w"], v["s"]["l"]] for k, v in R["players"].items() if v["s"]}
    src, n = re.subn(r"const PS23 = \{[^\n]*\};", lambda m: "const PS23 = " + json.dumps(ps23, separators=(",", ":")) + ";", src)
    assert n == 1
    sub("Receiving yards only.\n", "Receiving and rushing yards.\n")
    sub('${s[4] === "rec_yds" ? `<div class="sg-m"><span class="muted small">2023 (not used to find it): ${PS23[s[0]] ? `${PS23[s[0]][0]}–${PS23[s[0]][1]}` : "no bets"}</span></div>` : ""}',
        '<div class="sg-m"><span class="muted small">2023 (not used to find it): ${PS23[s[0]] ? `${PS23[s[0]][0]}–${PS23[s[0]][1]}` : "no bets"}</span></div>')
    sub("Receiving-yards rows also show 2023, which was not used to find them.", "Each row also shows 2023, which was not used to find it.")
    path.write_text(src)

    page = ROOT / "site/signaltests.html"
    t = page.read_text()
    assert "(2023 only for receiving yards and receptions)" in t
    page.write_text(t.replace(" (2023 only for receiving yards and receptions)", ""))


def backtest_file():
    base23.APP.update(BT)
    base23.backtest_file()


if __name__ == "__main__":
    F = figures()
    for k, (x, yr) in F.items():
        print(k, f'{x["w"]}-{x["l"]} {x["roi"]} [{x["lo"]},{x["hi"]}]', [y and y["roi"] for y in yr])
    patch(F)
    backtest_file()
