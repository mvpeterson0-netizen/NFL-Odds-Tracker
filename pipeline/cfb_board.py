"""Pre-built CFB board rows: one row per game + market + player, saved to Supabase table cfb_board (supabase/019_cfb_board.sql).

The CFB pages download every captured line (every pull, every book) and boil them down on the phone (site/cfb.js
buildRows). This does the same boiling down here, after the lines are stored, so the app can later download only the
result. Step 1a: nothing in the app reads cfb_board yet; it is filled so it can be compared with what the app shows.

Rules copied from site/cfb.js buildRows (keep the two in step):
  * group lines by game, market and normalized player name (norm below = cfb.js norm);
  * kind = "pregame" if the group has any pregame line, else "first"; only lines of that kind are used;
  * per book, the latest capture (captured_utc as stored; on a tie the earlier row by id wins, as in the app);
  * books ordered DraftKings, FanDuel, then by book key A–Z; the first one is the main line.
Grading (actual stat, over/under) is NOT done here: the app keeps doing it from cfb_results, which is small.

Which games are rebuilt: each run, games with a successful pull newer than their last rebuild (cfb_pulls.id watermark).
Twice an hour, and whenever cfb_board_state is empty, every game is checked, which also catches a rebuild that failed.
Standard library only. Any failure is logged and the run goes on.
"""
from __future__ import annotations

import re
import unicodedata

from .common import iso

BOOK_RANK = ("draftkings", "fanduel")
LINE_COLS = "id,game_id,pull_type,captured_utc,book,market,player_name,line,over_price,under_price"
GAMES_PER_REQUEST = 10
MAX_GAMES_PER_RUN = 150     # a first build of the whole season is spread over a few runs
RECONCILE_EVERY_MIN = 30    # full check of every game at most this often (by the run's minute)

_MARKS = re.compile("[̀-ͯ]")
_SUFFIX = re.compile(r"\b(jr|sr|ii|iii|iv|v)\b")


def norm(s) -> str:
    """Same as site/cfb.js norm(): accents off, lower case, . ' ’ dropped, other non-letters to spaces, Jr/Sr/II... off."""
    s = unicodedata.normalize("NFD", str(s or ""))
    s = _MARKS.sub("", s).lower()
    s = re.sub(r"[.'’]", "", s)
    s = re.sub(r"[^a-z ]+", " ", s)
    s = _SUFFIX.sub(" ", s)
    return re.sub(r"\s+", " ", s).strip()


def _rank(book: str) -> int:
    return BOOK_RANK.index(book) if book in BOOK_RANK else 9


def build_rows(lines: list[dict], built_utc: str) -> list[dict]:
    """cfb_board rows from one or more games' cfb_lines rows (any order; sorted by id here)."""
    groups: dict[tuple, list[dict]] = {}
    for l in sorted(lines, key=lambda x: int(x["id"])):
        groups.setdefault((l["game_id"], l["market"], norm(l["player_name"])), []).append(l)
    out = []
    for (gid, market, key), ls in groups.items():
        kind = "pregame" if any(l["pull_type"] == "pregame" for l in ls) else "first"
        by_book: dict[str, dict] = {}
        for l in ls:
            if l["pull_type"] != kind:
                continue
            o = by_book.get(l["book"])
            if o is None or l["captured_utc"] > o["captured_utc"]:
                by_book[l["book"]] = l
        books = sorted(by_book.values(), key=lambda b: (_rank(b["book"]), b["book"]))
        out.append({"game_id": gid, "market": market, "player_key": key, "player_name": books[0]["player_name"], "kind": kind,
                    "books": [{"book": b["book"], "line": b["line"], "over_price": b["over_price"],
                               "under_price": b["under_price"], "captured_utc": b["captured_utc"]} for b in books],
                    "built_utc": built_utc})
    return out


def _newest_pulls(store, since_id: int | None) -> dict[str, int]:
    """{game_id: newest successful pull id}, for pulls after since_id (all pulls if None)."""
    p = {"select": "id,game_id", "status": "eq.ok", "order": "id.asc"}
    if since_id is not None:
        p["id"] = f"gt.{since_id}"
    out: dict[str, int] = {}
    for r in store.select("cfb_pulls", p):
        out[r["game_id"]] = max(out.get(r["game_id"], 0), int(r["id"]))
    return out


def games_to_rebuild(store, now) -> tuple[dict[str, int], bool]:
    """({game_id: pull id to record}, whether every game was checked)."""
    top = store.select("cfb_board_state", {"select": "pull_id", "order": "pull_id.desc", "limit": 1})
    full = not top or now.minute % RECONCILE_EVERY_MIN < 5
    if not full:
        return _newest_pulls(store, int(top[0]["pull_id"])), False
    newest = _newest_pulls(store, None)
    have = {r["game_id"]: int(r["pull_id"]) for r in store.select("cfb_board_state", {"select": "game_id,pull_id"})}
    return {g: pid for g, pid in newest.items() if have.get(g, -1) < pid}, True


def run(store, log: list[str], now) -> int:
    """Rebuild the board rows of games with new lines. Returns the number of games rebuilt."""
    todo, full = games_to_rebuild(store, now)
    if not todo:
        return 0
    gids = sorted(todo)[:MAX_GAMES_PER_RUN]
    built, rows_out, lines_in = 0, 0, 0
    for i in range(0, len(gids), GAMES_PER_REQUEST):
        batch = gids[i:i + GAMES_PER_REQUEST]
        try:
            lines = store.select("cfb_lines", {"select": LINE_COLS, "game_id": "in.(" + ",".join(batch) + ")", "order": "id.asc"})
            stamp = iso(now)
            rows = build_rows(lines, stamp)
            if rows:
                store.upsert("cfb_board", rows, "game_id,market,player_key")
            count = {}
            for l in lines:
                count[l["game_id"]] = count.get(l["game_id"], 0) + 1
            store.upsert("cfb_board_state", [{"game_id": g, "built_utc": stamp, "pull_id": todo[g], "lines": count.get(g, 0)}
                                             for g in batch], "game_id")
        except Exception as ex:   # this batch is retried at the next full check
            log.append(f"cfb board: games {batch[0]}.. skipped ({type(ex).__name__}: {str(ex)[:80]})")
            continue
        built += len(batch)
        rows_out += len(rows)
        lines_in += len(lines)
    left = len(todo) - len(gids)
    log.append(f"cfb board: {built} game(s) rebuilt from {lines_in} lines into {rows_out} rows"
               + (" (full check)" if full else "") + (f"; {left} left for later runs" if left else ""))
    return built
