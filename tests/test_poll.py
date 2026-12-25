"""15-minute poll tests (ODDS_PROVIDER=propline). All data here is SYNTHETIC test stubs (made-up players, lines and prices);
they check logic only."""
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from pipeline import build, odds, odds_propline as pl
from pipeline.common import append_csv, iso, read_csv

GID = "2026_15_AAA_BBB"
NOW = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
KO = NOW + timedelta(hours=5)


def row(book="draftkings", line=30.5, over=-110, under=-110, player="Test Receiver", market="player_reception_yds",
        cap="2026-12-20T11:00:00Z", pt="poll", gsis="00-0000001"):
    return {"game_id": GID, "event_id": "e1", "pull_type": pt, "captured_utc": cap, "kickoff_utc": iso(KO),
            "minutes_before_kickoff": 300, "in_window": "n/a", "book": book, "market": market, "player_book_name": player,
            "gsis_id": gsis, "line": line, "over_price": over, "under_price": under, "book_last_update": "", "source": "PropLine"}


class ChangedRows(unittest.TestCase):
    def setUp(self):
        odds._state_cache.clear()
        self.t = Path(tempfile.mkdtemp())
        self.path = self.t / "week_15.csv"

    def stored(self, rows):
        append_csv(self.path, rows, odds.CAPTURE_FIELDS)
        odds._state_cache.clear()

    def test_unchanged_player_market_is_skipped(self):
        self.stored([row(pt="track", cap="2026-12-20T10:00:00Z")])
        out, skipped, marks = odds.changed_rows([row()], [self.path], GID)
        self.assertEqual((out, skipped, marks), ([], 1, 0))

    def test_price_or_line_change_stores_all_rows_of_that_player_market(self):
        self.stored([row(pt="track", over=-110), row(pt="track", line=31.5, over=-130)])
        out, skipped, _ = odds.changed_rows([row(over=-115), row(line=31.5, over=-130)], [self.path], GID)
        self.assertEqual(len(out), 2)  # both rungs of the changed player-market, so the stored state stays complete
        self.assertEqual(skipped, 0)

    def test_other_player_not_affected(self):
        self.stored([row(pt="track"), row(pt="track", player="Other Guy", gsis="00-0000002")])
        out, skipped, _ = odds.changed_rows([row(), row(player="Other Guy", gsis="00-0000002", over=-125)], [self.path], GID)
        self.assertEqual([r["player_book_name"] for r in out], ["Other Guy"])
        self.assertEqual(skipped, 1)

    def test_line_moving_back_to_an_old_value_is_stored(self):
        # 30.5 -> 31.5 -> back to 30.5: the second move must be kept even though 30.5 was stored long ago
        self.stored([row(pt="track", line=30.5, cap="2026-12-20T08:00:00Z"), row(line=31.5, cap="2026-12-20T09:00:00Z")])
        out, skipped, _ = odds.changed_rows([row(line=30.5)], [self.path], GID)
        self.assertEqual((len(out), skipped), (1, 0))

    def test_new_player_market_is_stored(self):
        out, skipped, _ = odds.changed_rows([row()], [self.path], GID)
        self.assertEqual((len(out), skipped), (1, 0))

    def test_removed_line_gets_one_marker_row_only_when_book_and_market_still_returned(self):
        self.stored([row(pt="track"), row(player="Gone Guy", gsis="00-0000003", pt="track"),
                     row(book="fanduel", pt="track", player="Gone Guy", gsis="00-0000003")])
        out, skipped, marks = odds.changed_rows([row()], [self.path], GID)  # DK still returned; FD returned nothing at all
        self.assertEqual(marks, 1)
        m = [r for r in out if r["line"] == ""][0]
        self.assertEqual((m["book"], m["player_book_name"], m["gsis_id"], m["over_price"]), ("draftkings", "Gone Guy", "00-0000003", ""))
        self.assertEqual(skipped, 1)  # FanDuel's missing player is NOT treated as removed (a whole book missing is an outage)

    def test_marker_state_then_return_is_stored_and_marker_not_repeated(self):
        self.stored([row(pt="track", cap="2026-12-20T08:00:00Z"), row(line="", over="", under="", cap="2026-12-20T09:00:00Z"),
                     row(player="Keep", gsis="00-0000004", cap="2026-12-20T09:00:00Z")])
        out, _, marks = odds.changed_rows([row(player="Keep", gsis="00-0000004")], [self.path], GID)
        self.assertEqual((out, marks), ([], 0))  # still removed: nothing new
        out, _, _ = odds.changed_rows([row(player="Keep", gsis="00-0000004"), row()], [self.path], GID)
        self.assertEqual(len(out), 1)  # the line is back


class PollFiles(unittest.TestCase):
    G = {"week": 15}

    def test_one_file_per_central_day(self):
        d = Path("x")
        self.assertEqual(odds.poll_path(d, self.G, datetime(2026, 12, 21, 5, 30, tzinfo=timezone.utc)).name, "week_15_poll_2026-12-20.csv")  # 11:30 PM CT
        self.assertEqual(odds.poll_path(d, self.G, datetime(2026, 12, 21, 6, 30, tzinfo=timezone.utc)).name, "week_15_poll_2026-12-21.csv")  # 12:30 AM CT
        self.assertEqual(odds.poll_path(d, {"week": 3}, NOW).name, "week_03_poll_2026-12-20.csv")

    def test_week_files_lists_week_file_then_poll_days_of_that_week_only(self):
        t = Path(tempfile.mkdtemp())
        for n in ("week_15_poll_2026-12-21.csv", "week_15_poll_2026-12-20.csv", "week_14_poll_2026-12-14.csv", "week_150.csv"):
            (t / n).write_text("x")
        self.assertEqual([p.name for p in odds.week_files(t, self.G)],
                         ["week_15.csv", "week_15_poll_2026-12-20.csv", "week_15_poll_2026-12-21.csv"])

    def test_state_spans_week_file_and_poll_files(self):
        odds._state_cache.clear()
        t = Path(tempfile.mkdtemp())
        append_csv(t / "week_15.csv", [row(pt="track", cap="2026-12-20T08:00:00Z")], odds.CAPTURE_FIELDS)
        append_csv(t / "week_15_poll_2026-12-20.csv", [row(line=31.5, cap="2026-12-20T09:00:00Z")], odds.CAPTURE_FIELDS)
        out, skipped, _ = odds.changed_rows([row(line=31.5)], odds.week_files(t, self.G), GID)
        self.assertEqual((out, skipped), ([], 1))  # the poll file's newer line is the stored state
        odds._state_cache.clear()
        out, skipped, _ = odds.changed_rows([row(line=30.5)], odds.week_files(t, self.G), GID)
        self.assertEqual((len(out), skipped), (1, 0))  # back to the week file's older line = a move


class PlanPolls(unittest.TestCase):
    def games(self):
        return [{"game_id": GID, "kickoff_utc": iso(KO), "week": 15}]

    def log(self, minutes_ago, status="ok", pt="track"):
        t = Path(tempfile.mkdtemp()) / "pull_log.csv"
        append_csv(t, [{"game_id": GID, "pull_type": pt, "status": status, "attempted_utc": iso(NOW - timedelta(minutes=minutes_ago))}],
                   odds.PULL_FIELDS)
        return t

    def test_only_with_propline_selected(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(odds, "PULL_LOG_PATH", self.log(60)):
            self.assertEqual(odds.plan_polls(self.games(), NOW), [])

    def test_due_after_about_15_minutes_of_any_pull_type(self):
        env = {"ODDS_PROVIDER": "propline"}
        tomorrow = [{"game_id": GID, "kickoff_utc": iso(NOW + timedelta(hours=30)), "week": 15}]  # not game day
        with patch.dict(os.environ, env):
            for ago, due in ((5, False), (11, False), (12, True), (16, True), (400, True)):
                with patch.object(odds, "PULL_LOG_PATH", self.log(ago, pt="pregame")):
                    self.assertEqual(len(odds.plan_polls(tomorrow, NOW)), 1 if due else 0, ago)
            for ago, due in ((5, False), (11, False), (12, True)):  # game day: every 15 minutes too
                with patch.object(odds, "PULL_LOG_PATH", self.log(ago, pt="pregame")):
                    self.assertEqual(len(odds.plan_polls(self.games(), NOW)), 1 if due else 0, ago)

    def test_one_due_game_brings_the_others_with_it(self):
        other = GID + "_B"
        games = self.games() + [{"game_id": other, "kickoff_utc": iso(KO), "week": 15}]
        t = self.log(20)
        append_csv(t, [{"game_id": other, "pull_type": "track", "status": "ok", "attempted_utc": iso(NOW - timedelta(minutes=2))}],
                   odds.PULL_FIELDS)
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}), patch.object(odds, "PULL_LOG_PATH", t):
            self.assertEqual([g["game_id"] for g in odds.plan_polls(games, NOW)], [GID, other])

    def test_game_with_no_successful_pull_is_left_to_the_other_rules(self):
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}):
            with patch.object(odds, "PULL_LOG_PATH", Path(tempfile.mkdtemp()) / "none.csv"):
                self.assertEqual(odds.plan_polls(self.games(), NOW), [])
            with patch.object(odds, "PULL_LOG_PATH", self.log(60, status="error")):
                self.assertEqual(odds.plan_polls(self.games(), NOW), [])

    def test_started_games_and_skipped_games_excluded(self):
        with patch.dict(os.environ, {"ODDS_PROVIDER": "propline"}), patch.object(odds, "PULL_LOG_PATH", self.log(60)):
            self.assertEqual(odds.plan_polls(self.games(), KO + timedelta(minutes=1)), [])
            self.assertEqual(odds.plan_polls(self.games(), NOW, skip={GID}), [])


def pl_event(ko, over=-114, line=298.5):
    return {"id": 7, "home_team": "Washington Commanders", "away_team": "Atlanta Falcons", "commence_time": iso(ko), "bookmakers": [
        {"key": "draftkings", "markets": [{"key": "player_pass_yds", "outcomes": [
            {"name": "Over", "description": "Jayden Daniels", "price": over, "point": line, "book_outcome_id": "0QA1#2_13L88808Q3Q20"},
            {"name": "Under", "description": "Jayden Daniels", "price": -114, "point": line, "book_outcome_id": "0QA1#3_13L88808Q4Q20"}]}]},
        {"key": "hardrock", "markets": [{"key": "player_pass_yds", "outcomes": [
            {"name": "Over", "description": "Jayden Daniels", "price": -110, "point": 299.5},
            {"name": "Under", "description": "Jayden Daniels", "price": -110, "point": 299.5}]}]}]}


class EndToEndPoll(unittest.TestCase):
    """Two polls 15 minutes apart through odds.run: the second stores nothing when nothing moved, then only what moved."""

    @staticmethod
    def rows(folder):
        """Rows of the 15-minute poll day files in a folder; the week file itself must stay untouched by polls."""
        assert not (folder / "week_15.csv").exists()
        return [r for f in sorted(folder.glob("week_15_poll_*.csv")) for r in read_csv(f)]

    def run_once(self, tmp, game, event, now):
        env = {"ODDS_PROVIDER": "propline", "PROPLINE_API_KEY": "k"}
        with patch.dict(os.environ, env), patch.object(odds, "PULL_LOG_PATH", tmp / "pull_log.csv"), \
                patch.object(odds, "CAPTURES_PATH", tmp / "cap.csv"), patch.object(odds, "LINKS_PATH", tmp / "links.csv"), \
                patch.object(odds, "OTHER_DIR", tmp / "other"), patch.object(odds, "TRACK_DIR", tmp / "track"), \
                patch.object(odds, "utcnow", return_value=now), patch.object(odds.kalshi, "rows", return_value=[]), \
                patch.object(pl, "_request", return_value=([event], {"x-daily-remaining": "900"})):
            log = []
            odds.run(["x"], [game], lambda g: {}, log)
            return log

    def test_polls_store_only_changes_and_never_touch_prop_captures(self):
        tmp = Path(tempfile.mkdtemp())
        ko = NOW + timedelta(hours=30)  # far from the pregame/sweep/track windows: only the poll rule can pull
        game = {"game_id": "2026_15_ATL_WAS", "kickoff_utc": iso(ko), "home_team": "WAS", "away_team": "ATL", "week": 15}
        # a previous full pull exists (so the game is "live"), at 40 minutes ago
        append_csv(tmp / "pull_log.csv", [{"game_id": game["game_id"], "pull_type": "track", "status": "ok",
                                           "attempted_utc": iso(NOW - timedelta(minutes=40)), "kickoff_utc": iso(ko)}], odds.PULL_FIELDS)
        self.run_once(tmp, game, pl_event(ko), NOW)  # poll 1: nothing stored before -> everything stored
        track = self.rows(tmp / "track")
        other = self.rows(tmp / "other")
        self.assertEqual(len(track), 1)
        self.assertEqual(len(other), 1)
        self.run_once(tmp, game, pl_event(ko), NOW + timedelta(minutes=15))  # poll 2: identical odds
        self.assertEqual(len(self.rows(tmp / "track")), 1)
        self.assertEqual(len(self.rows(tmp / "other")), 1)
        pulls = [r for r in read_csv(tmp / "pull_log.csv") if r["pull_type"] == "poll"]
        self.assertEqual([r["status"] for r in pulls], ["ok", "ok"])  # every poll is still logged
        self.assertIn("unchanged", pulls[1]["note"])
        self.run_once(tmp, game, pl_event(ko, over=-120), NOW + timedelta(minutes=30))  # poll 3: DraftKings over price moved
        track = self.rows(tmp / "track")
        self.assertEqual(len(track), 2)
        self.assertEqual((track[1]["over_price"], track[1]["pull_type"]), ("-120", "poll"))
        self.assertEqual(len(self.rows(tmp / "other")), 1)  # Hard Rock unchanged
        self.assertFalse((tmp / "cap.csv").exists())  # graded captures untouched
        links = read_csv(tmp / "links.csv")  # links are refreshed on every poll
        self.assertTrue(links and all(r["captured_utc"] == iso(NOW + timedelta(minutes=30)) for r in links))

    def test_game_without_a_propline_event_logs_nothing(self):
        tmp = Path(tempfile.mkdtemp())
        ko = NOW + timedelta(hours=30)
        game = {"game_id": "2026_15_ATL_WAS", "kickoff_utc": iso(ko), "home_team": "WAS", "away_team": "ATL", "week": 15}
        append_csv(tmp / "pull_log.csv", [{"game_id": game["game_id"], "pull_type": "track", "status": "ok",
                                           "attempted_utc": iso(NOW - timedelta(minutes=40)), "kickoff_utc": iso(ko)}], odds.PULL_FIELDS)
        other_event = pl_event(ko)
        other_event["home_team"], other_event["away_team"] = "Dallas Cowboys", "Philadelphia Eagles"
        self.run_once(tmp, game, other_event, NOW)
        self.assertEqual([r["pull_type"] for r in read_csv(tmp / "pull_log.csv")], ["track"])


class BookLinesWithPolls(unittest.TestCase):
    def lines(self, other, track):
        t = Path(tempfile.mkdtemp())
        (t / "other").mkdir()
        (t / "track").mkdir()
        # polled rows (pull_type "poll") live in a daily poll file, the rest in the week file, as odds.run writes them
        append_csv(t / "other" / "week_15.csv", [r for r in other if r["pull_type"] != "poll"], odds.CAPTURE_FIELDS)
        append_csv(t / "other" / "week_15_poll_2026-12-20.csv", [r for r in other if r["pull_type"] == "poll"], odds.CAPTURE_FIELDS)
        append_csv(t / "track" / "week_15.csv", track, odds.CAPTURE_FIELDS)
        games = {GID: {"kickoff_utc": iso(KO), "home_team": "BBB", "away_team": "AAA"}}
        with patch.object(odds, "OTHER_DIR", t / "other"), patch.object(odds, "TRACK_DIR", t / "track"), \
                patch.object(build, "TRACK_DIR", t / "track"), patch.object(build, "CAPTURES_PATH", t / "caps.csv"), \
                patch.object(build, "PULL_LOG_PATH", t / "pull_log.csv"):
            return build.book_lines({}, games, NOW)

    def test_unchanged_players_still_show_after_a_poll_that_stored_only_changes(self):
        full = "2026-12-20T09:00:00Z"
        other = [row("betmgm", 30.5, -115, -115, cap=full, pt="track"), row("betmgm", 40.5, -110, -110, player="Second Guy", gsis="00-0000002", cap=full, pt="track"),
                 row("betmgm", 41.5, -110, -110, player="Second Guy", gsis="00-0000002", cap="2026-12-20T11:30:00Z")]  # moved in a poll
        track = [row("draftkings", 30.5, -110, -110, cap=full, pt="track")]
        out = self.lines(other, track)[GID]["p"]
        self.assertEqual(sorted(x[0] for x in out["00-0000001"]["rec_yds"]), ["betmgm", "draftkings"])
        self.assertEqual(out["00-0000002"]["rec_yds"], [["betmgm", 41.5, -110.0, -110.0]])  # the polled line replaced the old one
        self.assertEqual(self.lines(other, track)[GID]["cap"], "2026-12-20T11:30:00Z")

    def test_removed_marker_hides_the_line(self):
        full = "2026-12-20T09:00:00Z"
        other = [row("betmgm", 30.5, -115, -115, cap=full, pt="track"),
                 row("betmgm", "", "", "", cap="2026-12-20T11:30:00Z")]
        track = [row("draftkings", 30.5, -110, -110, cap=full, pt="track")]
        out = self.lines(other, track)[GID]["p"]["00-0000001"]["rec_yds"]
        self.assertEqual([x[0] for x in out], ["draftkings"])

    def test_without_polls_it_is_the_latest_capture_as_before(self):
        other = [row("betmgm", 30.5, -115, -115, cap="2026-12-20T08:00:00Z", pt="track"),
                 row("betmgm", 31.5, -115, -115, player="Old Guy", gsis="00-0000009", cap="2026-12-20T08:00:00Z", pt="track"),
                 row("betmgm", 30.5, -120, -110, cap="2026-12-20T10:00:00Z", pt="track")]  # the later full pull dropped Old Guy
        out = self.lines(other, [])[GID]["p"]
        self.assertNotIn("00-0000009", out)
        self.assertEqual(out["00-0000001"]["rec_yds"], [["betmgm", 30.5, -120.0, -110.0]])


if __name__ == "__main__":
    unittest.main()
