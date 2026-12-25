"""Touchdown and per-book files for the app. All data here is SYNTHETIC test stubs; they check logic only."""
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from pipeline import book_files, td
from pipeline.common import append_csv
from pipeline.odds import CAPTURE_FIELDS

KO = "2026-12-20T18:00:00Z"


def play(**kw):
    return {"season_type": "REG", "game_id": "2026_15_A_B", "result": "3", "yardline_100": "10", **{k: str(v) for k, v in kw.items()}}


def cap(book, line, at, op=-110, up=-110, market="player_reception_yds", gid="2026_15_A_B", ko=KO):
    return {"game_id": gid, "book": book, "market": market, "gsis_id": "p", "player_book_name": "P", "captured_utc": at,
            "kickoff_utc": ko, "line": line, "over_price": op, "under_price": up}


class Results(unittest.TestCase):
    def test_touchdowns_and_red_zone(self):
        games, p = td.compute([
            play(rush_attempt=1, rusher_player_id="rb", touchdown=1, td_player_id="rb"),
            play(pass_attempt=1, receiver_player_id="wr", yardline_100=21),
            play(pass_attempt=1, receiver_player_id="wr"),
            play(rush_attempt=1, rusher_player_id="qb", qb_kneel=1),
            play(pass_attempt=1, receiver_player_id="wr", two_point_attempt=1),
            play(pass_attempt=1, receiver_player_id="wr", yardline_100=60, touchdown=1, td_player_id="wr"),
            {**play(rush_attempt=1, rusher_player_id="rb"), "game_id": "2026_16_C_D", "result": ""}])
        self.assertEqual((games, p), (["2026_15_A_B"], {"rb": {"15": [1, 1]}, "wr": {"15": [1, 1]}}))

    def test_allowed_counts_every_game_even_without_a_touchdown(self):
        rows = [{"season_type": "REG", "opponent_team": "B", "week": w, "position": "FB", "rushing_tds": t, "receiving_tds": "0"} for w, t in (("1", "2"), ("2", "0"))]
        self.assertEqual(td.allowed(rows)["B"]["RB"], [2, 2])

    def test_last_price_before_kickoff_and_removed_prices(self):
        f = Path(tempfile.mkdtemp()) / "week_15.csv"
        append_csv(f, [cap("draftkings", 0.5, "2026-12-20T10:00:00Z", op=150), cap("draftkings", 0.5, "2026-12-20T17:00:00Z", op=130),
                       cap("draftkings", 0.5, "2026-12-20T19:00:00Z", op=900), cap("fanduel", 0.5, "2026-12-20T10:00:00Z", op=140),
                       cap("fanduel", "", "2026-12-20T12:00:00Z", op="", up="")], CAPTURE_FIELDS)
        self.assertEqual({p: dict(w) for p, w in td.prices([f]).items()}, {"p": {"15": {"draftkings": 130}}})


class Books(unittest.TestCase):
    def files(self, rows):
        f = Path(tempfile.mkdtemp()) / "w.csv"
        append_csv(f, rows, CAPTURE_FIELDS)
        return [f]

    def test_last_line_and_changes(self):
        games = [{"game_id": "2026_15_A_B", "kickoff_utc": KO}]
        rows = [cap("fanduel", v, f"2026-12-20T{h}:00:00Z") for h, v in ((10, 50.5), (11, 50.5), (12, 52.5), (19, 60.5))]
        now = datetime(2026, 12, 20, 13, tzinfo=timezone.utc)
        e = book_files.compute(self.files(rows), games, now)["fanduel"]["p"]["rec_yds"]
        self.assertEqual(e, {"w": {"15": 52.5}, "h": [["2026-12-20T10:00:00Z", 50.5], ["2026-12-20T12:00:00Z", 52.5]]})
        late = datetime(2026, 12, 22, tzinfo=timezone.utc)
        self.assertNotIn("h", book_files.compute(self.files(rows), games, late)["fanduel"]["p"]["rec_yds"])

    def test_novig_ladder_follows_draftkings(self):
        games = [{"game_id": "2026_15_A_B", "kickoff_utc": KO}]
        at = "2026-12-20T10:00:00Z"
        rows = [cap("novig", 40.5, at), cap("novig", 45.5, at, op=120, up=-140), cap("draftkings", 45.5, at)]
        self.assertEqual(book_files.compute(self.files(rows), games, datetime(2026, 12, 20, 13, tzinfo=timezone.utc))["novig"]["p"]["rec_yds"]["w"], {"15": 45.5})


if __name__ == "__main__":
    unittest.main()
