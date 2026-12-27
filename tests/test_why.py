import tempfile
import unittest
from pathlib import Path

from pipeline import why
from pipeline.common import read_json


def site():
    """Two receivers: the second is out this week, so the first one's line rose."""
    def lined(v, **k):
        return {"lstat": "ok", "line": v, "book": "DraftKings", **k}

    def row(wk, v, **k):
        return {"wk": wk, "team": "AAA", "gid": f"g{wk}", "played": True if wk < 3 else None, "m": {"rec_yds": lined(v)}, **k}

    qb = {"wk": 0, "team": "AAA", "m": {"pass_yds": lined(220.5)}}
    return {
        "current_week": 3,
        "players": [{"id": "1", "name": "Al Smith", "pos": "WR"}, {"id": "2", "name": "Bo Smith", "pos": "WR"},
                    {"id": "3", "name": "Cy Jones", "pos": "QB"}],
        "rows": {"1": [row(2, 40.5), row(3, 60.5)], "2": [row(2, 70.5), row(3, 70.5, inj="Out (Knee)")],
                 "3": [{**qb, "wk": w, "played": True if w < 3 else None} for w in (2, 3)]},
        "games": {f"g{w}": {"home": "AAA", "away": "BBB", "wk": w, "spread": 3.0, "total": 44.5, "final": w < 3} for w in (2, 3)},
    }


class WhyTest(unittest.TestCase):
    def test_model_signs(self):
        m = read_json(why.MODEL_PATH, {})
        self.assertEqual(set(m), set(why.GROUP))
        self.assertLess(m["pass_yds"]["coef"]["out"], 0)   # a quarterback without a receiver: down, and up when one returns
        self.assertGreater(m["pass_yds"]["coef"]["ret"], 0)
        self.assertGreater(m["pass_yds"]["coef"]["pts"], 0)
        for k, v in ((k, m[k]) for k in ("rec_yds", "rush_yds")):
            self.assertGreater(v["coef"]["out"], 0, k)     # a teammate going out can only raise a line
            self.assertLess(v["coef"]["ret"], 0, k)        # and one coming back can only lower it

    def test_teammate_out_is_counted_in_yards(self):
        with tempfile.TemporaryDirectory() as t:
            got = why.build(site(), [], path=Path(t) / "why.json")
        one = got["1"]["rec_yds"]
        self.assertNotIn("2", got)                         # ruled out: no pop-up of his own
        row = next(r for r in one["rows"] if r["t"] == "Bo Smith out")
        self.assertGreater(row["y"], 0)
        self.assertEqual(one["rows"][-1]["t"], "Game script")
        self.assertEqual((one["l0"], one["l1"]), (40.5, 60.5))

    def test_new_role_is_not_called_high(self):
        d = site()
        d["rows"]["1"] = [{**d["rows"]["1"][0], "wk": w, "snap": n} for w, n in ((-1, 5), (0, 5), (1, 60), (2, 70))] + [d["rows"]["1"][1]]
        d["rows"]["2"][1]["inj"] = ""
        with tempfile.TemporaryDirectory() as t:
            one = why.build(d, [], path=Path(t) / "why.json")["1"]["rec_yds"]
        self.assertTrue(one["new_role"])
        self.assertIsNone(one["flag"])
        self.assertIn("New role, hard to size", [r["t"] for r in one["rows"]])

    def test_split_adds_up(self):
        m = {"const": 0.0, "coef": {"a": .2, "b": -.1}}
        y, gap = why.split(m, {"a": 1, "b": 1}, 50, 60)
        self.assertAlmostEqual(50 + sum(y.values()) + gap, 60)


if __name__ == "__main__":
    unittest.main()
