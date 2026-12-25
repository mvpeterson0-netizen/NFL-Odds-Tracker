"""Touchdown data for the app (site/data/td.json): each player's touchdowns and red-zone chances by week (nflverse
play-by-play, CC-BY 4.0) and each book's last anytime-touchdown price before kickoff (data/td_odds).

Touchdowns are every touchdown credited to the player: rushing, receiving, returns and recoveries (a passing touchdown counts
for the receiver, as the books grade it). Red-zone chances = carries + targets from the opponent's 20 or closer; kneel-downs
and 2-point tries are left out. A game nflverse has not published yet is not in `games`, so the app shows a dash, never a 0.
Derived data: it can be rebuilt at any time. The scheduled run keeps the results (data/td_results.json); the app's
file is put together at deploy."""
from __future__ import annotations

import csv
import gzip
import io
import sys
from collections import defaultdict
from pathlib import Path

from .common import DATA, NFLVERSE, SEASON, SITE, http_get, iso, read_csv, read_csv_bytes, read_json, to_float, utcnow, write_json
from .odds_td import DIR, MARKET

PATH = SITE / "data" / "td.json"
RESULTS = DATA / "td_results.json"
VERSION = 1


def compute(rows):
    """play-by-play dicts -> ([game ids], {player: {week: [touchdowns, red-zone chances]}}); weeks with neither are left out."""
    games, out = set(), defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for r in rows:
        if r.get("season_type") != "REG" or to_float(r.get("result")) is None:
            continue
        games.add(r["game_id"])
        if to_float(r.get("two_point_attempt")) == 1:
            continue
        wk = str(int(r["game_id"].split("_")[1]))
        if to_float(r.get("touchdown")) == 1 and r.get("td_player_id"):
            out[r["td_player_id"]][wk][0] += 1
        yl = to_float(r.get("yardline_100"))
        if yl is None or yl > 20:
            continue
        if to_float(r.get("rush_attempt")) == 1 and r.get("rusher_player_id") and to_float(r.get("qb_kneel")) != 1:
            out[r["rusher_player_id"]][wk][1] += 1
        elif to_float(r.get("pass_attempt")) == 1 and to_float(r.get("sack")) != 1 and r.get("receiver_player_id"):
            out[r["receiver_player_id"]][wk][1] += 1
    return sorted(games), {p: dict(w) for p, w in out.items()}


def prices(paths):
    """{player: {week: {book: price}}}: each book's last price before kickoff; a price that was taken down is left out."""
    last = {}
    for path in paths:
        for r in read_csv(path):
            if not r.get("gsis_id") or r.get("captured_utc", "") >= r.get("kickoff_utc", ""):
                continue
            k = (r["gsis_id"], str(int(r["game_id"].split("_")[1])), r["book"])
            if k not in last or r["captured_utc"] >= last[k]["captured_utc"]:
                last[k] = r
    out = defaultdict(lambda: defaultdict(dict))
    for (pid, wk, book), r in last.items():
        p = to_float(r.get("over_price"))
        if p is not None:
            out[pid][wk][book] = int(p)
    return out


def allowed(rows):
    """nflverse weekly player stats -> {defense: {position: [rushing + receiving touchdowns allowed, games]}}."""
    tds, games = defaultdict(lambda: defaultdict(int)), defaultdict(set)
    for r in rows:
        if r.get("season_type") != "REG" or not r.get("opponent_team"):
            continue
        games[r["opponent_team"]].add(r["week"])
        pos = "RB" if r.get("position") == "FB" else r.get("position")
        if pos in ("QB", "RB", "WR", "TE"):
            tds[r["opponent_team"]][pos] += int(to_float(r.get("rushing_tds")) or 0) + int(to_float(r.get("receiving_tds")) or 0)
    return {t: {p: [tds[t][p], len(g)] for p in ("QB", "RB", "WR", "TE")} for t, g in sorted(games.items())}


def links(rows, now):
    """{player: {"dk"/"fd": bet-slip link}} for touchdown prices of games that have not kicked off."""
    out = defaultdict(dict)
    for r in rows:
        if r.get("market") == MARKET and r.get("side") == "yes" and r.get("gsis_id") and r.get("outcome_link") and r.get("kickoff_utc", "") > iso(now):
            out[r["gsis_id"]][{"draftkings": "dk", "fanduel": "fd"}[r["book"]]] = r["outcome_link"]
    return out


def refresh(log) -> bool:
    """During the scheduled run: re-read the results when nflverse has a newer play-by-play file. Returns True if they changed."""
    from .pace import TAG, _remote_ts
    old, ts = read_json(RESULTS, {}) or {}, _remote_ts()
    if not ts or (old.get("source_updated") == ts and old.get("v") == VERSION):
        return False
    body, _, status = http_get(f"{NFLVERSE}/{TAG}/play_by_play_{SEASON}.csv.gz", timeout=240)
    if status != 200:
        log.append(f"touchdowns: play-by-play download failed (HTTP {status}); kept previous")
        return False
    # Its own request: nflverse.download() would mark the stats file as already seen and the app would miss the update.
    stats, _, status = http_get(f"{NFLVERSE}/stats_player/stats_player_week_{SEASON}.csv", timeout=90)
    if status != 200:
        log.append(f"touchdowns: player stats download failed (HTTP {status}); kept previous")
        return False
    games, players = compute(csv.DictReader(io.StringIO(gzip.decompress(body).decode("utf-8"))))
    write_json(RESULTS, {"v": VERSION, "source_updated": ts, "games": games, "players": players,
                         "allowed": allowed(read_csv_bytes(stats))}, compact=True)
    log.append(f"touchdowns: {len(games)} games from nflverse play-by-play ({ts})")
    return True


def main(path=PATH):
    """At deploy (see update.yml): results, prices and links in one file, on the uploaded copy only; never committed."""
    res, odds, now = read_json(RESULTS, {}) or {}, prices(sorted(DIR.glob("week_*.csv"))), utcnow()
    link = links(read_csv(DATA / "prop_links.csv"), now)
    who, players = res.get("players", {}), {}
    for p in sorted(set(odds) | set(who)):
        players[p] = {k: v for k, v in (("w", who.get(p)), ("o", odds.get(p)), ("l", link.get(p))) if v}
    write_json(path, {"v": VERSION, "updated_utc": iso(now), "games": res.get("games", []), "allowed": res.get("allowed", {}), "players": players}, compact=True)
    print(f"touchdowns: {len(players)} players, {len(res.get('games', []))} games")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else PATH)
