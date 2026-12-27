"""Results of the lines the yardage pop-up calls high or low (Michael 2026-12-27: track the betting results of lines that look
high above a certain amount, seen only by him as admin until he has reviewed them). Every gap of 5 yards or more is kept, so
any cutoff can be studied later.

Stored in the admin-only table signal_research (row 'line_flags', supabase/014_signal_research.sql), never in this public
repo or on the site. Without SUPABASE_SERVICE_KEY (local runs) a git-ignored file is used instead.

One row per player, market and game. The first_* values are the line when the gap first reached 5 yards, the last_* values the
newest line before kickoff; neither changes once the game has started. act and the results are filled when the game is final.
Results are Over, Under, Push or Void (he did not play). A record, not a tested bet.
"""
from __future__ import annotations

from datetime import datetime, timezone

from . import supa
from .common import DATA, read_json, write_json

LOCAL_PATH = DATA / "line_flags.json"
ROW_ID = "line_flags"
MIN_GAP = 5
SIDE = ("utc", "line", "over", "under", "book", "gap", "flag")
KEY = ("week", "gid", "pid", "market")


def _load(path, log):
    """-> (rows, mode).  mode 'remote', 'local', or 'blocked' (the read failed: never overwrite on a failed read)."""
    if path is None:
        status, body = supa.read_signal_research(ROW_ID)
        if status == "error":
            log.append("line flags: the admin table could not be read; nothing saved this run")
            return [], "blocked"
        if status != "nokey":
            return (body or {}).get("rows") or [], "remote"
    return (read_json(path or LOCAL_PATH, {}) or {}).get("rows") or [], "local"


def _save(rows, mode, path, stamp, log):
    if mode == "local":
        write_json(path or LOCAL_PATH, {"rows": rows})
    else:
        supa.sync_signal_research([{"id": ROW_ID, "kind": "ledger", "body": {"rows": rows}, "updated_utc": stamp}], log)


def _market(out, pid, wk, mid):
    r = next((x for x in out["rows"].get(pid, []) if x["wk"] == int(wk)), None)
    return r, ((r or {}).get("m") or {}).get(mid) or {}


def _side(stamp, entry, m):
    """What the line is now: prices come from the newest snapshot, only when it is the same line."""
    snap = (m.get("snaps") or [{}])[-1]
    same = snap if snap.get("line") == entry["l1"] else m if m.get("line") == entry["l1"] else {}
    return dict(zip(SIDE, (stamp, entry["l1"], same.get("op"), same.get("up"), entry.get("book"), entry["gap"], entry.get("flag"))))


def result(act, line):
    return "Over" if act > line else "Under" if act < line else "Push"


def update(out, why, log, now=None, path=None):
    now = now or datetime.now(timezone.utc)
    stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    rows, mode = _load(path, log)
    if mode == "blocked":
        return []
    by = {tuple(r[k] for k in KEY): r for r in rows}
    names = {p["id"]: p["name"] for p in out["players"]}
    wk = out.get("current_week")
    changed = False
    for pid, markets in (why or {}).items():
        r, _ = _market(out, pid, wk, "")
        g = out["games"].get((r or {}).get("gid")) or {}
        if not g.get("ko") or g["ko"] <= stamp:           # nothing is added or changed once the game has started
            continue
        for mid, entry in markets.items():
            key = (wk, r["gid"], pid, mid)
            row = by.get(key)
            if row is None:
                if abs(entry["gap"]) < MIN_GAP:
                    continue
                row = by[key] = dict(zip(KEY, key))
                rows.append(row)
                changed = True
            side = _side(stamp, entry, _market(out, pid, wk, mid)[1])
            if "first_utc" not in row:
                row.update({f"first_{k}": v for k, v in side.items()})
            # the time alone is not a change: keep the row still while the line, price and gap are
            if any(f"last_{k}" not in row or row[f"last_{k}"] != side[k] for k in SIDE[1:]):
                row.update({f"last_{k}": v for k, v in side.items()})
                changed = True
            row.update(player=names.get(pid, pid), kickoff_utc=g["ko"], base_week=entry["a"], base_line=entry["l0"],
                       fill_in=bool(entry.get("fill")), new_role=bool(entry.get("new_role")))
    graded = 0
    for row in rows:
        if row.get("last_result") or not (out["games"].get(row["gid"]) or {}).get("final"):
            continue
        r, m = _market(out, row["pid"], row["week"], row["market"])
        if m.get("act") is not None:
            row["act"] = m["act"]
            row["first_result"], row["last_result"] = result(m["act"], row["first_line"]), result(m["act"], row["last_line"])
        elif r and r.get("played") is False:
            row["first_result"] = row["last_result"] = "Void"
        else:
            continue                                      # stats not in yet
        graded += 1
    if changed or graded:
        _save(rows, mode, path, stamp, log)
    log.append(f"line flags: {len(rows)} tracked, {graded} graded this run ({mode})")   # counts only: run logs are public
    return rows
