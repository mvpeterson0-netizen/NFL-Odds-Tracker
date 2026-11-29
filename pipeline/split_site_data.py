"""Split site/data/data.json into core.json (what the first screens need) and extra.json (loaded after the page draws).

Run at deploy time on the uploaded copy only (see .github/workflows/update.yml); nothing it writes is committed.
data.json itself is left whole and still published: the pipeline's alerts (notify.py, challenger_report.py) and anything
else that reads it keep working. The app falls back to data.json if core.json is missing.

Extra = parts only the Guide / Slots / Log pages and a player's "Show analysis" use (Michael, 2026-11-28: keep the
Signals page fast; the Guide and Show analysis can be slower). Standard library only.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

EXTRA_KEYS = ("analysis", "week_pulls", "pull_log", "runs")


def split(data: dict) -> tuple[dict, dict]:
    core = {k: v for k, v in data.items() if k not in EXTRA_KEYS}
    extra = {"generated_utc": data.get("generated_utc")}
    extra.update({k: data[k] for k in EXTRA_KEYS if k in data})
    return core, extra


def main(folder: str) -> int:
    d = Path(folder)
    data = json.loads((d / "data.json").read_text(encoding="utf-8"))
    core, extra = split(data)
    for name, obj in (("core.json", core), ("extra.json", extra)):
        (d / name).write_text(json.dumps(obj, separators=(",", ":"), sort_keys=True), encoding="utf-8")
    print(f"split: core.json {(d / 'core.json').stat().st_size} bytes, extra.json {(d / 'extra.json').stat().st_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "site/data"))
