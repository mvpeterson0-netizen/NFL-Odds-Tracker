"""pipeline/split_site_data.py: core + extra together equal data.json; extra carries the build stamp. Synthetic stub data."""
import json
import tempfile
import unittest
from pathlib import Path

from pipeline import split_site_data as sp


class SplitTests(unittest.TestCase):
    def test_split_round_trip(self):
        data = {"generated_utc": "2026-11-28T00:00:00Z", "rows": {"p1": [1]}, "games": {}, "analysis": {"p1": {}},
                "week_pulls": {"pulls": []}, "pull_log": [{"a": 1}], "runs": [], "frozen_research": {"x": 1}}
        with tempfile.TemporaryDirectory() as t:
            (Path(t) / "data.json").write_text(json.dumps(data))
            sp.main(t)
            core = json.loads((Path(t) / "core.json").read_text()); extra = json.loads((Path(t) / "extra.json").read_text())
        self.assertFalse(set(sp.EXTRA_KEYS) & set(core))                  # extra parts left out of core
        self.assertIn("frozen_research", core)                            # Signals data stays in core
        self.assertEqual(extra["generated_utc"], data["generated_utc"])
        merged = dict(core); merged.update({k: v for k, v in extra.items() if k != "generated_utc"})
        self.assertEqual(merged, data)

    def test_missing_extra_keys_ok(self):
        core, extra = sp.split({"generated_utc": "x", "rows": {}})
        self.assertEqual(extra, {"generated_utc": "x"})
        self.assertEqual(core, {"generated_utc": "x", "rows": {}})


if __name__ == "__main__":
    unittest.main()
