# Game Intelligence regression tests: efficiency, coverage joins, and NGS normalization.
import unittest

from pipeline.game_intelligence import add_upcoming_pregame_snapshot, build_season, compute
from pipeline.participation_research import aggregate
from pipeline.ngs import _coerce_row
from pipeline.injury_intel import _records, _fingerprint


def play(week, offense, defense, play_type, epa, yards, success, down=1, to_go=10,
         score_diff=0, qb_dropback="0", rush_attempt="0"):
    return {
        "season_type": "REG", "week": str(week), "posteam": offense, "defteam": defense,
        "play_type": play_type, "epa": str(epa), "yards_gained": str(yards),
        "success": str(success), "down": str(down), "ydstogo": str(to_go),
        "score_differential": str(score_diff), "yardline_100": "50", "goal_to_go": "0",
        "qb_dropback": qb_dropback, "rush_attempt": rush_attempt, "qb_scramble": "0",
        "shotgun": "1", "no_huddle": "0",
    }


class GameIntelligenceTests(unittest.TestCase):
    def test_offense_and_defense_efficiency_and_denominators(self):
        rows = [
            play(1, "AAA", "BBB", "pass", 1.0, 25, 1, qb_dropback="1"),
            play(1, "AAA", "BBB", "run", -0.5, 2, 0, rush_attempt="1"),
        ]
        weekly = compute(rows)
        offense_groups = weekly[1]["AAA"]["offense"]
        offense = offense_groups["overall"]
        defense = weekly[1]["BBB"]["defense"]["overall"]
        self.assertEqual(offense["plays"], 2)
        self.assertEqual(offense["epa"], 0.5)
        self.assertEqual(offense["success_n"], 2)
        self.assertEqual(offense["explosive"], 1)
        self.assertEqual(offense["dropbacks"], 1)
        self.assertEqual(offense["rushes"], 1)
        self.assertEqual(offense_groups["shotgun"]["plays"], 2)
        self.assertEqual(offense_groups["huddle"]["plays"], 2)
        self.assertEqual(defense["plays"], 2)
        self.assertEqual(defense["epa"], 0.5)

    def test_postseason_week_pregame_carries_regular_season_forward(self):
        regular = play(18, "AAA", "BBB", "pass", 0.5, 12, 1, qb_dropback="1")
        postseason = play(19, "AAA", "BBB", "pass", -0.2, 4, 0, qb_dropback="1")
        postseason["season_type"] = "POST"
        weekly = compute([regular, postseason])
        result = build_season(weekly)
        add_upcoming_pregame_snapshot(result, weekly, [
            {"type": "REG", "wk": 18, "final": True},
            {"type": "POST", "wk": 19, "final": True},
            {"type": "POST", "wk": 20, "final": False},
        ])
        before_playoffs = result["pregame"]["19"]["AAA"]["o"]["overall"]
        before_round_2 = result["pregame"]["20"]["AAA"]["o"]["overall"]
        self.assertEqual(before_playoffs[0], 1)
        self.assertEqual(before_round_2[0], 2)

    def test_upcoming_week_snapshot_excludes_partial_current_week(self):
        week_15 = play(15, "AAA", "BBB", "pass", 0.5, 12, 1, qb_dropback="1")
        week_16_partial = play(16, "AAA", "BBB", "run", -0.2, 2, 0, rush_attempt="1")
        raw = compute([week_15, week_16_partial])
        result = build_season(raw)
        next_week = add_upcoming_pregame_snapshot(result, raw, [
            {"type": "REG", "wk": 15, "final": True},
            {"type": "REG", "wk": 16, "final": False},
            {"type": "REG", "wk": 17, "final": False},
        ])
        self.assertEqual(next_week, 16)
        snapshot = result["pregame"]["16"]["AAA"]["o"]["overall"]
        self.assertEqual(snapshot[0], 1)
        self.assertEqual(snapshot[1], 0.5)
        future_snapshot = result["pregame"]["17"]["AAA"]["o"]["overall"]
        self.assertEqual(future_snapshot[0], 1)

    def test_points_per_drive_uses_drive_count_and_score_changes(self):
        first = play(1, "AAA", "BBB", "pass", 0.5, 20, 1, qb_dropback="1")
        first.update({"game_id": "2026_01_AAA_BBB", "fixed_drive": "1", "drive_play_count": "2",
                      "posteam_score": "0", "posteam_score_post": "6"})
        extra_point = {
            "season_type": "REG", "week": "1", "posteam": "AAA", "defteam": "BBB",
            "play_type": "extra_point", "game_id": "2026_01_AAA_BBB", "fixed_drive": "1",
            "drive_play_count": "2", "posteam_score": "6", "posteam_score_post": "7",
        }
        second_drive = play(1, "AAA", "BBB", "run", -0.2, 1, 0, rush_attempt="1")
        second_drive.update({"game_id": "2026_01_AAA_BBB", "fixed_drive": "2", "drive_play_count": "1",
                             "posteam_score": "7", "posteam_score_post": "7"})
        weekly = compute([first, extra_point, second_drive])
        offense = weekly[1]["AAA"]["offense"]["drive_summary"]
        defense = weekly[1]["BBB"]["defense"]["drive_summary"]
        self.assertEqual(offense["drives"], 2)
        self.assertEqual(offense["drive_points"], 7.0)
        self.assertEqual(offense["drive_points"] / offense["drives"], 3.5)
        self.assertEqual(defense["drive_points"], 7.0)

    def test_pregame_snapshot_excludes_selected_week(self):
        rows = [
            play(1, "AAA", "BBB", "pass", 1.0, 25, 1, qb_dropback="1"),
            play(2, "AAA", "BBB", "run", -1.0, 1, 0, rush_attempt="1"),
        ]
        result = build_season(compute(rows))
        self.assertEqual(result["pregame"]["1"], {})
        pre_week_2 = result["pregame"]["2"]["AAA"]["o"]["overall"]
        self.assertEqual(pre_week_2[0], 1)
        self.assertEqual(pre_week_2[1] / pre_week_2[0], 1.0)
        self.assertEqual(result["weekly"]["2"]["AAA"]["o"]["overall"][0], 1)


    def test_ngs_row_coercion_preserves_gsis_and_numeric_metrics(self):
        row = _coerce_row({
            "season": "2025", "week": "0", "player_gsis_id": "00-0031234",
            "avg_time_to_throw": "2.71", "completion_percentage_above_expectation": "4.5",
            "player_display_name": "Test Quarterback", "attempts": "210",
        })
        self.assertEqual(row["season"], 2025)
        self.assertEqual(row["week"], 0)
        self.assertEqual(row["player_gsis_id"], "00-0031234")
        self.assertEqual(row["avg_time_to_throw"], 2.71)
        self.assertEqual(row["attempts"], 210)

    def test_actual_coverage_and_personnel_join(self):
        pbp_rows = {
            ("2023_01_AAA_BBB", "1"): {
                "season_type": "REG", "posteam": "AAA", "defteam": "BBB", "play_type": "pass",
                "qb_dropback": "1", "qb_scramble": "0", "pass_attempt": "1", "rush_attempt": "0",
                "passer_player_id": "QB001", "passer_player_name": "Quarterback One",
                "receiver_player_id": "WR001", "receiver_player_name": "Receiver One",
                "rusher_player_id": "", "rusher_player_name": "", "epa": "0.5", "success": "1",
                "yards_gained": "12", "air_yards": "7", "complete_pass": "1",
            },
            ("2023_01_AAA_BBB", "2"): {
                "season_type": "REG", "posteam": "AAA", "defteam": "BBB", "play_type": "run",
                "qb_dropback": "0", "qb_scramble": "0", "pass_attempt": "0", "rush_attempt": "1",
                "passer_player_id": "", "passer_player_name": "", "receiver_player_id": "",
                "receiver_player_name": "", "rusher_player_id": "RB001", "rusher_player_name": "Runner One",
                "epa": "0.2", "success": "1", "yards_gained": "5", "air_yards": "", "complete_pass": "0",
            },
        }
        participation = [
            {"nflverse_game_id": "2023_01_AAA_BBB", "play_id": "1", "defense_coverage_type": "COVER_1",
             "defense_man_zone_type": "MAN", "number_of_pass_rushers": "5", "defenders_in_box": "7",
             "was_pressure": "true", "defense_personnel": "4 DL, 2 LB, 5 DB", "offense_personnel": "1 RB, 1 TE, 3 WR"},
            {"nflverse_game_id": "2023_01_AAA_BBB", "play_id": "2", "defense_coverage_type": "",
             "defense_man_zone_type": "", "number_of_pass_rushers": "4", "defenders_in_box": "8",
             "was_pressure": "false", "defense_personnel": "4 DL, 3 LB, 4 DB", "offense_personnel": "1 RB, 1 TE, 3 WR"},
        ]
        result = aggregate(2023, participation, pbp_rows)
        defense = result["teams"]["BBB"]
        self.assertEqual(defense["dropbacks"], 1)
        self.assertEqual(defense["coverage"]["COVER_1"]["n"], 1)
        self.assertEqual(defense["man_zone"]["MAN"], 1)
        self.assertEqual(defense["pressure_rate"], 1.0)
        self.assertEqual(defense["five_plus_rusher_rate"], 1.0)
        self.assertEqual(result["players"]["QB001"]["qb_by_coverage"]["COVER_1"]["n"], 1)
        receiver = result["players"]["WR001"]["targets_by_coverage"]["COVER_1"]
        self.assertEqual(receiver["catch_rate"], 1.0)
        self.assertEqual(receiver["air_yards_per_target"], 7.0)
        self.assertEqual(result["players"]["RB001"]["rushes_by_box"]["8_plus"]["n"], 1)

    def test_small_sample_rates_are_not_hidden_or_fabricated(self):
        result = build_season(compute([
            play(1, "AAA", "BBB", "pass", 0.25, 4, 1, qb_dropback="1")
        ]))
        metric = result["weekly"]["1"]["AAA"]["o"]["overall"]
        self.assertEqual(metric[0], 1)
        self.assertEqual(metric[2] / metric[3], 1.0)
        self.assertEqual(metric[6] / metric[5], 0.0)
        self.assertEqual(metric[15], 0.0)
        self.assertEqual(metric[14], 0)

    def test_injury_archive_preserves_all_position_groups_and_gsis_ids(self):
        rows = [
            {"season": "2026", "week": "15", "team": "BUF", "gsis_id": "00-001", "position": "OT",
             "full_name": "Tackle One", "practice_status": "DNP", "report_status": "Questionable"},
            {"season": "2026", "week": "15", "team": "BUF", "gsis_id": "00-002", "position": "CB",
             "full_name": "Corner One", "practice_status": "Full", "report_status": ""},
            {"season": "2026", "week": "15", "team": "BUF", "gsis_id": "00-003", "position": "K",
             "full_name": "Kicker One", "practice_status": "", "report_status": "Out"},
            {"season": "2026", "week": "15", "team": "BUF", "gsis_id": "", "position": "WR",
             "full_name": "No ID", "practice_status": "Limited", "report_status": "Questionable"},
        ]
        result = _records(rows, 2026)
        self.assertEqual(len(result), 3)
        self.assertEqual({r["position"] for r in result}, {"OT", "CB", "K"})
        self.assertEqual(result[0]["gsis_id"], "00-001")
        self.assertEqual(result[0]["practice_status"], "DNP")

    def test_injury_report_revision_has_distinct_immutable_fingerprint(self):
        first = {"gsis_id": "00-001", "week": "15", "report_status": "Questionable"}
        revised = {"gsis_id": "00-001", "week": "15", "report_status": "Out"}
        self.assertNotEqual(_fingerprint(first), _fingerprint(revised))


if __name__ == "__main__":
    unittest.main()
