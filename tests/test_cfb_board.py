"""CFB pre-built board rows (pipeline/cfb_board.py). All data here is SYNTHETIC test stubs (not real games or lines).

The main check: the pipeline's rows equal what the app itself builds (site/cfb.js buildRows, run with node), on
hand-picked tricky cases and on many randomly generated ones. Skipped if node isn't installed.
"""
import json
import random
import shutil
import subprocess
import unittest
from datetime import datetime, timezone
from pathlib import Path

from pipeline import cfb_board
from pipeline.cfb_store import MemoryStore

HELPER = Path(__file__).parent / "js" / "cfb_rows.js"
BOOKS = ["draftkings", "fanduel", "betmgm", "williamhill_us", "fanatics", "betrivers", "espnbet", "hardrockbet", "ballybet", "fliff"]
MARKETS = ["player_pass_yds", "player_rush_yds", "player_reception_yds"]
NAMES = ["Test Player", "Tést Plàyer", "Test Player Jr.", "T.J. Sample", "TJ Sample", "D'Andre Stub", "Dandre Stub",
         "Stub O’Neil", "Name III", "Name", "Al-Example", "Al Example"]
STAMPS = ["2026-11-01T17:00:00+00:00", "2026-11-01T18:30:00+00:00", "2026-11-02T01:05:00+00:00", "2026-11-02T01:05:00+00:00"]


def js_rows(games, lines, board=None):
    p = subprocess.run(["node", str(HELPER)], input=json.dumps({"games": games, "lines": lines, "board": board or []}),
                       capture_output=True, text=True, check=True)
    return json.loads(p.stdout)


def key(r):
    return (r["game_id"], r["market"], r["player_key"])


def strip(rows):
    return sorted(({k: r[k] for k in ("game_id", "market", "player_key", "player_name", "kind", "books")} for r in rows), key=key)


def line(i, gid, pull, cap, book, market, name, ln, op=-110, up=-110):
    return {"id": i, "game_id": gid, "pull_type": pull, "captured_utc": cap, "book": book, "market": market,
            "player_name": name, "line": ln, "over_price": op, "under_price": up}


GAMES = [{"game_id": "g1", "week": 10, "kickoff": "2026-11-02T02:00:00+00:00", "status": "scheduled", "home_team": "H", "away_team": "A"},
         {"game_id": "g2", "week": 11, "kickoff": "2026-11-09T02:00:00+00:00", "status": "scheduled", "home_team": "H2", "away_team": "A2"}]


class NormTests(unittest.TestCase):
    def test_norm(self):
        self.assertEqual(cfb_board.norm("Tést Plàyer Jr."), "test player")
        self.assertEqual(cfb_board.norm("T.J. Sample"), "tj sample")
        self.assertEqual(cfb_board.norm("D'Andre Stub"), "dandre stub")
        self.assertEqual(cfb_board.norm("Stub O’Neil"), "stub oneil")
        self.assertEqual(cfb_board.norm("Al-Example III"), "al example")
        self.assertEqual(cfb_board.norm(None), "")


class BuildTests(unittest.TestCase):
    def test_rules(self):
        L = [line(1, "g1", "first", STAMPS[0], "fanduel", MARKETS[0], "Test Player", 200.5),
             line(2, "g1", "first", STAMPS[0], "betmgm", MARKETS[0], "Test Player", 201.5),
             line(3, "g1", "pregame", STAMPS[2], "betmgm", MARKETS[0], "Test Player Jr.", 210.5),
             line(4, "g1", "pregame", STAMPS[1], "betmgm", MARKETS[0], "Test Player", 205.5),
             line(5, "g1", "first", STAMPS[0], "fliff", MARKETS[1], "Name", 50.5),
             line(6, "g1", "first", STAMPS[0], "betmgm", MARKETS[1], "Name", 51.5),
             line(7, "g1", "first", STAMPS[0], "betmgm", MARKETS[1], "Name", 52.5)]   # same capture, second line: first one stays
        rows = {key(r): r for r in cfb_board.build_rows(L, "2026-11-05T00:00:00+00:00")}
        a = rows[("g1", MARKETS[0], "test player")]
        self.assertEqual(a["kind"], "pregame")                       # any pregame line: only pregame lines count
        self.assertEqual([b["book"] for b in a["books"]], ["betmgm"])
        self.assertEqual(a["books"][0]["line"], 210.5)               # latest capture wins
        self.assertEqual(a["player_name"], "Test Player Jr.")        # name as the main book wrote it
        b = rows[("g1", MARKETS[1], "name")]
        self.assertEqual(b["kind"], "first")
        self.assertEqual([x["book"] for x in b["books"]], ["betmgm", "fliff"])   # no DK/FD: A–Z
        self.assertEqual(b["books"][0]["line"], 51.5)

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_same_as_app_fixed(self):
        L = [line(i + 1, "g1", pull, cap, bk, MARKETS[0], nm, 100.5 + i)
             for i, (pull, cap, bk, nm) in enumerate([
                 ("first", STAMPS[0], "betmgm", "T.J. Sample"), ("first", STAMPS[1], "draftkings", "TJ Sample"),
                 ("first", STAMPS[1], "fanduel", "TJ Sample"), ("pregame", STAMPS[2], "fanduel", "T.J. Sample"),
                 ("pregame", STAMPS[3], "fanduel", "T.J. Sample"), ("first", STAMPS[0], "williamhill_us", "Stub O’Neil"),
                 ("first", STAMPS[0], "espnbet", "Stub O'Neil")])]
        self.assertEqual(strip(cfb_board.build_rows(L, "x")), strip(js_rows(GAMES, L)))

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_same_as_app_random(self):
        rnd = random.Random(20261128)
        for trial in range(25):
            L = []
            for i in range(rnd.randint(1, 400)):
                L.append(line(i + 1, rnd.choice(["g1", "g2"]), rnd.choice(["first", "pregame"]), rnd.choice(STAMPS),
                              rnd.choice(BOOKS), rnd.choice(MARKETS), rnd.choice(NAMES), rnd.choice([24.5, 55.5, 199.5, 250.0]),
                              rnd.choice([-120, -110, 100, None]), rnd.choice([-105, 115, None])))
            rnd.shuffle(L)   # the pipeline sorts by id itself
            py = cfb_board.build_rows(L, "x")
            from_lines = js_rows(GAMES, L)
            self.assertEqual(strip(py), strip(from_lines), f"trial {trial}")
            # the app given the pipeline's board rows (no raw lines) shows the same rows, in the same order
            self.assertEqual(js_rows(GAMES, [], py), from_lines, f"trial {trial} (board)")
            # half the games from board rows, the other half from raw lines (fallback): same again
            mixed = js_rows(GAMES, [l for l in L if l["game_id"] == "g2"], [r for r in py if r["game_id"] == "g1"])
            self.assertEqual(mixed, from_lines, f"trial {trial} (mixed)")


class RunTests(unittest.TestCase):
    def setUp(self):
        self.s = MemoryStore()
        self.s.t["cfb_lines"] = [line(1, "g1", "first", STAMPS[0], "draftkings", MARKETS[0], "Test Player", 200.5),
                                 line(2, "g2", "first", STAMPS[0], "fanduel", MARKETS[1], "Name", 50.5)]
        self.s.t["cfb_pulls"] = [{"id": 1, "game_id": "g1", "status": "ok"}, {"id": 2, "game_id": "g2", "status": "ok"},
                                 {"id": 3, "game_id": "g2", "status": "error"}]

    def at(self, minute):
        return datetime(2026, 11, 5, 14, minute, tzinfo=timezone.utc)

    def test_first_build_then_only_new(self):
        log = []
        self.assertEqual(cfb_board.run(self.s, log, self.at(8)), 2)      # empty state: every game
        self.assertEqual(len(self.s.t["cfb_board"]), 2)
        self.assertEqual({r["game_id"]: r["pull_id"] for r in self.s.t["cfb_board_state"]}, {"g1": 1, "g2": 2})
        self.assertEqual(cfb_board.run(self.s, log, self.at(13)), 0)     # nothing new
        self.s.t["cfb_lines"].append(line(3, "g1", "pregame", STAMPS[2], "draftkings", MARKETS[0], "Test Player", 210.5))
        self.s.t["cfb_pulls"].append({"id": 4, "game_id": "g1", "status": "ok"})
        self.assertEqual(cfb_board.run(self.s, log, self.at(18)), 1)     # only g1
        r = next(x for x in self.s.t["cfb_board"] if x["game_id"] == "g1")
        self.assertEqual((r["kind"], r["books"][0]["line"]), ("pregame", 210.5))
        self.assertEqual(len(self.s.t["cfb_board"]), 2)                  # updated in place, not added

    def test_failed_batch_is_caught_by_full_check(self):
        log = []
        self.s.fail_on.add("cfb_board")
        self.assertEqual(cfb_board.run(self.s, log, self.at(8)), 0)
        self.assertIn("skipped", log[-2] if len(log) > 1 else log[-1])
        self.s.fail_on.clear()
        self.s.t["cfb_board_state"] = [{"game_id": "g2", "pull_id": 9, "built_utc": "x", "lines": 0}]  # another game built later
        self.assertEqual(cfb_board.run(self.s, log, self.at(13)), 0)     # quick check: g1 missed (older pull)
        self.assertEqual(cfb_board.run(self.s, log, self.at(33)), 1)     # full check at :33 picks it up
        self.assertTrue(any(x["game_id"] == "g1" for x in self.s.t["cfb_board"]))


if __name__ == "__main__":
    unittest.main()
