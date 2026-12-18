# Offensive Play-Caller Metadata (2023–2026)

## Purpose
Week-level offensive play-caller attribution for Stix player-prop research. This dataset identifies the person reported to call offensive plays, not merely the person holding the offensive coordinator title.

## Files
- `data/play_callers_weekly.csv`: expanded one row per team per regular-season week, 2023–2026.
- `data/play_callers_intervals.csv`: compact source intervals used to construct the weekly file.

## Provenance
Primary compilation: [Two-Minute Drill — The Play-Callers](https://2mindrills.com/play-callers). The page provides team, side, caller, week ranges and source links, with historical coverage by season. Its notes explicitly distinguish confirmed, shared and unconfirmed assignments. This Stix export includes offense only.

## Important caveats
- This is a research starting dataset, not a claim that every row is equally certain. Confidence is `high`, `medium`, or `low`; see source_note.
- `medium` means the attribution is supported by a season-level play-caller compilation or widely reported role, but not necessarily a direct team announcement.
- `high` is used for reported midseason handoffs or clearly documented changes.
- Las Vegas 2024 Week 10 is explicitly marked `UNRESOLVED_TRANSITION` because the source compilation assigns Luke Getsy through Week 9 and Scott Turner from Week 11. Do not silently fill the gap.
- 2026 rows are populated only through Week 16, the current-season horizon for this snapshot. Future weeks are not fabricated.
- Some source ranges in the source compilation span weeks not yet played at the snapshot date; this export clips 2026 at Week 16.
- Team abbreviations use Stix/nflverse-style codes: LA = Los Angeles Rams; LAC = Los Angeles Chargers.
- Regular-season weeks only. Playoffs are not included.
- A caller change does not necessarily imply a scheme change or a change in every offensive tendency.
- For modeling, use confidence and change indicators; do not treat uncertain/shared attributions as hard ground truth.

## Suggested join
Join `season`, `week`, and `team_abbr` to Stix game/player-prop data. Add:
- `play_caller_changed_this_week`: 1 when caller differs from prior week for the same team/season.
- `weeks_with_current_caller`: consecutive weeks since current caller began.
- `caller_confidence_weight`: high=1.0, medium=0.75, low=0.4; unresolved rows should be excluded.

## Attribution guidance for Claude / future researchers
Read this file before conducting coaching/play-caller analyses. Preserve the weekly granularity. Never infer a caller solely from the OC title if the actual play caller is unknown. If new reporting contradicts an entry, update the affected week range, retain the previous attribution in git history, and cite the new source URL in the row.

## Snapshot
Generated 2026-12-17. Source page accessed 2026-12-17.
