import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from pipeline import weather

KO = datetime(2026, 12, 6, 21, 25, tzinfo=timezone.utc)


def series():
    """Synthetic hourly values for testing the code only (not real weather)."""
    start = KO.replace(minute=0) - timedelta(hours=2)
    return {(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M"):
            {"temperature_2m": 30.0 + i, "apparent_temperature": 20.0 + i, "wind_speed_10m": 10.0 + i,
             "wind_gusts_10m": 20.0 + i, "precipitation": i / 10, "rain": i / 10, "showers": 0.0, "snowfall": 0.0,
             "precipitation_probability": i, "weather_code": 61, "visibility_mi": 5.0} for i in range(9)}


class Hourly(unittest.TestCase):
    def test_preceding_hour_values_come_from_the_end_stamp(self):
        h = weather._hourly(series(), KO)
        self.assertEqual([x["t"][11:13] for x in h], ["20", "21", "22", "23", "00"])
        self.assertEqual((h[0]["temp"], h[0]["wind"]), (31, 11))  # start of the hour
        self.assertEqual((h[0]["gust"], h[0]["rain"], h[0]["pp"]), (22, 0.2, 2))  # stamped at its end

    def test_missing_hour_gives_nothing(self):
        s = series()
        del s["2026-12-07T01:00"]
        self.assertIsNone(weather._hourly(s, KO))

    def test_visibility_feet_become_miles(self):
        body = json.dumps({"hourly_units": {"visibility": "ft"},
                           "hourly": {"time": ["2026-12-06T21:00"], "visibility": [26400]}}).encode()
        with mock.patch.object(weather, "http_get", return_value=(body, {}, 200)):
            out = weather._fetch("u", 1, 2, KO, KO, True)
        self.assertEqual(out["2026-12-06T21:00"]["visibility_mi"], 5.0)

    def test_refresh_writes_hourly_file_beside_weather_csv(self):
        game = {"game_id": "2026_13_X_NE", "kickoff_utc": "2026-12-06T21:25:00Z", "stadium": "Gillette Stadium"}
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.object(weather, "WEATHER_PATH", Path(tmp) / "weather.csv"), \
                    mock.patch.object(weather, "utcnow", return_value=KO - timedelta(days=1)), \
                    mock.patch.object(weather, "_fetch", return_value=series()):
                self.assertTrue(weather.refresh([game], []))
                saved = weather.load_hourly()["2026_13_X_NE"]
        self.assertEqual((saved["kind"], len(saved["hours"])), ("fc", 5))


if __name__ == "__main__":
    unittest.main()
