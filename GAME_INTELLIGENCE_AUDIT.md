# Game Intelligence — repository audit (2026-12-19)

## Executive summary

Stix already has a game-grid experience and a first-generation matchup preview. The safest implementation path is to extend `site/grid.js` and the existing `pipeline/run.py` / `pipeline/build.py` data flow. Do not create a separate application, second scheduler, new paid service, or replacement odds integration.

The repository is a static JavaScript application deployed with GitHub Pages. The scheduled update workflow runs the Python pipeline, rebuilds `site/data/data.json`, commits generated data, and deploys the site. The existing update workflow runs every five minutes. The app refreshes its data stamp every five minutes as well.

## Existing board-grid interaction

- `site/index.html` loads `grid.js` and `grid.css` as part of the existing app.
- `site/app.js` routes `#/grid` to `window.STIX_GRID.view()`, then calls `window.STIX_GRID.bind()`.
- The app owns shared selection state `S.game`; its existing generic `[data-gid]` click handler sets `S.game` and re-renders.
- `site/grid.js` already filters to `S.game` and renders a `preview(g)` below the selected game's two team rows.
- Before this change, the matchup heading itself was not an interactive control, and the grid view had no explicit return-to-all-games control.
- The feature branch now makes the matchup heading a keyboard-accessible game-selection button and adds an `All matchups` return control. This extends the existing route and state; it does not create a new page.

## Source-of-truth inventory

| Area | Existing implementation | Status / action |
|---|---|---|
| Schedule and game identity | `pipeline/nflverse.py`, `data/schedule.csv`, `D.games` | Reuse. Game IDs and kickoff metadata are already normalized. |
| Weekly player statistics | nflverse `stats_player` download for current `SEASON`; `pipeline/build.py` | Reuse player IDs and player stats. Historical team/player splits need a separate PBP-derived aggregate. |
| Next Gen Stats | `pipeline/ngs.py`; nflverse `nextgen_stats` release | Added. Stores 2023+ passing/receiving/rushing weekly aggregates and serves only current-season NGS rows to the preview. Uses GSIS IDs. |
| Snap counts | nflverse `snap_counts`; `pipeline/nflverse.py`; `data/slots.csv` | Reuse. Existing data includes offense/defense participation percentages, but no OL/DL win rates. |
| Injuries | nflverse official injury reports for current season; ESPN status notes | Expand nflverse injury coverage to all listed positions. ESPN helper currently limits itself to QB/RB/WR/TE and its own source comments flag unofficial endpoints and restrictive Terms. |
| Depth charts and rosters | nflverse depth charts and weekly rosters | Reuse; current downloader loads the current season only. |
| Game script | `pipeline/script.py`, `data/game_script.json` | Reuse existing score-state, neutral pass-rate, and lead/trail duration work. Current implementation downloads the current season's PBP, not a 2023+ historical archive. |
| Receiving detail | `pipeline/rec_detail.py`, `data/rec_detail.json` | Reuse for supported player-level play-by-play details. |
| Team defensive ranks | `pipeline/defense.py`, included in site data | Reuse for existing opponent rankings; expand with PBP team-efficiency measures. |
| Weather | `pipeline/weather.py`, `data/weather.csv`, `data/weather_hourly.json` | Reuse Open-Meteo data, including kickoff forecasts/observations and roof handling. |
| Odds and props | `pipeline/odds.py`, `data/prop_captures.csv`, `data/prop_links.csv`, `data/history_2023/`, `history_2024/`, `history_2025/` | Reuse without changing The Odds API, capture schedules, or bet-link generation. Historical folders are odds/prop captures, not historical PBP. |
| Player game context | `data/game_script.json`, `data/slots.csv`, `data/schedule.csv` | Reuse. |
| Supabase | `supabase/001_*.sql` through `024_*.sql`; `pipeline/supa.py` | Existing migrations primarily cover accounts, picks, CFB, reviews, and admin functions. No existing Game Intelligence analytics schema was identified. Avoid touching user/account tables. |
| Automation | `.github/workflows/update.yml`, `pipeline/run.py` | Reuse existing five-minute workflow; add only bounded, idempotent steps. |
| UI | `site/grid.js`, `site/grid.css`, `site/app.js` | Reuse current board grid, app state, CSS variables, and responsive patterns. |

## Data currently absent or incomplete

1. **Historical play-by-play team efficiency:** the current PBP consumer `pipeline/script.py` downloads the current season's nflverse PBP and stores derived game-script values. No raw or derived team efficiency archive for 2023–2025 was found in the repository. The existing `data/history_2023`–`history_2025` folders are prop-history captures.
2. **FTN charting:** no FTN charting downloader or stored FTN charting dataset was found.
3. **Next Gen Stats:** now ingested through `pipeline/ngs.py`. The initial audit found no integration; the current implementation downloads all three documented nflverse releases, stores 2023+ historical rows in `data/ngs_stats.json`, and exposes current-season rows in `site/data/ngs_current.json`.
4. **Actual coverage labels:** no dependable, licensed play-level coverage classification source was found in the repository. Do not infer Cover 1/2/3/4/6 from blitz, box count, or other proxies.
5. **Offensive/defensive line win rates:** no charted pass-block or pass-rush win-rate feed was found. Pressure and sack outcomes may be computed as clearly labeled proxies, not win rates.
6. **Historical full-position injury impact:** current injury ingestion and display are incomplete for the requested position groups. The official nflverse injury dataset is the preferred starting point; ESPN's current helper is not a suitable historical all-position source.

## Free source investigation

### nflverse play-by-play

- Public, downloadable play-by-play is the best foundation for 2023 onward team efficiency and situational splits.
- The repository already downloads the current season's PBP in `pipeline/script.py`, but only retains derived game-script outputs.
- Add a one-time 2023–current historical aggregation and retain compact, versioned derived data. Continue updating only the current season after backfill.
- Candidate fields include EPA, success, down, yards to go, yardline, play type, score differential, pass/rush, shotgun and no-huddle. The production aggregate now calculates points per drive (offensive points divided by drives with at least one scrimmage play), shotgun/non-shotgun and no-huddle/huddle efficiency splits plus pass/run rates. PBP's `shotgun=0` can include pistol, so the UI deliberately says non-shotgun rather than claiming every such play was under center. Each metric declares its denominator and null handling.
- Play action, RPO, motion, and some pressure/formation charting fields come from the separate FTN charting/participation products, not the standard CC-BY PBP file. Those remain research-only unless the licensing choice is resolved.

### FTN charting and play participation

- nflverse publishes a smaller FTN charting subset from 2022 onward. Its documented fields include QB location (under center/shotgun/pistol), backfield count, defensive box count, no-huddle, motion, play action, screen, RPO, QB out of pocket, interception-worthy throws, catchable/contested/drop indicators, read progression, QB sneaks, blitzers, and pass rushers.
- The smaller FTN charting subset does not itself provide actual coverage-shell labels.
- **Separate, higher-value discovery:** nflverse also publishes `pbp_participation_YYYY.csv` (and Parquet) through the `pbp_participation` release. The documented loader joins on `nflverse_game_id + play_id` and exposes `defense_man_zone_type`, `defense_coverage_type`, `offense_personnel`, `defense_personnel`, `defenders_in_box`, `number_of_pass_rushers`, `was_pressure`, `route`, and player participation IDs.
- Implemented an isolated `pipeline/participation_research.py` downloader/aggregator and manual/code-change-triggered `.github/workflows/participation-research-backfill.yml`. It joins the participation release to PBP and stores derived team coverage/personnel/pressure plus QB, receiver and RB splits under `data/research/participation/`. It is not imported by the production update job and never writes to `site/data`.
- The initial research backfill completed successfully for all three published seasons. Coverage-label completeness among dropbacks with participation records was 99.6% (2023), 99.8% (2024) and 99.9% (2025). This is field completeness, not a claim that the source labels are error-free.
- Coverage labels include `COVER_0`, `COVER_1`, `COVER_2`, `2_MAN`, `COVER_3`, `COVER_4`, `COVER_6`, `COVER_9`, `COMBO`, and `BLOWN`. Preserve the source labels; do not force COMBO/BLOWN into a conventional shell.
- Participation data from 2023 onward is courtesy of FTN and is published after all postseason games are completed. As of this audit, released seasons include 2023, 2024 and 2025; 2026 participation data should not be assumed available until after the 2026 postseason.
- The participation dataset is CC-BY-SA 4.0. ShareAlike can require adaptations and published derivatives to carry the same license. It is suitable for a separate research pipeline now, but keep its derived metrics out of the production UI until the licensing implications for Stix are explicitly resolved.
- The field `number_of_pass_rushers` is not identical to an official blitz flag. A threshold such as 5+ rushers must be labeled a proxy, not an exact blitz rate.

### Next Gen Stats

- Implemented direct downloads from the `nextgen_stats` release: `ngs_passing.csv.gz`, `ngs_receiving.csv.gz`, and `ngs_rushing.csv.gz`. Each file is small (roughly 0.3–1.0 MB compressed) and the release updates nightly.
- Historical target 2023 onward is retained in `data/ngs_stats.json`; current-season player rows are served separately in `site/data/ngs_current.json` and loaded only when a matchup preview is opened.
- Passing fields include average time to throw, intended/completed air yards, aggressiveness, expected completion percentage and completion percentage over expectation.
- Receiving fields include average cushion/separation, average YAC, expected YAC, YAC above expectation, target share of intended air yards, targets, receptions and yards.
- Rushing fields include expected rush yards, rush yards over expected/per attempt, efficiency, average time to line of scrimmage and percentage of attempts against eight or more defenders.
- These are weekly player-level aggregates, not event-level tracking observations. Week 0 is the regular-season aggregate. NGS only publishes players above minimum attempt/target/carry thresholds, so a missing row is not zero production.
- The preview displays season-to-date NGS metrics for the slotted QB, RBs, WRs and TE, including sample counts. It does not claim NGS provides play-level coverage or individual defender assignments.
- The release is published through nflverse's CC-BY 4.0 data distribution; attribution is retained as NFL Next Gen Stats via nflverse. nflverse notes that it does not warrant upstream rights or provide legal advice, so this is a source-license assessment rather than a legal opinion.

### Coverage and line metrics

- Actual play-level man/zone and coverage labels are available through the nflverse participation release for 2023 onward, subject to CC-BY-SA 4.0 and postseason publication timing.
- Coverage frequency and player-vs-coverage splits can be calculated in a separate research dataset by joining participation to nflverse PBP on `nflverse_game_id + play_id`.
- Use pressure rate, number of pass rushers, box counts and personnel as separate measures. Do not equate 5+ pass rushers with a charted blitz label.
- No charted pass-block win-rate or pass-rush win-rate field was found in these public datasets. Pressure/sack outcomes remain statistical proxies, not win rates.

## Existing board-grid interaction identified

The existing entry point is in `site/grid.js` on the `#/grid` route:
- Matchup selection uses the existing `data-gd-game` control and `S.game` selected-game state.
- The selected game is resolved from `D.games[S.game]`.
- The existing `preview(g)` renderer already owns the inline matchup detail area.
- The implementation extends that preview in place and keeps the current route/state model; it does not introduce a separate application or navigation route.

## Implemented in main

- Added direct, keyboard-accessible matchup selection to the existing grid header and an `All matchups` return control.
- Added lazy loading of only the selected matchup's week file after a game is selected, with loading and unavailable-data states. The public site does not download the full multi-season archive.
- Added a responsive team-efficiency comparison in the existing preview: offense versus opponent defense for EPA/play, success rate, explosive rate, passing EPA/dropback, rushing EPA/attempt, plus expandable early-down, third-and-long, red-zone, short-yardage and neutral-script splits.
- Added `pipeline/pbp.py` as a shared cached nflverse PBP downloader and refactored the existing game-script job to use the same downloaded bytes without changing its calculation logic.
- Added `pipeline/game_intelligence.py` to aggregate 2023–current weekly offense/defense team efficiency and pregame season-to-date snapshots. It retains denominators, uses compact 21-value vectors, and records the source timestamp and CC-BY 4.0 attribution. It includes down/distance, red-zone, goal-to-go, field-position, score-state, shotgun/non-shotgun and no-huddle/huddle splits, pass/run rates, and points per drive/points allowed per drive. The complete archive stays in `data/game_intelligence.json`; the public site receives small per-week pregame files only.
- Added `pipeline/ngs.py` to ingest free weekly NGS passing/receiving/rushing aggregates and a lazy-loaded player-level NGS section in the selected-game preview.
- Added unit tests for offense/defense aggregation, denominators, and exclusion of the selected week from pregame snapshots.
- Wired the archive into the existing five-minute pipeline. The first scheduled run after deployment will backfill missing seasons 2023–2025 plus the current season; later runs refresh the current season only when nflverse's PBP timestamp changes.
- Historical data is **not yet populated on the live site** because this feature branch has not been merged/deployed. No historical backfill has been executed from this branch.
- Kept the existing grid, app state, route, player cards, odds, and sportsbook links. No new API, service, subscription, database mutation, or recurring job was introduced.

## Remaining implementation sequence

1. Add independent reference validation for the PBP-derived efficiency and drive-level metrics.
2. Expand injury ingestion to all position groups and add evidence-based unit-with/without impact calculations.
3. Expand the selected-game preview with player role/usage context, injury impact, weather/rest, current/opening prop-market movement and matchup-specific evidence.
4. Add pregame preview snapshots and completeness/confidence metadata.
5. Decide whether the public Stix application can comply with CC-BY-SA 4.0 before exposing actual coverage, play-action, motion, RPO or FTN-derived player splits.
6. Validate historical coverage, sample-size thresholds, player/team identity, and regression behavior for the existing bet links and board interactions.

## Backfill results verified (2026-12-19)

### Team efficiency archive

The first production pipeline run completed successfully and populated `data/game_intelligence.json`:

| Season | Weeks present | Historical coverage |
|---|---:|---|
| 2023 | 22 | Complete regular season plus postseason |
| 2024 | 22 | Complete regular season plus postseason |
| 2025 | 22 | Complete regular season plus postseason |
| 2026 | 15 | Current season through the latest published PBP week |

The complete archive is approximately 24.4 MB. The current season's scheduled pregame snapshots are available for weeks 1–18; weeks 15–18 currently use the same completed-week cutoff because week 15 has not finished. The public app receives only the selected week's pregame file (about 194 KB for the current late-season snapshot); it does not download the full multi-season archive.

### Next Gen Stats archive

- `data/ngs_stats.json`: approximately 6.8 MB, 2023 onward.
- `site/data/ngs_current.json`: approximately 1.36 MB for the current season, lazy-loaded after a matchup is selected.
- Current-season rows present at backfill: 456 passing, 1,078 receiving and 468 rushing rows; week-0 season summaries include 36 QBs, 116 receivers and 46 rushers.
- These are source-published player rows, not a claim that every rostered player has a qualifying NGS sample.

### Participation / actual coverage research

The separate CC-BY-SA research backfill completed and populated all published seasons:

| Season | Defenses | Player IDs with a QB/target/rush split | Joined dropbacks | Coverage label present |
|---|---:|---:|---:|---:|
| 2023 | 32 | 590 | 20,728 | 99.6% |
| 2024 | 32 | 605 | 20,007 | 99.8% |
| 2025 | 32 | 610 | 19,737 | 99.9% |

Coverage completeness is the share of joined dropbacks with a non-empty charted coverage label. It measures field availability, not label accuracy. Raw source categories `COMBO` and `BLOWN` are retained. 2026 participation data is not expected until after the 2026 postseason.

## Cost and compatibility

- New paid services: **$0**.
- New recurring costs: **$0**.
- Existing odds provider: unchanged.
- FanDuel/DraftKings bet-link code: unchanged.
- Existing Supabase tables: unchanged.
