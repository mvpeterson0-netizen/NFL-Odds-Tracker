import json
import os
import unittest
from unittest.mock import patch

from pipeline import odds, odds_propline as pl

# Real id formats observed 2026-12-19: DraftKings outcome id and FanDuel selection/market ids as The Odds API stored them.
DK_ID = "0QA397711406#2405112815_13L88808Q11367437921Q20"
DK_URL = "https://sportsbook.draftkings.com/?outcomes=0QA397711406%232405112815_13L88808Q11367437921Q20"
FD_URL = "https://sportsbook.fanduel.com/addToBetslip?marketId=42.634512786&selectionId=11869843"


def event():
    return {"id": 7, "home_team": "Washington Commanders", "away_team": "Atlanta Falcons", "commence_time": "2026-12-20T18:00:00Z",
            "bookmakers": [
                {"key": "draftkings", "link": "https://sportsbook.draftkings.com/event/34118056", "last_update": "t", "markets": [
                    {"key": "player_pass_attempts", "outcomes": [
                        {"name": "Over", "description": "Andy Dalton", "price": -108, "point": 33.5, "book_outcome_id": DK_ID},
                        {"name": "30+ Passing Attempts", "description": "Andy Dalton", "price": -400, "point": None, "book_outcome_id": "x"}]}]},
                {"key": "fanduel", "link": "https://sportsbook.fanduel.com/x", "markets": [
                    {"key": "player_pass_yds", "outcomes": [
                        {"name": "Over", "description": "Jayden Daniels", "price": -114, "point": 298.5,
                         "book_outcome_id": "742.202649584:11869843", "book_market_id": "42.634512786"},
                        {"name": "Under", "description": "Jayden Daniels", "price": -114, "point": 298.5,
                         "book_outcome_id": "742.202649584:11869844"}]}]},
                {"key": "hardrock", "markets": [{"key": "player_pass_yds", "outcomes": [{"name": "Over", "description": "A", "point": 1, "price": -110}]}]},
                {"key": "bovada", "markets": []}]}


class ProviderTests(unittest.TestCase):
    def test_default_is_odds_api(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(pl.active())
        with patch.dict(os.environ, {"ODDS_PROVIDER": "oddsapi"}):
            self.assertFalse(pl.active())
        with patch.dict(os.environ, {"ODDS_PROVIDER": "PropLine"}):
            self.assertTrue(pl.active())

    def test_links_built_from_book_ids(self):
        e = pl.convert_event(event())
        dk = e["bookmakers"][0]["markets"][0]["outcomes"][0]
        self.assertEqual(dk["link"], DK_URL)
        self.assertEqual(dk["sid"], DK_ID)
        fd = e["bookmakers"][1]["markets"][0]["outcomes"]
        self.assertEqual(fd[0]["link"], FD_URL)
        self.assertEqual(fd[0]["sid"], "11869843")
        self.assertNotIn("link", fd[1])  # no market id returned: no link is invented
        self.assertEqual(len(e["bookmakers"][0]["markets"][0]["outcomes"]), 1)  # the lineless milestone outcome is dropped

    def test_books_renamed_and_filtered(self):
        e = pl.convert_event(event())
        self.assertEqual([b["key"] for b in e["bookmakers"]], ["draftkings", "fanduel", "hardrockbet"])
        self.assertEqual(e["id"], "7")

    def test_shared_code_reads_converted_event(self):
        e = pl.convert_event(event())
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}):
            rows = odds._main_line_rows(e, "2026_15_ATL_WAS", "track", odds.utcnow(), odds.utcnow(), 100, "n/a", {}, "PropLine")
            links = odds._link_rows(e, "2026_15_ATL_WAS", "track", odds.utcnow(), odds.utcnow(), {})
        self.assertTrue(all(r["source"] == "PropLine" for r in rows))
        self.assertEqual({r["book"] for r in rows}, {"draftkings", "fanduel", "hardrockbet"})
        self.assertIn(DK_URL, [r["outcome_link"] for r in links])
        self.assertIn(FD_URL, [r["outcome_link"] for r in links])
        with patch.dict(os.environ, {}, clear=True):
            rows = odds._main_line_rows(e, "g", "track", odds.utcnow(), odds.utcnow(), 1, "n/a", {})
        self.assertTrue(all(r["source"] == "The Odds API" for r in rows))

    def test_fetch_contract(self):
        payload = [event()]
        with patch.object(pl, "_request", return_value=(payload, {"x-daily-remaining": "997"})):
            meta, h = pl.fetch_events("k")
        self.assertEqual(meta[0]["home_team"], "Washington Commanders")
        self.assertEqual(h["x-requests-remaining"], "997")
        body, hh, status = pl.fetch_event_odds("7")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["id"], "7")
        self.assertEqual(pl.fetch_event_odds("nope")[2], 404)

    def test_events_dispatch(self):
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}), patch.object(pl, "fetch_events", return_value=([], {})) as f:
            odds._provider_events("k")
        f.assert_called_once()
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}), patch.object(odds, "http_get", return_value=(b"[]", {}, 200)) as g:
            odds.fetch_events("k")  # the history code's call stays on The Odds API
        g.assert_called_once()


if __name__ == "__main__":
    unittest.main()


class EndToEnd(unittest.TestCase):
    def test_full_run_on_propline(self):
        import tempfile
        from datetime import timedelta
        from pathlib import Path
        from pipeline.common import iso, read_csv
        tmp = Path(tempfile.mkdtemp())
        ko = odds.utcnow() + timedelta(hours=3)
        ev = event()
        ev["commence_time"] = iso(ko)
        game = {"game_id": "2026_15_ATL_WAS", "kickoff_utc": iso(ko), "home_team": "WAS", "away_team": "ATL", "week": 15}
        patches = [patch.dict(os.environ, {"ODDS_PROVIDER": "propline", "PROPLINE_API_KEY": "k"}),
                   patch.object(odds, "PULL_LOG_PATH", tmp / "pull_log.csv"), patch.object(odds, "CAPTURES_PATH", tmp / "cap.csv"),
                   patch.object(odds, "LINKS_PATH", tmp / "links.csv"), patch.object(odds, "OTHER_DIR", tmp / "other"),
                   patch.object(odds, "TRACK_DIR", tmp / "track"), patch.object(pl, "_request", return_value=([ev], {"x-daily-remaining": "990"})),
                   patch.object(odds.kalshi, "rows", return_value=[])]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        log = []
        wrote = odds.run(["ignored-odds-api-key"], [game], lambda g: {}, log)
        self.assertTrue(wrote, log)
        pull = read_csv(tmp / "pull_log.csv")
        self.assertTrue(pull and all(r["status"] == "ok" for r in pull), log)  # a snapshot pull may run alongside, depending on the weekday
        caps = read_csv(tmp / "cap.csv")
        self.assertEqual({c["book"] for c in caps}, {"draftkings", "fanduel"})
        self.assertTrue(all(c["source"] == "PropLine" for c in caps))
        links = read_csv(tmp / "links.csv")
        self.assertEqual({r["outcome_link"] for r in links if r["outcome_link"]}, {DK_URL, FD_URL})


class ForwardOnly(unittest.TestCase):
    """PropLine is for games that have not started. History and past games stay on The Odds API."""

    def test_history_code_stays_on_odds_api_while_propline_is_selected(self):
        from pipeline import history, history_2025
        self.assertIs(history.fetch_events, odds.fetch_events)
        self.assertIs(history_2025.fetch_events, odds.fetch_events)
        self.assertTrue(history.HIST.startswith("https://api.the-odds-api.com/v4/historical/"))
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}):
            rows = odds._main_line_rows(pl.convert_event(event()), "g", "pregame", odds.utcnow(), odds.utcnow(), 1, "n/a", {})
        self.assertTrue(all(r["source"] == "The Odds API" for r in rows))  # history calls don't pass the PropLine label

    def test_started_game_is_never_requested_from_propline(self):
        import tempfile
        from datetime import timedelta
        from pathlib import Path
        from pipeline.common import iso
        tmp = Path(tempfile.mkdtemp())
        ko = odds.utcnow() - timedelta(hours=1)
        game = {"game_id": "2026_15_ATL_WAS", "kickoff_utc": iso(ko), "home_team": "WAS", "away_team": "ATL", "week": 15}
        (tmp / "pull_log.csv").write_text("")
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline", "PROPLINE_API_KEY": "k"}), \
                patch.object(odds, "PULL_LOG_PATH", tmp / "pull_log.csv"), patch.object(odds, "CAPTURES_PATH", tmp / "cap.csv"), \
                patch.object(odds, "LINKS_PATH", tmp / "links.csv"), patch.object(odds, "TRACK_DIR", tmp / "track"), \
                patch.object(odds, "OTHER_DIR", tmp / "other"), \
                patch.object(pl, "_request", side_effect=AssertionError("PropLine must not be called for a started game")):
            odds.run(["k"], [game], lambda g: {}, [])
        self.assertFalse((tmp / "cap.csv").exists())
        self.assertFalse((tmp / "links.csv").exists())
