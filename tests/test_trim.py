"""Line trimming and game-day polling. All data here is SYNTHETIC test stubs; they check logic only."""
import os
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from pipeline import odds, trim


def row(cap, line, pt="poll", player="A", over=-110, under=-110, ko="2026-12-27T18:00:00Z"):
    return {"game_id": "g", "book": "draftkings", "market": "m", "player_book_name": player, "captured_utc": cap,
            "kickoff_utc": ko, "line": line, "over_price": over, "under_price": under, "pull_type": pt}


def at(h, line, **kw):
    return row(f"2026-12-22T{h:02d}:00:00Z", line, **kw)


class Day(unittest.TestCase):
    def test_keeps_first_last_high_and_low(self):
        rows = [at(12, 50.5), at(13, 51.5), at(14, 55.5), at(15, 52.5), at(16, 51.5)]
        self.assertEqual([r["line"] for r in trim.trim_day(rows, date(2026, 12, 22))], [50.5, 55.5, 51.5])

    def test_unmoved_line_keeps_two(self):
        rows = [at(12, 50.5), at(13, 50.5, over=-120), at(14, 50.5)]
        self.assertEqual(len(trim.trim_day(rows, date(2026, 12, 22))), 2)

    def test_other_days_and_pregame_untouched(self):
        rows = [row(f"2026-12-23T{h}:00:00Z", 50.5) for h in (12, 13, 14)] + [at(h, 50.5, pt="pregame") for h in (12, 13, 14)]
        self.assertEqual(trim.trim_day(rows, date(2026, 12, 22)), rows)

    def test_latest_full_pull_stays(self):
        rows = [at(12, 50.5), at(13, 49.5, pt="track"), at(14, 50.5), at(15, 50.5), at(16, 50.5)]
        self.assertIn(rows[1], trim.trim_day(rows, date(2026, 12, 22)))


class Week(unittest.TestCase):
    def test_open_close_high_and_low(self):
        rows = [at(12, 50.5), at(13, 45.5), at(14, 48.5), at(15, 52.5), at(16, 49.5)]
        kept = trim.trim_week(rows)
        self.assertEqual([r["line"] for r in kept], [50.5, 45.5, 52.5, 49.5])
        self.assertEqual(trim.trim_week(kept), kept)

    def test_rows_after_kickoff_are_not_the_close(self):
        rows = [at(12, 50.5), at(13, 51.5), row("2026-12-27T19:00:00Z", 60.5)]
        self.assertEqual([r["line"] for r in trim.trim_week(rows)], [50.5, 51.5])


class GameDay(unittest.TestCase):
    def test_interval_follows_the_central_date(self):
        now = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)
        self.assertEqual(odds.poll_interval(now + timedelta(hours=5), now), odds.GAMEDAY_INTERVAL)  # 7 PM CT tonight
        self.assertEqual(odds.poll_interval(now + timedelta(days=1), now), odds.POLL_INTERVAL)

    def test_other_books_only_each_half_hour(self):
        due = [m for m in range(0, 60, 5) if odds.other_books_due(datetime(2026, 12, 24, 20, m, 45, tzinfo=timezone.utc))]
        self.assertEqual(due, [0, 30])
