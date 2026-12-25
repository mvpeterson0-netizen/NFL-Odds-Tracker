import unittest

from pipeline import pace


def play(gid, qtr, gsr, **kw):
    r = {"season_type": "REG", "game_id": gid, "qtr": str(qtr), "game_seconds_remaining": str(gsr), "result": "3"}
    r.update({k: str(v) for k, v in kw.items()})
    return r


G1, G2 = "2026_01_AAA_BBB", "2026_02_AAA_CCC"


class Pace(unittest.TestCase):
    def test_receiving_running_total_and_catch_count(self):
        rows = [play(G1, 1, 3500, receiver_player_id="WR", complete_pass=1, receiving_yards=12),
                play(G1, 1, 3400, receiver_player_id="WR", complete_pass=0),                      # target, no catch
                play(G1, 2, 1700, receiver_player_id="WR", complete_pass=1, receiving_yards=-2)]
        self.assertEqual(pace.compute(rows)["WR"], {"g": G1, "rec": [[100, 12], [1900, 10]]})

    def test_only_the_most_recent_game_is_kept(self):
        rows = [play(G1, 1, 3500, receiver_player_id="WR", complete_pass=1, receiving_yards=5),
                play(G2, 1, 3000, receiver_player_id="WR", complete_pass=1, receiving_yards=7)]
        self.assertEqual(pace.compute(rows)["WR"], {"g": G2, "rec": [[600, 7]]})

    def test_passing_and_rushing_series_for_one_player(self):
        rows = [play(G1, 1, 3500, passer_player_id="QB", pass_attempt=1, complete_pass=1, passing_yards=20),
                play(G1, 1, 3400, rusher_player_id="QB", rush_attempt=1, rushing_yards=6)]
        e = pace.compute(rows)["QB"]
        self.assertEqual((e["pass"], e["rush"]), ([[100, 20]], [[200, 6]]))

    def test_sacks_two_point_tries_and_unfinished_games_are_skipped(self):
        rows = [play(G1, 1, 3500, receiver_player_id="WR", complete_pass=1, sack=1, receiving_yards=9),
                play(G1, 1, 3400, receiver_player_id="WR", complete_pass=1, two_point_attempt=1, receiving_yards=2),
                dict(play(G2, 1, 3000, receiver_player_id="WR", complete_pass=1, receiving_yards=7), result="")]
        self.assertEqual(pace.compute(rows), {})

    def test_overtime_continues_past_sixty_minutes(self):
        rows = [play(G1, 5, 500, receiver_player_id="WR", complete_pass=1, receiving_yards=30)]
        self.assertEqual(pace.compute(rows)["WR"]["rec"], [[3700, 30]])

    def test_targeted_but_no_catch_in_latest_game_gives_no_entry(self):
        rows = [play(G1, 1, 3500, receiver_player_id="WR", complete_pass=1, receiving_yards=5),
                play(G2, 1, 3000, receiver_player_id="WR", complete_pass=0)]
        self.assertNotIn("WR", pace.compute(rows))

    def test_previous_game_kept_only_for_the_welcome_player(self):
        pid = pace.KEEP_PREV[0]
        rows = [play(g, 1, 3500 - i * 100, receiver_player_id=who, complete_pass=1, receiving_yards=10 + i)
                for i, g in enumerate((G1, G2)) for who in (pid, "WR")]
        got = pace.compute(rows)
        self.assertEqual(got[pid], {"g": G2, "rec": [[200, 11]], "prev": {"g": G1, "rec": [[100, 10]]}})
        self.assertEqual(got["WR"], {"g": G2, "rec": [[200, 11]]})

    def test_previous_game_kept_when_the_newest_has_no_catch(self):
        pid = pace.KEEP_PREV[0]
        rows = [play(G1, 1, 3500, receiver_player_id=pid, complete_pass=1, receiving_yards=10), play(G2, 1, 3500, receiver_player_id=pid, complete_pass=0)]
        self.assertEqual(pace.compute(rows)[pid], {"g": G2, "prev": {"g": G1, "rec": [[100, 10]]}})


if __name__ == "__main__":
    unittest.main()
