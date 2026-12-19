# Stix Game Intelligence

This document describes the current Game Intelligence implementation. The deeper source audit, licensing decisions and source inventory are in [GAME_INTELLIGENCE_AUDIT.md](GAME_INTELLIGENCE_AUDIT.md).

## User experience

Game Intelligence is embedded in the existing `#/grid` route.

1. The existing `data-gd-game` matchup control selects `S.game`.
2. The selected game is resolved from `D.games[S.game]`.
3. The existing `preview(g)` renderer displays the selected matchup inline.
4. The app fetches only that matchup's season/week efficiency file and the current-season NGS file when the matchup is opened.
5. The user returns to the grid with the existing All Matchups control.

No new application, route, database or design system is introduced.

## Data artifacts

| Artifact | Purpose | Visibility |
|---|---|---|
| `data/game_intelligence.json` | Full historical weekly and pregame team efficiency archive, 2023 onward | Research/model data |
| `site/data/game_intelligence_{season}_{week}.json` | Small pregame snapshot for one scheduled week | Loaded only for the selected matchup |
| `data/ngs_stats.json` | Historical NGS passing, receiving and rushing aggregates, 2023 onward | Research/model data |
| `site/data/ngs_current.json` | Current-season NGS player aggregates | Lazy-loaded by the selected matchup preview |
| `data/research/participation/participation_{season}.json` | FTN participation-derived coverage, personnel, pressure and player splits | Research only; CC-BY-SA 4.0 |

The production preview does not load the multi-season archives.

## Team-efficiency definitions

The standard PBP pipeline includes regular-season and postseason scrimmage plays with non-null EPA. It excludes no-play events, kneels and spikes by filtering to pass/run play types.

- **EPA/play:** sum of play EPA divided by eligible plays.
- **Success rate:** successful eligible plays divided by plays with a non-null success indicator.
- **Explosive rate:** explosive plays divided by eligible plays; the source threshold is retained in the aggregation code.
- **Yards/play:** yards gained divided by eligible plays with yards recorded.
- **Pass EPA/dropback:** pass EPA divided by eligible QB dropbacks.
- **Rush EPA/attempt:** rush EPA divided by eligible rushing attempts.
- **Pass/run rate:** eligible dropbacks or rushing attempts divided by eligible plays.
- **Points/drive:** sum of positive changes in `posteam_score_post - posteam_score` assigned to `fixed_drive`, divided by drives with at least one `drive_play_count` play. The defensive-side value is opponent points allowed per drive. Extra-point inclusion follows nflverse's `fixed_drive` assignment.

The compact team vector stores raw sums and denominators, not just rounded rates. The vector schema and field order are defined in `pipeline/game_intelligence.py` and versioned.

## Situational splits

Where the source fields are populated, the archive includes:
- First, second, third and fourth down.
- Early downs; short, medium and long distance; third-and-long.
- Red zone, goal-to-go, inside-own-10 and own/opponent field half.
- Tied, leading, trailing, large-lead and large-deficit score states.
- Shotgun versus non-shotgun.
- No-huddle versus huddle.

**Important:** PBP `shotgun=0` can include pistol formations. The production label is therefore *non-shotgun*, not *under center*. Actual under-center/pistol distinctions require the separately licensed FTN charting fields.

Pregame snapshots use only fully completed prior schedule weeks. Partial current-week PBP is excluded from the pregame view for the current and later scheduled weeks. This avoids leaking partial or in-progress results into upcoming matchups.

## Next Gen Stats

The NGS feed is weekly player-level aggregate data from nflverse, with a week-0 season summary.

- QB: time to throw, intended air yards and completion percentage over expectation.
- RB: rush yards over expected per attempt, attempts against eight or more defenders, and time to line of scrimmage.
- WR/TE: average separation, YAC above expectation and share of intended air yards.

NGS rows are published only for players above source minimum-volume thresholds. A missing player row is unavailable evidence, not zero production. These are weekly aggregates, not play-level coverage splits or individual defender assignments.

## Actual coverage research

The separate FTN participation release contains charted man/zone and coverage labels, defensive/offensive personnel, defenders in the box, number of pass rushers, pressure and player participation. It is joined to PBP on game ID and play ID.

The 2023–2025 archive is stored under `data/research/participation/` with CC-BY-SA 4.0 attribution. It is not imported into the production pipeline and is not served to the public app. Coverage labels such as `COMBO` and `BLOWN` are preserved as charted. Five-plus pass rushers is a rush-count proxy, not an official blitz flag.

## Refresh schedule

- **PBP team efficiency:** existing five-minute update workflow; release timestamp checks prevent unnecessary downloads. Historical backfill runs when the metric schema changes.
- **NGS:** existing five-minute workflow checks the release timestamp; source data itself is updated nightly. Only changed releases are downloaded.
- **Participation research:** isolated workflow, manual dispatch or a research-pipeline code change; no recurring schedule and no production exposure.
- **Pregame snapshots:** rebuilt with the normal pipeline and the latest completed schedule/PBP data.

No new paid service, subscription or recurring expense is introduced.

## Validation

Focused GitHub Actions checks include:
- Python compilation for pipeline and tests.
- JavaScript syntax check for `site/grid.js`.
- EPA/success/denominator aggregation.
- Drive-point scoring and drive denominators.
- Pregame snapshots excluding partial current-week data.
- Postseason accumulation after regular-season data.
- Actual coverage/personnel joins and player splits.
- NGS numeric coercion and GSIS player-ID preservation.

## Not yet implemented / deliberately withheld

- CC-BY-SA coverage and FTN-derived metrics in the public Stix UI, pending a licensing decision.
- Full injury impact across every offensive and defensive position, including unit-with/without analysis.
- Individual pass-block/pass-rush win rates; public pressure/sack measures are not substitutes for proprietary win rates.
- Play-action, RPO, motion and exact defensive coverage tendencies in production.
- Player-versus-coverage splits in the public preview.
- Full weather, rest, travel, prop-line movement and market context in the preview.
- Timestamped immutable pregame preview snapshots for subsequent predictive evaluation.
- Independent validation against a second team-efficiency reference and broader end-to-end mobile/desktop regression testing.

The initial release is a functioning efficiency and NGS foundation, not completion of every research item in the full project brief.
