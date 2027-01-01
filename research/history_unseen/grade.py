"""Graded tables for 2023 and 2024 including the 2027-01-01 rushing/passing lines (written beside the old tables, not over them).

    python -m research.history_unseen.grade
"""
from pathlib import Path

from research.history_2024 import graded

OUT = Path(__file__).resolve().parent / "out"

if __name__ == "__main__":
    graded.EXTRA = ("odds_rec", "odds_pass", "odds_rush_pass")
    for season in ("2023", "2024"):
        graded.SEASON = season
        cache = Path(f"/tmp/nflverse_{season}")
        graded.fetch(cache)
        rows, unmatched = graded.build(cache, OUT)
        print(season, len(rows), "graded rows;", len(unmatched), "unmatched")
