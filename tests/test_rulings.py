"""Admin rulings in the pipeline grading (supabase/021_prop_rulings.sql). All data here is SYNTHETIC test stubs."""
import unittest

from pipeline import challenger_report, signals, supa

REC = {"gid": "g1", "pid": "p1", "mid": "rec_yds", "quote": {"line": 40.5, "op": -110, "up": -110}}
ENTRY = {"pid": "p1", "gid": "g1", "mid": "rec_yds", "quote": {"line": 40.5, "op": -110, "up": -120}}


def row(played, act=None, rr=None, final=True):
    m = {}
    if act is not None: m["act"] = act
    if rr: m["rr"] = rr
    return {"final": final, "played": played, "m": {"rec_yds": m}}


class Rulings(unittest.TestCase):
    def test_signals_result(self):
        r = signals._result
        self.assertEqual(r(REC, {"g1": row(False)}), "under")   # did not play counts as 0
        self.assertEqual(r(REC, {"g1": row(False, rr="under")}), "under")
        self.assertEqual(r(REC, {"g1": row(None, rr="over")}), "over")
        self.assertIsNone(r(REC, {"g1": row(None)}))
        self.assertEqual(r(REC, {"g1": row(True, act=50, rr="under")}), "over")   # a real stat beats a ruling
        self.assertEqual(r(REC, {"g1": row(True, act=40.5)}), "push")
        self.assertIsNone(r(REC, {"g1": row(False, rr="under", final=False)}))    # not final: nothing graded

    def test_challenger_report_grade(self):
        g = challenger_report.grade
        rows = lambda x: {("p1", "g1"): x}
        self.assertAlmostEqual(g(ENTRY, {"side": "under"}, rows(row(False))), 100 / 120, places=3)   # did not play: Under wins
        self.assertEqual(g(ENTRY, {"side": "over"}, rows(row(False))), -1.0)                        # ... Over loses
        self.assertIsNone(g(ENTRY, {"side": "under"}, rows(row(None))))                              # unknown (waiting) stays ungraded
        self.assertAlmostEqual(g(ENTRY, {"side": "under"}, rows(row(False, rr="under"))), 100 / 120, places=3)
        self.assertEqual(g(ENTRY, {"side": "over"}, rows(row(False, rr="under"))), -1.0)
        self.assertEqual(g(ENTRY, {"side": "over"}, rows(row(True, act=50, rr="under"))), g(ENTRY, {"side": "over"}, rows(row(True, act=50))))  # a real stat beats a ruling

    def test_read_rulings_without_key_is_empty(self):
        import os
        os.environ.pop("SUPABASE_SERVICE_KEY", None)
        self.assertEqual(supa.read_rulings("nfl", []), {})


if __name__ == "__main__":
    unittest.main()
