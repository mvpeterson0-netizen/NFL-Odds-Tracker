"""Which data each signal was found on (Michael 2026-12-14, Signal check grading fixes). Display and grading of the historical
tests only; no rule, freeze date or forward record depends on it.

A signal's historical tests use bets before its forward window (cut() below, from site/data/ledger.json). Of those, bets outside
the data it was found on are its held-out ("unseen") bets. 2023 lines were bought after every signal was chosen, so 2023 is
unseen for all of them except YAC-LD (chosen 2026-12-14 after seeing 2023 too). 2024 receptions were pulled 2026-12-13, so they are unseen for every signal."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# research-ledger id -> ledger.json id where the names differ
ALIAS = {"QBRu-25": "QB-R4", "Catch Up": "Catch ↑"}

# (season, last week of that season that was looked at when the signal was chosen)
AUDIT = {2025: 18, 2026: 9}                  # 2026-11-11 audit
LEAD = {2026: 7}                             # leads written down after 2026 week 7
LATE = {2025: 18, 2026: 10}                  # 2026-11-15 late-yardage study
FROZEN = {2025: 18, 2026: 11}                # frozen 2026-11-27 from 2025 + 2026
CUP = {2025: 18, 2026: 12}                   # 2026-12-01 receiving-metric scan (weeks 9-12 used to pick the two versions)
ALL4 = {2023: 18, 2024: 18, 2025: 18, 2026: 14}  # YAC-LD: chosen 2026-12-14 after seeing all four seasons
ALL3 = {2024: 18, 2025: 18, 2026: 11}        # chosen after seeing 2024 to 2026

FOUND = {}
for ids, f in (("QBRu-25 QB-R1 QB-R2 SC1 SC2 CM1-TE CM1-20 QBCH S03 SP1 SP2 SP3 SP5", AUDIT), ("L9", LEAD),
               ("SY-YPC SY-R25 SY-NL FH-R30 FH-NL BL-200 NL-U20", LATE), ("RP1", FROZEN), ("CU-aDOT CU-WOPR", CUP),
               ("SY-c40 SY-L45+ GR1 GR1-D SP6 TR-UP3 TR-UP3-R NQB-2 NQB-1", ALL3), ("YAC-LD", ALL4)):
    for i in ids.split():
        FOUND[i] = f
FOUND["Catch Up"] = FROZEN


def cuts():
    """research id -> last 2026 week that counts as history (the week before the forward window or its first part-week)."""
    led = json.loads((ROOT / "site/data/ledger.json").read_text())["rules"]
    back = {v: k for k, v in ALIAS.items()}
    return {back.get(r["id"], r["id"]): min([int(r["fwdFrom"])] + [int(w) for w in r["partial"]]) - 1 for r in led}


def label(rid):
    """('2025–26', [seasons never looked at]) for the page."""
    f = FOUND[rid]
    ys = sorted(f)
    found = str(ys[0]) if len(ys) == 1 else f"{ys[0]}–{str(ys[-1])[2:]}"
    unseen = [y for y in (2023, 2024, 2025, 2026) if y not in f]
    if 2024 in f and rid in ("TR-UP3", "TR-UP3-R", "NQB-1", "NQB-2"):
        unseen.append("2024 receptions")
    return found, unseen
