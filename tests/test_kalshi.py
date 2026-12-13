"""Kalshi tests. All data here is SYNTHETIC test stubs (made-up players, lines and prices); they check logic only."""
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from pipeline import kalshi

GAME = {"game_id": "g", "gameday": "2026-12-13", "away_team": "JAX", "home_team": "LA",
        "kickoff_utc": "2026-12-13T18:00:00Z"}


def mkt(strike, yes, no, name="Test Player", event="26DEC13JACLAR"):
    return {"ticker": f"KXNFLRECYDS-{event}-X-{int(strike + .5)}", "title": f"{name}: x", "floor_strike": strike,
            "yes_ask_dollars": str(yes), "no_ask_dollars": str(no)}


def run(markets, book_rows=()):
    cache = {"KXNFLRECYDS": (1.0, markets)}
    return kalshi.rows(GAME, list(book_rows), {"test player": "p1"}, "track",
                       datetime(2026, 12, 13, 12, tzinfo=timezone.utc), 360, "n/a", cache)


class Kalshi(unittest.TestCase):
    def test_price_includes_fee(self):
        self.assertEqual(kalshi.american(0.50), -108)   # 50c + 1.75c fee
        self.assertEqual(kalshi.american(0.40), 139)    # 40c + 1.68c fee
        self.assertIsNone(kalshi.american(1.0))

    def test_prefers_draftkings_line_else_most_even(self):
        ms = [mkt(29.5, .62, .40), mkt(39.5, .50, .52), mkt(49.5, .30, .72)]
        self.assertEqual(run(ms)[0]["line"], 39.5)
        dk = {"book": "draftkings", "market": "player_reception_yds", "gsis_id": "p1", "line": 49.5}
        self.assertEqual(run(ms, [dk])[0]["line"], 49.5)

    def test_thin_quotes_other_games_and_unknown_names_are_skipped(self):
        self.assertEqual(run([mkt(29.5, .60, .50)]), [])
        self.assertEqual(run([mkt(29.5, .50, .52, event="26DEC20JACLAR")]), [])
        self.assertEqual(run([mkt(29.5, .50, .52, name="Nobody Here")]), [])

    def test_refresh_writes_latest_prices_for_upcoming_games_only(self):
        game = {**GAME, "gameday": "2026-12-13"}
        cache_load = {"KXNFLRECYDS": (1.0, [mkt(39.5, .50, .52)])}
        written = []
        now = datetime(2026, 12, 13, 12, tzinfo=timezone.utc)
        with patch.object(kalshi, "load_markets", lambda cache: cache_load), \
                patch.object(kalshi, "read_csv", lambda f: []), \
                patch.object(kalshi, "write_csv", lambda path, rows, fields: written.extend(rows)):
            self.assertTrue(kalshi.refresh([game], lambda g: {"test player": "p1"}, [], now))
            later = datetime(2026, 12, 14, tzinfo=timezone.utc)
            self.assertFalse(kalshi.refresh([game], lambda g: {}, [], later))
        self.assertEqual([(r["pull_type"], r["line"]) for r in written], [("latest", 39.5)])


if __name__ == "__main__":
    unittest.main()
