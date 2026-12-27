import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

from pipeline import line_flags as lf


def site(line=60.5, final=False, act=None, played=None):
    m = {"lstat": "ok" if final else "pending", "line": line, "act": act,
         "snaps": [{"line": line, "op": -110, "up": -120}]}
    return {"current_week": 3, "players": [{"id": "1", "name": "Al Smith"}],
            "rows": {"1": [{"wk": 3, "gid": "g", "played": played, "m": {"rec_yds": m}}]},
            "games": {"g": {"ko": "2026-12-27T18:00:00Z", "final": final}}}


def entry(line, gap):
    return {"1": {"rec_yds": {"a": 2, "l0": 40.5, "l1": line, "gap": gap, "flag": "hi", "book": "DraftKings"}}}


def at(hour):
    return datetime(2026, 12, 27, hour, tzinfo=timezone.utc)


class LineFlagsTest(unittest.TestCase):
    def run_week(self, finish):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "f.json"
            lf.update(site(60.5), entry(60.5, 12), [], now=at(15), path=p)
            lf.update(site(55.5), entry(55.5, 3), [], now=at(17), path=p)     # still updated under 5 yards
            lf.update(site(70.5), entry(70.5, 30), [], now=at(19), path=p)    # after kickoff: ignored
            return lf.update(finish, {}, [], now=at(23), path=p)

    def test_first_and_last_line_graded(self):
        r, = self.run_week(site(55.5, final=True, act=58, played=True))
        self.assertEqual((r["first_line"], r["last_line"], r["first_under"]), (60.5, 55.5, -120))
        self.assertEqual((r["first_result"], r["last_result"]), ("Under", "Over"))

    def test_did_not_play_is_void(self):
        r, = self.run_week(site(55.5, final=True, played=False))
        self.assertEqual(r["last_result"], "Void")

    def test_small_gap_never_starts_a_row(self):
        with tempfile.TemporaryDirectory() as t:
            self.assertEqual(lf.update(site(), entry(60.5, 4), [], now=at(15), path=Path(t) / "f.json"), [])

    def test_failed_read_saves_nothing(self):
        with mock.patch.object(lf.supa, "read_signal_research", return_value=("error", None)), \
                mock.patch.object(lf.supa, "sync_signal_research") as sync:
            lf.update(site(), entry(60.5, 12), [], now=at(15))
        sync.assert_not_called()

    def test_with_the_key_it_goes_to_the_admin_table(self):
        with mock.patch.object(lf.supa, "read_signal_research", return_value=("absent", None)), \
                mock.patch.object(lf.supa, "sync_signal_research") as sync, \
                mock.patch.object(lf, "write_json") as local:
            lf.update(site(), entry(60.5, 12), [], now=at(15))
        self.assertEqual(sync.call_args[0][0][0]["id"], "line_flags")
        local.assert_not_called()


if __name__ == "__main__":
    unittest.main()
