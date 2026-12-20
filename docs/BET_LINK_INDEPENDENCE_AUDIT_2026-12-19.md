# Betting Link Independence Audit — 2026-12-19

## Executive decision

**NO-GO: The Odds API is not removable yet.** The current NFL FanDuel and DraftKings bet-slip URLs are persisted from The Odds API's `includeLinks=true` / `includeSids=true` response. Stix does not generate either sportsbook's deep-link format itself.

A viable replacement has emerged from current PropLine documentation: its `/best-line` endpoint documents per-selection `bet_link` URLs for both DraftKings and FanDuel. Its normal `/odds` endpoint's `includeLinks=true` flag provides generic event-page links, not individual prop selections. The `/best-line` endpoint is documented as Hobby+ for prices; actual link availability under the user's current PropLine plan and NFL market coverage still requires an authenticated live test. No PropLine key was available to this audit, and no live PropLine requests were made.

This branch is an audit/design deliverable only. No production code, workflow, secrets, historical data, deployed site, or production behavior was changed.

## 1. Existing NFL button trace

### Frontend rendering and click handling

- `site/app.js`, `betBox(pid, mid)` (around lines 683–706), renders Over/Under anchor elements.
- It reads `D.links[pid][mid].fanduel` and `.draftkings`.
- FanDuel links are accepted only when the URL matches `https://sportsbook.fanduel.com/addToBetslip?`.
- DraftKings links are accepted only when the URL matches `https://sportsbook.draftkings.com/?outcomes=...`; the DK record must refer to the same Stix game ID as the selected link context.
- For each side, Stix chooses the better available sportsbook: lower line for Over, higher line for Under, then better price when lines tie. The Over and Under buttons may therefore point to different books.
- The anchor's `href` is the final destination. It opens a new tab. A document-level click listener records the user's pick in My Picks; it does not generate or alter the destination URL.
- The bet box is hidden after kickoff or when no acceptable link is available.

### Data path

```
The Odds API event odds response
  includeLinks=true + includeSids=true
        |
pipeline/odds.py::_link_rows()
        |
pipeline/odds.py::save_links()
        |
data/prop_links.csv
        |
pipeline/build.py::bet_links()
        |
site/data/data.json -> D.links
        |
site/app.js::betBox(pid, mid)
        |
anchor href -> sportsbook
```

1. `pipeline/odds.py` requests the event odds endpoint with `includeLinks` and `includeSids` when `LINKS_ENABLED` is true.
2. `_link_rows()` flattens bookmaker, market and outcome fields. It stores Stix game ID, Odds API event ID, capture/kickoff timestamps, sportsbook key, market key, player name, matched GSIS ID, side, point, price, outcome URL/SID, market URL/SID and bookmaker URL/SID.
3. `save_links()` replaces the rows for a game with the latest pull, retaining future-game rows.
4. `pipeline/build.py::bet_links()` reads `data/prop_links.csv`, maps Odds API market keys to Stix market IDs, resolves player identity using GSIS ID or team-scoped name index, chooses a point per player/market/book, and copies the provider-returned outcome URLs into the generated `D.links` structure.
5. `site/app.js` consumes the generated URLs. It does not call The Odds API.

### Provider-specific URL contents

- **FanDuel:** `https://sportsbook.fanduel.com/addToBetslip?marketId=...&selectionId=...`. The current code passes the complete provider-supplied URL through unchanged. The market and selection identifiers are opaque sportsbook IDs; Stix does not append readable player/event/market parameters.
- **DraftKings:** `https://sportsbook.draftkings.com/?outcomes=...`. The current code passes the opaque outcomes token through unchanged. Stix does not synthesize this token.
- Odds API event IDs, outcome SIDs, market SIDs and bookmaker SIDs are stored as provenance/possible crosswalk data; the current NFL URL selection logic does not construct a destination from them.
- DraftKings' bookmaker event-page URL is parsed separately to save a numeric event ID as `ev`; current `betBox()` does not use `ev` to generate the selection URL.
- These are sportsbook-hosted bet-slip links, not Stix affiliate redirects. They are not generic sportsbook landing pages.

### Current persisted sample

The current `main` snapshot of `data/prop_links.csv` contains 1,994 rows:

| Book | Outcome rows | Games represented |
|---|---:|---:|
| DraftKings | 1,086 | 14 |
| FanDuel | 908 | 14 |

Both books have current stored outcome links for passing yards, receiving yards, receptions and rushing yards. DraftKings additionally has passing attempts, passing completions and rushing attempts in this snapshot. The rows include multiple players and games. This is evidence of stored URLs, not evidence that each URL still opens the correct sportsbook selection.

The generated `site/data/data.json` contains 194 player IDs with link objects in this snapshot.

## 2. PropLine link capability assessment

Reviewed official PropLine documentation on 2026-12-19:

- `GET /v1/sports/{sport}/odds?includeLinks=true` adds a bookmaker-level public event-page URL (and, where supported, an app link). This is a **generic event-page destination**, not an individual player-prop selection URL.
- `includeBookIds=true` adds each bookmaker's own `book_event_id` and `book_outcome_id`, plus PropLine's canonical `outcome_id`. These are identity/crosswalk fields; they are not themselves documented as a URL template.
- `GET /v1/sports/{sport}/events/{event_id}/best-line` is documented to add a `bet_link` to individual DraftKings and FanDuel price rows. PropLine describes these as event-page URLs with the selected outcome already on the bet slip. The endpoint's line-shopping/pricing capability is documented as Hobby+; free-tier response behavior for the actual `bet_link` field must be verified with the account/key Stix will use.
- `GET /v1/bet-links/parlay?outcome_ids=...` can return multi-leg bet-slip links for DraftKings and FanDuel (among other supported books). This is not a replacement for the one-selection-per-button path by itself.
- PropLine documents NFL player props for both DraftKings and FanDuel.

### Conclusion by book

| Book | Documented PropLine route | What it provides | Current proof |
|---|---|---|---|
| FanDuel | `/best-line` | Per-selection `bet_link`; generic event URL also on `/odds` | Documentation only; live URL and account-tier test outstanding |
| DraftKings | `/best-line` | Per-selection `bet_link`; generic event URL also on `/odds` | Documentation only; live URL and account-tier test outstanding |

This is materially better than the prior feasibility review: PropLine's current documentation explicitly describes single-selection bet links for both books. However, the exact NFL prop rows, freshness, entitlement, and destination behavior must be tested using Stix's actual PropLine account. Do not reverse-engineer either sportsbook URL from `book_outcome_id`.

Official documentation reviewed:
- https://prop-line.com/docs (Get Odds, Player Props, Best Line, Bet-slip Links)
- https://prop-line.com/recipes (book-ID crosswalk examples)

## 3. Recommended provider-independent design

Keep these concepts separate:

1. **Odds provider observation:** provider name, provider event/market/outcome IDs, bookmaker, line, price, timestamps.
2. **Canonical Stix identity:** Stix game ID, GSIS player ID, Stix market ID, side and point.
3. **Sportsbook identity:** stable Stix key (`fanduel` / `draftkings`), independent of the odds source.
4. **Bet destination:** sportsbook key, URL, destination type, resolver/source, resolved time, freshness/expiry, and verification status.

Recommended destination contract, keyed by Stix identities:

```json
{
  "game_id": "Stix game ID",
  "player_id": "GSIS player ID",
  "market_id": "Stix market ID",
  "book": "fanduel | draftkings",
  "side": "over | under",
  "point": 0,
  "price": 0,
  "destination": {
    "url": "provider-resolved sportsbook URL",
    "type": "direct_selection | event_page | sportsbook_landing",
    "source": "propline | legacy_odds_api | verified_fallback",
    "resolved_at": "ISO-8601",
    "status": "unverified | verified | stale | failed"
  }
}
```

The frontend should consume only this normalized destination contract. It should not know which odds provider supplied the odds or how a sportsbook encodes its URL.

Resolution order:
1. Fresh, validated PropLine single-selection `bet_link` for the exact book/player/market/side.
2. Verified PropLine event-page URL for the same sportsbook event, clearly classified as event-page navigation.
3. A separately verified sportsbook landing page as a last-resort fallback, clearly classified as landing-page navigation.
4. No fabricated URL and no false claim of direct bet placement.

Keep legacy Odds API links as a temporary adapter during migration. Do not use Odds API event IDs or selection IDs in the new canonical contract. Store provider provenance separately from the sportsbook destination.

## 4. Required live validation — not passed

The GitHub repository connection can inspect code and persisted data, but cannot operate an authenticated sportsbook browser/app session or verify that a bet slip visibly contains the intended selection. Web access also could not load the sample sportsbook deep links in this audit environment. Therefore no end-to-end sportsbook click success is claimed.

The following matrix is required for **each** sportsbook, across multiple games and players from multiple teams:

| Market | FanDuel | DraftKings |
|---|---|---|
| Passing yards | Pending | Pending |
| Receiving yards | Pending | Pending |
| Receptions | Pending | Pending |
| Rushing yards | Pending | Pending |

For each cell, test at least one player, and repeat across multiple games/teams. Capture the Stix game/player/market/side, current line/price, resolved URL, timestamp, screenshot, and sportsbook landing result. Confirm event, player, market and side on the slip wherever the sportsbook exposes them.

Classify the outcome:
- **Direct selection:** the intended player/market/side is loaded on the bet slip.
- **Event page:** the correct event opens, but the user must navigate to the prop.
- **Sportsbook landing:** only the sportsbook opens.
- **Failed/stale/wrong selection:** URL fails or loads the wrong event/player/market/side.

A URL that passes a regex or returns an HTTP response is not a successful direct-link test.

## 5. Odds-API-disabled simulation

Not run. No PropLine API key was available to this audit and the GitHub connector cannot dispatch an authenticated Actions workflow or inspect repository secrets.

Before declaring independence, build a non-production configuration that:
- disables all The Odds API keys and blocks outbound requests to `api.the-odds-api.com`;
- ingests PropLine NFL player props and stores provider observations separately;
- resolves PropLine player IDs to Stix GSIS IDs with collision-safe matching;
- maps PropLine event IDs to Stix game IDs using event metadata and native sportsbook event IDs where available;
- maps PropLine market keys to Stix market IDs;
- resolves both sportsbooks' per-selection `bet_link` values and event-page fallbacks;
- builds the board and exercises every button without The Odds API;
- asserts there are no frontend, backend, build, scheduled-job or link-resolution requests requiring The Odds API for the tested NFL workflow.

The PropLine feasibility workflow currently in the repository is a separate DraftKings-only data probe; it does not test FanDuel links, integrate PropLine into production, or simulate an Odds API-disabled Stix board.

## 6. Remaining The Odds API dependencies

| Area | Current dependency | Bet-link relevance |
|---|---|---|
| NFL prop ingestion | `pipeline/run.py` calls `odds.run()`; `pipeline/odds.py` requests live props | Critical: supplies the current odds and current outcome links |
| NFL bet destinations | `data/prop_links.csv` is populated from Odds API `outcome_link` fields | Critical: current source for both buttons |
| Site build | `pipeline/build.py::bet_links()` reads that CSV and emits `D.links` | Critical until destination source is migrated |
| Historical odds | `pipeline/history.py`, `pipeline/history_2025.py` and stored history archives | Research/model continuity; not the direct click handler |
| CFB odds | `pipeline/cfb_odds.py`, `pipeline/cfb.py`, CFB workflow/configuration | Separate product path; not cleared by an NFL-only migration |
| Scheduled workflows | `.github/workflows/update.yml` injects multiple Odds API secrets and exposes Odds API backfill controls | Critical for scheduled NFL ingestion and other Odds API jobs |
| Frontend | `site/app.js` reads generated `D.links`; no direct Odds API request was found in the traced button path | No live frontend API dependency; depends on built destination data |

The current NFL button path has no hidden frontend Odds API fetch: the browser reads static generated `data.json` and follows the anchor URL. However, the data feeding those buttons is Odds-API-derived.

Do not remove historical files, delete captures, remove API secrets, change scheduled jobs, or disable the current production integration as part of this audit.

## 7. Migration readiness scorecard

| Capability | Works without The Odds API today? | Evidence / blocker |
|---|---|---|
| PropLine odds ingestion | No | Isolated feasibility probe exists; no production Stix integration |
| Player identity matching | No | PropLine-to-GSIS crosswalk not implemented/validated |
| Event and market mapping | No | Canonical Stix mappings need validation against PropLine |
| FanDuel button | No | Current destination is copied from Odds API |
| DraftKings button | No | Current destination is copied from Odds API |
| Direct player-prop links | Not yet proven | PropLine documents `/best-line` bet_link for both; live entitlement and URL tests pending |
| Sportsbook landing-page fallback | No | No independent fallback resolver in current NFL betBox |
| Production board rendering | No | Current pipeline's prop observations come from Odds API |
| Research/model data collection | No | Existing historical/live research still has Odds API dependencies |

## 8. Go/no-go and next implementation gate

**NO-GO for cancelling or removing The Odds API.**

The next implementation must:
1. add the provider-neutral destination contract and resolver while retaining the legacy Odds API adapter;
2. add PropLine NFL ingestion and identity/event/market mapping in an isolated test path;
3. request and store PropLine per-selection `bet_link` destinations for FanDuel and DraftKings, with typed event-page fallbacks;
4. add unit/integration tests for mapping, URL host/type validation, stale-link handling and missing destinations;
5. execute the required sportsbook click matrix and Odds-API-disabled board test using a controlled environment;
6. report the evidence and remaining CFB/history/research dependencies before any production cutover.

No production cutover is authorized by this audit.
