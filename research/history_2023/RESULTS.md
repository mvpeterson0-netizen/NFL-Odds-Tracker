# 2023 receptions + receiving-yards test: plan locked before any 2023 line or result

Written 2026-12-14 (CT), before the first paid call. No 2023 prop line had been bought and no 2023 signal result computed.
Looked at so far: the 2023 schedule's row counts and how often wind, temperature, roof, surface and spread are filled in.
Nothing here changes a definition, threshold, freeze date or forward record.

## Data
- The Odds API historical: `player_receptions`, `player_reception_yds`; all 2023 games (272 regular, 13 playoff); one snapshot
  3 hours before kickoff; same 10 books as the 2024 pull. Cap 6,200 credits, paid key never below 3,000, no retries.
- Estimate: 285 x 20 + 136 event lookups = 5,836 credits (computed). Balance before: 14,521 (read from data/pull_log.csv, 2026-12-14 20:56Z).
- Probe 2023_01_DET_KC first; continue only if DraftKings or FanDuel returns both markets and cost is 1 + 20.

## Scoring
- Main line: DraftKings, FanDuel only if DK has none; within a book the point with prices closest to even (graded.py, unchanged).
- 1 unit at the saved price; push 0; a player with no snaps is void; snaps but no stat line = 0.
- Regular season is the 2023 result and the only part added to multi-season totals (every existing figure is regular season only).
  Playoffs are reported separately.
- 95% interval: resample whole weeks, 20,000 times; p = share of resamples at or below 0.
- Verdict words (same as the 2024 blind test): under 30 decided bets = Too few bets; ROI > 0 and p < .05 = Held up;
  ROI > +2 = Positive, not proven; interval wholly below 0 = Failed; ROI >= -2 = About break even; else Lost money.
- "Fails on 2023" = Failed or Lost money. Each signal is also shown against every 2023 WR/TE Under in the same market.
- Combined totals: the existing published window for each signal (2024, 2025, 2026 to week 11; week 8 for Catch up + aDOT/WOPR)
  plus 2023 regular season.

## Signals tested (definitions = site/research.js and research/three_season/rules.py, unchanged)
- Receiving yards: SC1, L9, S03, SP1, SP6, SY-c40, SY-L45+, SY-YPC, SY-R25, SY-NL, FH-R30, FH-NL, BL-200, NL-U20, QBCH.
- Receptions: SP2, L10 (not shown on the site), Catch up, CU-aDOT, CU-WOPR, RP1.
- Both: TR-UP3, TR-UP3-R, NQB-2, NQB-1, WX-W.
- Player signals: the receiving-yards splits on the Player signals page (conditions as research/situational_splits/build.py),
  each and pooled.
- Retired rules, reference only, not put on the site: L1, L2, L3, L5, L8, WX1 (receiving parts).

## Not tested
- CM1-TE, CM1-20: need passing-yards lines (not bought).
- WX-R: no 2023 rain reading. Not filled in.
- Rushing and passing rules; CFB; ideas that were never frozen.

## 2023-specific choices
1. Low YPC career catches and yards: 2022 regular season play-by-play, then 2023 games before the bet. 20+ / 40+ catches and
   10.6 yards per catch unchanged. 2024-26 figures keep their current method.
2. Week 1: rules that need an earlier line cannot fire (no 2022 lines). Depth slots are rebuilt from snap share, starting with
   late-2022 snaps (approximation, as 2024 used 2023).
3. QBCH, NQB-2, NQB-1 - HINDSIGHT: no passing lines, so "this game's QB" is who actually played the 1st quarter.
   NQB last-season starts = 2022 nflverse game file; earlier 2023 starts = 1st-quarter QB.
4. WX-W and WX1 - HINDSIGHT: wind is nflverse's after-game value. 158 of 199 open-air games have it (computed); the other 41 cannot fire.
5. Spread (SP1, SP2, SP6, spread player splits): nflverse closing-type spread_line, not the number at the snapshot.
6. Turf player splits: the 2024-25 home-stadium turf list (hand entered, not re-verified for 2023).
7. CU-aDOT / CU-WOPR: 2023 nflverse air yards, targets and WOPR; cut-offs unchanged.
8. 2023 lines were never bought before, so no signal was chosen using them. It is a test on an EARLIER season, not a forward record.

---

## Results (added 2026-12-14, after the pull)

All numbers computed (research/history_2023/score.py, results.json). Under unless marked. Interval = 95%, resampled by week.

**Pull:** 283 of 285 games, 5,776 credits, balance 8,734 after. No lines 3 hours out for 2023_18_LA_SF and 2023_18_NYJ_NE; not retried.
**Graded:** 6,002 lines (rec yds 3,086, receptions 2,916), playoffs included; 16 names unmatched.
**Name fixes, 2023 only, chosen before scoring finished:** DraftKings and FanDuel spell some players differently (D.J. / DJ Moore). This first produced 197 duplicate rows, caught by the independent re-check and removed (DraftKings kept). Gabriel Davis and Michael Thomas (NO) mapped to nflverse names. 2024 and 2025 have no duplicate rows (checked).
**Baseline 2023 REG, WR+TE:** receiving yards Under 1109-1080 -4.9% (-8.1 to -1.5); receptions Under 1056-1020 -4.6% (-8.9 to -0.5).

| Signal | 2023 REG | Verdict | 2023 rec yds | 2023 receptions | 2023 playoffs | 2024-26 (recomputed) | 2023-26 combined |
|---|---|---|---|---|---|---|---|
| SC1 | 81-79 -4.0% (-18.9 to +10.0) | Lost money | 81-79 -4.0% | — | 4-1 +50.1% | 225-172 +7.2% | 306-251 +4.0% (-4.7 to +12.6) |
| L9 | 71-53 +8.0% (-12.4 to +29.4) | Positive, not proven | 71-53 +8.0% | — | 5-1 +56.6% | 168-128 +7.2% | 239-181 +7.5% (-2.0 to +16.8) |
| S03 | 103-103 -5.6% (-23.2 to +11.6) | Lost money | 103-103 -5.6% | — | 10-5 +27.8% | 284-253 +0.0% | 387-356 -1.5% (-9.4 to +6.3) |
| SP1 | 82-58 +9.9% (-6.6 to +25.1) | Positive, not proven | 82-58 +9.9% | — | 12-9 +7.6% | 208-135 +14.5% | 290-193 +13.2% (+3.5 to +22.2) |
| SP6 | 216-180 +2.2% (-5.3 to +8.5) | Positive, not proven | 216-180 +2.2% | — | 20-14 +11.2% | 693-523 +7.6% | 909-703 +6.3% (+1.0 to +11.3) |
| SY-c40 | 70-80 -12.5% (-25.0 to +0.0) | Lost money | 70-80 -12.5% | — | 0-6 -100.0% | 156-86 +21.8% | 226-166 +8.7% (-0.9 to +18.1) |
| SY-L45+ | 22-26 -13.8% (-32.7 to +10.3) | Lost money | 22-26 -13.8% | — | 0-1 -100.0% | 56-28 +26.0% | 78-54 +11.5% (-5.5 to +29.6) |
| SY-YPC | 33-26 +5.9% (-15.2 to +24.0) | Positive, not proven | 33-26 +5.9% | — | 1-2 -37.7% | 80-50 +16.1% | 113-76 +12.9% (+0.5 to +24.8) |
| SY-R25 | 25-30 -13.7% (-38.7 to +12.6) | Lost money | 25-30 -13.7% | — | — | 71-38 +22.9% | 96-68 +10.6% (-4.3 to +25.9) |
| SY-NL | 61-62 -6.0% (-24.5 to +11.6) | Lost money | 61-62 -6.0% | — | 0-5 -100.0% | 149-103 +11.6% | 210-165 +5.9% (-6.0 to +17.1) |
| FH-R30 | 29-34 -13.5% (-32.8 to +5.0) | Lost money | 29-34 -13.5% | — | 2-0 +89.3% | 138-98 +10.5% | 167-132 +5.4% (-5.6 to +16.1) |
| FH-NL | 112-98 +0.8% (-6.9 to +9.1) | About break even | 112-98 +0.8% | — | 4-6 -22.9% | 307-234 +7.2% | 419-332 +5.4% (-0.7 to +11.5) |
| BL-200 | 52-54 -7.3% (-22.8 to +8.4) | Lost money | 52-54 -7.3% | — | 3-3 -6.5% | 176-149 +2.4% | 228-203 +0.0% (-8.9 to +8.6) |
| NL-U20 | 59-63 -8.9% (-26.3 to +8.2) | Lost money | 59-63 -8.9% | — | 0-4 -100.0% | 158-147 -2.2% | 217-210 -4.1% (-13.8 to +5.2) |
| QBCH | 113-101 -1.4% (-13.1 to +9.6) | About break even | 113-101 -1.4% | — | 12-10 +4.3% | 291-238 +3.6% | 404-339 +2.2% (-4.1 to +8.0) |
| SP2 | 71-61 +1.6% (-12.9 to +15.7) | About break even | — | 71-61 +1.6% | 9-12 -23.9% | 202-128 +14.6% | 273-189 +10.9% (+1.6 to +19.9) |
| L10 | 80-47 +20.9% (+2.2 to +40.8) | Held up | — | 80-47 +20.9% | 3-4 -27.3% | 186-142 +5.5% | 266-189 +9.8% (+0.2 to +19.2) |
| Catch ↑ | 185-137 -0.6% (-11.1 to +10.2) | About break even | — | 185-137 -0.6% | 9-13 -31.6% | 576-407 +2.2% | 761-544 +1.5% (-4.2 to +7.2) |
| CU-aDOT | 52-35 +1.3% (-12.6 to +18.0) | About break even | — | 52-35 +1.3% | 3-4 -28.3% | 125-79 +7.4% | 177-114 +5.6% (-4.2 to +15.8) |
| CU-WOPR | 78-47 +10.7% (-1.2 to +25.5) | Held up | — | 78-47 +10.7% | 4-6 -29.7% | 158-114 +2.6% | 236-161 +5.2% (-4.1 to +14.7) |
| RP1 | 193-153 -3.5% (-12.0 to +5.0) | Lost money | — | 193-153 -3.5% | 8-18 -47.2% | 665-412 +6.3% | 858-565 +3.9% (-0.9 to +8.4) |
| TR-UP3 | 171-179 -9.1% (-16.4 to -2.4) | Failed | 87-89 -7.4% | 84-90 -10.9% | 8-15 -37.2% | 563-407 +8.8% | 734-586 +4.0% (-3.1 to +10.9) |
| TR-UP3-R | 84-78 -5.0% (-18.4 to +9.0) | Lost money | 44-40 -2.1% | 40-38 -8.1% | 8-10 -19.8% | 322-209 +12.9% | 406-287 +8.8% (-0.0 to +17.3) |
| NQB-2 | 177-207 -13.9% (-25.8 to -0.8) | Failed | 97-104 -9.4% | 80-103 -18.9% | — | 503-370 +7.8% | 680-577 +1.1% (-7.5 to +9.3) |
| NQB-1 | 63-75 -13.9% (-36.3 to +15.7) | Lost money | 34-39 -12.6% | 29-36 -15.4% | — | 199-130 +12.5% | 262-205 +4.7% (-10.3 to +18.9) |
| WX-W | 9-13 -23.0% (-69.1 to +32.3) | Too few bets | 4-7 -30.5% | 5-6 -15.5% | 8-9 -13.2% | 106-50 +28.3% | 115-63 +22.0% (-3.1 to +44.3) |
| L1 | 229-187 +5.4% (-4.5 to +14.2) | Positive, not proven | 112-108 -3.5% | 117-79 +15.5% | 5-9 -31.1% | 557-435 +5.9% | 786-622 +5.7% (+0.6 to +10.8) |
| L2 | 386-339 -2.6% (-7.4 to +2.2) | Lost money | 274-257 -3.0% | 112-82 -1.5% | 15-16 -12.7% | 1190-931 +3.2% | 1576-1270 +1.7% (-2.1 to +5.6) |
| L3 | 227-242 -8.9% (-17.8 to +0.0) | Lost money | 227-242 -8.9% | — | 9-15 -27.9% | 665-570 +1.5% | 892-812 -1.3% (-6.4 to +3.7) |
| L5 | 190-204 -9.4% (-20.5 to +2.6) | Lost money | 96-111 -12.5% | 94-93 -6.1% | 14-9 +18.7% | 597-457 +4.9% | 787-661 +1.0% (-4.8 to +6.7) |
| L8 (Over) | 128-141 -10.7% (-18.9 to -1.9) | Failed | 128-141 -10.7% | — | 11-16 -22.9% | 330-421 -17.2% | 458-562 -15.5% (-21.4 to -9.4) |
| WX1 | 122-113 -3.4% (-14.0 to +9.7) | Lost money | 64-55 +0.8% | 58-58 -7.7% | 29-23 +4.7% | 415-307 +8.4% | 537-420 +5.5% (-2.4 to +12.6) |

**Player signals (rec yds only):** 46 splits, 34 had a 2023 bet; 19 won money, 15 lost. Pooled 97-81 +1.2% (-13.7 to +16.3).

**Independent re-check** (separate script from raw JSON and nflverse, no repo code): Catch ↑ 185-137 matches (its one extra bet was a FanDuel line the DraftKings-first rule replaces). TR-UP3 matches exactly (171-179, -9.1%) when it follows the research code's handling of games with snaps but no stat line (left out of the target rate). Counting those as zero targets gives 195-198, -8.0%.

**Hindsight and gaps:** QBCH, NQB-1, NQB-2 use the actual 1st-quarter QB. WX-W and WX1 use wind measured after the game (158 of 199 open-air games have it). Spread is nflverse's closing-type number. CM1-TE, CM1-20 (need passing lines) and WX-R (no 2023 rain) not tested.

**Recomputed 2024-26 differs slightly from the site's published figure** for SC1, L9, S03, SP1, SY-c40, FH-R30, FH-NL, SY-NL, QBCH (1 to 3 bets). Cause not verified; likely data updates since the original runs.

## Changelog
- 2026-12-14: plan locked (commit c48c01c) before the pull; results added after.

**WX-W window:** 2024-26 counts 2024 receiving yards and 2026 from week 12 on, using the stored 2026 wind reading, which reproduces the published 106-50 +28.3% exactly (computed).

## Changelog
- 2026-12-14: created (plan locked, then results). WX-W 2024-26 and combined figures corrected to the published window.
