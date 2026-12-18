# Betting Link Independence Audit — 2026-12-17

## Status and safety

This is a read-only implementation audit plus a documented migration plan. No production integration, historical data, live workflow, or deployed site was changed. This branch deliberately does not replace link generation or disable The Odds API. A provider cutover is blocked until the controlled sportsbook click tests and PropLine no-Odds-API test environment exist.

## Executive finding

**Neither NFL sportsbook button is currently independent of The Odds API.** The frontend consumes pre-resolved URLs from `D.links`; those URLs are persisted in `data/prop_links.csv` by `pipeline/odds.py` from The Odds API response's bookmaker outcome `link` fields. `pipeline/build.py` copies those URLs into `site/data/data.json`. The frontend does not synthesize a bet URL.

The provider dependency is on the Odds API's optional link-enriched odds response and the resulting `prop_links.csv` dataset, not on the Odds API event ID being embedded in the final URL. `event_id`, `outcome_sid`, market/book SIDs are stored for provenance/possible future use; current NFL button rendering uses the returned `outcome_link` plus Stix player/market/game mapping.

PropLine's previously reviewed NFL odds schema supplies DraftKings odds, event/market/player identifiers, outcome IDs and prices, but no documented FanDuel feed or sportsbook bet URL fields. Therefore it cannot currently be treated as a replacement source for either sportsbook link. A PropLine `outcome_id` / `book_outcome_id` is not evidence that a sportsbook URL can be constructed from it.

## 1. Existing NFL implementation trace

### Frontend render and click

- `site/app.js`, `betBox(pid, mid)` (around lines 673–706), renders the Over/Under anchors.
- It reads `D.links[pid][mid].fanduel` and `.draftkings`.
- FanDuel URLs are accepted only when they match `https://sportsbook.fanduel.com/addToBetslip?`.
- DraftKings URLs are accepted only when they match `https://sportsbook.draftkings.com/?outcomes=...`; DK is also required to match the same Stix game ID as the FanDuel record.
- For each side, Stix chooses the better book by line (lower Over / higher Under), then price if lines tie. It does not guarantee both sides use the same book.
- The anchor itself has the final `href`, opens a new tab, and includes player/market data attributes. The document-level click listener records the pick in My Picks; it does not generate or rewrite the destination URL.
- The box is hidden after kickoff and when no acceptable link is available.

### Backend and persisted data

1. `pipeline/odds.py` requests the Odds API event odds endpoint with `includeLinks=true` and `includeSids=true`.
2. `_link_rows()` flattens bookmaker/market/outcome records. It saves:
   - Stix `game_id`, Odds API `event_id`, pull/capture/kickoff timestamps;
   - bookmaker key, market key, player description, matched GSIS player ID;
   - side, point, price;
   - provider-supplied `outcome_link` and `outcome_sid`;
   - optional market and bookmaker links/SIDs.
3. `save_links()` persists the rows to `data/prop_links.csv`. Link capture is wrapped as optional: failure is logged and does not fail the odds pull.
4. `pipeline/build.py::bet_links()` reads the latest eligible rows for upcoming games, maps market keys to Stix market IDs, and resolves player IDs from GSIS match or the team-scoped name index. It selects one point per player/market/book (preferring a two-sided point closest to even money), then copies each side's `outcome_link` into the built site data.
5. The generated `site/data/data.json` exposes these as `D.links`, which `site/app.js` consumes.

### Provider-specific identifiers and URL content

- FanDuel: current URL contains `marketId` and `selectionId` query parameters. The current builder passes the complete provider-supplied URL through unchanged. The player, event, market, and side are encoded indirectly by those sportsbook identifiers; Stix does not add readable player/event/market parameters.
- DraftKings: current URL contains an opaque `outcomes` token. The current builder passes it through unchanged. It is not built from Stix player/game/market IDs.
- Odds API `event_id`: saved in the CSV but not used by the NFL `bet_links()` URL selection logic.
- Odds API outcome SIDs: saved but not used to generate the NFL URL.
- DraftKings event-page link: the builder separately extracts a numeric DK event ID into `entry.ev` from `book_link`; the current NFL bet-box logic does not use `ev` to create the outcome URL.
- These are direct sportsbook bet-slip links as supplied by the provider, not Stix affiliate redirects and not generic landing pages.

### Current data snapshot (repository main at audit time)

The committed `data/prop_links.csv` contains 1,928 rows: 1,070 DraftKings and 858 FanDuel. All 1,928 rows have an outcome URL, an outcome SID, and a matched GSIS player ID. Markets represented include passing yards, receiving yards, receptions, rushing yards, plus passing attempts/completions and rushing attempts. This proves the repository has populated link records; it does **not** prove the links still resolve, open the correct bet, or work in the native sportsbook apps.

## 2. PropLine replacement assessment

Previously reviewed PropLine NFL odds response fields include bookmaker/market/player identifiers, player IDs, outcome names, points/prices, timestamps and outcome identifiers (including optional bookmaker outcome identifiers). The documented response reviewed for this audit did not expose FanDuel data or a verified sportsbook bet URL.

- **DraftKings odds ingestion:** PropLine can provide the odds observations for DraftKings, subject to production ingestion and matching validation.
- **DraftKings bet link:** not established. A PropLine outcome identifier is not interchangeable with the Odds API's DraftKings `outcome_link` token. No URL-generation format has been verified.
- **FanDuel odds or bet link:** not established by the reviewed PropLine schema.
- **No verified independent link integration:** repository inspection found the NFL link pipeline described above; no separate provider-independent resolver is used by the NFL buttons.

Do not infer or reverse-engineer URL formats from sample identifiers. Any direct-link generation must be based on a documented, authorized interface and tested in real sportsbook sessions.

## 3. Recommended target architecture

Separate four concepts and persist them independently:

1. **Odds observation:** provider, provider event/market/outcome IDs, bookmaker, price, point, capture time.
2. **Canonical Stix identity:** GSIS player ID, Stix game ID, Stix market ID, side and point.
3. **Sportsbook identity:** canonical sportsbook key (FanDuel / DraftKings), distinct from odds provider.
4. **Bet destination:** resolver source, sportsbook, URL, URL type (direct selection / event page / landing page), resolved time, expiry/status, and evidence/test status.

The frontend should call one provider-neutral Stix link resolver contract, e.g. a stored `bet_destinations` object keyed by Stix game/player/market/book/side. The resolver may return a verified direct bet-slip URL, a verified event page, or a safe sportsbook landing page. It must never fabricate deep links. The resolver should not need The Odds API credentials or event IDs.

PropLine odds ingestion should update only odds observations. It must not own the bet destination contract. Existing Odds API-derived URLs can remain as a temporary link source during the migration, but should be migrated into the independent destination store before the Odds API is removed. Preserve provenance and timestamps.

For DraftKings specifically, the current opaque `outcomes` link appears tied to the exact market/outcome selection and the code comments warn that it may stop working when the line/market changes. For FanDuel, the code comments record a prior manual test where a slip URL continued to show the current line after a line move; that is a single historical test, not a current guarantee.

## 4. Required controlled tests — NOT YET PASSED

The GitHub repository connector can inspect source and persisted records but cannot execute the site in a real browser, authenticate to sportsbook apps, or observe the user's sportsbook session. No claim of end-to-end click success is made in this audit.

Before either button is considered proven, run a controlled test with The Odds API disabled in a non-production environment and PropLine data loaded. Use multiple current NFL games and players from multiple teams. For both books, cover passing yards, receiving yards, receptions and rushing yards. Record each test row with Stix game/player/market/side, displayed line, destination URL/type, click timestamp, landing result, sportsbook event/player/market confirmation, and screenshot/evidence. Test both web and native-app behavior if app opening is a requirement.

A valid landing page is not a direct prop link. Classify each result:
- **Direct selection:** opens the intended event/player/market/side on the slip.
- **Event page:** opens the correct event but requires the user to find the player/market.
- **Sportsbook landing page:** opens the book only; no event/prop correctness is established.
- **Failed/stale:** invalid, unavailable, wrong event/player/market, or stale selection.

Also run a static and runtime no-Odds-API test: remove the key from the isolated test environment, block requests to `api.the-odds-api.com`, and verify the site still renders PropLine props, identities and links. Search workflow secrets, scheduled jobs, CFB paths, build inputs and frontend assets separately; an NFL-only cutover does not automatically remove CFB or historical/research dependencies.

## 5. Current dependency classification

| Capability | Current state | Odds API independent today? |
|---|---|---|
| PropLine odds ingestion | API feasibility/prototype previously tested; production pipeline not established by this audit | Not yet |
| Player identity matching | Existing Odds API path uses GSIS/name-index matching; PropLine player-ID mapping still needs validated crosswalk | No |
| Event and market mapping | Existing NFL builder maps Odds API market keys and Stix game IDs; PropLine mapping still needs validation | No |
| FanDuel button | Direct URL copied from Odds API outcome link | No |
| DraftKings button | Direct URL copied from Odds API outcome link | No |
| Direct player-prop links | Current links exist, but both rely on Odds API-supplied URLs; PropLine direct-link support not documented | No |
| Sportsbook landing-page fallback | Not implemented as a provider-independent fallback in NFL betBox | No |
| Production board rendering | NFL board data build currently invokes Odds API pulls in scheduled pipeline; frontend reads generated JSON | No |
| Research/model data collection | Historical captures and current pipeline include Odds API; other data sources are separate | No |

## 6. Remaining Odds API dependencies / removal blockers

- `pipeline/run.py` calls `odds.run()` and `history.run()` and passes live API keys; the same pipeline also calls `cfb.run()` and CFB history, which retain Odds API usage.
- `.github/workflows/update.yml` injects multiple Odds API secrets and documents CFB Odds API backfills.
- `pipeline/odds.py` owns NFL live prop pulls, bookmaker observations, and link capture; `includeLinks/includeSids` is the source for the current sportsbook bet destinations.
- `data/prop_links.csv` is the current source of NFL direct bet links; removing or ceasing to refresh it without migrating destinations will cause the bet buttons to disappear as games/links expire.
- `pipeline/build.py::bet_links()` reads that provider-derived file and builds `D.links`.
- CFB has a separate Supabase-backed link flow (`site/cfb-picks.js`, `pipeline/cfb.py`, and the CFB links migration); it must be audited separately before claiming all Stix betting buttons are provider-independent.
- UI/footer text and documentation identify The Odds API as the line source.
- Historical odds/prop captures are retained in repo data; do not delete them as part of migration.

## 7. Go/no-go

**NO-GO for removing The Odds API.** The source audit proves the existing NFL buttons directly depend on URLs captured from The Odds API. PropLine's documented odds identifiers do not establish equivalent URL capability. Neither sportsbook has passed the requested live click tests in an Odds-API-disabled test environment. No production changes were made.

Next implementation milestone: add the provider-neutral destination schema/resolver and an isolated test harness, preserve the current link source as a legacy adapter, then run the full sportsbook matrix. Do not cut over until the strict completion criteria in the migration request are satisfied.
