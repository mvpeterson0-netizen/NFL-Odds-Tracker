import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from pipeline import spread_lock
from pipeline.common import iso

KO = datetime(2026, 12, 6, 18, 0, tzinfo=timezone.utc)


def game(spread, ko=KO):
    return {"game_id": "G", "kickoff_utc": iso(ko), "spread_line": spread}


class SpreadLock(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        p = mock.patch.object(spread_lock, "PATH", Path(d.name) / "spread_locks.csv")
        p.start()
        self.addCleanup(p.stop)

    def test_follows_changes_before_kickoff_then_freezes(self):
        spread_lock.update([game("9.5")], KO - timedelta(days=2))
        spread_lock.update([game("10.5")], KO - timedelta(minutes=5))
        spread_lock.update([game("7")], KO + timedelta(minutes=1))
        locks = spread_lock.load()
        self.assertEqual(locks["G"]["spread_line"], "10.5")
        self.assertEqual(spread_lock.spread_for(game("7"), locks, KO + timedelta(days=1)), 10.5)

    def test_upcoming_game_shows_latest_value(self):
        spread_lock.update([game("9.5")], KO - timedelta(days=2))
        self.assertEqual(spread_lock.spread_for(game("10"), spread_lock.load(), KO - timedelta(days=1)), 10.0)

    def test_read_time_only_refreshes_in_last_hour_when_unchanged(self):
        self.assertEqual(spread_lock.update([game("3")], KO - timedelta(days=2)), 1)
        self.assertEqual(spread_lock.update([game("3")], KO - timedelta(days=1)), 0)
        self.assertEqual(spread_lock.update([game("3")], KO - timedelta(minutes=20)), 1)

    def test_blank_spread_keeps_earlier_reading_and_far_games_ignored(self):
        spread_lock.update([game("3")], KO - timedelta(hours=5))
        spread_lock.update([game("")], KO - timedelta(minutes=10))
        self.assertEqual(spread_lock.load()["G"]["spread_line"], "3")
        self.assertEqual(spread_lock.update([game("3", KO + timedelta(days=30))], KO), 0)

    def test_no_lock_falls_back_to_schedule(self):
        self.assertEqual(spread_lock.spread_for(game("-2.5"), {}, KO + timedelta(days=1)), -2.5)
        self.assertIsNone(spread_lock.spread_for(game(""), {}, KO))


if __name__ == "__main__":
    unittest.main()
