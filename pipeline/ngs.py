"""Free NFL Next Gen Stats ingestion from nflverse (CC-BY 4.0).

NGS is weekly/player-level aggregate data, not a play-level tracking feed. The
current season is updated nightly and players below minimum volume thresholds
may be absent. Full 2023+ history stays in data/ngs_stats.json; only the current
season's rows are copied to site/data/ngs_current.json.
"""
from __future__ import annotations

import csv
import gzip
import io
import json

from .common import CACHE, DATA, NFLVERSE, SEASON, SITE, http_get, iso, read_json, utcnow, write_json

KINDS = ("passing", "receiving", "rushing")
PATH = DATA / "ngs_stats.json"
SITE_PATH = SITE / "data" / "ngs_current.json"
META_PATH = CACHE / "ngs_meta.json"
TAG = "nextgen_stats"


def remote_timestamp() -> str | None:
    try:
        body, _, status = http_get(f"{NFLVERSE}/{TAG}/timestamp.json", timeout=30)
        if status != 200:
            return None
        return json.loads(body).get("last_updated")
    except Exception:
        return None


def _coerce_row(row: dict) -> dict:
    out = {}
    for key, value in row.items():
        if value in (None, "", "NA"):
            out[key] = None
            continue
        if key in ("season", "week", "player_jersey_number", "attempts", "completions",
                   "pass_yards", "pass_touchdowns", "interceptions", "receptions", "targets",
                   "yards", "rec_touchdowns", "rush_attempts", "rush_yards", "rush_touchdowns"):
            try:
                out[key] = int(float(value))
                continue
            except (TypeError, ValueError):
                pass
        try:
            out[key] = float(value)
        except (TypeError, ValueError):
            out[key] = value
    return out


def _download(kind: str, timestamp: str) -> bytes:
    meta = read_json(META_PATH, {}) or {}
    path = CACHE / f"ngs_{kind}.csv.gz"
    if path.exists() and meta.get(kind) == timestamp:
        return path.read_bytes()
    url = f"{NFLVERSE}/{TAG}/ngs_{kind}.csv.gz"
    body, _, status = http_get(url, timeout=180)
    if status != 200:
        raise RuntimeError(f"NGS {kind} download failed: HTTP {status}")
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    meta[kind] = timestamp
    write_json(META_PATH, meta, compact=True)
    return body


def _load_kind(kind: str, timestamp: str) -> list[dict]:
    body = _download(kind, timestamp)
    reader = csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8")))
    rows = []
    for row in reader:
        item = _coerce_row(row)
        if item.get("season") is not None and item["season"] >= 2023:
            rows.append(item)
    return rows


def refresh(log: list) -> bool:
    timestamp = remote_timestamp()
    if not timestamp:
        log.append("NGS: nflverse timestamp unavailable; kept prior archive")
        return False
    old = read_json(PATH, {}) or {}
    if old.get("source_updated") == timestamp and SITE_PATH.exists():
        return False
    try:
        stats = {kind: _load_kind(kind, timestamp) for kind in KINDS}
    except Exception as ex:
        log.append(f"NGS: download skipped ({type(ex).__name__}: {str(ex)[:120]}); kept prior archive")
        return False
    result = {
        "schema_version": 1,
        "source": "NFL Next Gen Stats via nflverse",
        "license": "CC-BY 4.0",
        "attribution": "NFL Next Gen Stats via nflverse",
        "source_updated": timestamp,
        "updated_utc": iso(utcnow()),
        "coverage_start_season": 2023,
        "data_granularity": "weekly player-level aggregates; week 0 is the regular-season summary",
        "limitations": [
            "NGS rows are only provided for players above NGS minimum attempts/targets/carries; absence is not zero production.",
            "These are weekly aggregates, not play-level tracking observations or per-coverage splits.",
            "Current-season NGS updates nightly; pregame use must respect the last published timestamp.",
        ],
        "stats": stats,
    }
    current = {
        "schema_version": 1, "source": result["source"], "license": result["license"],
        "attribution": result["attribution"], "source_updated": timestamp,
        "season": SEASON, "stats": {
            kind: [row for row in stats[kind] if row.get("season") == SEASON]
            for kind in KINDS
        },
    }
    write_json(PATH, result, compact=True)
    write_json(SITE_PATH, current, compact=True)
    log.append("NGS: refreshed passing, receiving and rushing aggregates (2023–current)")
    return True


if __name__ == "__main__":
    messages = []
    refresh(messages)
    print("\n".join(messages) or "NGS: already current")
