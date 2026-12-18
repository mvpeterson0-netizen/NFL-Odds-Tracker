#!/usr/bin/env python3
"""Isolated PropLine NFL/DraftKings feasibility probe. No Stix production imports."""
import csv
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

API_KEY = os.environ.get("PROPLINE_API_KEY")
if not API_KEY:
    raise SystemExit("Missing PROPLINE_API_KEY secret.")

BASE = "https://api.prop-line.com/v1/sports/football_nfl/odds"
# Player-prop keys in PropLine's published NFL market catalog.
MARKETS = [
    "player_pass_yds", "player_pass_tds", "player_pass_interceptions",
    "player_pass_completions", "player_pass_attempts", "player_longest_completion",
    "player_rush_yds", "player_rush_tds", "player_rush_attempts", "player_rush_longest",
    "player_reception_yds", "player_receptions", "player_reception_tds",
    "player_reception_longest", "player_pass_rush_yds", "player_rush_reception_yds",
    "player_anytime_td", "player_1st_td", "player_2plus_td", "player_3plus_td",
    "player_4plus_td", "player_sacks", "player_field_goals_made",
    "player_extra_points_made", "player_kicking_points", "player_fumbles_lost",
    "player_solo_tackles", "player_tackles_assists", "player_assists",
    "player_defensive_interceptions", "player_last_td",
]
OUT = Path("propline-feasibility-results")
OUT.mkdir(exist_ok=True)
CAPTURES = 3
INTERVAL_SECONDS = 120

def utc_now():
    return datetime.now(timezone.utc).isoformat()

def headers_dict(headers):
    return {k.lower(): v for k, v in headers.items()}

def first_present(obj, *keys):
    for key in keys:
        value = obj.get(key)
        if value is not None:
            return value
    return None

def summarize(payload, headers, capture_no):
    events = payload if isinstance(payload, list) else payload.get("events", payload.get("data", []))
    if isinstance(events, dict):
        events = [events]
    market_rows = Counter()
    outcome_count = 0
    player_ids = 0
    prices = 0
    points = 0
    outcome_ids = 0
    book_outcome_ids = 0
    market_timestamps = []
    outcome_timestamps = []
    players = set()
    groups = defaultdict(set)
    snapshot = {}

    for event in events:
        for book in event.get("bookmakers", []):
            if str(book.get("key", "")).lower() != "draftkings":
                continue
            for market in book.get("markets", []):
                key = market.get("key")
                market_rows[key] += 1
                if market.get("last_update"):
                    market_timestamps.append(market["last_update"])
                for outcome in market.get("outcomes", []):
                    outcome_count += 1
                    player = first_present(outcome, "description", "player_name")
                    pid = outcome.get("player_id")
                    if player:
                        players.add((str(pid) if pid else "", str(player)))
                    player_ids += pid is not None
                    prices += outcome.get("price") is not None
                    points += outcome.get("point") is not None
                    outcome_ids += outcome.get("outcome_id") is not None
                    book_outcome_ids += outcome.get("book_outcome_id") is not None
                    for t in ("last_change_at", "book_updated_at", "last_seen_at"):
                        if outcome.get(t):
                            outcome_timestamps.append(outcome[t])
                    side = str(outcome.get("name", "")).strip().lower()
                    line = outcome.get("point")
                    group_key = (str(event.get("id")), str(key), str(pid or player), str(line))
                    groups[group_key].add(side)
                    oid = outcome.get("outcome_id")
                    if oid is not None:
                        snapshot[str(oid)] = {
                            "price": outcome.get("price"),
                            "point": line,
                            "name": side,
                            "market": key,
                            "player_id": pid,
                            "player": player,
                        }

    paired = sum({"over", "under"}.issubset(sides) for sides in groups.values())
    yes_no = sum({"yes", "no"}.issubset(sides) for sides in groups.values())
    hh = headers_dict(headers)
    return {
        "capture": capture_no,
        "captured_at_utc": utc_now(),
        "events_in_response": len(events),
        "draftkings_market_rows": sum(market_rows.values()),
        "unique_market_keys_returned": len(market_rows),
        "market_keys_returned": dict(market_rows),
        "requested_market_keys": len(MARKETS),
        "requested_market_keys_present": sum(k in market_rows for k in MARKETS),
        "requested_market_keys_absent": [k for k in MARKETS if k not in market_rows],
        "outcomes": outcome_count,
        "unique_players": len(players),
        "outcomes_with_player_id": player_ids,
        "outcomes_with_price": prices,
        "outcomes_with_point": points,
        "outcomes_with_outcome_id": outcome_ids,
        "outcomes_with_book_outcome_id": book_outcome_ids,
        "two_way_over_under_groups": paired,
        "two_way_yes_no_groups": yes_no,
        "groups_missing_a_complementary_side": len(groups) - paired - yes_no,
        "market_last_update_oldest": min(market_timestamps) if market_timestamps else None,
        "market_last_update_newest": max(market_timestamps) if market_timestamps else None,
        "outcome_timestamp_oldest": min(outcome_timestamps) if outcome_timestamps else None,
        "outcome_timestamp_newest": max(outcome_timestamps) if outcome_timestamps else None,
        "quota": {
            "daily_limit": hh.get("x-daily-limit"),
            "daily_used": hh.get("x-daily-used"),
            "daily_remaining": hh.get("x-daily-remaining"),
            "daily_reset": hh.get("x-daily-reset"),
            "ratelimit_limit": hh.get("ratelimit-limit") or hh.get("x-ratelimit-limit"),
            "ratelimit_remaining": hh.get("ratelimit-remaining") or hh.get("x-ratelimit-remaining"),
            "missing_markets_header": hh.get("x-propline-missing-markets"),
            "retry_after": hh.get("retry-after"),
        },
        "_snapshot": snapshot,
    }

def request_board(capture_no):
    params = urllib.parse.urlencode({
        "markets": ",".join(MARKETS),
        "bookmakers": "draftkings",
        "includeBookIds": "true",
    })
    req = urllib.request.Request(
        BASE + "?" + params,
        headers={"X-API-Key": API_KEY, "Accept-Encoding": "gzip", "User-Agent": "Stix-PropLine-Feasibility/1.0"},
    )
    started = utc_now()
    try:
        with urllib.request.urlopen(req, timeout=120) as response:
            raw = response.read()
            if response.headers.get("Content-Encoding", "").lower() == "gzip":
                raw = gzip.decompress(raw)
            payload = json.loads(raw.decode("utf-8"))
            result = summarize(payload, response.headers, capture_no)
            result["http_status"] = response.status
            result["request_started_utc"] = started
            result["response_bytes"] = len(raw)
            result["response_headers"] = {
                k: v for k, v in headers_dict(response.headers).items()
                if k.startswith("x-daily-") or k.startswith("x-propline-") or k.startswith("ratelimit-")
            }
            (OUT / f"capture_{capture_no}.json").write_text(
                json.dumps({"summary": {k:v for k,v in result.items() if k != "_snapshot"},
                            "raw": payload}, indent=2), encoding="utf-8")
            return result
    except urllib.error.HTTPError as exc:
        h = headers_dict(exc.headers or {})
        detail = exc.read().decode("utf-8", "replace")
        result = {
            "capture": capture_no, "captured_at_utc": utc_now(),
            "request_started_utc": started, "http_status": exc.code,
            "error": detail[:3000],
            "quota": {k: h.get(k) for k in (
                "x-daily-limit", "x-daily-used", "x-daily-remaining", "x-daily-reset", "retry-after"
            )},
        }
        (OUT / f"capture_{capture_no}_error.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
        return result

def main():
    results = []
    for n in range(1, CAPTURES + 1):
        print(f"Capture {n}/{CAPTURES} starting at {utc_now()}", flush=True)
        result = request_board(n)
        results.append(result)
        print(json.dumps({k:v for k,v in result.items() if k != "_snapshot"}, indent=2), flush=True)
        if result.get("http_status") != 200:
            print("Stopping after non-200 response; no automatic retry to protect the free quota.", flush=True)
            break
        if n < CAPTURES:
            time.sleep(INTERVAL_SECONDS)

    successful = [r for r in results if r.get("http_status") == 200]
    if len(successful) >= 2:
        first = successful[0].get("_snapshot", {})
        last = successful[-1].get("_snapshot", {})
        ids_first, ids_last = set(first), set(last)
        stable_ids = ids_first & ids_last
        price_changes = sum(first[i]["price"] != last[i]["price"] for i in stable_ids)
        line_changes = sum(first[i]["point"] != last[i]["point"] for i in stable_ids)
        comparison = {
            "first_capture_outcome_ids": len(ids_first),
            "last_capture_outcome_ids": len(ids_last),
            "outcome_ids_in_both": len(stable_ids),
            "ids_only_first": len(ids_first - ids_last),
            "ids_only_last": len(ids_last - ids_first),
            "price_changes_for_shared_ids": price_changes,
            "point_changes_for_shared_ids": line_changes,
        }
        (OUT / "consistency_comparison.json").write_text(json.dumps(comparison, indent=2), encoding="utf-8")

    quota_rows = []
    for r in results:
        q = r.get("quota", {})
        quota_rows.append({
            "capture": r.get("capture"),
            "captured_at_utc": r.get("captured_at_utc"),
            "http_status": r.get("http_status"),
            "daily_limit": q.get("daily_limit"),
            "daily_used": q.get("daily_used"),
            "daily_remaining": q.get("daily_remaining"),
            "daily_reset": q.get("daily_reset"),
            "retry_after": q.get("retry_after"),
        })
    with (OUT / "quota_usage.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(quota_rows[0]) if quota_rows else [])
        if quota_rows:
            writer.writeheader()
            writer.writerows(quota_rows)

    if successful:
        used = [int(r["quota"]["daily_used"]) for r in successful if r.get("quota", {}).get("daily_used") is not None]
        if len(used) >= 2:
            print(f"Daily quota delta across successful captures: {used[-1] - used[0]} requests.", flush=True)
    print(f"Results directory: {OUT}", flush=True)

if __name__ == "__main__":
    main()
