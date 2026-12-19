"""Historical team efficiency from nflverse play-by-play (CC-BY 4.0).

Stores weekly results and pregame season-to-date snapshots. All splits retain their
play counts so the UI can suppress small samples and show the denominator.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import io
from .common import DATA, SEASON, SITE, iso, read_json, utcnow, write_json
from . import pbp

PATH = DATA / "game_intelligence.json"
SITE_INDEX_PATH = SITE / "data" / "game_intelligence_index.json"
FIRST_SEASON = 2023
VERSION = 6


def _num(row: dict, key: str) -> float | None:
    try:
        v = row.get(key)
        return None if v in (None, "", "NA") else float(v)
    except (TypeError, ValueError):
        return None


def _flag(row: dict, key: str) -> bool:
    value = str(row.get(key, "")).strip().lower()
    if value in ("true", "t", "yes"):
        return True
    try:
        return float(value) != 0
    except (TypeError, ValueError):
        return False


def _bucket() -> dict:
    return {
        "plays": 0, "epa": 0.0, "success": 0, "success_n": 0, "yards": 0.0, "yards_n": 0,
        "explosive": 0, "dropbacks": 0, "pass_epa": 0.0, "pass_success": 0, "pass_success_n": 0,
        "pass_yards": 0.0, "pass_yards_n": 0, "rushes": 0, "rush_epa": 0.0, "rush_success": 0,
        "rush_success_n": 0, "rush_yards": 0.0, "rush_yards_n": 0, "pass_explosive": 0, "rush_explosive": 0,
        "drives": 0, "drive_points": 0.0,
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
            bucket["pass_success_n"] += 1
        if yards is not None:
            bucket["pass_yards"] += yards
            bucket["pass_yards_n"] += 1
            bucket["pass_explosive"] += int(yards >= 20)
    if is_rush:
        bucket["rushes"] += 1
        bucket["rush_epa"] += play_epa
        if success is not None:
            bucket["rush_success"] += int(success)
            bucket["rush_success_n"] += 1
        if yards is not None:
            bucket["rush_yards"] += yards
            bucket["rush_yards_n"] += 1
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
    if row.get("shotgun") not in (None, "", "NA"):
        groups.append("shotgun" if _flag(row, "shotgun") else "non_shotgun")
    if row.get("no_huddle") not in (None, "", "NA"):
        groups.append("no_huddle" if _flag(row, "no_huddle") else "huddle")
    groups.append("script_tied" if score_diff == 0 else "script_leading" if score_diff > 0 else "script_trailing")
    if abs(score_diff) <= 7:
        groups.append("script_neutral")
    if score_diff >= 14:
        groups.append("script_large_lead")
    if score_diff <= -14:
        groups.append("script_large_deficit")
    return groups


def compute(rows) -> dict:
    """Aggregate weekly scrimmage efficiency and score changes by offensive drive."""
    weekly: dict[int, dict] = {}
    drives: dict[tuple, dict] = {}
    for row in rows:
        if row.get("season_type") not in ("REG", "POST", "REGULAR", ""):
            continue
        week = _num(row, "week")
        offense, defense = (row.get("posteam") or "").strip(), (row.get("defteam") or "").strip()
        if week and offense and defense:
            week = int(week)
            fixed_drive, drive_plays = _num(row, "fixed_drive"), _num(row, "drive_play_count")
            game_id = row.get("game_id")
            if fixed_drive is not None and drive_plays is not None and drive_plays > 0 and game_id:
                key = (week, game_id, int(fixed_drive), offense)
                drive = drives.setdefault(key, {"offense": offense, "defense": defense, "points": 0.0})
                drive["defense"] = defense or drive["defense"]
                score_before, score_after = _num(row, "posteam_score"), _num(row, "posteam_score_post")
                if score_before is not None and score_after is not None and score_after > score_before:
                    drive["points"] += score_after - score_before
        if row.get("play_type") not in ("pass", "run"):
            continue
        epa = _num(row, "epa")
        if epa is None or not week or not offense or not defense:
            continue
        yards, success = _num(row, "yards_gained"), _num(row, "success")
        is_rush = _flag(row, "rush_attempt") or row.get("play_type") == "run"
        is_pass = _flag(row, "qb_dropback") and not _flag(row, "qb_scramble")
        if not is_pass and not is_rush and row.get("play_type") == "pass":
            is_pass = True
        score_diff = _num(row, "score_differential") or 0.0
        sides = ((offense, "offense", score_diff), (defense, "defense", -score_diff))
        wk = weekly.setdefault(int(week), {})
        for team, side, perspective_diff in sides:
            team_data = wk.setdefault(team, {"offense": {}, "defense": {}})
            split_map = team_data[side]
            for group in _groups(row, perspective_diff):
                bucket = split_map.setdefault(group, _bucket())
                _add(bucket, row, epa, yards, None if success is None else bool(success), is_pass, is_rush)
    for (week, _game_id, _drive_id, _offense), drive in drives.items():
        wk = weekly.setdefault(week, {})
        for team, side in ((drive["offense"], "offense"), (drive["defense"], "defense")):
            team_data = wk.setdefault(team, {"offense": {}, "defense": {}})
            bucket = team_data[side].setdefault("drive_summary", _bucket())
            bucket["drives"] += 1
            bucket["drive_points"] += drive["points"]
    return weekly


def _merge_into(target: dict, source: dict) -> None:
    for team, sides in source.items():
        t = target.setdefault(team, {"offense": {}, "defense": {}})
        for side, groups in sides.items():
            for group, values in groups.items():
                b = t[side].setdefault(group, _bucket())
                for key, value in values.items():
                    b[key] += value


def _compact_bucket(b: dict) -> list:
    # Stable compact vector schema: see metric_definitions in the published file.
    return [
        b["plays"], round(b["epa"], 4), b["success"], b["success_n"], round(b["yards"], 2), b["yards_n"],
        b["explosive"], b["dropbacks"], round(b["pass_epa"], 4), b["pass_success"], b["pass_success_n"],
        round(b["pass_yards"], 2), b["pass_yards_n"], b["pass_explosive"], b["rushes"],
        round(b["rush_epa"], 4), b["rush_success"], b["rush_success_n"], round(b["rush_yards"], 2),
        b["rush_yards_n"], b["rush_explosive"], b["drives"], round(b["drive_points"], 2),
    ]



def add_upcoming_pregame_snapshot(aggregates: dict, weekly_raw: dict, schedule_games) -> int | None:
    """Build current-season pregame snapshots using fully completed prior weeks only."""
    by_week: dict[int, list[bool]] = {}
    for game in schedule_games or []:
        if game.get("type") not in ("REG", "POST"):
            continue
        try:
            week = int(game.get("wk"))
        except (TypeError, ValueError):
            continue
        by_week.setdefault(week, []).append(bool(game.get("final")))

    if by_week:
        completed = {
            week for week, finals in by_week.items()
            if week in weekly_raw and finals and all(finals)
        }
        # Rebuild every scheduled week's pregame view. A partially played week
        # must never leak into the preview for a later scheduled matchup.
        for target_week in sorted(by_week):
            cumulative = {}
            for prior_week in sorted(w for w in completed if w < target_week):
                _merge_into(cumulative, weekly_raw[prior_week])
            aggregates["pregame"][str(target_week)] = _compact_teams(cumulative)
        next_week = max(completed) + 1 if completed else min(by_week)
        if next_week <= 22 and str(next_week) not in aggregates["pregame"]:
            cumulative = {}
            for prior_week in sorted(completed):
                _merge_into(cumulative, weekly_raw[prior_week])
            aggregates["pregame"][str(next_week)] = _compact_teams(cumulative)
        return next_week if next_week <= 22 else None

    if weekly_raw:
        next_week = max(weekly_raw) + 1
        if next_week <= 22:
            cumulative = {}
            for prior_week in sorted(weekly_raw):
                _merge_into(cumulative, weekly_raw[prior_week])
            aggregates["pregame"][str(next_week)] = _compact_teams(cumulative)
            return next_week
    return None



def _compact_teams(raw: dict) -> dict:
    return {
        team: {
            "o": {group: _compact_bucket(values) for group, values in sides["offense"].items()},
            "d": {group: _compact_bucket(values) for group, values in sides["defense"].items()},
        }
        for team, sides in raw.items()
    }

def build_season(weekly_raw: dict) -> dict:
    """Return weekly results and pregame season-to-date data (prior weeks only)."""
    cumulative: dict = {}
    weekly, pregame = {}, {}
    for week in sorted(weekly_raw):
        key = str(week)
        pregame[key] = _compact_teams(cumulative)
        weekly[key] = _compact_teams(weekly_raw[week])
        _merge_into(cumulative, weekly_raw[week])
    return {"weekly": weekly, "pregame": pregame}


def refresh(log: list, force_historical: bool = False) -> bool:
    old = read_json(PATH, {}) or {}
    seasons = dict(old.get("seasons") or {})
    ts = pbp.remote_timestamp()
    if not ts:
        log.append("game intelligence: nflverse PBP timestamp unavailable; kept prior file")
        return False
    changed = False
    for season in range(FIRST_SEASON, SEASON + 1):
        prior = seasons.get(str(season))
        needs = force_historical or old.get("schema_version") != VERSION or prior is None or (season == SEASON and prior.get("source_updated") != ts)
        if not needs:
            continue
        try:
            body, fetched_ts = pbp.download(season, ts)
            if not body:
                raise RuntimeError("empty PBP download")
            rows = csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8")))
            weekly_raw = compute(rows)
            aggregates = build_season(weekly_raw)
            if season == SEASON:
                schedule_data = read_json(SITE / "data" / "data.json", {}) or {}
                next_week = add_upcoming_pregame_snapshot(
                    aggregates, weekly_raw, list((schedule_data.get("games") or {}).values())
                )
                if next_week:
                    log.append(f"game intelligence: prepared pregame snapshot for upcoming week {next_week}")
            seasons[str(season)] = {
                **aggregates,
                "source_updated": fetched_ts,
                "fetched_utc": iso(utcnow()),
                "weeks": sorted(int(w) for w in aggregates["weekly"]),
                "pregame_weeks": sorted(int(w) for w in aggregates["pregame"]),
            }
            changed = True
            log.append(f"game intelligence: {season} PBP aggregated ({len(aggregates['weekly'])} weeks)")
        except Exception as ex:
            log.append(f"game intelligence: {season} skipped ({type(ex).__name__}: {str(ex)[:120]})")
    if not changed:
        return False
    result = {
        "schema_version": VERSION,
        "source": "nflverse play-by-play",
        "license": "CC-BY 4.0",
        "attribution": "Data: nflverse (https://github.com/nflverse/nflverse-data)",
        "metric_definitions": {
            "vector_fields": ["plays", "epa_sum", "success_sum", "success_n", "yards_sum", "yards_n", "explosive_n", "dropbacks", "pass_epa_sum", "pass_success_sum", "pass_success_n", "pass_yards_sum", "pass_yards_n", "pass_explosive_n", "rushes", "rush_epa_sum", "rush_success_sum", "rush_success_n", "rush_yards_sum", "rush_yards_n", "rush_explosive_n", "drives", "drive_points_sum"],
            "epa_per_play": "epa_sum / plays; regular-season and postseason pass/run scrimmage plays with non-null epa. No-play, kneels and spikes excluded by play_type filter.",
            "success_rate": "success_sum / success_n; successful plays divided by plays with a non-null success flag.",
            "explosive_rate": "explosive_n / yards_n; pass plays gaining 20+ yards or rush plays gaining 10+ yards, divided by plays with known yards_gained.",
            "pass": "Dropback splits use qb_dropback, excluding qb_scramble where the field is present; pass rates use their own non-null denominators.",
            "rush": "Rush splits use rush_attempt, with play_type=run as fallback for older rows; rush rates use their own non-null denominators.",
            "pregame": "Season-to-date aggregates include completed prior weeks only; the selected week's plays are excluded.",
            "defense": "Defensive metrics describe the opposing offense's EPA, success, yards and explosive plays allowed.",
            "weekly": "Weekly and pregame values are compact 23-element numeric vectors using vector_fields above. Side keys: o=offense, d=defense.",
            "points_per_drive": "Sum of positive posteam_score_post - posteam_score changes on plays assigned to fixed_drive, divided by drives with at least one drive_play_count play. The defensive side is points allowed per opposing drive. Extra-point inclusion follows nflverse fixed_drive assignment.",
            "shotgun": "PBP shotgun=1; non_shotgun is shotgun=0 and may include pistol. Unknown rows are excluded.",
            "no_huddle": "PBP no_huddle=1; huddle is no_huddle=0. Unknown rows are excluded.",
        },
        "seasons": seasons,
        "updated_utc": iso(utcnow()),
    }
    write_json(PATH, result, compact=True)
    current = seasons.get(str(SEASON), {})
    site_weeks = {}
    for week, teams in (current.get("pregame") or {}).items():
        filename = f"game_intelligence_{SEASON}_{week}.json"
        week_payload = {
            "schema_version": VERSION, "source": "nflverse play-by-play", "license": "CC-BY 4.0",
            "attribution": "Data: nflverse (https://github.com/nflverse/nflverse-data)",
            "season": SEASON, "week": int(week), "source_updated": current.get("source_updated"),
            "updated_utc": iso(utcnow()), "teams": teams,
        }
        write_json(SITE / "data" / filename, week_payload, compact=True)
        site_weeks[week] = filename
    write_json(SITE_INDEX_PATH, {
        "schema_version": VERSION, "season": SEASON, "weeks": site_weeks,
        "source_updated": current.get("source_updated"), "updated_utc": iso(utcnow()),
    }, compact=True)
    log.append("game intelligence: published historical archive and selected-week preview files")
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Refresh Stix Game Intelligence team efficiency data.")
    parser.add_argument("--backfill", action="store_true", help="re-download all seasons 2023 through current")
    args = parser.parse_args()
    messages = []
    refresh(messages, force_historical=args.backfill)
    print("\n".join(messages) or "game intelligence: already current")
