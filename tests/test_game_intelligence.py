import unittest

from pipeline.game_intelligence import build_season, compute


def play(week, offense, defense, play_type, epa, yards, success, down=1, to_go=10,
         score_diff=0, qb_dropback="0", rush_attempt="0"):
    return {
        "season_type": "REG", "week": str(week), "posteam": offense, "defteam": defense,
        "play_type": play_type, "epa": str(epa), "yards_gained": str(yards),
        "success": str(success), "down": str(down), "ydstogo": str(to_go),
        "score_differential": str(score_diff), "yardline_100": "50", "goal_to_go": "0",
        "qb_dropback": qb_dropback, "rush_attempt": rush_attempt, "qb_scramble": "0",
    }


class GameIntelligenceTests(unittest.TestCase):
    def test_offense_and_defense_efficiency_and_denominators(self):
        rows = [
            play(1, "AAA", "BBB", "pass", 1.0, 25, 1, qb_dropback="1"),
            play(1, "AAA", "BBB", "run", -0.5, 2, 0, rush_attempt="1"),
        ]
        weekly = compute(rows)
        offense = weekly[1]["AAA"]["offense"]["overall"]
        defense = weekly[1]["BBB"]["defense"]["overall"]
        self.assertEqual(offense["plays"], 2)
        self.assertEqual(offense["epa"], 0.5)
        self.assertEqual(offense["success_n"], 2)
        self.assertEqual(offense["explosive"], 1)
        self.assertEqual(offense["dropbacks"], 1)
        self.assertEqual(offense["rushes"], 1)
        self.assertEqual(defense["plays"], 2)
        self.assertEqual(defense["epa"], 0.5)

    def test_pregame_snapshot_excludes_selected_week(self):
        rows = [
            play(1, "AAA", "BBB", "pass", 1.0, 25, 1, qb_dropback="1"),
            play(2, "AAA", "BBB", "run", -1.0, 1, 0, rush_attempt="1"),
        ]
        result = build_season(compute(rows))
        self.assertEqual(result["pregame"]["1"], {})
        pre_week_2 = result["pregame"]["2"]["AAA"]["offense"]["overall"]
        self.assertEqual(pre_week_2["plays"], 1)
        self.assertEqual(pre_week_2["epa_per_play"], 1.0)
        self.assertEqual(result["weekly"]["2"]["AAA"]["offense"]["overall"]["plays"], 1)

    def test_small_sample_rates_are_not_hidden_or_fabricated(self):
        result = build_season(compute([
            play(1, "AAA", "BBB", "pass", 0.25, 4, 1, qb_dropback="1")
        ]))
        metric = result["weekly"]["1"]["AAA"]["offense"]["overall"]
        self.assertEqual(metric["plays"], 1)
        self.assertEqual(metric["success_rate"], 1.0)
        self.assertEqual(metric["explosive_rate"], 0.0)
        self.assertIsNone(metric["rush"]["epa_per_rush"])


if __name__ == "__main__":
    unittest.main()
