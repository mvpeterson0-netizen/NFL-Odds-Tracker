"""Record-only history of the facts that may explain why a prop line moved (line rationale study, 2026-12-24).

Nothing here is read by the app or any rule. It only appends to data/context_log/YYYY-MM.csv, one row each time something
is first seen or changes, with seen_utc = when Stix saw it (resolution = the gap between scheduled runs, about 30 minutes).
Sources are ones the app already uses; no new endpoint:
  * espn_status  - ESPN player status notes, ALL positions (the app keeps QB/RB/WR/TE only); "removed" when a note goes
  * espn_news    - ESPN headlines tagged with a player or team
  * forecast     - the stored Open-Meteo forecast / pre-kickoff values for games not yet started
  * game_line    - nflverse spread, total and moneylines for games not yet started (not a sportsbook timestamp)
  * roster       - nflverse weekly roster status, all positions
Rows written the first time a kind is recorded have baseline=1: they existed before recording began, so seen_utc is not
when they became public. Any failure is logged and never stops a run.
"""
from __future__ import annotations

import hashlib
import json

from . import espn, nflverse
from .common import DATA, NFLVERSE, SEASON, append_csv, http_get, iso, read_csv, read_csv_bytes, read_json, utcnow, write_json

DIR = DATA / "context_log"
STATE_PATH = DIR / "state.json"
FIELDS = ["seen_utc", "kind", "key", "team", "player_id", "name", "source_time", "baseline", "data"]
WX_COLS = ["fc_temp_f", "fc_wind_mph", "fc_gust_mph", "fc_precip_in", "fc_precip_prob", "fc_snow_in",
           "pre_temp_f", "pre_wind_mph", "pre_gust_mph", "pre_precip_in", "pre_snow_in"]
LINE_COLS = ["spread_line", "total_line", "away_moneyline", "home_moneyline", "away_spread_odds", "home_spread_odds",
             "over_odds", "under_odds"]


def _sig(obj) -> str:
    return hashlib.sha1(json.dumps(obj, sort_keys=True).encode()).hexdigest()[:12]


class _Log:
    def __init__(self, state, now):
        self.state, self.now, self.rows = state, now, []

    def add(self, kind, key, data, *, team="", player_id="", name="", source_time="", baseline=False):
        """Append a row only if this key is new or its data changed."""
        seen = self.state.setdefault(kind, {})
        sig = _sig(data)
        if seen.get(key) == sig:
            return
        seen[key] = sig
        self.rows.append({"seen_utc": self.now, "kind": kind, "key": key, "team": team, "player_id": player_id,
                          "name": name, "source_time": source_time, "baseline": 1 if baseline else 0,
                          "data": json.dumps(data, separators=(",", ":"), ensure_ascii=False)})


def _espn_status(log, doc):
    first = "espn_status" not in log.state
    present = set()
    for team in doc.get("injuries") or []:
        for it in team.get("injuries") or []:
            ath = it.get("athlete") or {}
            aid = espn._athlete_id(ath)
            if not aid:
                continue
            present.add(aid)
            log.add("espn_status", aid,
                    {"status": it.get("status") or "", "pos": (ath.get("position") or {}).get("abbreviation") or "",
                     "note": (it.get("shortComment") or "").strip()},
                    team=team.get("displayName") or "", player_id=aid, name=ath.get("displayName") or "",
                    source_time=it.get("date") or "", baseline=first)
    if present:  # an empty reply is a fault, not a league with no injuries
        gone = {"removed": True}
        for aid, sig in list(log.state.get("espn_status", {}).items()):
            if aid not in present and sig != _sig(gone):
                log.add("espn_status", aid, gone, player_id=aid)


def _espn_news(log, doc):
    first = "espn_news" not in log.state
    for a in doc.get("articles") or []:
        url = ((a.get("links") or {}).get("web") or {}).get("href") or ""
        cats = a.get("categories") or []
        athletes = sorted({str(c["athleteId"]) for c in cats if c.get("type") == "athlete" and c.get("athleteId")})
        teams = sorted({str(c["teamId"]) for c in cats if c.get("type") == "team" and c.get("teamId")})
        head = (a.get("headline") or "").strip()
        if not url or not head or not (athletes or teams):
            continue
        log.add("espn_news", url, {"headline": head, "athletes": athletes, "teams": teams},
                source_time=a.get("published") or "", baseline=first)


def _forecast(log, upcoming):
    first = "forecast" not in log.state
    for r in read_csv(DATA / "weather.csv"):
        gid = r.get("game_id")
        vals = {c: r[c] for c in WX_COLS if r.get(c)}
        if gid in upcoming and vals:
            log.add("forecast", gid, vals, source_time=r.get("pre_fetched_utc") or r.get("fc_fetched_utc") or "",
                    baseline=first)


def _download(name):
    """A private copy of an nflverse file. nflverse.download() is not used: it also rewrites data/sources.json, which the app shows."""
    tag, fname, gz = nflverse.DATASETS[name]
    body, _, status = http_get(f"{NFLVERSE}/{tag}/{fname}", timeout=120)
    if status != 200:
        raise RuntimeError(f"HTTP {status}")
    return read_csv_bytes(body, gz=gz)


def _nflverse(log, name, kind, record):
    """Run record(rows, first) only when nflverse has published a newer file than the one last recorded."""
    stamp = nflverse.remote_timestamp(name)
    stamps = log.state.setdefault("_stamps", {})
    if not stamp or stamps.get(name) == stamp:
        return
    record(_download(name), kind not in log.state, stamp)
    stamps[name] = stamp


def _game_lines(log, upcoming):
    def record(rows, first, stamp):
        for r in rows:
            vals = {c: r[c] for c in LINE_COLS if r.get(c)}
            if r.get("game_id") in upcoming and vals:
                log.add("game_line", r["game_id"], vals, source_time=stamp, baseline=first)
    _nflverse(log, "schedule", "game_line", record)


def _rosters(log):
    def record(rows, first, stamp):
        latest = {}
        for r in rows:
            gid, wk = r.get("gsis_id"), r.get("week") or ""
            if gid and r.get("season") == str(SEASON) and wk.isdigit() and int(wk) >= latest.get(gid, (0, None))[0]:
                latest[gid] = (int(wk), r)
        for gid, (_, r) in latest.items():
            log.add("roster", gid, {"status": r.get("status") or "", "detail": r.get("status_description_abbr") or "",
                                    "team": r.get("team") or "", "pos": r.get("position") or ""},
                    team=r.get("team") or "", player_id=gid, name=r.get("full_name") or "", source_time=stamp,
                    baseline=first)
    _nflverse(log, "rosters", "roster", record)


def record(games: list, run_log: list, raw: dict | None = None) -> int:
    """Append whatever is new. Returns the number of rows written."""
    now = utcnow()
    raw = espn.RAW if raw is None else raw
    upcoming = {g["game_id"] for g in games if g.get("kickoff_utc", "") > iso(now)}
    log = _Log(read_json(STATE_PATH, None) or {}, iso(now))
    parts = [("status", lambda: raw.get("injuries") and _espn_status(log, raw["injuries"])),
             ("news", lambda: raw.get("news") and _espn_news(log, raw["news"])),
             ("forecast", lambda: _forecast(log, upcoming)),
             ("game lines", lambda: _game_lines(log, upcoming)),
             ("rosters", lambda: _rosters(log))]
    for label, part in parts:  # one source failing leaves the others recorded
        try:
            part()
        except Exception as ex:
            run_log.append(f"context log: {label} skipped ({type(ex).__name__}: {str(ex)[:60]})")
    if log.rows:
        append_csv(DIR / f"{now:%Y-%m}.csv", log.rows, FIELDS)
        run_log.append(f"context log: {len(log.rows)} rows added")
    DIR.mkdir(parents=True, exist_ok=True)
    write_json(STATE_PATH, log.state, compact=True)
    return len(log.rows)
