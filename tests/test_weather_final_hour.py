import unittest
from datetime import datetime, timedelta, timezone

from pipeline import weather

KO = datetime(2026, 12, 6, 18, 0, tzinfo=timezone.utc)
H = lambda m: timedelta(minutes=m)


class FinalHour(unittest.TestCase):
    def due(self, mins_before, age_mins, has_hourly=True):
        now = KO - H(mins_before)
        return weather.fc_due_now(KO, now, None if age_mins is None else now - H(age_mins), has_hourly)

    def test_three_hour_rule_unchanged_outside_final_hour(self):
        self.assertFalse(self.due(61, 30))
        self.assertFalse(self.due(600, 179))
        self.assertTrue(self.due(600, 180))
        self.assertTrue(self.due(600, None))

    def test_every_run_in_final_hour(self):
        for before in (60, 59, 30, 15, 1):
            self.assertTrue(self.due(before, 1), before)

    def test_frozen_at_and_after_kickoff(self):
        self.assertFalse(self.due(0, 600))
        self.assertFalse(self.due(-30, 600))

    def test_missing_hourly_rows(self):
        self.assertTrue(self.due(600, 10, has_hourly=False))


if __name__ == "__main__":
    unittest.main()
