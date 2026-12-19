"""Isolated research ingest for nflverse play participation (CC-BY-SA 4.0).

This module is deliberately NOT called by the production update pipeline and never
writes to site/data. Participation data from 2023 onward is supplied by FTN and is
published after the postseason. Derived outputs stay under data/research/participation. Regular-season and postseason rows are included when present.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import io
from collections import defaultdict

from .common import CACHE, DATA, NFLVERSE, iso, http_get, read_json, utcnow, write_json
from . import pbp

TAG = "pbp_participation"
VERSION = 2
SEASONS = (2023, 2024, 2025)  # 2026 is not published until after its postseason
OUT_DIR = DATA / "research" / "participation"
META_PATH = CACHE / "participation_meta.json"
FIELDS = (
    "game_id", "play_id", "season_type", "posteam", "defteam", "play_type", "qb_dropback",
    "qb_scramble", "pass_attempt", "rush_attempt", "passer_player_id", "passer_player_name",
    "receiver_player_id", "receiver_player_name", "rusher_player_id", "rusher_player_name",
    "epa", "success", "yards_gained", "air_yards", "complete_pass",
)


def _num(row: dict, key: str):
    try:
        v = row.get(key)
        return None if v in (None, "", "NA") else float(v)
    except (TypeError, ValueError):
        return None


def _flag(row: dict, key: str) -> bool:
    v = str(row.get(key, "")).strip().lower()
    if v in ("true", "t", "yes"):
        return True
    try:
        return float(v) != 0
    except (TypeError, ValueError):
        return False


def _play_id(value) -> str:
    try:
        return str(int(float(value)))
    except (TypeError, ValueError):
        return str(value or "")


def _bucket() -> dict:
    return {"n": 0, "epa": 0.0, "success": 0, "success_n": 0, "yards": 0.0, "yards_n": 0,
            "receptions": 0, "air_yards": 0.0, "air_yards_n": 0, "pressure": 0,
            "rushers_sum": 0.0, "rushers_n": 0, "box_sum": 0.0, "box_n": 0}


def _add_perf(b: dict, row: dict, yards_key: str = "yards_gained") -> None:
    b["n"] += 1
    epa, success, yards = _num(row, "epa"), _num(row, "success"), _num(row, yards_key)
    if epa is not None:
        b["epa"] += epa
    if success is not None:
        b["success"] += int(success > 0)
        b["success_n"] += 1
    if yards is not None:
        b["yards"] += yards
        b["yards_n"] += 1


def _coverage_bucket(team: dict, coverage: str, man_zone: str, row: dict, pb: dict) -> None:
    b = team["coverage"].setdefault(coverage, _bucket())
    _add_perf(b, pb)
    b["pressure"] += int(_flag(row, "was_pressure"))
    rushers, box = _num(row, "number_of_pass_rushers"), _num(row, "defenders_in_box")
    if rushers is not None:
        b["rushers_sum"] += rushers
        b["rushers_n"] += 1
    if box is not None:
        b["box_sum"] += box
        b["box_n"] += 1
    team["man_zone"][man_zone] += 1


def aggregate(season: int, participation_rows, pbp_by_key: dict) -> dict:
    """Join participation to PBP and derive team tendency plus player-vs-coverage splits."""
    teams, players = {}, {}
    for row in participation_rows:
        gid, pid = row.get("nflverse_game_id"), _play_id(row.get("play_id"))
        pb = pbp_by_key.get((gid, pid))
        if not pb or pb.get("season_type") not in ("REG", "POST", "REGULAR", ""):
            continue
        offense, defense = (pb.get("posteam") or "").strip(), (pb.get("defteam") or "").strip()
        if not offense or not defense:
            continue
        dropback = _flag(pb, "qb_dropback") and not _flag(pb, "qb_scramble")
        coverage = (row.get("defense_coverage_type") or "").strip().upper() or "UNKNOWN"
        man_zone = (row.get("defense_man_zone_type") or "").strip().upper() or "UNKNOWN"
        team = teams.setdefault(defense, {
            "dropbacks": 0, "coverage_known": 0, "coverage": {}, "man_zone": defaultdict(int),
            "defense_personnel": defaultdict(int), "offense_personnel_seen": defaultdict(int),
            "box_counts": defaultdict(int), "pass_rusher_counts": defaultdict(int),
            "pressure": 0, "five_plus_rushers": 0,
        })
        if dropback:
            team["dropbacks"] += 1
            team["coverage_known"] += int(coverage != "UNKNOWN")
            _coverage_bucket(team, coverage, man_zone, row, pb)
            team["pressure"] += int(_flag(row, "was_pressure"))
            rushers, box = _num(row, "number_of_pass_rushers"), _num(row, "defenders_in_box")
            if rushers is not None:
                team["pass_rusher_counts"]["6+" if rushers >= 6 else str(int(rushers))] += 1
                team["five_plus_rushers"] += int(rushers >= 5)
            if box is not None:
                team["box_counts"]["8+" if box >= 8 else str(int(box))] += 1
            dp, op = row.get("defense_personnel") or "UNKNOWN", row.get("offense_personnel") or "UNKNOWN"
            team["defense_personnel"][dp] += 1
            team["offense_personnel_seen"][op] += 1

        def player_bucket(player_id, player_name, section, split):
            if not player_id:
                return None
            player = players.setdefault(str(player_id), {
                "name": player_name or "", "qb_by_coverage": {}, "targets_by_coverage": {}, "rushes_by_box": {},
            })
            return player[section].setdefault(split, _bucket())

        if dropback:
            qid = pb.get("passer_player_id")
            qb = player_bucket(qid, pb.get("passer_player_name"), "qb_by_coverage", coverage)
            if qb is not None:
                _add_perf(qb, pb)

        if _flag(pb, "pass_attempt") and pb.get("receiver_player_id"):
            rb = player_bucket(pb.get("receiver_player_id"), pb.get("receiver_player_name"),
                               "targets_by_coverage", coverage)
            if rb is not None:
                _add_perf(rb, pb)
                rb["receptions"] += int(_flag(pb, "complete_pass"))
                air = _num(pb, "air_yards")
                if air is not None:
                    rb["air_yards"] += air
                    rb["air_yards_n"] += 1

        if _flag(pb, "rush_attempt") and pb.get("rusher_player_id"):
            box = _num(row, "defenders_in_box")
            band = "unknown" if box is None else "6_or_fewer" if box <= 6 else "7" if box == 7 else "8_plus"
            rush = player_bucket(pb.get("rusher_player_id"), pb.get("rusher_player_name"), "rushes_by_box", band)
            if rush is not None:
                _add_perf(rush, pb)

    def finish_bucket(b):
        return {
            **b,
            "epa_per_play": round(b["epa"] / b["n"], 3) if b["n"] else None,
            "success_rate": round(b["success"] / b["success_n"], 3) if b["success_n"] else None,
            "yards_per_play": round(b["yards"] / b["yards_n"], 2) if b["yards_n"] else None,
            "pressure_rate": round(b["pressure"] / b["n"], 3) if b["n"] else None,
            "avg_pass_rushers": round(b["rushers_sum"] / b["rushers_n"], 2) if b["rushers_n"] else None,
            "avg_defenders_in_box": round(b["box_sum"] / b["box_n"], 2) if b["box_n"] else None,
        }

    out_teams = {}
    for team, t in teams.items():
        out_teams[team] = {
            "dropbacks": t["dropbacks"],
            "coverage_known": t["coverage_known"],
            "coverage_completeness": round(t["coverage_known"] / t["dropbacks"], 3) if t["dropbacks"] else None,
            "pressure_rate": round(t["pressure"] / t["dropbacks"], 3) if t["dropbacks"] else None,
            "five_plus_rusher_rate": round(t["five_plus_rushers"] / t["dropbacks"], 3) if t["dropbacks"] else None,
            "coverage": {k: finish_bucket(v) for k, v in t["coverage"].items()},
            "man_zone": dict(t["man_zone"]),
            "defense_personnel": dict(t["defense_personnel"]),
            "offense_personnel_seen": dict(t["offense_personnel_seen"]),
            "box_counts": dict(t["box_counts"]),
            "pass_rusher_counts": dict(t["pass_rusher_counts"]),
        }
    out_players = {}
    for pid, player in players.items():
        out_players[pid] = {"name": player["name"]}
        for section in ("qb_by_coverage", "targets_by_coverage", "rushes_by_box"):
            out_players[pid][section] = {k: finish_bucket(v) for k, v in player[section].items()}
        for k, b in player["targets_by_coverage"].items():
            out_players[pid]["targets_by_coverage"][k]["catch_rate"] = round(b["receptions"] / b["n"], 3) if b["n"] else None
            out_players[pid]["targets_by_coverage"][k]["air_yards_per_target"] = round(b["air_yards"] / b["air_yards_n"], 2) if b["air_yards_n"] else None
    return {"season": season, "teams": out_teams, "players": out_players}


def _load_pbp_index(season: int) -> tuple[dict, str]:
    body, ts = pbp.download(season)
    if not body:
        raise RuntimeError(f"PBP download unavailable for {season}")
    reader = csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8")))
    keep = set(FIELDS)
    index = {}
    for row in reader:
        if row.get("season_type") not in ("REG", "POST", "REGULAR", ""):
            continue
        key = (row.get("game_id"), _play_id(row.get("play_id")))
        index[key] = {k: row.get(k, "") for k in keep}
    return index, ts or ""


def _participation_timestamp() -> str | None:
    try:
        body, _, status = http_get(f"{NFLVERSE}/{TAG}/timestamp.json", timeout=30)
        if status != 200:
            return None
        import json
        return json.loads(body).get("last_updated")
    except Exception:
        return None


def _download_participation(season: int, timestamp: str, force: bool = False):
    path = CACHE / f"pbp_participation_{season}.csv"
    meta = read_json(META_PATH, {}) or {}
    if not force and path.exists() and meta.get(str(season)) == timestamp:
        return path
    url = f"{NFLVERSE}/{TAG}/pbp_participation_{season}.csv"
    body, _, status = http_get(url, timeout=240)
    if status != 200:
        raise RuntimeError(f"participation {season} download failed: HTTP {status}")
    CACHE.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body)
    meta[str(season)] = timestamp
    write_json(META_PATH, meta, compact=True)
    return path


def refresh(log: list, seasons=SEASONS, force: bool = False) -> bool:
    timestamp = _participation_timestamp()
    if not timestamp:
        log.append("participation research: release timestamp unavailable")
        return False
    changed = False
    for season in seasons:
        path = OUT_DIR / f"participation_{season}.json"
        old = read_json(path, {}) or {}
        if not force and old.get("schema_version") == VERSION and old.get("participation_updated") == timestamp:
            continue
        try:
            pbp_index, pbp_ts = _load_pbp_index(season)
            source = _download_participation(season, timestamp, force=force)
            with source.open("r", encoding="utf-8", newline="") as f:
                data = aggregate(season, csv.DictReader(f), pbp_index)
            result = {
                "schema_version": VERSION, "source": "nflverse play-by-play participation (FTN Data)",
                "license": "CC-BY-SA 4.0", "attribution": "FTN Data via nflverse",
                "participation_updated": timestamp, "pbp_updated": pbp_ts, "fetched_utc": iso(utcnow()),
                "coverage_labels": ["COVER_0", "COVER_1", "COVER_2", "2_MAN", "COVER_3", "COVER_4", "COVER_6", "COVER_9", "COMBO", "BLOWN", "UNKNOWN"],
                "limitations": [
                    "Participation source is published after postseason completion; 2026 is not assumed available before its season is complete.",
                    "Coverage labels are source charting labels; COMBO and BLOWN are preserved and not forced into a shell.",
                    "Five-plus pass rushers is a rush-count proxy, not an official blitz flag.",
                    "Player target and rush splits require non-null GSIS player IDs and successful play_id joins.",
                    "Research-only: not copied to site/data or consumed by the production preview.",
                ],
                **data,
            }
            write_json(path, result, compact=True)
            changed = True
            log.append(f"participation research: {season} loaded ({len(data['teams'])} defenses, {len(data['players'])} players)")
        except Exception as ex:
            log.append(f"participation research: {season} skipped ({type(ex).__name__}: {str(ex)[:120]})")
    return changed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Backfill the isolated CC-BY-SA participation research archive.")
    parser.add_argument("--force", action="store_true", help="re-download all published seasons")
    args = parser.parse_args()
    messages = []
    refresh(messages, force=args.force)
    print("\n".join(messages) or "participation research: already current")
