# Provisional 2026-only readout

**Status: preliminary; not the requested all-season conclusion.** This is an interim descriptive slice from the Stix site build generated at `2026-12-17T23:49:09Z`. It is deliberately separated from the final combined-season research report.

## Sample construction

- Exact receptions line: 1.5.
- Outcome: 2+ receptions versus 0–1.
- Both reception and receiving-yards markets had to be present for the same player-game, same book and same capture timestamp.
- One row per player-game; no duplicate book/snapshot rows.
- Only completed games with played=true and numeric actual receptions/receiving yards were included.
- Sample: **778 player-games**, with **371 (47.7%)** recording 2+ receptions and **407 (52.3%)** recording 0–1.
- Mean actual receptions: **1.70**; mean receiving yards: **18.28**.
- Overall mean no-vig market probability of 2+ receptions: **48.0%**.
- Pearson point-biserial correlation between yards line and 2+ outcome: **0.109** (weak positive association; not causal).

## Exploratory cutpoints

| Split | Lower side actual | Higher side actual | Higher-side market | Interpretation |
|---|---:|---:|---:|---|
| At 11.5 yards (≤11.5 vs >11.5) | 181/422 = **42.9%** (Wilson 95% CI 38.3–47.7%) | 190/356 = **53.4%** (48.2–58.5%) | **51.7%** vs 44.8% lower-side | Broad, modest separation of 10.5 percentage points; most of the difference is already reflected in the reception-market price. |
| At 20.5 yards (≤20.5 vs >20.5) | 340/734 = **46.3%** (42.7–49.9%) | 31/44 = **70.5%** (55.8–81.8%) | **57.0%** vs 47.4% lower-side | Large tail separation (+24.1 pp), but only 44 observations above the cutoff; treat as a high-variance tail signal, not a stable rule. |

The 20.5 split is the largest raw difference among the candidate cutpoints with at least 40 observations on each side. Because many cutpoints were scanned, this is a data-selected exploratory maximum. It is not a pre-registered breakpoint and should not be treated as confirmatory.

## Provisional interpretation

The 2026-only slice suggests a weak positive overall relationship, with a broad rise around the 11.5–12.5 yard region and a stronger but much thinner upper tail above 20.5 yards. The 11.5 split's empirical difference is small after comparison with the reception-market no-vig price. The >20.5 tail appears more mispriced relative to the market, but the sample is too small to endorse it as a practical threshold.

**No profitable strategy is established.** A higher actual hit rate is not sufficient; the odds paid, market probability, hold, and out-of-season stability matter.

## Why this is not the final answer

The complete Stix 2025 historical odds archive contains 272 saved game files, but the player-game outcome data is supplied by nflverse's weekly stats release. The connected GitHub interface exposed the release metadata but not the CSV asset bytes to this execution environment. The reproducible script in this folder downloads/reads those files and performs the combined 2025+2026 analysis in a normal checkout. Until that run is executed, **do not treat 11.5, 12.5, or 20.5 as the confirmed breakpoint**.
