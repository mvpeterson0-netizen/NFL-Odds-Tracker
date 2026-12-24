"""CFB on PropLine (CFB_ODDS_PROVIDER=propline). All data here is SYNTHETIC test stubs (not real games or lines); logic only."""
import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from pipeline import cfb, cfb_odds, odds_propline as pl
from pipeline.cfb_store import MemoryStore

NOW = datetime(2026, 12, 24, 14, tzinfo=timezone.utc)
KO = NOW + timedelta(hours=1)          # inside the 45-75 minute graded window


def espn_event(i, home, hshort, away, ashort, ko=KO, hid="1", aid="2"):
    return {"id": i, "date": ko.strftime("%Y-%m-%dT%H:%MZ"), "week": {"number": 17},
            "status": {"type": {"state": "pre", "completed": False}},
            "competitions": [{"competitors": [
                {"homeAway": "home", "score": "0", "team": {"id": hid, "displayName": home, "location": hshort, "conferenceId": "5"}},
                {"homeAway": "away", "score": "0", "team": {"id": aid, "displayName": away, "location": ashort, "conferenceId": "99"}}]}]}


def game(**kw):
    a = dict(i="g1", home="Utah Utes", hshort="Utah", away="Miami Hurricanes", ashort="Miami")
    a.update(kw)
    return cfb.parse_event(espn_event(a["i"], a["home"], a["hshort"], a["away"], a["ashort"]))


def pl_event(home="Utah", away="Miami FL", ko=KO, books=("fanduel",), props=True):
    bks = []
    for b in books:
        outs = []
        if props:
            for n, pt in (("QB One", 250.5), ("QB Two", 199.5)):
                for side in ("Over", "Under"):
                    o = {"name": side, "description": n, "price": -110, "point": pt, "book_outcome_id": "55:900", "book_market_id": "123.456"}
                    outs.append(o)
        bks.append({"key": b, "last_update": "2026-12-24T13:50:00Z", "markets": [
            {"key": "player_pass_yds", "outcomes": outs}, {"key": "player_receptions", "outcomes": list(outs)}]})
    return {"id": "pe1", "home_team": home, "away_team": away, "commence_time": ko.strftime("%Y-%m-%dT%H:%M:%SZ"), "bookmakers": bks}


class Fetcher:
    def __init__(self, events, left="900"):
        self.events, self.left, self.calls = events, left, 0

    def __call__(self, key):
        self.calls += 1
        return [pl.convert_event(e, pl.CFB_MARKETS) for e in self.events], {"x-requests-last": "1", "x-requests-remaining": self.left}


class Switch(unittest.TestCase):
    def test_default_is_odds_api(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CFB_ODDS_PROVIDER", None)
            self.assertFalse(cfb_odds.propline_active())
        with patch.dict(os.environ, {"CFB_ODDS_PROVIDER": "PropLine"}):
            self.assertTrue(cfb_odds.propline_active())

    def test_nfl_adapter_defaults_unchanged(self):
        e = pl.convert_event(pl_event())
        self.assertEqual({m["key"] for m in e["bookmakers"][0]["markets"]}, {"player_pass_yds", "player_receptions"})   # NFL keeps receptions
        c = pl.convert_event(pl_event(), pl.CFB_MARKETS)
        self.assertEqual({m["key"] for m in c["bookmakers"][0]["markets"]}, {"player_pass_yds"})                       # CFB: 3 yardage markets only


class Matching(unittest.TestCase):
    def test_short_names_match(self):
        g = game()
        self.assertIsNotNone(cfb_odds.match_event_propline(g, [pl_event()]))
        self.assertIsNotNone(cfb_odds.match_event_propline(g, [pl_event(home="Miami FL", away="Utah")]))   # sides swapped still the same game

    def test_other_game_or_time_does_not_match(self):
        g = game()
        self.assertIsNone(cfb_odds.match_event_propline(g, [pl_event(home="Texas", away="Miami FL")]))
        self.assertIsNone(cfb_odds.match_event_propline(g, [pl_event(ko=KO + timedelta(days=2))]))


class RunTests(unittest.TestCase):
    def setUp(self):
        self.store = MemoryStore()
        self.g = game()
        self.store.upsert("cfb_games", [dict(self.g)], "game_id")

    def run_at(self, fetch, t=NOW, keys=("k",), log=None):
        return cfb_odds.run_propline(self.store, list(keys), [dict(self.g)], [] if log is None else log, t, fetch)

    def rows(self, table):
        return self.store.select(table, {})

    def test_stores_fanduel_lines_with_source_and_links(self):
        n = self.run_at(Fetcher([pl_event(books=("fanduel", "draftkings"))]))
        lines = self.rows("cfb_lines")
        self.assertEqual(n, len(lines))
        self.assertEqual({r["source"] for r in lines}, {"PropLine"})
        self.assertEqual({r["market"] for r in lines}, {"player_pass_yds"})
        self.assertTrue(all(r["pull_type"] == "pregame" for r in lines))
        links = self.rows("cfb_links")
        self.assertTrue(links and all(r["book"] == "fanduel" and "sportsbook.fanduel.com" in r["link"] for r in links))
        self.assertEqual(self.rows("cfb_pulls")[0]["credits_last"], 1)

    def test_no_key_no_request(self):
        f = Fetcher([pl_event()])
        self.assertEqual(self.run_at(f, keys=()), 0)
        self.assertEqual(f.calls, 0)

    def test_not_listed_game_is_not_requested_every_run(self):
        f = Fetcher([])
        self.run_at(f, NOW)
        self.run_at(f, NOW + timedelta(minutes=5))
        self.assertEqual(f.calls, 1)                                  # second run is inside the 12-minute gap
        self.run_at(f, NOW + timedelta(minutes=13))
        self.assertEqual(f.calls, 2)
        self.assertEqual(self.rows("cfb_lines"), [])

    def test_empty_props_repeat_after_gap_but_not_every_run(self):
        f = Fetcher([pl_event(props=False)])
        self.run_at(f, NOW)
        self.run_at(f, NOW + timedelta(minutes=5))
        self.assertEqual(f.calls, 1)
        self.assertEqual(self.rows("cfb_lines"), [])

    def test_pregame_pull_once(self):
        f = Fetcher([pl_event()])
        self.run_at(f, NOW)
        self.run_at(f, NOW + timedelta(minutes=15))
        self.assertEqual(f.calls, 1)                                  # graded pull already made

    def test_low_daily_allowance_stops(self):
        log = []
        self.assertEqual(self.run_at(Fetcher([pl_event()], left="10"), log=log), 0)
        self.assertTrue(any("almost used" in x for x in log))

    def test_fetch_failure_is_logged_not_raised(self):
        def boom(key):
            raise RuntimeError("PropLine odds HTTP 429")
        log = []
        self.assertEqual(self.run_at(boom, log=log), 0)
        self.assertTrue(any("no pull" in x for x in log))

    def test_run_dispatches_on_env(self):
        f = Fetcher([pl_event()])
        with patch.dict(os.environ, {"CFB_ODDS_PROVIDER": "propline", "PROPLINE_API_KEY": "x"}), \
                patch.object(pl, "fetch_ncaaf_events", f):
            cfb_odds.run(self.store, [], [dict(self.g)], [], NOW)      # no Odds API keys at all
        self.assertEqual(f.calls, 1)
        self.assertTrue(self.rows("cfb_lines"))


if __name__ == "__main__":
    unittest.main()
