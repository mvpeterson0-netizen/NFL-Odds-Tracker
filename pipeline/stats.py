"""Small public summary for the owner's Home Screen widget: daily app use (counts only) and Odds API credits.

Usage: python -m pipeline.stats site/data/stats.json
The file is public, so it holds totals only: no names, emails, ids or anything per person.
Admin accounts and the excluded test device are left out, as on the admin page.
"""
from __future__ import annotations

import calendar
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from .common import DATA, iso, parse_iso, read_csv
from .supa import SUPABASE_URL, _headers

CT = ZoneInfo("America/Chicago")
EXCLUDED_DEVICE = "00000000-0000-4000-8000-00000000c1a0"  # admin_excluded_device() in supabase/006_admin.sql
DAYS = 7
PAGE = 1000


def day_list(now):
    today = now.astimezone(CT).date()
    return [today - timedelta(days=i) for i in range(DAYS - 1, -1, -1)]


def fetch(key, query):
    rows, offset = [], 0
    while True:
        req = urllib.request.Request(f"{SUPABASE_URL}/rest/v1/{query}&limit={PAGE}&offset={offset}", headers=_headers(key))
        with urllib.request.urlopen(req, timeout=30) as resp:
            page = json.loads(resp.read())
        rows += page
        if not page:
            return rows
        offset += len(page)


def usage_by_day(events, admins, days):
    """Per Central-time day: distinct devices, distinct signed-in users, hours of screen time."""
    got = {d: (set(), set(), [0]) for d in days}
    for e in events:
        at = parse_iso(e.get("at") or "")
        day = got.get(at.astimezone(CT).date()) if at else None
        if day is None or e.get("device_id") == EXCLUDED_DEVICE or e.get("user_id") in admins:
            continue
        day[0].add(e.get("device_id"))
        if e.get("user_id"):
            day[1].add(e["user_id"])
        if e.get("kind") == "view":
            day[2][0] += e.get("secs") or 0
    return [{"day": d.isoformat(), "visitors": len(v), "signed_in": len(u), "hours": round(s[0] / 3600, 1)}
            for d, (v, u, s) in got.items()]


def usage(now, days):
    key = os.environ.get("SUPABASE_SERVICE_KEY", "").strip()
    if not key:
        return None
    try:
        since = datetime.combine(days[0], datetime.min.time(), CT).astimezone(timezone.utc)
        admins = {r["user_id"] for r in fetch(key, "admins?select=user_id&order=user_id")}
        events = fetch(key, f"events?select=at,device_id,user_id,kind,secs&at=gte.{iso(since)}&order=id")
        return usage_by_day(events, admins, days)
    except Exception as ex:  # shows as "no data" in the widget; never guess a number
        print(f"stats: usage unavailable ({type(ex).__name__}: {str(ex)[:120]})")
        return None


def balances(runs):
    """[(time, {key number: credits left})] from the run log's "credits left" lines, oldest first."""
    out = []
    for r in runs:
        m = re.search(r"credits left ((?:key #\d+=\d+(?:, )?)+)", r.get("summary", ""))
        at = parse_iso(r.get("run_utc", ""))
        if m and at:
            out.append((at, {int(k): int(v) for k, v in re.findall(r"#(\d+)=(\d+)", m.group(1))}))
    return sorted(out, key=lambda x: x[0])


def credits(now, days, runs, pulls):
    """Used per day = drops in any key's balance (a reset or top-up is ignored).
    Month-end estimate = credits left minus the last 7 full days' average NFL live-pull cost for each day left
    (history purchases are one-offs, so they are not projected)."""
    bal = balances(runs)
    if not bal:
        return None
    used = {d: 0 for d in days}
    for (_, a), (at, b) in zip(bal, bal[1:]):
        d = at.astimezone(CT).date()
        if d in used:
            used[d] += sum(max(0, a[k] - b[k]) for k in a if k in b)
    today = now.astimezone(CT).date()
    full = {today - timedelta(days=i) for i in range(1, DAYS + 1)}
    spent = 0.0
    for r in pulls:
        at = parse_iso(r.get("attempted_utc", ""))
        try:
            cost = float(r.get("credits_last") or 0)
        except ValueError:
            continue
        if at and at.astimezone(CT).date() in full:
            spent += cost
    pace = spent / DAYS
    left = sum(bal[-1][1].values())
    days_left = calendar.monthrange(today.year, today.month)[1] - today.day
    return {"remaining": left, "as_of_utc": iso(bal[-1][0]),
            "used_by_day": [{"day": d.isoformat(), "used": used[d]} for d in days],
            "daily_pace": round(pace), "days_left": days_left,
            "month_end_estimate": max(0, round(left - pace * days_left))}


def build(now=None):
    now = now or datetime.now(timezone.utc)
    days = day_list(now)
    months = sorted({f"{d:%Y-%m}" for d in days} | {f"{now:%Y-%m}"})
    runs = [r for m in months for r in read_csv(DATA / "runs" / f"{m}.csv")]
    return {"generated_utc": iso(now), "usage": usage(now, days),
            "credits": credits(now, days, runs, read_csv(DATA / "pull_log.csv"))}


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(build(), separators=(",", ":")))
