"""Entry point for each scheduled run.

1. Refresh the season schedule (cheap; only re-downloads when nflverse updates it).
2. Pull any pre-game props that are due, and log missed games.
3. Rebuild the site data when anything it depends on changed.
4. Append one line to the run log (data/runs/YYYY-MM.csv), success or failure.
"""
from __future__ import annotations

import hashlib
import os
import sys
import traceback

from . import kalshi, cfb, context_log, espn, espn_box, game_intelligence, history, history_2025, injury_intel, matchup, nflverse, ngs, notify, odds, pace, rec_detail, script, spread_lock, supa, td, trim, weather
from .common import DATA, SITE, append_csv, iso, read_json, utcnow

BUILD_VERSION = "3"  # separate expanding-history challenger; original frozen models unchanged
RUN_FIELDS = ["run_utc", "finished_utc", "trigger", "status", "built", "summary", "error"]


def _file_hash(p):
    return hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else ""


def main() -> int:
    start = utcnow()
    log: list[str] = []
    status, err, built = "ok", "", False
    out_path = SITE / "data" / "data.json"
    intel_path = SITE / "data" / "game_intelligence_index.json"
    ngs_path = SITE / "data" / "ngs_current.json"
    before = _file_hash(out_path)
    before_intel = _file_hash(intel_path)
    before_ngs = _file_hash(ngs_path)
    before_matchup = _file_hash(matchup.PATH)
    try:
        sched_changed = nflverse.refresh_schedule()
        if sched_changed:
            log.append("schedule: updated")
        games = nflverse.schedule()
        try:  # keep each upcoming game's latest spread; it freezes at kickoff (never fails the run)
            spread_lock.update(games)
        except Exception as ex:
            log.append(f"spread lock: skipped ({type(ex).__name__}: {str(ex)[:80]})")
        supa.sync_games(games, log, announce=sched_changed)  # kickoff times for the accounts database's pick lock

        name_index = read_json(DATA / "name_index.json", {}) or {}

        def idx_for(g):
            merged = dict(name_index.get(g["away_team"], {}))
            merged.update(name_index.get(g["home_team"], {}))
            return merged

        from .credit_policy import live_keys
        keys = live_keys()  # Free keys first; paid key last (Michael, 2026-10-30).
        odds_changed = odds.run(keys, games, idx_for, log)

        try:  # one-time back-fill of weeks 1-6 pre-game lines (historical endpoint); never fails the run
            history_changed = history.run(os.environ.get("ODDS_API_KEY_20K", "").strip(), games, idx_for, log)
        except Exception as ex:
            history_changed = False
            log.append(f"history: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # college football (Power 4): stored in Supabase, never in this repo; never fails the run
            cfb.run(keys, log)
        except Exception as ex:
            log.append(f"cfb: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # current Kalshi prices every run (free); never fails the run
            kalshi_changed = odds.other_books_due(start) and kalshi.refresh(games, idx_for, log)
        except Exception as ex:
            kalshi_changed = False
            log.append(f"kalshi: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # once a day: trim older line history (pipeline/trim.py); never fails the run
            trim_changed = trim.run(games, log)
        except Exception as ex:
            trim_changed = False
            log.append(f"trim: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        weather_changed = weather.refresh(games, log)

        try:  # optional source: a problem here must never stop the run
            espn_changed = espn.refresh(log)
        except Exception as ex:
            espn_changed = False
            log.append(f"espn: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # record-only history for the line rationale study; nothing reads it, and it never fails the run
            context_log.record(games, log)
        except Exception as ex:
            log.append(f"context log: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: box scores for finished games until nflverse publishes them
            box_changed = espn_box.refresh(games, log)
        except Exception as ex:
            box_changed = False
            log.append(f"espn box: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: game script from nflverse play-by-play
            script_changed = script.refresh(log)
        except Exception as ex:
            script_changed = False
            log.append(f"game script: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: historical team efficiency from nflverse play-by-play (2023 onward)
            game_intel_changed = game_intelligence.refresh(log)
        except Exception as ex:
            game_intel_changed = False
            log.append(f"game intelligence: skipped ({type(ex).__name__}: {str(ex)[:100]})")

        try:  # optional source: weekly NFL Next Gen Stats aggregates (2023 onward)
            ngs_changed = ngs.refresh(log)
        except Exception as ex:
            ngs_changed = False
            log.append(f"NGS: skipped ({type(ex).__name__}: {str(ex)[:100]})")

        try:  # optional source: receiving detail (first-half yards, longest catch, catch history) from nflverse play-by-play
            rec_changed = rec_detail.refresh(log)
        except Exception as ex:
            rec_changed = False
            log.append(f"rec detail: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: pace of each player's latest finished game for the tap-to-animate view (site/data/pace.json)
            pace.refresh(log)
        except Exception as ex:
            log.append(f"pace: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: field zones, run holes and QB situations for the matchup view (site/data/matchup.json)
            matchup.refresh(log)
        except Exception as ex:
            log.append(f"matchup: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        try:  # optional source: touchdowns and red-zone chances for the TD tab (data/td_results.json)
            td.refresh(log)
        except Exception as ex:
            log.append(f"touchdowns: skipped ({type(ex).__name__}: {str(ex)[:80]})")

        changed = nflverse.changed_datasets()
        if changed:
            log.append("nflverse updated: " + ", ".join(changed))
        # One-time 2023-current injury archive plus immutable deltas when the official source release changes.
        # Reuses the existing nflverse injury timestamp check; this archive is research-only and does not alter app models.
        if "injuries" in changed or not (injury_intel.ROOT / "index.json").exists():
            try:
                injury_intel.refresh(log)
            except Exception as ex:
                log.append(f"injury archive: skipped ({type(ex).__name__}: {str(ex)[:100]})")
        state = read_json(DATA / "build_state.json", {}) or {}
        challenger_version = (read_json(DATA / 'challenger' / 'active.json', {}) or {}).get('version')
        need = (sched_changed or odds_changed or trim_changed or kalshi_changed or history_changed or weather_changed or espn_changed or box_changed or script_changed or game_intel_changed or ngs_changed or rec_changed or changed or not out_path.exists()
                or state.get('challenger_version') != challenger_version
                or state.get("version") != BUILD_VERSION or os.environ.get("FORCE_BUILD") == "1")
        if need:
            from .build import build
            from .common import write_json
            build(log)
            built = True
            write_json(DATA / "build_state.json", {"version": BUILD_VERSION, "built_utc": iso(utcnow()), 'challenger_version': challenger_version})

        try:  # optional: phone alert when a game's lines first cover most players (never fails the run)
            notify.run(log)
        except Exception as ex:
            log.append(f"notify: skipped ({type(ex).__name__}: {str(ex)[:80]})")
        try:  # optional: phone alert when an arbitrage shows up across books (never fails the run)
            notify.arb_run(log)
        except Exception as ex:
            log.append(f"arb: skipped ({type(ex).__name__}: {str(ex)[:80]})")
        try:  # optional: Michael's "2-hour lines are live" alert, sent by the workflow after deploy (never fails the run)
            notify.two_hour_run(log)
        except Exception as ex:
            log.append(f"two-hour alert: skipped ({type(ex).__name__}: {str(ex)[:80]})")
        # WX1 wind alert (notify.wind_run) turned off 2026-11-28 at Michael's request; the severe-weather alert below is unchanged.
        try:  # optional: severe-weather candidate alert (forecast, then pre-kickoff reading), sent by the workflow after deploy (never fails the run)
            notify.severe_run(log)
        except Exception as ex:
            log.append(f"severe alert: skipped ({type(ex).__name__}: {str(ex)[:80]})")
        # 2025 research download stopped at Michael's request; preserve the saved archive.
    except Exception as e:  # logged, then the run fails so the next schedule retries
        status = "error"
        err = f"{type(e).__name__}: {e}"[:500]
        (DATA / "build_state.json").unlink(missing_ok=True)  # force a full rebuild next run
        traceback.print_exc()
    finally:
        finished = utcnow()
        append_csv(DATA / "runs" / f"{start:%Y-%m}.csv", [{
            "run_utc": iso(start), "finished_utc": iso(finished),
            "trigger": os.environ.get("GITHUB_EVENT_NAME", "local"), "status": status,
            "built": "yes" if built else "no", "summary": " | ".join(log)[:1500], "error": err,
        }], RUN_FIELDS)
        site_changed = _file_hash(out_path) != before or _file_hash(intel_path) != before_intel or _file_hash(ngs_path) != before_ngs or _file_hash(matchup.PATH) != before_matchup
        gh_out = os.environ.get("GITHUB_OUTPUT")
        if gh_out:
            with open(gh_out, "a") as f:
                f.write(f"site_changed={'true' if site_changed else 'false'}\n")
        print("\n".join(log) or "nothing to do")
        print(f"status={status} built={built} site_changed={site_changed}")
    return 0 if status == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
