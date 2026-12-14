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
