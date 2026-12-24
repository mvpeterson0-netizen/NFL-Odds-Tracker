import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from pipeline import context_log as cl
from pipeline.common import read_csv

GAMES = [{"game_id": "2026_17_A_B", "kickoff_utc": "2099-01-01T00:00:00Z"}]


def injuries(status):
    return {"injuries": [{"displayName": "Team", "injuries": [
        {"status": status, "date": "d", "shortComment": "n", "athlete": {"id": "1", "displayName": "P", "position": {"abbreviation": "LB"}}}]}]}


class ContextLogTest(unittest.TestCase):
    def test_appends_only_changes(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t)
            with mock.patch.object(cl, "DATA", d), mock.patch.object(cl, "DIR", d / "c"), \
                    mock.patch.object(cl, "STATE_PATH", d / "c" / "state.json"), \
                    mock.patch.object(cl.nflverse, "remote_timestamp", return_value=None):
                (d / "weather.csv").write_text("game_id,fc_temp_f,fc_fetched_utc\n2026_17_A_B,30,x\n")
                log = []
                news = {"articles": [{"headline": "H", "published": "p", "links": {"web": {"href": "u"}},
                                      "categories": [{"type": "athlete", "athleteId": 1}]}]}
                self.assertEqual(cl.record(GAMES, log, {"injuries": injuries("Questionable"), "news": news}), 3)
                self.assertEqual(cl.record(GAMES, log, {"injuries": injuries("Questionable"), "news": news}), 0)
                self.assertEqual(cl.record(GAMES, log, {"injuries": injuries("Out")}), 1)
                self.assertEqual(cl.record(GAMES, log, {"injuries": {"injuries": []}}), 0)  # empty reply: no removals
                other = {"injuries": [{"injuries": [{"status": "Out", "athlete": {"id": "2"}}]}]}
                self.assertEqual(cl.record(GAMES, log, {"injuries": other}), 2)  # player 2 new, player 1 removed
                rows = read_csv(next((d / "c").glob("*.csv")))
                self.assertEqual([r["baseline"] for r in rows if r["kind"] == "espn_status"], ["1", "0", "0", "0"])
                self.assertTrue(json.loads(rows[-1]["data"])["removed"])


if __name__ == "__main__":
    unittest.main()
