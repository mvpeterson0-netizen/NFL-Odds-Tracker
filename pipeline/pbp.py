"""Shared downloader for nflverse play-by-play releases (CC-BY 4.0)."""
from __future__ import annotations

import json
from pathlib import Path

from .common import CACHE, NFLVERSE, http_get, write_json

TAG = "pbp"
META = CACHE / "pbp_meta.json"


def remote_timestamp() -> str | None:
    try:
        body, _, status = http_get(f"{NFLVERSE}/{TAG}/timestamp.json", timeout=30)
        if status != 200:
            return None
        return json.loads(body).get("last_updated")
    except Exception:
        return None


def download(season: int, source_updated: str | None = None) -> tuple[bytes | None, str | None]:
    """Return a cached/downloaded compressed season file and its release timestamp."""
    ts = source_updated or remote_timestamp()
    if not ts:
        return None, None
    name = f"play_by_play_{int(season)}.csv.gz"
    path = CACHE / name
    meta = json.loads(META.read_text(encoding="utf-8")) if META.exists() else {}
    if path.exists() and meta.get(str(season)) == ts:
        return path.read_bytes(), ts
    body, _, status = http_get(f"{NFLVERSE}/{TAG}/{name}", timeout=240)
    if status != 200:
        raise RuntimeError(f"nflverse PBP {season} download failed: HTTP {status}")
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    meta[str(season)] = ts
    write_json(META, meta, compact=True)
    return body, ts
