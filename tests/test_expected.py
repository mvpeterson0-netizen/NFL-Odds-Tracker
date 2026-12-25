import math
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from pipeline import expected as ex
from pipeline.common import read_json


class ExpectedTest(unittest.TestCase):
    models = read_json(ex.MODEL_PATH, {})

    def test_numbers_sit_on_the_right_facts(self):
        """An export that shifts coefficients by one place gives nonsense signs, so pin the ones that must hold."""
        known = {c for cols in ex.GROUPS.values() for c in cols}
        for k, m in self.models.items():
            self.assertTrue(set(m["coef"]) <= known, k)
            self.assertGreater(m["coef"]["f1_avg3"] + m["coef"]["f1_last"], 0, k)
            if k.startswith(("rec_yds", "rush_RB")):
                self.assertGreater(m["coef"]["f4_out"], 0, k)
                self.assertLess(m["coef"]["f4_ret"], 0, k)
                self.assertGreater(m["coef"]["f2_def"], 0, k)

    def test_predict(self):
        m = {"const": 0.0, "coef": {"a": .1}, "cuts": [20, 40], "lo": [-.3, -.2, -.1], "hi": [.3, .2, .1]}
        e, lo, hi = ex.predict(m, {"a": 1}, 30)
        self.assertAlmostEqual(e, 30 * math.exp(.1))
        self.assertAlmostEqual(lo, 30 * math.exp(-.1))
        self.assertAlmostEqual(hi, 30 * math.exp(.3))

    def test_taken_down_needs_both_books(self):
        head = "game_id,market,gsis_id,book,captured_utc,kickoff_utc,line\n"
        row = "2026_16_A_B,player_rush_yds,{p},{b},{t},2099-01-01T00:00:00Z,{l}\n"
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            (d / "week_16_poll_x.csv").write_text(head + "".join(row.format(p=p, b=b, t=c, l=l) for p, b, c, l in [
                ("1", "draftkings", "2026-12-24T10", "30.5"), ("1", "fanduel", "2026-12-24T10", "30.5"),
                ("1", "draftkings", "2026-12-24T12", ""), ("1", "fanduel", "2026-12-24T12", ""),
                ("2", "draftkings", "2026-12-24T12", ""), ("2", "fanduel", "2026-12-24T12", "9.5")]))
            with mock.patch("pipeline.odds.TRACK_DIR", d), mock.patch.object(ex, "DATA", d):
                self.assertEqual(ex.taken_down(16, datetime(2026, 12, 24, tzinfo=timezone.utc)), {("1", "rush_yds"): "2026-12-24T12"})


if __name__ == "__main__":
    unittest.main()
