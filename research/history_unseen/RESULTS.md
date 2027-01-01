# Signals on the new rushing and passing lines (run 2027-01-01)

Lines bought 2027-01-01: 2023 rushing and passing yards, 2024 passing yards. Plan locked first (PREREG.md). Definitions unchanged,
1 unit per bet at the saved price, regular season. Reproduce: grade.py then evaluate.py; full numbers in out/results.json.

Terms. Unseen = bets from seasons the signal was not found on (here 2023, and 2024 passing). ROI = units won per unit bet.
95% interval = the range ROI could plausibly sit in, resampling whole weeks. q = p-value adjusted for testing 16 signals at
once; under 0.05 is hard to put down to luck. Baseline = the same side on every line of that market and season.

## New unseen bets only (16 signals with 30 or more)

| Signal | What it bets | Record | Units | ROI | 95% interval | q |
|---|---|---|---|---|---|---|
| QB-R1 | Under QB rush yds: line 25+ and averaged 25+ last 3 | 41-18 | +18.5 | +31.4% | +13.9 to +49.0 | <0.001 |
| QB-R4 | Under QB rush yds: line 25+ | 60-34 | +19.4 | +20.7% | +4.4 to +36.6 | 0.03 |
| QB-R4 40+ | Under QB rush yds: line 40+ | 31-14 | +13.7 | +30.4% | +6.7 to +52.9 | 0.03 |
| GR1-D | Under QB/RB rush yds: grass field, team an underdog | 193-128 | +40.1 | +12.5% | +2.3 to +22.9 | 0.03 |
| SP5 | Under QB/RB rush yds: underdog by 3 to 6.5 | 183-139 | +20.8 | +6.5% | -2.5 to +16.3 | 0.29 |
| GR1 | Under QB/RB rush yds: grass field | 362-297 | +19.4 | +2.9% | -2.8 to +8.9 | 0.44 |
| QB-R2 | Under QB rush yds: line up 5+ | 19-13 | +3.5 | +11.0% | -22.9 to +40.6 | 0.57 |
| SP3 | Over pass yds: favored by 10+ | 25-20 | +1.7 | +3.7% | -22.5 to +32.4 | 0.74 |
| L4 | Under QB1 rush yds | 232-200 | +3.4 | +0.8% | -7.1 to +8.9 | 0.74 |
| CM1-20 | Under rec yds: QB's pass line cut 20+, receivers' lines lag | 116-99 | +2.0 | +0.9% | -14.1 to +13.9 | 0.74 |
| SP4 | Under pass yds: underdog by 10+ | 22-20 | -1.1 | -2.6% | -28.2 to +22.7 | 0.84 |
| L7 | Over pass yds: underdog by 7+ | 61-60 | -6.3 | -5.2% | -22.0 to +10.1 | 0.93 |
| CM1-TE | Under TE rec yds: QB's pass line cut 15+, receivers' lines lag | 34-38 | -8.3 | -11.5% | -42.5 to +15.9 | 0.93 |
| L2 | Under anything: away player, line up on last game | 214-212 | -24.7 | -5.8% | -14.8 to +3.2 | 0.93 |
| SC2 | Under RB rush yds: after a big-lead game he went Over, line raised | 16-23 | -8.7 | -22.4% | -53.9 to +9.4 | 0.93 |
| L6 | Under RB rush yds: favored by 7+ | 48-58 | -16.1 | -15.2% | -35.9 to +5.0 | 0.93 |

Baselines for unders: 2023 rush +0.2%, 2023 pass -9.4%, 2024 pass -4.1%.

## Totals before and after (all seasons 2023-2026 up to each forward window)

| Signal | Before | After |
|---|---|---|
| QB-R1 | 110-65, +18.7% | 151-83, +21.9% |
| QB-R4 | 177-129, +9.2% | 237-163, +11.9% |
| GR1-D | 509-366, +9.4% | 702-494, +10.2% |
| SP5 | 519-402, +5.8% | 702-541, +6.0% |
| SC2 | 70-47, +12.9% | 86-70, +4.1% |
| CM1-TE | 36-15, +33.5% | 70-53, +7.2% |
| CM1-20 | 68-40, +19.2% | 184-139, +7.1% |
| SP3 | 26-17, +14.5% | 51-37, +9.0% |
| SP4 | 28-18, +15.3% | 50-38, +6.7% |

## Rushing player signals (17 in the app, 10 had a 2023 bet)
Together 20-31, -26.6% (95% -52.9 to -0.4), against -5.9% for betting the same sides on everyone. 2 of 10 made money.

## Limits
- Back test on earlier seasons, not a forward record. Forward records and frozen definitions are unchanged.
- QB-R1, QB-R4 and QB-R4 40+ are largely the same bets, and GR1-D is part of GR1. They are not separate confirmations.
- Spread is nflverse's closing-type number, not the spread at bet time (GR1-D, SP3-5, L6, L7).
- Lines are DraftKings (FanDuel fallback) 3 hours before kickoff. 17 prop rows in 2023 did not match a player (8 in 2024).
- QBCH changed only because 2023 starters are now known before kickoff: 400-338 to 398-337.
- CQ-CRIT and CQ-RBPLAY were not testable. Receiving-only signals did not change.
