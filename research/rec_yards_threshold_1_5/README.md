# Receiving-yards threshold vs. 1.5 receptions

This is an isolated research project. It does not change the production app, production data, or frozen models.

## Data scope

- 2025: Stix's historical Odds API archive contains one 3-hour pregame snapshot for all 272 regular-season games. Each file retains the raw bookmaker/market/outcome payload.
- 2026: Stix's append-only `data/prop_captures.csv` contains captured DraftKings/FanDuel lines. The analysis selects the capture closest to 3 hours before kickoff within the documented 2.5–3.5 hour window.
- Outcomes: nflverse weekly player statistics, joined by `game_id` and GSIS player ID (`player_id`). Only rows with a valid actual receptions and receiving-yards result are retained; absent/DNP rows are not imputed as zero.

The analysis intentionally does not use sportsbook editorial content.

## Reproduce

From the repository root, with Python 3.10+:

```bash
pip install -r research/rec_yards_threshold_1_5/requirements.txt
python research/rec_yards_threshold_1_5/analyze.py --repo-root .
```

By default the script downloads nflverse `stats_player_week_2025.csv` and `stats_player_week_2026.csv` into a local cache under the research folder. To use already-downloaded files:

```bash
python research/rec_yards_threshold_1_5/analyze.py --repo-root . \
  --stats-2025 /path/to/stats_player_week_2025.csv \
  --stats-2026 /path/to/stats_player_week_2026.csv
```

Outputs are written to `research/rec_yards_threshold_1_5/output/`:
- `matched_observations.csv`: one row per player-game after market/book/snapshot deduplication.
- `threshold_table.csv`: every observed half-yard receiving-yards line, with outcome counts/rates, average receptions/yards, mean American prices, no-vig market probability, and Wilson 95% interval.
- `breakpoint_tests.csv`: one-knot piecewise logistic breakpoint scan with minimum observations on both sides.
- `model_metrics.json`: association, calibration, and out-of-season predictive metrics.
- `receiving_yards_vs_actual_probability.png`
- `actual_vs_market_probability.png`
- `report.md`: generated findings, limitations, and recommended breakpoint(s).

## Statistical design

1. Match only exact 1.5 reception lines to a receiving-yards line for the same player, game, book and pregame capture.
2. Book priority is DraftKings, then FanDuel, then the remaining books in the 2025 archive. A player-game contributes at most once. A common book must have both markets.
3. The binary outcome is 2+ receptions. Zero and one receptions are the complement. DNPs and missing outcomes are excluded, not treated as zero.
4. American odds are converted to raw implied probabilities; no-vig probability is the over-side implied probability divided by the sum of over- and under-side implied probabilities.
5. Half-yard line summaries are descriptive. Wilson intervals communicate uncertainty at each line.
6. Breakpoints are scanned rather than selected a priori. Candidate knots require at least 40 observations on each side; the best knot is compared with a no-knot logistic model. The scan is exploratory and its p-value is not treated as confirmatory without out-of-season validation.
7. Linear logistic association, nonlinear spline fit, and breakpoint fit are compared. Predictive value is evaluated separately from correlation, with 2025 as training and 2026 as temporal holdout when both seasons are present.
8. Sensitivity checks exclude thin exact-line cells (n<20 and n<30) and trim the outer 1% of receiving-yards lines. Results are reported as evidence, not as a betting recommendation or proof of profitability.

## Current execution status

The repository review confirmed the complete 2025 odds archive (272 saved game files) and the 2026 capture/outcome build. The connected GitHub read interface exposed nflverse's 2025/2026 release metadata but did not expose the CSV release-asset bytes to this execution environment. Therefore no empirical threshold, chart, or confidence interval is claimed in this commit. Run the script in a normal repository checkout with internet access (or provide the two nflverse CSVs) to produce the actual results. This explicit blocker prevents fabricated findings.
