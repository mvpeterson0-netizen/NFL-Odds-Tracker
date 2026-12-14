import unittest
from datetime import datetime, timezone

from pipeline import stats

NOW = datetime(2026, 12, 14, 21, 0, tzinfo=timezone.utc)


class StatsTest(unittest.TestCase):
    def test_usage_counts_only_and_skips_admins(self):
        days = stats.day_list(NOW)
        ev = lambda d, u, s, at="2026-12-14T18:00:00Z": {"at": at, "device_id": d, "user_id": u, "kind": "view", "secs": s}
        out = stats.usage_by_day([ev("a", "u1", 1800), ev("a", "u1", 1800), ev("b", None, 3600), ev("c", "boss", 999),
                                  ev(stats.EXCLUDED_DEVICE, None, 999), ev("d", None, 60, "2026-12-14T05:00:00Z")], {"boss"}, days)
        self.assertEqual(out[-1], {"day": "2026-12-14", "visitors": 2, "signed_in": 1, "hours": 2.0})
        self.assertEqual(out[-2]["visitors"], 1)  # 05:00 UTC is still Dec 13 in Central time

    def test_credits(self):
        run = lambda at, a, b: {"run_utc": at, "summary": f"odds: credits left key #1={a}, key #2={b} | x"}
        c = stats.credits(NOW, stats.day_list(NOW), [run("2026-12-13T18:00:00Z", 10, 1000), run("2026-12-14T18:00:00Z", 2, 900),
                                                     run("2026-12-14T19:00:00Z", 500, 900)],
                          [{"attempted_utc": "2026-12-13T18:00:00Z", "credits_last": "70"}])
        self.assertEqual(c["used_by_day"][-1]["used"], 108)
        self.assertEqual((c["remaining"], c["daily_pace"], c["days_left"], c["month_end_estimate"]), (1400, 10, 17, 1230))


if __name__ == "__main__":
    unittest.main()
