"""Last line before kickoff (Michael 2026-12-24). SYNTHETIC rows; logic only."""
import tempfile
import unittest
from pathlib import Path

from pipeline import build, odds
from pipeline.common import append_csv

KO = "2026-12-25T01:15:00Z"


def row(book, line, cap):
    return {"game_id": "G", "gsis_id": "P", "market": "M", "book": book, "line": line, "captured_utc": cap,
            "over_price": "-110", "under_price": "-110"}


class LastLine(unittest.TestCase):
    def last(self, rows):
        p = Path(tempfile.mkdtemp()) / "w.csv"
        append_csv(p, rows, odds.CAPTURE_FIELDS)
        return build.last_lines([p], {"G": KO}).get(("G", "P", "M"), {})

    def lines(self, caps, rows):
        return {c["book"]: float(c["line"]) for c in build.newest_per_book(caps, self.last(rows))}

    def test_each_book_newest_before_kickoff(self):
        caps = [row("draftkings", "29.5", "2026-12-24T21:56:45Z"), row("fanduel", "28.5", "2026-12-24T21:56:45Z")]
        checks = [row("draftkings", "34.5", "2026-12-24T23:55:38Z"), row("draftkings", "40.5", "2026-12-25T01:15:00Z"),
                  row("draftkings", "41.5", "2026-12-25T01:20:00Z"), row("fanduel", "26.5", "2026-12-24T14:00:00Z")]
        self.assertEqual(self.lines(caps, checks), {"draftkings": 34.5, "fanduel": 28.5})  # at/after kickoff and older rows ignored

    def test_removed_line_keeps_last_available(self):
        caps = [row("draftkings", "29.5", "2026-12-24T21:56:45Z")]
        checks = [row("draftkings", "33.5", "2026-12-24T23:00:00Z"), row("draftkings", "", "2026-12-24T23:30:00Z")]
        self.assertEqual(self.lines(caps, checks), {"draftkings": 33.5})

    def test_no_checks_leaves_pregame(self):
        self.assertEqual(self.lines([row("draftkings", "29.5", "2026-12-24T21:56:45Z")], []), {"draftkings": 29.5})


if __name__ == "__main__":
    unittest.main()
