# Injury & Personnel Intelligence — implementation status

## Scope and guardrails

This work extends the existing Stix Board / Game Intelligence architecture. It does not create a second application, change prop calculations, replace odds providers, alter FanDuel or DraftKings links, or add paid services.

## Existing infrastructure audited on main (2026-12-19)

| Capability | Existing source / code | Current limitation |
|---|---|---|
| Official injury report and practice status | `pipeline/nflverse.py` downloads the current-season nflverse `injuries` release | The live `Data` object indexes current season only; no retained multi-season archive or immutable report revisions |
| Player identity | GSIS IDs in injury, roster, stats and snap-count rows; PFR-to-GSIS mapping in `Data` | Some snap rows can remain unmapped; name matching must remain ambiguity-safe |
| Weekly roster status | nflverse `weekly_rosters` | Current season only in the main build; distinguish roster `INA` from a report designation |
| Depth charts | nflverse `depth_charts` | Current pipeline filters to QB/RB/WR/TE; no all-position depth-role view |
| Snap counts | nflverse `snap_counts` | Current-season ingestion in main build; historical seasons need explicit retrieval for impact analysis |
| Player stats | nflverse `stats_player` | Current-season ingestion in main build; historical player-game data is available separately |
| ESPN injury/news helper | `pipeline/espn.py` | Unofficial undocumented endpoint; only QB/RB/WR/TE; source comments flag automated-access Terms concerns; not suitable as the authoritative archive |
| Existing UI injury notes | `pipeline/build.py` player updates and `site/grid.js` preview | Preview only displays injuries for slotted skill-position players; no comprehensive unit-level availability panel |
| Automation | `.github/workflows/update.yml`, every five minutes; `pipeline/run.py` | Reuse this workflow and source timestamp checks; do not add a new frequent scheduler |
| Supabase | SQL migrations `001`–`024`, `pipeline/supa.py` | Repository inspection found no Game Intelligence injury schema. Live Supabase tables were not directly inspectable through the repository audit; no database migration was made. |

## Source availability and coverage

The nflverse injuries release currently publishes annual CSV assets for 2023, 2024, 2025 and 2026. Its documented fields include GSIS player ID, team, position, primary/secondary injury details, practice status and official game report status. The upstream loader documentation says injury data is available since 2009, but this Stix phase targets 2023 onward to align with the existing Game Intelligence archive.

Source: [nflverse injuries release](https://github.com/nflverse/nflverse-data/releases/tag/injuries)  
Loader documentation: [nflreadr load_injuries](https://github.com/nflverse/nflreadr/blob/main/R/load_injuries.R)

The 2023–2026 injury files are CC-BY 4.0 in the nflverse distribution. Preserve attribution. This is not a legal opinion about upstream rights.

## Implemented in this branch

### Historical official injury archive

- New `pipeline/injury_intel.py`.
- Downloads 2023 through current-season official injury-report files from the existing nflverse release.
- Reuses the current-season `nflverse.download("injuries")` cache rather than independently downloading that season again.
- Validates the stable identity and team/week/position columns before writing.
- Retains all positions present in the source; does not filter to skill positions.
- Stores full season files under `data/injury_intel/seasons/`.
- Stores timestamped immutable deltas under `data/injury_intel/snapshots/{season}/` when the current-season release changes. A changed report row is retained as a new version rather than overwriting the prior snapshot.
- Writes source timestamp, coverage counts and position inventory to `data/injury_intel/index.json`.
- Hooks into the existing five-minute update workflow only when the injury release timestamp changes or the archive has not yet been initialized.
- Failures are non-fatal to the main data update; previous archive files remain intact.
- No new API, paid service, subscription or recurring expense.

### Not yet implemented

- Historical game-day inactive list as a separately sourced official feed.
- Wednesday/Thursday/Friday report versions if the upstream release does not retain each intraday version; the new snapshots preserve only versions actually observed by Stix when the upstream release timestamp changes.
- Historical all-position roster/depth/snap archives and replacement-role analysis.
- With/without impact estimates and confounder-adjusted unit comparisons.
- Prop opportunity redistribution and preview UI integration.
- End-to-end validation against official team PDFs and the live mobile/desktop app.

## Board grid error investigation (2026-12-19)

The screenshot message is emitted by the catch around `window.STIX_GRID.view()` in `site/app.js`. That means the grid's synchronous render threw a JavaScript exception; it is not the normal loading state for the lazily fetched weekly efficiency JSON or NGS file. The main data file and current week schedule were present in the audited repository, and the latest inspected scheduled update workflow run completed successfully. This narrows the issue to a front-end runtime/rendering path but does not identify the exact exception. The browser console stack trace is needed before making a targeted fix; do not mask it as an expected feature-incomplete state.
