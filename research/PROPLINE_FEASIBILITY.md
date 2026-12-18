# PropLine free-tier feasibility test

This experiment is intentionally isolated from Stix production code and data.

## What it tests

- One bulk NFL odds request filtered to DraftKings and all player-prop market keys in PropLine's published NFL catalog.
- Three captures, two minutes apart.
- Market and event coverage, players, both sides, prices, points, player IDs, canonical outcome IDs, DraftKings selection IDs and timestamps.
- Stability of canonical outcome IDs, plus price/line changes between captures.
- Actual daily quota headers (X-Daily-Limit, X-Daily-Used, X-Daily-Remaining, X-Daily-Reset).

The script does not retry failed requests, to avoid unexpected quota use. It stops after a non-200 response. Raw API responses and a quota CSV are uploaded as a 14-day GitHub Actions artifact; nothing is written to Stix's production data or deployed site.

## One-time setup

1. In the repository, open **Settings → Secrets and variables → Actions**.
2. Add a repository secret named **PROPLINE_API_KEY** with the PropLine key value.
3. After this branch is merged, open **Actions → PropLine Free-Tier Feasibility → Run workflow**.
4. Download the run artifact named propline-feasibility-<run_id>.

The GitHub connector used to prepare this experiment cannot write GitHub Actions secrets or dispatch workflows. The API key must be added by the repository owner through GitHub's secret UI. Never commit the key to a file, workflow, issue, or pull request.

## Expected quota use

Three successful board captures should consume three requests. The quota headers report account-wide usage including each request. Compare the first and last X-Daily-Used values; the expected delta across three successful captures is 2 because the first response already includes its own request.

## Interpretation caveats

- The requested market catalog is the complete set of player-prop keys currently listed in PropLine's NFL catalog; not every market is necessarily offered by DraftKings for every event.
- player_id may be null for a player who has not yet been graded/matched in PropLine.
- last_update is market-level. Outcome-level timestamps are separately counted when present.
- A complementary Over/Under pair is grouped by event, market, player identity and line. Some TD/YES markets have Yes/No outcomes or milestone ladders rather than a conventional Over/Under pair.
- This is a feasibility test only. It does not alter the production pipeline, Supabase schema, Stix board or existing The Odds API integration.
