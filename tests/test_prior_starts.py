import unittest

from pipeline.nflverse import prior_season_starts


def g(season, typ, h, a):
    return {"season": str(season), "game_type": typ, "home_qb_id": h, "away_qb_id": a}


class PriorStarts(unittest.TestCase):
    def test_counts_regular_season_starts_of_the_given_season_only(self):
        rows = [g(2025, "REG", "A", "B"), g(2025, "REG", "A", "C"), g(2025, "POST", "A", "B"),
                g(2024, "REG", "A", "B"), g(2026, "REG", "A", "B")]
        self.assertEqual(prior_season_starts(rows, 2025), {"A": 2, "B": 1, "C": 1})

    def test_blank_starter_ids_are_skipped(self):
        self.assertEqual(prior_season_starts([g(2025, "REG", "", " ")], 2025), {})


if __name__ == "__main__":
    unittest.main()
