"""Each book's own lines for the "My books" setting: site/data/books/<book>.json (display only, never graded).

{"p": {player: {market id: {"w": {week: last line before kickoff}, "h": [[captured, line], ...]}}}}. "h" is every line change this
week, for games that have not finished a day ago. Written at deploy on the uploaded copy only (see update.yml), like core.json:
nothing is committed. Other books start in week 8; DraftKings and FanDuel in week 1. A week a book had no line is left out."""
from __future__ import annotations

import sys
from collections import defaultdict
from datetime import timedelta
from pathlib import Path

from .build import MARKETS, choose_main
from .common import iso, parse_iso, read_csv, to_float, utcnow, write_json
from .nflverse import schedule
from .odds import CAPTURES_PATH, OTHER_DIR, TRACK_DIR

BOOKS = ("draftkings", "fanduel", "betmgm", "betrivers", "hardrockbet", "ballybet", "novig", "kalshi")
RECENT = timedelta(days=1)


def _at(changes, cap):
    """The line of a [(captured, line)] list in force at a time, or None."""
    now = None
    for t, v in changes:
        if t > cap:
            break
        now = v
    return now


def compute(files, games, now):
    mids = {m[1]: m[0] for m in MARKETS}
    ko = {g["game_id"]: g["kickoff_utc"] for g in games}
    caps = defaultdict(lambda: defaultdict(list))  # (book, game, player, market) -> captured -> rows
    for f in files:
        for r in read_csv(f):
            if r.get("book") in BOOKS and r.get("gsis_id") and r.get("market") in mids and to_float(r.get("line")) is not None \
                    and r["captured_utc"] < ko.get(r["game_id"], ""):
                caps[(r["book"], r["game_id"], r["gsis_id"], mids[r["market"]])][r["captured_utc"]].append(r)
    changes, out = {}, {b: {} for b in BOOKS}
    for k in sorted(caps, key=lambda k: BOOKS.index(k[0])):  # DraftKings first: Novig's ladder follows its line, as in build.py
        book, gid, pid, mid = k
        seq = []
        for cap in sorted(caps[k]):
            rows = caps[k][cap]
            ref = _at(changes.get(("draftkings", gid, pid, mid), []), cap) if book == "novig" else None
            same = [r for r in rows if to_float(r["line"]) == ref]
            line = to_float(choose_main(same or rows)[0]["line"])
            if not seq or seq[-1][1] != line:
                seq.append((cap, line))
        changes[k] = seq
        e = out[book].setdefault(pid, {}).setdefault(mid, {"w": {}})
        e["w"][str(int(gid.split("_")[1]))] = seq[-1][1]
        if parse_iso(ko[gid]) + RECENT > now:
            e["h"] = [list(x) for x in seq]
    return out


def main(folder):
    out = Path(folder)
    out.mkdir(parents=True, exist_ok=True)
    now = utcnow()
    files = [CAPTURES_PATH, *sorted(TRACK_DIR.glob("*.csv")), *sorted(OTHER_DIR.glob("*.csv"))]
    for book, players in compute(files, schedule(), now).items():
        write_json(out / f"{book}.json", {"updated_utc": iso(now), "p": players}, compact=True)
        print(f"{book}: {len(players)} players, {(out / f'{book}.json').stat().st_size} bytes")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "site/data/books")
