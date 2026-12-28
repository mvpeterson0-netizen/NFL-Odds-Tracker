import unittest

from pipeline import matchup


def play(i, off="AAA", de="BBB", **kw):
    r = {"season_type": "REG", "game_id": f"g_{off}_{de}", "play_id": str(i), "posteam": off, "defteam": de, "epa": "0.1"}
    r.update({k: str(v) for k, v in kw.items()})
    return r


def target(i, de, yds, air=5, loc="left", **kw):
    return play(i, de=de, pass_attempt=1, receiver_player_id="WR", air_yards=air, pass_location=loc, receiving_yards=yds, **kw)


class Matchup(unittest.TestCase):
    def test_zone_shares_and_defense_ranks(self):
        rows = [target(i, "BBB", 10) for i in range(9)] + [target(20 + i, "CCC", 2, air=25, loc="right") for i in range(3)]
        out = matchup.compute(rows, [], {"WR": "WR"})
        z = matchup.ZONES
        self.assertEqual(out["p"]["WR"]["z"][z.index("short left")], 0.75)
        self.assertEqual(out["p"]["WR"]["z"][z.index("deep right")], 0.25)
        self.assertEqual(out["def"]["CCC"]["z"][z.index("short left")], 1)  # allowed nothing there: fewest
        self.assertEqual(out["def"]["BBB"]["z"][z.index("short left")], 2)

    def test_run_lanes_use_yard_shares_and_leave_out_kneels(self):
        run = lambda i, loc, gap, yds, **kw: play(i, rush_attempt=1, rusher_player_id="RB", run_location=loc, run_gap=gap, rushing_yards=yds, **kw)
        rows = [run(i, "left", "end", 3) for i in range(10)] + [run(20 + i, "middle", "", 1) for i in range(10)] + [run(50, "middle", "", -1, qb_kneel=1)]
        lanes = matchup.compute(rows, [], {"RB": "RB"})["p"]["RB"]["l"]
        self.assertEqual((lanes[matchup.LANES.index("LE")], lanes[matchup.LANES.index("M")]), (0.75, 0.25))

    def test_blitz_comes_from_charting(self):
        rows = [play(i, qb_dropback=1, passer_id="QB") for i in range(60)]
        ftn = [{"nflverse_game_id": "g_AAA_BBB", "nflverse_play_id": str(i), "n_blitzers": "1" if i < 30 else "0", "n_defense_box": "7", "is_play_action": "FALSE"} for i in range(60)]
        out = matchup.compute(rows, ftn, {"QB": "QB"})
        self.assertEqual(out["p"]["QB"]["q"]["bz"], {"r": 1, "of": 1, "share": 0.5})
        self.assertEqual(out["def"]["BBB"]["s"]["bz"], [1, 1])


if __name__ == "__main__":
    unittest.main()
