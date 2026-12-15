# Multi-factor signal mining (chat 1: table, factors, checks, timing)

Study design: project doc `claude/signal-mining-plan-2026-12-14.md`. Chat 2 (search) is done; results are in `results/` and in the project doc.

```
python -m research.signal_mining.build      # needs the nflverse files in /tmp/nfl_cache (see research/three_season/refresh.py)
python -m research.signal_mining.factors    # factor matrix, coverage.csv, FACTORS.md
python -m research.signal_mining.verify     # 30 random rows re-read from raw odds and nflverse
python -m research.signal_mining.test_search
python -m research.signal_mining.timing --floor 10
```

The nflverse files also needed: stats/snaps/roster for 2022 and 2023, which refresh.py does not all download.

## Definitions that are choices
- Line: DraftKings, else FanDuel. 2023-25: the ~3 h snapshot; 2026: each book's first pregame capture (the app's rule).
- "Last N games" means games played (stat line or an offensive snap), regular season, can span seasons.
- "His last line / streak" means his earlier posted lines in the same season.
- QB pass line: the team's highest posted passing-yards line in that game.
- Slot: rank by recent snap share among same-position teammates who have a line in that game.
- "Teammate missing": had a line in the team's previous game, has none in this one.
- Spread, total, implied points: nflverse closing-type. Wind and temperature: observed (nflverse 2023-25;
  the app's weather.csv where nflverse is blank in 2026). All flagged hindsight.
- International stadiums have no surface value, so they are neither grass nor turf.
- Not included: injury report, rain, line movement within the week.

## Chat 2: search
```
python -m research.signal_mining.run all     # about 6 min on 2 cores (AVX-512); finished units in /tmp/signal_mining/run are skipped
python -m research.signal_mining.test_mine   # engine vs brute force
python -m research.signal_mining.report      # writes results/summary.json, candidates.csv, rotation.csv
```
Delete /tmp/signal_mining/run after changing factors or data: finished units are not re-checked against them.
Candidate ids: S<size><M main | T thin><rank by z>.
