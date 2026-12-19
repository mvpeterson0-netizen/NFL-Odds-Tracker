"""Historical team efficiency from nflverse play-by-play (CC-BY 4.0).

Stores weekly results and pregame season-to-date snapshots. All splits retain their
play counts so the UI can suppress small samples and show the denominator.
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
from collections import defaultdict
from copy import deepcopy

from .common import DATA, NFLVERSE, SEASON, SITE, iso, read_json, utcnow, write_json
from . import pbp

PATH = DATA / "game_intelligence.json"
SITE_PATH = SITE / "data" / "game_intelligence.json"
FIRST_SEASON = 2023
VERSION = 1


def _num(row: dict, key: str) -> float | None:
    try:
        v = row.get(key)
        return None if v in (None, "", "NA") else float(v)
    except (TypeError, ValueError):
        return None


def _flag(row: dict, key: str) -> bool:
    return str(row.get(key, "")).strip().lower() in ("1", "true", "t", "yes")


def _bucket() -> dict:
    return {
        "plays": 0, "epa": 0.0, "success": 0, "success_n": 0, "yards": 0.0, "yards_n": 0,
        "explosive": 0, "dropbacks": 0, "pass_epa": 0.0, "pass_success": 0, "pass_yards": 0.0,
        "rushes": 0, "rush_epa": 0.0, "rush_success": 0, "rush_yards": 0.0,
        "pass_explosive": 0, "rush_explosive": 0,
    }


def _add(bucket: dict, row: dict, play_epa: float, yards: float | None, success: bool | None,
         is_pass: bool, is_rush: bool) -> None:
    bucket["plays"] += 1
    bucket["epa"] += play_epa
    if success is not None:
        bucket["success_n"] += 1
        bucket["success"] += int(success)
    if yards is not None:
        bucket["yards_n"] += 1
        bucket["yards"] += yards
        if (is_pass and yards >= 20) or (is_rush and yards >= 10):
            bucket["explosive"] += 1
    if is_pass:
        bucket["dropbacks"] += 1
        bucket["pass_epa"] += play_epa
        if success is not None:
            bucket["pass_success"] += int(success)
        if yards is not None:
            bucket["pass_yards"] += yards
            bucket["pass_explosive"] += int(yards >= 20)
    if is_rush:
        bucket["rushes"] += 1
        bucket["rush_epa"] += play_epa
        if success is not None:
            bucket["rush_success"] += int(success)
        if yards is not None:
            bucket["rush_yards"] += yards
            bucket["rush_explosive"] += int(yards >= 10)


def _groups(row: dict, score_diff: float) -> list[str]:
    groups = ["overall"]
    down, to_go = _num(row, "down"), _num(row, "ydstogo")
    yardline = _num(row, "yardline_100")
    if down in (1, 2, 3, 4):
        groups.append(f"down_{int(down)}")
    if down in (1, 2):
        groups.append("early_down")
    if down == 3 and to_go is not None and to_go >= 7:
        groups.append("third_and_long")
    if to_go is not None:
        groups.append("distance_short" if to_go <= 2 else "distance_medium" if to_go <= 6 else "distance_long")
        if to_go <= 2:
            groups.append("short_yardage")
    if yardline is not None:
        if yardline <= 20:
            groups.append("red_zone")
        if yardline <= 10 and _flag(row, "goal_to_go"):
            groups.append("goal_to_go")
        if yardline >= 90:
            groups.append("inside_own_10")
        groups.append("field_own_half" if yardline > 50 else "field_opponent_half")
    groups.append("script_tied" if score_diff == 0 else "script_leading" if score_diff > 0 else "script_trailing")
    if abs(score_diff) <= 7:
        groups.append("script_neutral")
    if score_diff >= 14:
        groups.append("script_large_lead")
    if score_diff <= -14:
        groups.append("script_large_deficit")
    return groups


def compute(rows) -> dict:
    """Aggregate regular-season scrimmage plays by week, team, side and situation."""
    weekly: dict[int, dict] = {}
    for row in rows:
        if row.get("season_type") not in ("REG", "REGULAR", ""):
            continue
        if row.get("play_type") not in ("pass", "run"):
            continue
        epa, week = _num(row, "epa"), _num(row, "week")
        offense, defense = (row.get("posteam") or "").strip(), (row.get("defteam") or "").strip()
        if epa is None or not week or not offense or not defense:
            continue
        week = int(week)
        yards, success = _num(row, "yards_gained"), _num(row, "success")
        is_rush = _flag(row, "rush_attempt")
        is_pass = _flag(row, "qb_dropback") and not _flag(row, "qb_scramble")
        # Fallback for older PBP rows without qb_dropback.
        if not is_pass and not is_rush and row.get("play_type") == "pass":
            is_pass = True
        score_diff = _num(row, "score_differential") or 0.0
        sides = ((offense, "offense", score_diff), (defense, "defense", -score_diff))
        wk = weekly.setdefault(week, {})
        for team, side, perspective_diff in sides:
            team_data = wk.setdefault(team, {"offense": {}, "defense": {}})
            split_map = team_data[side]
            for group in _groups(row, perspective_diff):
                bucket = split_map.setdefault(group, _bucket())
                _add(bucket, row, epa, yards, None if success is None else bool(success), is_pass, is_rush)
    return weekly


def _merge_into(target: dict, source: dict) -> None:
    for team, sides in source.items():
        t = target.setdefault(team, {"offense": {}, "defense": {}})
        for side, groups in sides.items():
            for group, values in groups.items():
                b = t[side].setdefault(group, _bucket())
                for key, value in values.items():
                    b[key] += value


def _rate(n: float, d: float, digits: int = 3):
    return round(n / d, digits) if d else None


def _serialize_bucket(b: dict, side: str) -> dict:
    n = b["plays"]
    out = {
        "plays": n,
        "epa_per_play": _rate(b["epa"], n),
        "success_rate": _rate(b["success"], b["success_n"]),
        "explosive_rate": _rate(b["explosive"], n),
        "yards_per_play": _rate(b["yards"], b["yards_n"], 2),
        "pass": {
            "dropbacks": b["dropbacks"],
            "epa_per_dropback": _rate(b["pass_epa"], b["dropbacks"]),
            "success_rate": _rate(b["pass_success"], b["dropbacks"]),
            "explosive_rate": _rate(b["pass_explosive"], b["dropbacks"]),
            "yards_per_dropback": _rate(b["pass_yards"], b["dropbacks"], 2),
        },
        "rush": {
            "attempts": b["rushes"],
            "epa_per_rush": _rate(b["rush_epa"], b["rushes"]),
            "success_rate": _rate(b["rush_success"], b["rushes"]),
            "explosive_rate": _rate(b["rush_explosive"], b["rushes"]),
            "yards_per_rush": _rate(b["rush_yards"], b["rushes"], 2),
        },
    }
    if side == "defense":
        out["epa_allowed_per_play"] = out.pop("epa_per_play")
        out["success_rate_allowed"] = out.pop("success_rate")
        out["explosive_rate_allowed"] = out.pop("explosive_rate")
        out["yards_allowed_per_play"] = out.pop("yards_per_play")
        out["pass"]["epa_allowed_per_dropback"] = out["pass"].pop("epa_per_dropback")
        out["rush"]["epa_allowed_per_rush"] = out["rush"].pop("epa_per_rush")
    return out


def _serialize_teams(raw: dict) -> dict:
    out = {}
    for team, sides in raw.items():
        out[team] = {}
        for side, groups in sides.items():
            out[team][side] = {group: _serialize_bucket(b, side) for group, b in groups.items()}
    return out


def build_season(weekly_raw: dict) -> dict:
    """Return weekly results and pregame season-to-date data (prior weeks only)."""
    cumulative: dict = {}
    weekly, pregame = {}, {}
    for week in sorted(weekly_raw):
        key = str(week)
        pregame[key] = _serialize_teams(cumulative)
        weekly[key] = _serialize_teams(weekly_raw[week])
        _merge_into(cumulative, weekly_raw[week])
    return {"weekly": weekly, "pregame": pregame}


def _read_pbp(body: bytes):
    raw = gzip.decompress(body).decode("utf-8")
    return json.loads(json.dumps(list(__import__("csv").DictReader(io.StringIO(raw)))))


def refresh(log: list, force_historical: bool = False) -> bool:
    old = read_json(PATH, {}) or {}
    seasons = dict(old.get("seasons") or {})
    ts = pbp.remote_timestamp()
    if not ts:
        log.append("game intelligence: nflverse PBP timestamp unavailable; kept prior file")
        return False
    changed, covered = False, []
    for season in range(FIRST_SEASON, SEASON + 1):
        prior = seasons.get(str(season))
        needs = force_historical or prior is None or (season == SEASON and prior.get("source_updated") != ts)
        if not needs:
            covered.append(season)
            continue
        try:
            body, fetched_ts = pbp.download(season, ts)
            if not body:
                raise RuntimeError("empty PBP download")
            rows = __import__("csv").DictReader(io.StringIO(gzip.decompress(body).decode("utf-8")))
            aggregates = build_season(compute(rows))
            seasons[str(season)] = {
                **aggregates,
                "source_updated": fetched_ts,
                "fetched_utc": iso(utcnow()),
                "weeks": sorted(int(w) for w in aggregates["weekly"]),
            }
            changed = True
            covered.append(season)
            log.append(f"game intelligence: {season} PBP aggregated ({len(aggregates['weekly'])} weeks)")
        except Exception as ex:
            log.append(f"game intelligence: {season} skipped ({type(ex).__name__}: {str(ex)[:120]})")
            if prior:
                covered.append(season)
    if not changed:
        return False
    result = {
        "schema_version": VERSION,
        "source": "nflverse play-by-play",
        "license": "CC-BY 4.0",
        "attribution": "Data: nflverse (https://github.com/nflverse/nflverse-data)",
        "metric_definitions": {
            "epa_per_play": "Mean nflverse epa on pass/run scrimmage plays with non-null epa; no-play, kneels and spikes excluded by play_type filter.",
            "success_rate": "Successful plays divided by plays with a non-null success flag.",
            "explosive_rate": "Pass plays gaining 20+ yards or rush plays gaining 10+ yards, divided by eligible scrimmage plays.",
            "pass": "Dropback splits use qb_dropback, excluding qb_scramble where the field is present.",
            "rush": "Rush splits use rush_attempt.",
            "pregame": "Season-to-date aggregates include completed prior weeks only; the selected week's plays are excluded.",
            "defense": "Defensive metrics describe the opposing offense's EPA, success, yards and explosive plays allowed.",
        },
        "seasons": seasons,
        "updated_utc": iso(utcnow()),
    }
    write_json(PATH, result, compact=True)
    write_json(SITE_PATH, result, compact=True)
    log.append("game intelligence: published 2023–current team efficiency archive")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Refresh Stix Game Intelligence team efficiency data.")
    parser.add_argument("--backfill", action="store_true", help="re-download all seasons 2023 through current")
    args = parser.parse_args()
    messages = []
    refresh(messages, force_historical=args.backfill)
    print("\n".join(messages) or "game intelligence: already current")
