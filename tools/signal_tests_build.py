#!/usr/bin/env python3
"""Build site/data/signal_tests.json for the Signal tests page (More+ > Signal tests).

Display data only. Standard library only. Run by hand when the research ledger or the notes below change:

    python3 tools/signal_tests_build.py

Inputs
  research/three_season/out/ledger_latest.csv  weekly refresh if present (see ledger_latest_meta.json), else ledger.csv = the 2026-11-22 run
                                         (three seasons, week-clustered bootstrap, q-values, held-out, seasons, price shading)
  site/data/ledger.json                  only to list the rule ids and freeze times (the page computes the forward test live from it)
  the tables below                       hand-entered from project docs, each labelled with its source doc. NOT recomputed here.

Nothing here touches the pipeline, scoring, rules or stored data.
"""
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTDIR = ROOT / "research/three_season/out"
LATEST = OUTDIR / "ledger_latest.csv"          # weekly refresh (research-refresh workflow); preferred when present
CSV = LATEST if LATEST.exists() else OUTDIR / "ledger.csv"   # else the committed 2026-11-22 run
# Frozen signal id -> research-ledger row id, where the definitions are identical but the names differ (checked against site/research.js 2026-12-02).
ALIAS = {"QB-R4": "QBRu-25", "Catch \u2191": "Catch Up"}
LEDGER = ROOT / "site/data/ledger.json"
OUT = ROOT / "site/data/signal_tests.json"

# Family-wise ("reality check") adjusted p across 658 Under hypotheses, read from claude/disproof-tests-bet-level-2026-11-27.md section 1.
# Signals not named there are absent (No data), not zero. SP3 (an Over rule) was not in that family.
REALITY_CHECK = {
    "SY-c40": 0.018, "CM1-20": 0.68, "CM1-TE": 0.80, "QB-R1": 0.79, "QB-R2": 0.94, "SP1": 0.86, "SP2": 0.91, "SP5": 0.93,
    "SY-L45+": 0.95, "SY-YPC": 0.99, "L9": 1.00, "SC1": 1.00, "SC2": 1.00, "QBCH": 1.00,
}
REALITY_SRC = "disproof-digest-2026-12-01 section 3 (read from the doc, not recomputed)"

# Gate 1: were the inputs knowable before the bet, for the HISTORICAL evidence. From claude/disproof-tests-2026-11-27.md section 5 and the
# bet-level doc section 3. "fail" only where a doc found post-game or non-timestamped inputs; "pass" only where a doc says it is clean;
# everything else is "none" (not code-verified), never a guess.
GATE = {
    "SP1": ("fail", "Uses nflverse closing-type spread; no pregame spread was ever captured with a timestamp (disproof 11-27 section 5). Edge sits in the spread condition; keeps 70-90% of ROI with 1-1.5 points of noise (assumed noise size)."),
    "SP2": ("fail", "Uses nflverse closing-type spread; no pregame spread was captured (disproof 11-27 section 5). Keeps 70-90% of ROI with 1-1.5 points of noise (assumed noise size)."),
    "SP3": ("fail", "Uses nflverse closing-type spread; no pregame spread was captured (disproof 11-27 section 5)."),
    "SP5": ("fail", "Uses nflverse closing-type spread; no pregame spread was captured. Narrow band: keeps about half its ROI with 1-1.5 points of noise (assumed noise size)."),
    "SP6": ("none", "Team underdog from spread, the same input family as SP1-SP5, but not named in the audit docs read. Not verified."),
    "GR1-D": ("none", "Team underdog flag comes from the spread, the same input family as SP1-SP5, but GR1-D was not named in the audit docs read. Not verified."),
    "QBCH": ("fail", "Research code falls back to the post-game 1st-quarter QB when no QB line is posted (features.py lines 115-129): 52 of 529 bets, which lost (22-30). Removing them leaves 477 bets at +6.3%, so it does not inflate the result, but it is a defect. The app tile was corrected 2026-11-20 (PR #220)."),
    "SC1": ("none", "Depth slots drop players whose roster status is RES/INA/CUT; whether nflverse's status is game-day information is not verified (open-items B13). Without the status filter SC1 goes +6.8% to +4.9%."),
    "SC2": ("none", "Depth slots drop players whose roster status is RES/INA/CUT; timing not verified (open-items B13). Without the status filter SC2 goes +14.5% to +12.3%."),
    "GR1": ("pass", "Turf or grass is known before the game. The home-team surface list is hand-coded and was not verified stadium by stadium, including 2026 changes (gr1-disproof-tests-2026-11-27)."),
    "WX-W": ("none", "Historical weather studies used observed (post-game) weather; the live tile uses the pre-kickoff reading. Not verified for this signal."),
    "WX-R": ("none", "Historical weather studies used observed (post-game) weather; the live tile uses the pre-kickoff reading. Not verified for this signal."),
}
GATE_DEFAULT = ("none", "Inputs look like prior-game data, but the code was not audited for post-game fields. Not code-verified.")

# Signals with their own study doc instead of a row in the research ledger. Every value is read from the doc, not recomputed.
# test id -> (state, value text, why)
MANUAL = {
    "GR1": {
        "src": "gr1-disproof-tests-2026-11-27 (read from doc, not recomputed)",
        "e1": ("pass", "grass ROI +0.5% to +8.9%", "Week-cluster 95% interval on grass ROI is above 0 (957-760, +4.8%)."),
        "e2": ("fail", "Holm about 0.16; BH q 0.046", "One of 119 pooled tests, chosen as the best split on the same data it is scored on. Passes BH (q 0.046) but not Holm (about 0.16). The stadium permutation p of 0.0003 times 119 is about 0.04, borderline."),
        "r1": ("none", "no held-out data", "Chosen on the same data it is scored on; no true held-out window."),
        "r2": ("pass", "2024 +5.3, 2025 +1.6, 2026 +8.8", "Grass ROI is positive in all three seasons; turf is negative in all three."),
        "b1": ("pass", "grass minus turf +3.8 to +15.4 pts", "Beats the matched baseline (all QB/RB rush Unders -0.3%); stadium permutation p = 0.0003; mean line 34.9 grass vs 35.2 turf (books do not price surface)."),
        "b2": ("fail", "-0.7% at 10 pts worse", "ROI is +2.0% at 5 points worse and -0.7% at 10 points worse."),
        "b3": ("pass", "leave-one-stadium-out 8.7 to 10.9 pts", "No single stadium drives it: 11 of 15 grass stadiums positive, 13 of 17 turf stadiums negative. Team-level ROI correlation 2024-25 vs 2026 is only 0.09, so the claim rests on the grouping, not any stadium."),
    },
}

# Reasons shown when a signal has no row in the research ledger.
NOT_IN_LEDGER = "Not in the research ledger."
# Signals that cannot get a historical test, with the reason.
_WXWHY = "The live signal reads the pre-kickoff %s forecast. Forecasts were never stored for 2024-2026 history; only observed (post-game) weather exists, so a historical test would use inputs a bettor never had. The Forward test is the only test."
_CQWHY = "Coach quotes exist only for 2026, and weeks 1 to 16 are where this was found, so there is no untouched history. The Forward test is the only test."
NO_HISTORY = {"CQ-CRIT": _CQWHY, "CQ-RBPLAY": _CQWHY, "WX-W": _WXWHY % "wind", "WX-R": _WXWHY % "rain"}


def num(x):
    try:
        return None if x in ("", None) else float(x)
    except ValueError:
        return None


def rec_n(rec):
    """'113-103' -> 216 (wins + losses; pushes are not in the string)."""
    try:
        w, l = rec.split("-")
        return int(w) + int(l)
    except Exception:
        return 0


def main():
    led = json.loads(LEDGER.read_text())
    rows = {r["id"]: r for r in csv.DictReader(open(CSV))}
    if CSV == LATEST and (OUTDIR / "ledger_latest_meta.json").exists():
        m = json.loads((OUTDIR / "ledger_latest_meta.json").read_text())
        built, run = m["run_date"], f"the {m['run_date']} research refresh (three seasons, 2026 weeks 1 to {m['through_wk26']})"
    else:
        built, run = "2026-12-01", "the 2026-11-22 research run (three seasons, weeks through 2026 wk 11)"
    out = {"built": built, "source_run": run, "refreshed": CSV == LATEST,
           "reality_src": REALITY_SRC, "n_ledger_rules": len(rows), "rules": {}}
    for r in led["rules"]:
        rid = r["id"]
        g = GATE.get(rid, GATE_DEFAULT)
        e = {"gate": {"state": g[0], "why": g[1]}, "frozenAt": r["frozenAt"]}
        c = rows.get(ALIAS.get(rid, rid))
        if c:
            seasons = []
            for y in ("2023", "2024", "2025", "2026"):
                if y == "2023" and not c.get("rec2023"):
                    continue          # 2023 lines exist for receptions and receiving yards only
                seasons.append({"y": y, "n": rec_n(c["rec" + y]), "rec": c["rec" + y], "roi": num(c["roi" + y])})
            e["hist"] = {
                "side": c["side"], "family": c["family"], "bets": int(c["bets"]), "w": int(c["w"]), "l": int(c["l"]), "units": num(c["units"]),
                "wks": int(float(c["wks"])) if c["wks"] else None, "pct_wk_pos": num(c["pct_wk_pos"]), "players": int(float(c["players"])) if c["players"] else None,
                "desc": (("(research row " + c["id"] + ") ") if c["id"] != rid else "") + c["desc"], "origin": c["origin"], "oos_def": c.get("oos_def") or None,
                "loo": {t: {"roi": num(c.get("loo_" + t)), "who": c.get("loo_" + t + "_who"), "n": num(c.get("loo_" + t + "_n"))} for t in ("player", "team", "week")}, "roi": num(c["roi"]), "lo": num(c["lo"]), "hi": num(c["hi"]),
                "p1": num(c["p1"]), "q_family": num(c["q_family"]), "q_global": num(c["q_global"]), "base": num(c["base"]), "roi_m10": num(c["roi_m10"]),
                "seasons": seasons,
                "found": c.get("found") or None,
                "oos": None if not int(float(c["oos_n"] or 0)) else {"n": int(float(c["oos_n"])), "rec": c["oos_rec"], "roi": num(c["oos_roi"]), "p1": num(c["oos_p1"]), "def": c["oos_def"]},
            }
        if rid in REALITY_CHECK:
            e["rc"] = REALITY_CHECK[rid]
        if rid in MANUAL:
            m = MANUAL[rid]
            e["manual"] = {k: {"state": v[0], "val": v[1], "why": v[2]} for k, v in m.items() if k != "src"}
            e["manual_src"] = m["src"]
        if not c and rid not in MANUAL:
            e["missing"] = NO_HISTORY.get(rid, NOT_IN_LEDGER)
        out["rules"][rid] = e
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    n_hist = sum(1 for v in out["rules"].values() if "hist" in v)
    print(f"wrote {OUT.relative_to(ROOT)}: {len(out['rules'])} rules, {n_hist} with research-ledger rows, "
          f"{sum(1 for v in out['rules'].values() if 'manual' in v)} manual, {sum(1 for v in out['rules'].values() if 'missing' in v)} missing")


if __name__ == "__main__":
    sys.exit(main())
