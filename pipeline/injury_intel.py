"""Historical NFL injury-report archive built from the official-report feed distributed by nflverse.

The current season is refreshed only when the upstream release timestamp changes. Each changed
release is preserved as a compact delta snapshot; the full current season and season archives
remain available for joins. No ESPN endpoint or paid provider is used here.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from .common import DATA, NFLVERSE, SEASON, http_get, read_csv_bytes, read_json, utcnow, write_json, iso
from . import nflverse

ROOT = DATA / "injury_intel"
SEASONS = tuple(range(2023, SEASON + 1))
SOURCE = "Official NFL injury reports distributed by nflverse"
LICENSE = "CC-BY 4.0 (nflverse data distribution; upstream source attribution retained)"
REQUIRED = {"season", "week", "team", "gsis_id", "position", "full_name"}


def _release_timestamp() -> str:
    body, _, status = http_get(f"{NFLVERSE}/injuries/timestamp.json", timeout=30)
    if status != 200:
        raise RuntimeError(f"nflverse injury timestamp HTTP {status}")
    value = json.loads(body).get("last_updated")
    if not value:
        raise RuntimeError("nflverse injury timestamp missing last_updated")
    return str(value)


def _download_season(season: int) -> list[dict]:
    if season == SEASON:
        # Reuse the existing timestamp-aware nflverse cache and avoid a second full-season download.
        return nflverse.download("injuries")
    url = f"{NFLVERSE}/injuries/injuries_{season}.csv"
    body, _, status = http_get(url, timeout=120)
    if status != 200:
        raise RuntimeError(f"nflverse injuries {season} HTTP {status}")
    return read_csv_bytes(body)


def _records(rows: list[dict], season: int) -> list[dict]:
    out = []
    for source_row in rows:
        row = {str(k): ("" if v is None else str(v)) for k, v in source_row.items()}
        if not REQUIRED.issubset(row):
            missing = sorted(REQUIRED - set(row))
            raise RuntimeError(f"injuries {season} missing required columns: {missing}")
        if row.get("gsis_id") and row.get("week"):
            out.append(row)
    out.sort(key=lambda r: (r.get("week", ""), r.get("team", ""), r.get("gsis_id", ""),
                            r.get("report_status", ""), r.get("practice_status", "")))
    return out


def _fingerprint(row: dict) -> str:
    raw = json.dumps(row, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def refresh(log: list[str]) -> bool:
    """Refresh 2023-current season records and retain every changed current-season release snapshot."""
    ROOT.mkdir(parents=True, exist_ok=True)
    previous_index = read_json(ROOT / "index.json", {}) or {}
    timestamp = _release_timestamp()
    if previous_index.get("release_timestamp") == timestamp and all(
        (ROOT / "seasons" / f"{year}.json").exists() for year in SEASONS
    ):
        log.append(f"injury archive: unchanged at source release {timestamp}")
        return False

    previous_current = read_json(ROOT / "seasons" / f"{SEASON}.json", {}) or {}
    previous_records = previous_current.get("records") or []
    previous_fingerprints = {_fingerprint(r) for r in previous_records}
    coverage = {}
    ROOT.joinpath("seasons").mkdir(parents=True, exist_ok=True)

    for year in SEASONS:
        rows = _records(_download_season(year), year)
        payload = {
            "season": year,
            "source": SOURCE,
            "license": LICENSE,
            "source_release_timestamp": timestamp,
            "record_count": len(rows),
            "records": rows,
        }
        write_json(ROOT / "seasons" / f"{year}.json", payload)
        coverage[str(year)] = {"records": len(rows), "positions": sorted({r.get("position", "") for r in rows})}

        if year == SEASON:
            changed = [r for r in rows if _fingerprint(r) not in previous_fingerprints]
            # A timestamped delta preserves report changes without storing another full-season copy every day.
            stamp = "".join(ch for ch in timestamp if ch.isalnum()) or "unknown"
            snap_dir = ROOT / "snapshots" / str(year)
            snap_dir.mkdir(parents=True, exist_ok=True)
            snap_path = snap_dir / f"{stamp}.json"
            if not snap_path.exists():
                write_json(snap_path, {
                    "season": year, "source": SOURCE, "source_release_timestamp": timestamp,
                    "captured_utc": iso(utcnow()), "record_count": len(rows),
                    "changed_record_count": len(changed), "changed_records": changed,
                })

    write_json(ROOT / "index.json", {
        "schema_version": 1, "source": SOURCE, "license": LICENSE,
        "release_timestamp": timestamp, "updated_utc": iso(utcnow()),
        "historical_start_season": min(SEASONS), "current_season": SEASON,
        "coverage": coverage,
        "snapshot_policy": "Immutable timestamped deltas for each changed current-season source release; full current season retained separately.",
    })
    log.append("injury archive: " + ", ".join(f"{y}={coverage[str(y)]['records']} rows" for y in SEASONS) +
               f"; current-season delta={len(changed)}")
    return True
