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
3. **Next Gen Stats:** no NGS downloader or stored NGS data was found. nflverse documents public aggregate NGS tables, but the repository does not currently ingest them.
4. **Actual coverage labels:** no dependable, licensed play-level coverage classification source was found in the repository. Do not infer Cover 1/2/3/4/6 from blitz, box count, or other proxies.
5. **Offensive/defensive line win rates:** no charted pass-block or pass-rush win-rate feed was found. Pressure and sack outcomes may be computed as clearly labeled proxies, not win rates.
6. **Historical full-position injury impact:** current injury ingestion and display are incomplete for the requested position groups. The official nflverse injury dataset is the preferred starting point; ESPN's current helper is not a suitable historical all-position source.

## Free source investigation

### nflverse play-by-play

- Public, downloadable play-by-play is the best foundation for 2023 onward team efficiency and situational splits.
- The repository already downloads the current season's PBP in `pipeline/script.py`, but only retains derived game-script outputs.
- Add a one-time 2023–current historical aggregation and retain compact, versioned derived data. Continue updating only the current season after backfill.
- Candidate fields include EPA, success, down, yards to go, yardline, play type, score differential, pass/rush, shotgun, no-huddle, and play-action fields where present. Each metric must declare its denominator and null handling.

### FTN charting

- nflverse publishes FTN charting from 2022 onward and documents a charting turnaround within approximately 48 hours.
- Documented fields include QB location (under center/shotgun/pistol), backfield count, defensive box count, no-huddle, motion, play action, screen, RPO, QB out of pocket, interception-worthy throws, catchable/contested/drop indicators, read progression, QB sneaks, blitzers, and pass rushers.
- The published license is CC-BY-SA 4.0, not the CC-BY 4.0 license used by most other nflverse datasets. ShareAlike can require adaptations and published derivatives to carry the same license. Keep FTN-derived metrics in a separate research pipeline until the production licensing choice is explicitly resolved; do not quietly mix them into the public product.
- The documented FTN subset does not provide actual defensive coverage shell labels. Blitzers/pass rushers and box counts are not coverage classifications.

### Next Gen Stats

- nflverse documents aggregate NGS tables including time to throw, intended/completed air yards, aggressiveness, completion percentage, expected completion percentage and CPOE, plus rushing/receiving tracking-derived measures where published.
- These are aggregate weekly/season tables, not a guaranteed public event-level tracking feed. Ingest only documented downloadable releases; do not scrape the NFL site or imply that aggregate NGS fields give play-by-play coverage labels.

### Coverage and line metrics

- No verified, free, dependable, historically complete 2023+ source for actual Cover 0/1/2/2-Man/3/4/6 labels was identified in the repository or the source documentation reviewed.
- Until a licensed source is found, coverage frequency and player-vs-coverage splits remain unavailable. Do not fabricate labels.
- Use pressure rate, sacks, box counts and blitz rate as separate measurable tendencies, with source and denominator attached.
- Do not label pressure/sack proxies as pass-rush win rate or pass-block win rate.

## Initial implementation on this branch

- Added direct, keyboard-accessible matchup selection to the existing grid header and an `All matchups` return control.
- Added lazy loading of the Game Intelligence archive only after a matchup is selected, with loading and unavailable-data states.
- Added a responsive team-efficiency comparison in the existing preview: offense versus opponent defense for EPA/play, success rate, explosive rate, passing EPA/dropback, rushing EPA/attempt, plus expandable early-down, third-and-long, red-zone, short-yardage and neutral-script splits.
- Added `pipeline/pbp.py` as a shared cached nflverse PBP downloader and refactored the existing game-script job to use the same downloaded bytes without changing its calculation logic.
- Added `pipeline/game_intelligence.py` to aggregate 2023–current weekly offense/defense team efficiency and pregame season-to-date snapshots. It retains denominators, uses compact 21-value vectors, and records the source timestamp and CC-BY 4.0 attribution.
- Added unit tests for offense/defense aggregation, denominators, and exclusion of the selected week from pregame snapshots.
- Wired the archive into the existing five-minute pipeline. The first scheduled run after deployment will backfill missing seasons 2023–2025 plus the current season; later runs refresh the current season only when nflverse's PBP timestamp changes.
- Historical data is **not yet populated on the live site** because this feature branch has not been merged/deployed. No historical backfill has been executed from this branch.
- Kept the existing grid, app state, route, player cards, odds, and sportsbook links. No new API, service, subscription, database mutation, or recurring job was introduced.

## Remaining implementation sequence

1. Validate the PBP aggregation against independent team-efficiency references and run the new unit tests.
2. Add FTN as an isolated research-only ingestion option, with license metadata and no production exposure until cleared.
3. Ingest documented free NGS aggregate releases where downloadable and map player IDs using GSIS IDs.
4. Expand injury ingestion to all position groups and add evidence-based unit-with/without impact calculations.
5. Add defensive tendencies, pressure/blitz splits, player-level usage/performance splits, weather/rest/travel context, and existing prop-market movement to the preview.
6. Add pregame preview snapshots and completeness/confidence metadata.
7. Validate historical coverage, sample-size thresholds, player/team identity, and regression behavior for the existing bet links and board interactions.

## Cost and compatibility

- New paid services: **$0**.
- New recurring costs: **$0**.
- Existing odds provider: unchanged.
- FanDuel/DraftKings bet-link code: unchanged.
- Existing Supabase tables: unchanged.
