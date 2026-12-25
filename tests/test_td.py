"""Anytime-touchdown prices. All data here is SYNTHETIC test stubs (made-up players and prices); they check logic only."""
import os
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from pipeline import odds, odds_propline as pl, odds_td, trim
from pipeline.common import iso, read_csv

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
KO = NOW + timedelta(hours=30)  # only the poll rule pulls
GAME = {"game_id": "2026_15_KC_SEA", "week": "15", "kickoff_utc": iso(KO), "home_team": "SEA", "away_team": "KC"}


def o(name, player, price, point=None, **kw):
    return {"name": name, "description": player, "price": price, "point": point, **kw}


def event(dk=-150, core=True, gone=False):
    td = lambda outs: {"key": "player_anytime_td", "outcomes": outs}
    main = [{"key": "player_reception_yds", "outcomes": [o("Over", "Test Back", -110, 20.5), o("Under", "Test Back", -110, 20.5)]}]
    return {"id": "e1", "home_team": "Seattle Seahawks", "away_team": "Kansas City Chiefs", "commence_time": iso(KO), "bookmakers": [
        {"key": "draftkings", "markets": (main if core else []) + [td(
            ([] if gone else [o("Test Back", "Test Back", dk, book_outcome_id="0QA1#2_13L88808Q1-1Q20")])
            + [o("Other Guy", "Other Guy", 300), o("SEA Seahawks D/ST", "SEA Seahawks D/ST", 400)])]},
        {"key": "hardrock", "markets": [td([o("Yes", "Test Back", -145), o("No", "Test Back", 115)])]},
        {"key": "fliff", "markets": [td([o("Over", "Test Back", -140, 0.5), o("Over", "Test Back", 500, 1.5)])]}]}


class Capture(unittest.TestCase):
    def run_once(self, tmp, ev, now, provider="propline"):
        odds._state_cache.clear()
        with patch.dict(os.environ, {"ODDS_PROVIDER": provider, "PROPLINE_API_KEY": "k"}), \
                patch.object(odds, "PULL_LOG_PATH", tmp / "pull_log.csv"), patch.object(odds, "CAPTURES_PATH", tmp / "cap.csv"), \
                patch.object(odds, "LINKS_PATH", tmp / "links.csv"), patch.object(odds, "OTHER_DIR", tmp / "other"), \
                patch.object(odds, "TRACK_DIR", tmp / "track"), patch.object(odds_td, "DIR", tmp / "td"), \
                patch.object(odds, "utcnow", return_value=now), patch.object(odds.kalshi, "rows", return_value=[]), \
                patch.object(pl, "_request", return_value=([ev], {"x-daily-remaining": "900"})):
            log = []
            odds.run(["k"], [GAME], lambda g: {"test back": "00-1"}, log)
            return log

    def rows(self, tmp):
        return [r for p in sorted((tmp / "td").glob("*.csv")) for r in read_csv(p)]

    def seed(self, tmp):
        from pipeline.common import append_csv
        append_csv(tmp / "pull_log.csv", [{"game_id": GAME["game_id"], "pull_type": "track", "status": "ok",
                                           "attempted_utc": iso(NOW - timedelta(minutes=30))}], odds.PULL_FIELDS)

    def test_polls_store_only_changes_and_mark_removals(self):
        tmp = Path(tempfile.mkdtemp())
        self.seed(tmp)
        self.run_once(tmp, event(), NOW)
        first = self.rows(tmp)
        self.assertEqual({(r["book"], r["player_book_name"], r["over_price"], r["under_price"]) for r in first},
                         {("draftkings", "Test Back", "-150", ""), ("draftkings", "Other Guy", "300", ""),
                          ("hardrockbet", "Test Back", "-145", "115"), ("fliff", "Test Back", "-140", "")})
        self.assertEqual(first[0]["gsis_id"], "00-1")
        self.run_once(tmp, event(), NOW + timedelta(minutes=30))
        self.assertEqual(len(self.rows(tmp)), 4)
        self.run_once(tmp, event(dk=-165), NOW + timedelta(minutes=60))
        self.assertEqual([r["over_price"] for r in self.rows(tmp)[4:]], ["-165"])
        self.run_once(tmp, event(gone=True), NOW + timedelta(minutes=90))
        self.assertEqual([(r["line"], r["over_price"]) for r in self.rows(tmp)[5:]], [("", "")])

    def test_other_files_get_no_touchdown_rows(self):
        tmp = Path(tempfile.mkdtemp())
        self.seed(tmp)
        self.run_once(tmp, event(), NOW)
        for p in [*(tmp / "other").glob("*.csv"), *(tmp / "track").glob("*.csv")]:
            self.assertNotIn("player_anytime_td", p.read_text())
        self.assertFalse((tmp / "cap.csv").exists())
        td = [r for r in read_csv(tmp / "links.csv") if r["market"] == "player_anytime_td"]
        self.assertEqual([(r["side"], r["book"]) for r in td], [("yes", "draftkings")])

    def test_a_touchdown_problem_never_costs_the_other_lines(self):
        tmp = Path(tempfile.mkdtemp())
        self.seed(tmp)
        with patch.object(odds_td, "rows", side_effect=ValueError("x")):
            log = self.run_once(tmp, event(), NOW)
        self.assertTrue(any("anytime TD save skipped" in x for x in log))
        self.assertEqual(read_csv(tmp / "pull_log.csv")[-1]["status"], "ok")
        self.assertEqual(len(list((tmp / "track").glob("*.csv"))), 1)

    def test_college_request_is_unchanged(self):
        ev = pl.convert_event(event(), pl.CFB_MARKETS)
        self.assertEqual({m["key"] for b in ev["bookmakers"] for m in b["markets"]}, {"player_reception_yds"})


class OtherBooks(unittest.TestCase):
    def test_polls_that_never_land_near_the_half_hour_still_save_other_books(self):
        t = Capture()
        tmp = Path(tempfile.mkdtemp())
        t.seed(tmp)
        for i, price in enumerate((-145, -146, -147, -148)):  # polls at :10, :25, :40 and :55
            ev = event()
            ev["bookmakers"][1]["markets"][0]["outcomes"][0]["price"] = price
            t.run_once(tmp, ev, NOW + timedelta(minutes=10 + 15 * i))
        got = [r["over_price"] for r in t.rows(tmp) if r["book"] == "hardrockbet"]
        self.assertEqual(got, ["-145", "-147"])  # the first poll of each half hour


class Trim(unittest.TestCase):
    def test_first_last_highest_and_lowest_price(self):
        rows = [{"game_id": "g", "book": "draftkings", "market": odds_td.MARKET, "player_book_name": "A", "pull_type": "poll",
                 "captured_utc": f"2026-12-22T{h}:00:00Z", "kickoff_utc": "2026-12-27T18:00:00Z", "line": 0.5, "over_price": p,
                 "under_price": ""} for h, p in ((12, -110), (13, -105), (14, 105), (15, -140), (16, -120), (17, -115))]
        self.assertEqual([r["over_price"] for r in trim.trim_day(rows, date(2026, 12, 22))], [-110, 105, -140, -115])


if __name__ == "__main__":
    unittest.main()
