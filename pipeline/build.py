"""Grade props and build the site's data file (site/data/data.json).

Everything shown on the site comes from nflverse or a stored Odds API capture.
Missing values stay missing and carry a reason; nothing is estimated.
"""
from __future__ import annotations

import os
import re
from collections import defaultdict
from datetime import timedelta
from statistics import mean, median

from .common import (COLLECTION_START_UTC, DATA, SITE, iso, norm_name, parse_iso, read_csv, read_json, to_float,
                     utcnow, write_json)
from .defense import DefenseRanks, as_fields
from .weather import load as load_weather, load_hourly as load_weather_hourly
from .nflverse import FACTS_PATH, PRIOR_STARTS_PATH, Data, load_sources
from .odds import CAPTURES_PATH, LINKS_PATH, PULL_LOG_PATH, SNAPSHOTS, TRACK_DIR, WINDOW_CLOSE, WINDOW_OPEN, ptype
from .slots import update_slots
from . import coach_feed, espn_box, supa
from . import spread_lock
from .rec_detail import RecDetail

MARKETS = [
    # id, odds key, nflverse stat column, label, positions
    ("pass_yds", "player_pass_yds", "passing_yards", "Pass yds", ("QB",)),
    ("pass_att", "player_pass_attempts", "attempts", "Pass att", ("QB",)),
    ("pass_cmp", "player_pass_completions", "completions", "Completions", ("QB",)),
    ("rush_att", "player_rush_attempts", "carries", "Rush att", ("RB",)),
    ("rush_yds", "player_rush_yds", "rushing_yards", "Rush yds", ("QB", "RB")),
    ("rec", "player_receptions", "receptions", "Receptions", ("RB", "WR", "TE")),
    ("rec_yds", "player_reception_yds", "receiving_yards", "Rec yds", ("RB", "WR", "TE")),
]
BOOK_NAMES = {"draftkings": "DraftKings", "fanduel": "FanDuel"}
BOOK_ORDER = ["draftkings", "fanduel"]
NAME_INDEX_PATH = DATA / "name_index.json"
OUT_PATH = SITE / "data" / "data.json"


def _starter(g, side):
    qid, qn = g.get(f"{side}_qb_id", ""), g.get(f"{side}_qb_name", "")
    return {"id": qid, "n": qn} if qid else None


def _int_or_none(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def implied(price):
    p = to_float(price)
    if p is None or p == 0:
        return None
    return 100.0 / (p + 100.0) if p > 0 else -p / (-p + 100.0)


def novig_over(op, up):
    a, b = implied(op), implied(up)
    if a is None or b is None or a + b == 0:
        return None
    return a / (a + b)


def build_name_index(d):
    idx = defaultdict(dict)
    amb = defaultdict(set)
    latest = {}
    for (w, g), r in d.roster.items():
        if g not in latest or w > latest[g][0]:
            latest[g] = (w, r)
    for g, (w, r) in latest.items():
        team = r.get("team", "")
        keys = {norm_name(r.get("full_name", ""))}
        if r.get("football_name") and r.get("last_name"):
            keys.add(norm_name(f"{r['football_name']} {r['last_name']}"))
        for k in keys:
            if not k:
                continue
            if k in idx[team] and idx[team][k] != g:
                amb[team].add(k)
            idx[team][k] = g
    for team, ks in amb.items():
        for k in ks:
            idx[team].pop(k, None)
    out = {t: v for t, v in idx.items()}
    write_json(NAME_INDEX_PATH, out, compact=True)
    return out


def week_name_matcher(d):
    """Match a book's player name using the rosters of the game's own week. The main name index uses each player's
    latest team, so lines from earlier weeks miss players who have since changed teams (e.g. traded). Also accepts a
    first-name variant (Josh / Joshua) when the last name is the same and only one player in the game fits."""
    idx = defaultdict(dict)
    amb = defaultdict(set)
    for (w, g), r in d.roster.items():
        team = r.get("team", "")
        keys = {norm_name(r.get("full_name", ""))}
        if r.get("football_name") and r.get("last_name"):
            keys.add(norm_name(f"{r['football_name']} {r['last_name']}"))
        for k in keys:
            if not k:
                continue
            if k in idx[(w, team)] and idx[(w, team)][k] != g:
                amb[(w, team)].add(k)
            idx[(w, team)][k] = g
    for key, ks in amb.items():
        for k in ks:
            idx[key].pop(k, None)

    def match(name, week, teams):
        k = norm_name(name)
        hits = {idx[(week, t)][k] for t in teams if k in idx.get((week, t), {})}
        if len(hits) == 1:
            return hits.pop()
        parts = k.split()
        if len(hits) == 0 and len(parts) >= 2:
            first, last = parts[0], " ".join(parts[1:])
            for t in teams:
                for kk, g in idx.get((week, t), {}).items():
                    p2 = kk.split()
                    if (len(p2) >= 2 and " ".join(p2[1:]) == last and min(len(first), len(p2[0])) >= 3
                            and (p2[0].startswith(first) or first.startswith(p2[0]))):
                        hits.add(g)
            if len(hits) == 1:
                return hits.pop()
        return ""
    return match


def choose_main(caps):
    """Pick the displayed line: preferred book first, then the line closest to even money."""
    by_book = defaultdict(list)
    for c in caps:
        by_book[c["book"]].append(c)
    order = [b for b in BOOK_ORDER if b in by_book] + [b for b in by_book if b not in BOOK_ORDER]
    main, alts = None, []
    for b in order:
        rows = by_book[b]
        two = [r for r in rows if r["over_price"] != "" and r["under_price"] != ""]
        pool = two or rows

        def balance(r):
            nv = novig_over(r["over_price"], r["under_price"])
            return abs(nv - 0.5) if nv is not None else 1.0

        best = sorted(pool, key=balance)[0]
        if main is None:
            main = best
        else:
            alts.append(best)
    return main, alts


# From this week on, a game's line keeps following the newest stored line and locks at the last one before kickoff (Michael
# 2026-12-24). Earlier weeks stay graded on the ~3 h pre-game pull: weeks 1-7 have no later line stored.
LAST_LINE_FROM_WEEK = 16


def last_lines(files, kickoffs):
    """(game, player, market) -> book -> (captured_utc, rows): each book's newest real line stored before kickoff in the line-check
    files. Polls store a player-market only when it changed, so each book is tracked on its own. A "line removed" marker
    (blank line) is skipped: the last line that was available stands."""
    out = defaultdict(dict)
    for f in files:
        for c in read_csv(f):
            ko, cap = kickoffs.get(c["game_id"]), c["captured_utc"]
            if not ko or cap >= ko or not c.get("gsis_id") or to_float(c.get("line")) is None:
                continue
            books = out[(c["game_id"], c["gsis_id"], c["market"])]
            cur = books.get(c["book"])
            if cur is None or cap > cur[0]:
                books[c["book"]] = (cap, [c])
            elif cap == cur[0]:
                cur[1].append(c)
    return out


def newest_per_book(caps, books):
    """The pre-game rows with each book's rows replaced by its newer stored line, if it has one."""
    by = defaultdict(list)
    for c in caps:
        by[c["book"]].append(c)
    for b, (cap, rows) in (books or {}).items():
        if b not in by or cap > by[b][0]["captured_utc"]:
            by[b] = rows
    return [c for rows in by.values() for c in rows]


def snap_alt(snap, alts):
    """Add the other book's line to a line-movement snapshot (Michael 2026-11-24) so the player page can show DraftKings and
    FanDuel side by side. Same shape as a pre-game line's "alt"; the snapshot's own line/book fields are unchanged."""
    if alts:
        snap["alt"] = [{"book": BOOK_NAMES.get(a["book"], a["book"]), "line": to_float(a["line"]),
                        "op": to_float(a["over_price"]), "up": to_float(a["under_price"])} for a in alts]


def line_span(x):
    """(lowest, highest) line across the books of one stored pull."""
    ls = [y["line"] for y in [x] + x.get("alt", []) if y.get("line") is not None]
    return (min(ls), max(ls)) if ls else None


def line_checks(by_cap, kickoff, shown, graded):
    """Pick the line checks the Line movement panel needs: the first, the latest and one in between (preferring a line that
    differs from both ends, else the closest in time to halfway). shown = pulls already listed; graded = pre-game line."""
    if not by_cap:
        return []
    have = {x["cap"] for x in shown}
    pulls = []
    for cap in sorted(by_cap):
        if cap in have or cap >= kickoff or (graded and cap >= graded["cap"]):
            continue
        cm, alts = choose_main(by_cap[cap])
        x = {"t": "track", "label": "Check", "line": to_float(cm["line"]), "op": to_float(cm["over_price"]),
             "up": to_float(cm["under_price"]), "book": BOOK_NAMES.get(cm["book"], cm["book"]), "cap": cap}
        snap_alt(x, alts)
        pulls.append(x)
    if not pulls:
        return []
    every = sorted(shown + pulls + ([graded] if graded else []), key=lambda x: x["cap"])
    first, last = every[0], every[-1]
    ends = (line_span(first), line_span(last))
    half = (parse_iso(first["cap"]).timestamp() + parse_iso(last["cap"]).timestamp()) / 2
    inner = [x for x in pulls if first["cap"] < x["cap"] < last["cap"]]
    mid = min(inner, key=lambda x: (line_span(x) in ends, abs(parse_iso(x["cap"]).timestamp() - half)), default=None)
    keep = {pulls[0]["cap"], pulls[-1]["cap"]} | ({mid["cap"]} if mid else set())
    return [x for x in pulls if x["cap"] in keep]


def line_history(by_cap, kickoff, shown, graded):
    """Every DraftKings line this week, oldest first, one [captured_utc, line] point per change, from the listed pulls,
    the line checks and the graded pull. The Board's "since it opened" graph; display only."""
    seen = {}
    for cap, rows in (by_cap or {}).items():
        dk = [r for r in rows if r.get("book") == "draftkings" and to_float(r.get("line")) is not None]
        if cap < kickoff and dk:
            seen[cap] = to_float(choose_main(dk)[0]["line"])
    for x in shown + ([graded] if graded else []):
        if x.get("book") == BOOK_NAMES.get("draftkings") and x.get("line") is not None:
            seen[x["cap"]] = x["line"]
    out = []
    for cap in sorted(seen):
        if not out or out[-1][1] != seen[cap]:
            out.append([cap, seen[cap]])
    return out


def bet_links(name_index, games_by_id, now):
    """Bet-slip links for games that haven't kicked off: {player: {market id: {book: {o, u, point, cap, gid}}}}.
    One point per player/market/book (the one with both sides and prices closest to even money).
    Links come from the latest pull of each game (data/prop_links.csv); a missing link means none was returned."""
    okey_to_mid = {m[1]: m[0] for m in MARKETS}
    grouped = defaultdict(lambda: defaultdict(dict))  # (pid, mid, book) -> point -> side -> row
    for r in read_csv(LINKS_PATH):
        g = games_by_id.get(r.get("game_id"))
        ko = parse_iso(r.get("kickoff_utc", ""))
        mid = okey_to_mid.get(r.get("market"))
        if not g or not ko or ko <= now or not mid or not r.get("outcome_link") or r.get("side") not in ("over", "under"):
            continue
        pid = r.get("gsis_id")
        if not pid:
            k = norm_name(r.get("player_book_name", ""))
            pid = name_index.get(g["home_team"], {}).get(k) or name_index.get(g["away_team"], {}).get(k) or ""
        if not pid:
            continue
        grouped[(pid, mid, r["book"])][r.get("point", "")][r["side"]] = r
    out = defaultdict(lambda: defaultdict(dict))
    for (pid, mid, book), points in grouped.items():
        both = {pt: v for pt, v in points.items() if "over" in v and "under" in v}
        pool = both or points

        def balance(item):
            v = item[1]
            nv = novig_over(v.get("over", {}).get("price", ""), v.get("under", {}).get("price", ""))
            return abs(nv - 0.5) if nv is not None else 1.0

        pt, sides = sorted(pool.items(), key=balance)[0]
        any_row = sides.get("over") or sides.get("under")
        entry = {"point": to_float(pt), "cap": any_row["captured_utc"], "gid": any_row["game_id"]}
        if book == "draftkings":  # DK's game id from its game-page link, for the "Open <tab> on DraftKings" button
            ev = re.search(r"/event/(?:[^/?#]+/)?(\d+)", any_row.get("book_link") or "")
            if ev:
                entry["ev"] = ev.group(1)
        for side, key in (("over", "o"), ("under", "u")):
            if side in sides:
                entry[key] = {"url": sides[side]["outcome_link"], "price": to_float(sides[side].get("price"))}
        out[pid][mid][book] = entry
    return out


NOVIG_BOOK = "novig"  # exchange; rung choice differs from the sportsbooks (see book_lines)
HIDDEN_BOOKS = {"fliff"}  # captured, but kept out of the app and arbitrage alerts (Michael 2026-10-30)


def book_lines(name_index, games_by_id, now):
    """All books' lines for games that haven't kicked off, from each game's latest pull that included other books
    (data/other_books, 2026-10-29) — DraftKings/FanDuel rows from that same pull come from prop_captures.csv or
    data/line_checks (same captured_utc). One point per player/market/book: the one with both sides and prices closest
    to even money. {gid: {"cap": iso, "p": {pid: {mid: [[book, line, over price, under price], ...]}}}}. Display only:
    never graded."""
    from .odds import OTHER_DIR, TRACK_DIR
    okey_to_mid = {m[1]: m[0] for m in MARKETS}
    upcoming = {gid for gid, g in games_by_id.items() if (parse_iso(g.get("kickoff_utc", "")) or now) > now}
    other = [r for f in sorted(OTHER_DIR.glob("*.csv")) for r in read_csv(f) if r.get("game_id") in upcoming]
    latest = {}
    for r in other:
        if r["captured_utc"] > latest.get(r["game_id"], ""):
            latest[r["game_id"]] = r["captured_utc"]
    if not latest:
        return {}
    # 15-minute polls (ODDS_PROVIDER=propline, odds.py POLL_INTERVAL) store only the player-markets that changed, so the
    # current lines are: the game's last FULL pull (its latest non-poll capture; the first poll's if it has none), then every
    # later poll row on top, the newest row per book/market/player winning. A blank line is a "line removed" marker. With no
    # polls this is exactly "the rows of the latest capture", as before.
    base, first = {}, {}
    for r in other:
        g_, cap_ = r["game_id"], r["captured_utc"]
        first[g_] = min(cap_, first.get(g_, cap_))
        if ptype(r) != "poll" and cap_ > base.get(g_, ""):
            base[g_] = cap_
    for g_, cap_ in first.items():  # a game with only poll rows: its earliest capture was the full one
        base.setdefault(g_, cap_)
    for p_ in read_csv(PULL_LOG_PATH):  # the poll clock: an unchanged poll writes no rows but still confirms the lines
        if ptype(p_) == "poll" and p_.get("status") == "ok" and p_.get("game_id") in latest \
                and p_.get("attempted_utc", "") > latest[p_["game_id"]]:
            latest[p_["game_id"]] = p_["attempted_utc"]
    cand = list(other)
    for f in [CAPTURES_PATH] + sorted(TRACK_DIR.glob("*.csv")):
        cand += [r for r in read_csv(f) if r.get("game_id") in latest]
    newest = {}  # (game, book, market, player) -> (captured_utc, [rows at that capture])
    for r in cand:
        cap, gid = r.get("captured_utc", ""), r["game_id"]
        if cap < base[gid] or (cap > base[gid] and ptype(r) != "poll"):
            continue
        k = (gid, r.get("book"), r.get("market"), r.get("player_book_name"))
        cur = newest.get(k)
        if cur is None or cap > cur[0]:
            newest[k] = (cap, [r])
        elif cap == cur[0]:
            cur[1].append(r)
    rows = [r for _cap, rs in newest.values() for r in rs if to_float(r.get("line")) is not None]
    pts = defaultdict(list)  # (gid, pid, mid, book) -> [(line, op, up)]
    for r in rows:
        if r.get("book") in HIDDEN_BOOKS:
            continue
        g = games_by_id[r["game_id"]]
        mid = okey_to_mid.get(r.get("market"))
        pid = r.get("gsis_id")
        if not pid:
            k = norm_name(r.get("player_book_name", ""))
            pid = name_index.get(g["home_team"], {}).get(k) or name_index.get(g["away_team"], {}).get(k) or ""
        line, op, up = to_float(r.get("line")), to_float(r.get("over_price")), to_float(r.get("under_price"))
        if not pid or not mid or line is None:
            continue
        pts[(r["game_id"], pid, mid, r["book"])].append((line, op, up))
    def balance(x):
        nv = novig_over(x[1], x[2]) if x[1] is not None and x[2] is not None else None
        return abs(nv - 0.5) if nv is not None else 1.0

    def overround(x):  # combined implied probability of both sides; lower = tighter price
        a, b = implied(x[1]), implied(x[2])
        return a + b if a is not None and b is not None else 9.0

    picked = {}
    for (gid, pid, mid, book), lst in pts.items():
        if book == NOVIG_BOOK:
            continue
        both = [x for x in lst if x[1] is not None and x[2] is not None]
        picked[(gid, pid, mid, book)] = sorted(both or lst, key=balance)[0]
    # Novig (exchange, 2026-11-17) stores a few rungs per player: show the one at the DraftKings line, else the FanDuel
    # line, else its tightest rung - "closest to even money" would pick a thin, wide-spread rung.
    for (gid, pid, mid, book), lst in pts.items():
        if book != NOVIG_BOOK:
            continue
        both = [x for x in lst if x[1] is not None and x[2] is not None]
        if not both:
            continue
        pick = None
        for ref in ("draftkings", "fanduel"):
            r = picked.get((gid, pid, mid, ref))
            if r is not None:
                same = [x for x in both if x[0] == r[0]]
                if same:
                    pick = same[0]
                    break
        picked[(gid, pid, mid, book)] = pick or sorted(both, key=overround)[0]
    out = {}
    for (gid, pid, mid, book) in pts:
        if (gid, pid, mid, book) not in picked:
            continue
        line, op, up = picked[(gid, pid, mid, book)]
        gout = out.setdefault(gid, {"cap": latest[gid], "p": {}})
        gout["p"].setdefault(pid, {}).setdefault(mid, []).append([book, line, op, up])
    # Kalshi's newest prices (every run) sit beside the pull's rows: the player page shows them; the Arbitrage tab and
    # alerts keep using same-pull rows, so prices from different times are never paired.
    from .kalshi import LATEST_PATH
    for r in read_csv(LATEST_PATH):
        gout = out.get(r.get("game_id"))
        mid = okey_to_mid.get(r.get("market"))
        if not gout or not mid or r["captured_utc"] <= gout["cap"]:
            continue
        gout["kcap"] = r["captured_utc"]
        gout.setdefault("k", {}).setdefault(r["gsis_id"], {})[mid] = [
            "kalshi", to_float(r["line"]), to_float(r["over_price"]), to_float(r["under_price"])]
    return out


UPDATES_SEEN_PATH = DATA / "updates_seen.json"
ESPN_PATH = DATA / "espn_news.json"
ESPN_NEWS_DAYS = 7   # headlines older than this are left out
ESPN_NEWS_MAX = 3    # at most this many headlines per player
ROLE_SNAP_PTS = 25    # role change: last game's snap share differs from his prior average by this many points
ROLE_TSHARE_PTS = 12   # ... or target share (WR/TE/RB) by this many points; needs 3+ prior games


def player_updates(d, slots, players, rows_out, cur, now, log):
    """Per-player updates for the current week (and the last game): official injury report and practice status,
    roster reserve/inactive status, slot / depth chart changes, and role changes seen in snap or target share.
    Each item gets the time Stix first saw it (data/updates_seen.json). Items present when tracking started have
    no time, so they never light the "new" icon."""
    if cur is None:
        return {}
    seen = read_json(UPDATES_SEEN_PATH, None)
    first_run = seen is None
    seen = seen or {}
    espn_first = not any("|espn|" in k for k in seen)
    items = defaultdict(list)

    def add(pid, key, kind, text, src, at="", url=""):
        k = f"{pid}|{key}"
        if k not in seen:
            # first run, or first run with ESPN items: existing items are not marked new
            seen[k] = "" if first_run or (espn_first and key.startswith("espn|")) else iso(now)
        it = {"k": key, "kind": kind, "text": text, "src": src, "t": seen[k]}
        if at:
            it["at"] = at  # when the source itself dated this item (ESPN)
        if url:
            it["url"] = url
        items[pid].append(it)

    espn = read_json(ESPN_PATH, None) or {}
    espn_status, espn_news = espn.get("status") or {}, espn.get("news") or {}
    news_cutoff = iso(now - timedelta(days=ESPN_NEWS_DAYS))

    for pid, p in players.items():
        rows = rows_out.get(pid) or []
        cur_row = next((r for r in rows if r["wk"] == cur), None)
        team = cur_row["team"] if cur_row else p.get("team")
        inj = d.injuries.get((cur, team, pid))
        if inj:
            if inj.get("practice_status"):
                pi = inj.get("practice_primary_injury") or ""
                add(pid, f"w{cur}|practice|{inj['practice_status']}|{pi}", "Practice",
                    f"Week {cur}: {inj['practice_status']}" + (f" ({pi})" if pi else ""), "Official NFL injury report via nflverse")
            if inj.get("report_status"):
                ri = inj.get("report_primary_injury") or ""
                add(pid, f"w{cur}|status|{inj['report_status']}|{ri}", "Injury",
                    f"Week {cur} game status: {inj['report_status']}" + (f" ({ri})" if ri else ""), "Official NFL injury report via nflverse")
        rr = d.roster.get((cur, pid))
        if rr and rr.get("status") in ("RES", "INA"):
            label = {"RES": "On a reserve list (IR/PUP/etc.)", "INA": "Inactive"}[rr["status"]]
            add(pid, f"w{cur}|roster|{rr['status']}", "Roster", f"Week {cur}: {label}", "nflverse weekly roster")
        sl = next((s_ for s_ in slots if s_["gsis_id"] == pid and int(s_["week"]) == cur), None)
        if sl and sl.get("change_note"):
            add(pid, f"w{cur}|slot|{sl['slot']}", "Slot", f"Week {cur} slot {sl['slot']}: {sl['change_note']}",
                "Stix slots (ESPN depth chart via nflverse + snap share + injury report)")
        rr_any = d.roster_row(cur, pid) or {}
        eid = str(rr_any.get("espn_id") or "").split(".")[0]
        if eid:
            st = espn_status.get(eid)
            if st and (st.get("note") or st.get("status")):
                text = (f"{st['status']}: " if st.get("status") else "") + (st.get("note") or "")
                add(pid, f"espn|status|{st.get('date')}|{st.get('status')}", "ESPN", text, "ESPN player note",
                    at=st.get("date") or "", url=st.get("url") or "")
            arts = sorted((a for a in espn_news.get(eid) or [] if (a.get("date") or "") >= news_cutoff),
                          key=lambda a: a.get("date") or "", reverse=True)[:ESPN_NEWS_MAX]
            for a in arts:
                add(pid, f"espn|news|{a['url']}", "ESPN news", a["headline"], "ESPN headline",
                    at=a.get("date") or "", url=a["url"])
        played = [r for r in rows if r.get("final") and r.get("played") is True]
        finals = [r for r in rows if r.get("final")]
        # role changes only from his team's most recent game (not an older game before an absence)
        if len(played) >= 4 and finals and played[-1] is finals[-1]:
            last, prior = played[-1], played[:-1]
            sn = [r["snap"] for r in prior if r.get("snap") is not None]
            if last.get("snap") is not None and len(sn) >= 3:
                avg = sum(sn) / len(sn)
                if abs(last["snap"] - avg) >= ROLE_SNAP_PTS:
                    add(pid, f"w{last['wk']}|snap", "Role",
                        f"Week {last['wk']} snap share {round(last['snap'])}% (prior average {round(avg)}%)",
                        "nflverse snap counts")
            ts = [r["tshare"] for r in prior if r.get("tshare") is not None]
            if p.get("pos") in ("WR", "TE", "RB") and last.get("tshare") is not None and len(ts) >= 3:
                avg = sum(ts) / len(ts)
                if abs(last["tshare"] - avg) * 100 >= ROLE_TSHARE_PTS:
                    from_espn = last["gid"] in getattr(d, "espn_games", set())
                    add(pid, f"w{last['wk']}|tshare", "Role",
                        f"Week {last['wk']} target share {round(last['tshare'] * 100)}% (prior average {round(avg * 100)}%)",
                        "ESPN box score" if from_espn else "nflverse player stats",
                        at=(d.stats.get((last["gid"], pid)) or {}).get("_fetched", "") if from_espn else "")
    # keep the seen-times only for items still current, so the file stays small
    live = {f"{pid}|{it['k']}" for pid, its in items.items() for it in its}
    write_json(UPDATES_SEEN_PATH, {k: v for k, v in seen.items() if k in live})
    out = {}
    for pid, its in items.items():
        # ESPN items first (newest first, by ESPN's own date), then the rest as before (newest first seen)
        its.sort(key=lambda x: x["t"] or "", reverse=True)
        its.sort(key=lambda x: x.get("at") or "", reverse=True)
        out[pid] = [{k: v for k, v in it.items() if k != "k"} for it in its]
    log.append(f"build: player updates for {len(out)} players" + (" (first run: existing items not marked new)" if first_run else ""))
    return out


def stat_value(row, col):
    v = to_float(row.get(col)) if row else None
    return v


def ypt_value(row):
    """Yards per target = receiving yards / targets from the same stat line; None if there are no targets (never filled in)."""
    y, t = stat_value(row, "receiving_yards"), stat_value(row, "targets")
    return round(y / t, 2) if y is not None and t else None


def build(log):
    locks = spread_lock.load()
    totals = {r["game_id"]: to_float(r.get("total_line")) for r in read_csv(FACTS_PATH)}
    d = Data()
    rulings = supa.read_rulings("nfl", log)  # admin rulings (supabase/021): used only where a finished game has no stat result
    try:  # ESPN box scores fill in finished games nflverse hasn't published; never stops a build
        d.espn_games = espn_box.merge_into(d, log)
    except Exception as ex:
        d.espn_games = set()
        log.append(f"espn box: not used ({type(ex).__name__}: {str(ex)[:80]})")
    slots = update_slots(d)
    name_index = build_name_index(d)
    dranks = DefenseRanks(d, MARKETS)
    recd = RecDetail()  # first-half yards, longest catch, catch history from play-by-play (data/rec_detail.json); empty until it exists
    now = utcnow()

    games = [g for g in d.games if g.get("kickoff_utc")]
    games_by_id = {g["game_id"]: g for g in games}
    team_games = defaultdict(list)
    for g in games:
        team_games[g["home_team"]].append(g)
        team_games[g["away_team"]].append(g)
    for t in team_games:
        team_games[t].sort(key=lambda g: g["kickoff_utc"])
    next_game = {}
    for t, gl in team_games.items():
        for g in gl:
            if parse_iso(g["kickoff_utc"]) > now:
                next_game[t] = g["game_id"]
                break

    # Captures and pull log
    caps_by = defaultdict(list)
    snaps_by = defaultdict(list)  # (game, player, market, pull_type) -> captures (line-movement snapshots)
    unmatched = []
    wk_match = week_name_matcher(d)
    for c in read_csv(CAPTURES_PATH):
        if not c.get("gsis_id"):
            g = games_by_id.get(c["game_id"])
            if g:
                k = norm_name(c["player_book_name"])
                c["gsis_id"] = (name_index.get(g["home_team"], {}).get(k)
                                or name_index.get(g["away_team"], {}).get(k)
                                or wk_match(c["player_book_name"], int(g["week"]), (g["home_team"], g["away_team"])))
        if not c["gsis_id"]:
            unmatched.append({"game_id": c["game_id"], "book": c["book"], "market": c["market"],
                              "name": c["player_book_name"]})
            continue
        if ptype(c) == "pregame":
            caps_by[(c["game_id"], c["gsis_id"], c["market"])].append(c)
        else:
            snaps_by[(c["game_id"], c["gsis_id"], c["market"], ptype(c))].append(c)
    # Line checks (pull type "track", stored in data/line_checks/) for games that have not kicked off: keep only the
    # latest check per player/market so it can show as the newest line-movement snapshot (Michael 2026-11-14; before this
    # the app showed only Mon / Thu / Sun AM lines even when a later check had moved the line). Not graded.
    chk_by = {}  # (game, player, market) -> (captured_utc, [rows at that capture time])
    chk_all = defaultdict(lambda: defaultdict(list))  # (game, player, market) -> captured_utc -> rows (Line movement panel)
    for wk_ in sorted({int(g["week"]) for g in games if parse_iso(g["kickoff_utc"]) > now}):
        chk_files = [TRACK_DIR / f"week_{wk_:02d}.csv"] + sorted(TRACK_DIR.glob(f"week_{wk_:02d}_poll_*.csv"))  # + 15-minute poll days
        for c in (r_ for f_ in chk_files for r_ in read_csv(f_)):
            if not c.get("gsis_id") or to_float(c.get("line")) is None:  # (blank line = a 15-minute poll's "line removed" marker)
                continue
            k = (c["game_id"], c["gsis_id"], c["market"])
            chk_all[k][c["captured_utc"]].append(c)
            cur_ = chk_by.get(k)
            if cur_ is None or c["captured_utc"] > cur_[0]:
                chk_by[k] = (c["captured_utc"], [c])
            elif c["captured_utc"] == cur_[0]:
                cur_[1].append(c)
    last_by = last_lines([f_ for wk_ in sorted({int(g["week"]) for g in games if int(g["week"]) >= LAST_LINE_FROM_WEEK})
                          for f_ in [TRACK_DIR / f"week_{wk_:02d}.csv"] + sorted(TRACK_DIR.glob(f"week_{wk_:02d}_poll_*.csv"))],
                         {g["game_id"]: g["kickoff_utc"] for g in games})
    pull_rows = read_csv(PULL_LOG_PATH)
    pulls_by_game = defaultdict(list)
    for p in pull_rows:
        if ptype(p) == "pregame":
            pulls_by_game[p["game_id"]].append(p)

    # Tracked players
    players = {}
    slot_by = {}
    for s in slots:
        g = s["gsis_id"]
        w = int(s["week"])
        slot_by[(g, w)] = s
        info = players.setdefault(g, {"id": g, "name": s["player"], "slots": {}})
        info["slots"][str(w)] = s["slot"]
        if w >= info.get("_w", -1):
            info.update({"_w": w, "team": s["team"], "pos": s["slot"][:2]})

    # A traded player stops appearing in slots (the old team's slots exclude him), so the slot team goes stale.
    # If the weekly roster is newer than the player's last slot week, the roster team is where he is now.
    for g, info in players.items():
        pi = d.player_info.get(g)
        if pi and pi.get("team") and pi["team"] != info.get("team") and pi["_w"] > info.get("_w", -1):
            info["team"] = pi["team"]

    # Extra players, shown in the app only when its "All players" switch is on: QB/RB/WR/TE who had a
    # DraftKings/FanDuel line captured this season (pre-game or snapshot) but were never in a slot.
    # Display only: slots.csv and the odds pull triggers (fill-ins, sweeps) are not touched, so this adds no API calls.
    captured_ids = {k[1] for k in caps_by} | {k[1] for k in snaps_by}
    n_extra = 0
    for g in sorted(captured_ids - set(players)):
        pi = d.player_info.get(g) or {}
        pos = (pi.get("position") or "").upper()
        if pos not in ("QB", "RB", "WR", "TE") or not pi.get("team"):
            continue
        players[g] = {"id": g, "name": pi.get("name") or g, "slots": {}, "_w": -1,
                      "team": pi["team"], "pos": pos, "extra": True}
        n_extra += 1

    rows_out = {}
    analysis_out = {}
    leads = []
    for pid, info in players.items():
        pos = info["pos"]
        mkts = [m for m in MARKETS if pos in m[4]]
        prow = []
        for wk in sorted({int(g["week"]) for g in games}):
            # Which team was the player on this week?
            team = None
            s = slot_by.get((pid, wk))
            if s:
                team = s["team"]
            week_games = [g for g in games if int(g["week"]) == wk]
            if team is None:
                for g in week_games:
                    st = d.stats.get((g["game_id"], pid))
                    sn = d.snaps.get((g["game_id"], pid))
                    if st:
                        team = st["team"]
                    elif sn:
                        team = sn["team"]
                    if team:
                        break
            if team is None:
                rr = d.roster.get((wk, pid))
                team = rr["team"] if rr else None
            if team is None and wk > max(d.roster_weeks or [0]):
                team = info["team"]
            if team is None:
                continue
            g = next((x for x in week_games if team in (x["home_team"], x["away_team"])), None)
            if g is None:
                continue
            gid = g["game_id"]
            ko = parse_iso(g["kickoff_utc"])
            started = ko <= now
            if not started and next_game.get(team) != gid:
                continue
            final = g.get("result", "") != ""
            ha = "home" if g["home_team"] == team else "away"
            opp = g["away_team"] if ha == "home" else g["home_team"]
            st = d.stats.get((gid, pid))
            sn = d.snaps.get((gid, pid))
            snap_pct = d.snap_pct(gid, pid)
            off_snaps = to_float(sn.get("offense_snaps")) if sn else None
            stats_avail = gid in d.stats_games
            snaps_avail = gid in d.snap_games
            if not final:
                played = None
            elif st or (off_snaps or 0) > 0:
                played = True
            elif stats_avail and snaps_avail:
                played = False
            else:
                played = None
            inj = d.injuries.get((wk, team, pid))
            rr = d.roster.get((wk, pid))
            inj_txt = ""
            if inj and inj.get("report_status"):
                injury = inj.get("report_primary_injury") or inj.get("practice_primary_injury") or ""
                inj_txt = f"{inj['report_status']} on week {wk} injury report" + (f" ({injury})" if injury else "")
            dnp_reason = ""
            if played is False:
                parts = []
                if rr and rr.get("status") == "INA":
                    parts.append("Inactive (nflverse weekly roster)")
                elif rr and rr.get("status") == "RES":
                    parts.append("On reserve list (nflverse weekly roster)")
                if inj_txt:
                    parts.append(inj_txt + " (official NFL injury report via nflverse)")
                dnp_reason = "Did not play: " + ("; ".join(parts) if parts else "reason unknown")

            r = {"wk": wk, "gid": gid, "opp": opp, "ha": ha, "ko": g["kickoff_utc"], "final": final,
                 "slot": s["slot"] if s else "", "team": team,
                 "snap": round(snap_pct, 1) if snap_pct is not None else None,
                 "sn": int(off_snaps) if off_snaps is not None else None,
                 "snaps_avail": snaps_avail, "stats_avail": stats_avail,
                 "tgt": stat_value(st, "targets"),
                 "tshare": round(stat_value(st, "target_share"), 3) if stat_value(st, "target_share") is not None else None,
                 "car": stat_value(st, "carries"), "inj": inj_txt,
                 "ay": stat_value(st, "receiving_air_yards"),  # air yards on his targets (nflverse weekly stats; None for ESPN-box-only games)
                 "yac": stat_value(st, "receiving_yards_after_catch"),  # yards after catch (nflverse weekly stats; None for ESPN-box-only games)
                 "ypt": ypt_value(st),  # receiving yards / targets (None when no targets or no stat line)
                 "wopr": round(stat_value(st, "wopr") or 0.0, 3) if st else None,  # nflverse WOPR (1.5 x target share + 0.7 x air-yards share); None when no stat line
                 "played": played, "dnp": dnp_reason, "m": {}}
            if played is True and not st:
                r["tgt"], r["car"], r["ay"], r["yac"] = 0.0, 0.0, 0.0, 0.0
                r["note"] = f"Played {int(off_snaps or 0)} offensive snaps; no stat line recorded (counted as 0)"
            if played is True and info.get("pos") in ("WR", "TE", "RB"):
                rd = recd.fields(pid, gid, wk)  # None until nflverse publishes that game's play-by-play
                if rd:
                    r["rd"] = rd

            pulls = pulls_by_game.get(gid, [])
            ok_pull = next((p for p in pulls if p["status"] == "ok"), None)
            for mid, okey, col, _label, _pos in mkts:
                m = as_fields(dranks.asof(g["kickoff_utc"], opp, pos, col))
                if played is True:
                    m["act"] = stat_value(st, col) if st else 0.0
                    if m["act"] is None:
                        m["act"] = 0.0
                if ko < COLLECTION_START_UTC and not pulls:
                    # Played before collection began and no historical line was downloaded (pipeline/history.py)
                    m["lstat"] = "not_collected"
                else:
                    caps = caps_by.get((gid, pid, okey), [])
                    if caps:
                        # The graded line is each book's FIRST pre-game capture (the ~3 h pull). Later
                        # pre-kickoff sweeps only fill in players/markets that had no line yet.
                        every = [c for c in caps if c["captured_utc"] < g["kickoff_utc"] and to_float(c["line"]) is not None]
                        first = {}
                        for c in caps:
                            if c["book"] not in first or c["captured_utc"] < first[c["book"]]:
                                first[c["book"]] = c["captured_utc"]
                        caps = [c for c in caps if c["captured_utc"] == first[c["book"]]]
                        main, alts = choose_main(caps)
                        if int(g["week"]) >= LAST_LINE_FROM_WEEK:
                            # Keep the ~3 h line beside the one shown and graded, which is the newest line before kickoff.
                            m["g3"] = {"line": to_float(main["line"]), "op": to_float(main["over_price"]),
                                       "up": to_float(main["under_price"]), "book": BOOK_NAMES.get(main["book"], main["book"]),
                                       "cap": main["captured_utc"]}
                            snap_alt(m["g3"], alts)
                            # A later pre-game sweep (prop_captures.csv) can be newer than the newest line check.
                            latest = {}
                            for c in every:
                                if c["captured_utc"] > latest.get(c["book"], ""):
                                    latest[c["book"]] = c["captured_utc"]
                            later = [c for c in every if c["captured_utc"] == latest[c["book"]]]
                            main, alts = choose_main(newest_per_book(later or caps, last_by.get((gid, pid, okey))))
                            if not started:
                                m["live"] = 1
                        m.update({"lstat": "ok", "line": to_float(main["line"]),
                                  "op": to_float(main["over_price"]), "up": to_float(main["under_price"]),
                                  "book": BOOK_NAMES.get(main["book"], main["book"]),
                                  "cap": main["captured_utc"], "mins": main["minutes_before_kickoff"],
                                  "inwin": main["in_window"]})
                        if alts:
                            m["alt"] = [{"book": BOOK_NAMES.get(a["book"], a["book"]), "line": to_float(a["line"]),
                                         "op": to_float(a["over_price"]), "up": to_float(a["under_price"])}
                                        for a in alts]
                    elif not started:
                        m["lstat"] = "pending"
                        m["lnote"] = "Pre-game pull scheduled 2.5-3.5 h before kickoff"
                        m["pull_open"] = iso(ko - WINDOW_OPEN)
                        m["pull_close"] = iso(ko - WINDOW_CLOSE)
                    elif ok_pull is None:
                        last = pulls[-1] if pulls else None
                        m["lstat"] = "no_pregame"
                        m["lnote"] = ("No pre-game line: " +
                                      (f"{last['status']} ({last.get('note', '')})" if last else "no pull logged"))
                    elif okey not in ok_pull.get("markets", "").split():
                        m["lstat"] = "not_requested"
                        m["lnote"] = "Optional market not requested for this game (API quota guard)"
                    else:
                        m["lstat"] = "not_offered"
                        books = ok_pull.get("note", "").split(";")[0].replace("books: ", "")
                        m["lnote"] = (f"Prop not offered by DraftKings/FanDuel in pull at {ok_pull['attempted_utc']}"
                                      + (f" (books returning props: {books})" if books else ""))
                        if inj_txt:
                            m["lnote"] += f"; {inj_txt}"
                snaps = []
                shown_first = None  # earliest pull time among the snapshot lines shown below
                for t, (label, *_r) in SNAPSHOTS.items():
                    sc = snaps_by.get((gid, pid, okey, t))
                    if sc:
                        # a snapshot type can be pulled more than once (Monday fill-ins): use each book's latest
                        latest = {}
                        for c in sc:
                            if c["captured_utc"] > latest.get(c["book"], ""):
                                latest[c["book"]] = c["captured_utc"]
                        sc = [c for c in sc if c["captured_utc"] == latest[c["book"]]]
                        shown_first = min(shown_first or "9", min(c["captured_utc"] for c in sc))
                        sm, _alts = choose_main(sc)
                        snaps.append({"t": t, "label": label, "line": to_float(sm["line"]),
                                      "op": to_float(sm["over_price"]), "up": to_float(sm["under_price"]),
                                      "book": BOOK_NAMES.get(sm["book"], sm["book"]), "cap": sm["captured_utc"]})
                        snap_alt(snaps[-1], _alts)
                if m.get("lstat") == "pending":
                    cc = chk_by.get((gid, pid, okey))
                    if cc and (not snaps or cc[0] > snaps[-1]["cap"]):
                        cm, _alts = choose_main(cc[1])
                        snaps.append({"t": "track", "label": "Check", "line": to_float(cm["line"]),
                                      "op": to_float(cm["over_price"]), "up": to_float(cm["under_price"]),
                                      "book": BOOK_NAMES.get(cm["book"], cm["book"]), "cap": cm["captured_utc"]})
                        snap_alt(snaps[-1], _alts)
                if snaps:
                    m["snaps"] = snaps
                    # First line pulled (Michael 2026-12-06): the lines above keep only each book's latest pull of a type, so
                    # Monday fill-ins hid the true first pull. Additive field "first": the earliest pull of any snapshot type,
                    # added only when it is earlier than every line shown above. Stored data is unchanged.
                    allc = [c for t in SNAPSHOTS for c in snaps_by.get((gid, pid, okey, t), [])]
                    t0 = min((c["captured_utc"] for c in allc), default=None)
                    if t0 and shown_first and t0 < shown_first:
                        fm, _alts = choose_main([c for c in allc if c["captured_utc"] == t0])
                        m["first"] = {"t": "first", "label": "First", "line": to_float(fm["line"]),
                                      "op": to_float(fm["over_price"]), "up": to_float(fm["under_price"]),
                                      "book": BOOK_NAMES.get(fm["book"], fm["book"]), "cap": fm["captured_utc"]}
                        snap_alt(m["first"], _alts)
                # Line checks for the Line movement panel (Michael 2026-12-13): only the newest check was kept, so a move
                # seen between two checks showed as one line. Additive field "chk" (at most 3: first, a middle one, latest);
                # "snaps" and "first" are unchanged, so signals and searches read the same data as before.
                shown = (m.get("snaps") or []) + ([m["first"]] if m.get("first") else [])
                chk = line_checks(chk_all.get((gid, pid, okey)), g["kickoff_utc"], shown,
                                  m if m.get("lstat") == "ok" else None)
                if chk:
                    m["chk"] = chk
                hist = line_history(chk_all.get((gid, pid, okey)), g["kickoff_utc"], shown,
                                    m if m.get("lstat") == "ok" else None)
                if hist:
                    m["hist"] = hist
                if m.get("lstat") == "ok":
                    if played is True and m.get("act") is not None and m.get("line") is not None:
                        a, ln = m["act"], m["line"]
                        m["res"] = "over" if a > ln else "under" if a < ln else "push"
                    elif played is False:
                        m["res"] = "void"
                        m["rnote"] = dnp_reason
                    else:
                        m["res"] = "pending"
                    # An admin ruling never changes "res" (so the frozen signal features see exactly what they saw before); records read "rr".
                    rr = rulings.get((gid, pid, mid)) if final and m["res"] in ("void", "pending") else None
                    if rr:
                        m["rr"] = rr
                        m["rnote"] = f"Ruled by admin: the {rr.capitalize()} hit. " + (m.get("rnote") or "")
                r["m"][mid] = m
            prow.append(r)

        # Rolling stats (prior games only) and per-market summaries
        an = {}
        for mid, *_ in mkts:
            hist = []
            graded = {"over": 0, "under": 0, "push": 0}
            imp = []
            moves = []
            prev_line_row = None
            for r in prow:
                m = r["m"].get(mid)
                if m is None:
                    continue
                for n in (3, 5):
                    last = hist[-n:]
                    m[f"n{n}"] = len(last)
                    m[f"mean{n}"] = round(mean(last), 2) if last else None
                    m[f"med{n}"] = round(median(last), 2) if last else None
                if m.get("res") in graded:
                    graded[m["res"]] += 1
                    nv = novig_over(m.get("op"), m.get("up"))
                    if nv is not None:
                        imp.append(nv)
                if m.get("line") is not None:
                    if prev_line_row is not None:
                        pm = prev_line_row["m"][mid]
                        moves.append({"from_wk": prev_line_row["wk"], "to_wk": r["wk"], "line_prev": pm["line"],
                                      "line": m["line"], "dline": round(m["line"] - pm["line"], 2),
                                      "act_prev": pm.get("act"),
                                      "resid_prev": (round(pm["act"] - pm["line"], 2)
                                                     if pm.get("act") is not None else None)})
                    prev_line_row = r
                if m.get("act") is not None and r["played"] is True:
                    hist.append(m["act"])
                # Leads: upcoming lines vs recent production
                if (not r["final"] and m.get("line") is not None and parse_iso(r["ko"]) > now
                        and m.get("n5", 0) >= 3):
                    gap = m["line"] - m["mean5"]
                    leads.append({"pid": pid, "mid": mid, "wk": r["wk"], "gid": r["gid"], "line": m["line"],
                                  "book": m.get("book"), "cap": m.get("cap"),
                                  "mean3": m["mean3"], "n3": m["n3"], "mean5": m["mean5"], "n5": m["n5"],
                                  "med5": m["med5"], "gap5": round(gap, 2),
                                  "pct5": round(100 * gap / m["line"], 1) if m["line"] else None})
            n_dec = graded["over"] + graded["under"]
            an[mid] = {"over": graded["over"], "under": graded["under"], "push": graded["push"],
                       "n_graded": n_dec + graded["push"],
                       "over_rate": round(graded["over"] / n_dec, 3) if n_dec else None,
                       "implied_over": round(mean(imp), 3) if imp else None, "n_implied": len(imp),
                       "moves": moves, "n_games": len(hist)}
        rows_out[pid] = prow
        analysis_out[pid] = an

    leads.sort(key=lambda x: -abs(x["pct5"] or 0))

    # Headshot URL from nflverse (latest weekly roster row, else latest stats row). Images load from NFL's CDN.
    shots = {}
    for (gid, g), st in d.stats.items():
        if st.get("headshot_url"):
            shots[g] = (-1, st["headshot_url"])
    for (w, g), rr in d.roster.items():
        if rr.get("headshot_url") and (g not in shots or w > shots[g][0]):
            shots[g] = (w, rr["headshot_url"])

    def headshot(pid):
        url = shots.get(pid, (0, ""))[1]
        return url if url.startswith("https://") else ""

    # Starts per QB in the previous regular season (nflverse game file), for the NQB signal. A QB with no starts gets 0; if the
    # file is missing the field is left off, and the signal then skips that QB rather than guess.
    prior = (read_json(PRIOR_STARTS_PATH, None) or {}).get("starts")
    for p in players.values():
        p.pop("_w", None)
        img = headshot(p["id"])
        if img:
            p["img"] = img
        if prior is not None and p.get("pos") == "QB":
            p["st_prev"] = int(prior.get(p["id"], 0))
    # YAC Spike signal (2026-12-14): [yards after catch, games] for 2023-2025 per WR/TE/RB, from data/yac_history.json (static).
    yh = (read_json(DATA / "yac_history.json", {}) or {}).get("players") or {}
    for p in players.values():
        if p["pos"] in ("WR", "TE", "RB") and p["id"] in yh:
            p["yh"] = yh[p["id"]]

    weeks_with_games = sorted({int(g["week"]) for g in games})
    cur = None
    for g in games:
        if g.get("result", "") == "":
            cur = int(g["week"])
            break
    sources = load_sources()
    if getattr(d, "espn_games", None):
        sources = dict(sources)
        sources["espn_box"] = {"label": "ESPN box scores (finished games until nflverse stats arrive)",
                               "last_updated": "not published by ESPN",
                               "fetched_utc": espn_box.updated_utc() or "",
                               "url": "https://www.espn.com/nfl/scoreboard"}
    gs = read_json(DATA / "game_script.json", {}) or {}
    gs_games = gs.get("games") or {}
    if gs_games:
        sources = dict(sources)
        sources["script"] = {"label": "nflverse play-by-play (game script: time leading / trailing by a big margin)",
                             "last_updated": gs.get("source_updated", "unknown"), "fetched_utc": gs.get("fetched_utc", ""),
                             "url": gs.get("url", "https://github.com/nflverse/nflverse-data/releases/tag/pbp")}

    def scr_out(gid):
        x = gs_games.get(gid)
        if not x:
            return None
        h = x["h"]
        # minutes the home ("h") and away ("a") team led ("l<margin>") or trailed ("t<margin>") by each margin;
        # away is the mirror of home (away leading = home trailing)
        return {"h": h, "a": {("t" if k[0] == "l" else "l") + k[1:]: v for k, v in h.items()}, "min": x.get("min"),
                # game-flow chart (home margin at each score) and per-team pass counts (neutral / by score);
                # see pipeline/script.py for definitions
                "flow": x.get("flow"), "t": x.get("t")}
    def q1_qb(gid, side):
        """QBCH (Michael 2026-11-20): the team's QB for a finished game = the QB with the most 1st-quarter plays (passes,
        sacks, scrambles, runs) in nflverse play-by-play; ties and games with no QB play in Q1 go to the QB who played
        first. Position from nflverse rosters / stats. None until the play-by-play has the game."""
        x = gs_games.get(gid) or {}
        qbs = [e for e in (x.get("q") or {}).get(side) or [] if (d.player_info.get(e[0]) or {}).get("position") == "QB"]
        if not qbs:
            return None
        e = max(qbs, key=lambda e: (e[2], -e[3]))
        return {"id": e[0], "n": (d.player_info.get(e[0]) or {}).get("name") or e[1]}
    wx = load_weather()
    wx_hours = load_weather_hourly()

    def wx_out(gid):
        w = wx.get(gid)
        if not w:
            return None
        keys = ["roof", "note", "fc_fetched_utc", "fc_temp_f", "fc_wind_mph", "fc_gust_mph", "fc_precip_in",
                "fc_precip_prob", "obs_temp_f", "obs_wind_mph", "obs_gust_mph", "obs_precip_in",
                "pre_fetched_utc", "pre_temp_f", "pre_wind_mph", "pre_gust_mph", "pre_precip_in"]
        return {k: w.get(k, "") for k in keys if w.get(k, "") != ""}

    caps_all = read_csv(CAPTURES_PATH)

    # This week's pulls with the lines each one returned (Log tab). Lines are grouped by the exact
    # capture time, which equals the pull's logged time.
    wk_games = {g["game_id"] for g in games if cur is not None and int(g["week"]) == cur}
    # Line checks (pull type "track", 2026-10-29) are left out of the app's pull lists for now so data.json doesn't
    # grow; their lines are kept in data/line_checks/ and not shown yet.
    wk_pulls = [p for p in pull_rows if p["game_id"] in wk_games and ptype(p) not in ("track", "poll")]
    tracked = defaultdict(dict)  # game -> {gsis: [name, slot]}
    for s_ in slots:
        if cur is not None and int(s_["week"]) == cur:
            for g in games:
                if int(g["week"]) == cur and s_["team"] in (g["home_team"], g["away_team"]):
                    tracked[g["game_id"]][s_["gsis_id"]] = [s_["player"], s_["slot"]]
    pull_lines = defaultdict(list)
    for c in caps_all:
        if c["game_id"] in wk_games:
            key = f'{c["game_id"]}|{ptype(c)}|{c["captured_utc"]}'
            gs = c.get("gsis_id") or ""
            if not gs:
                g = games_by_id.get(c["game_id"])
                k = norm_name(c["player_book_name"])
                gs = (name_index.get(g["home_team"], {}).get(k) or name_index.get(g["away_team"], {}).get(k) or "") if g else ""
            pull_lines[key].append([c["player_book_name"], gs, c["market"], BOOK_NAMES.get(c["book"], c["book"]),
                                    to_float(c["line"]), to_float(c["over_price"]), to_float(c["under_price"])])
    last_ok = [p for p in pull_rows if p["status"] == "ok" and ptype(p) == "pregame"]
    credits = next((p["credits_remaining"] for p in reversed(pull_rows) if p.get("credits_remaining")), "")
    runs = []
    for f in sorted((DATA / "runs").glob("*.csv"))[-2:]:
        runs.extend(read_csv(f))
    slots_out = [{"wk": int(s["week"]), "team": s["team"], "slot": s["slot"], "pid": s["gsis_id"],
                  "name": s["player"], "basis": s["basis"], "change": s.get("change_note", ""),
                  "snapshot": s["depth_snapshot"], "frozen": s.get("frozen") == "1"} for s in slots]

    try:  # player updates are optional: a problem here must never stop the build
        updates_out = player_updates(d, slots, players, rows_out, cur, now, log)
    except Exception as ex:
        updates_out = {}
        log.append(f"build: player updates skipped ({type(ex).__name__}: {str(ex)[:80]})")
    try:  # bet-slip links are optional: a problem here must never stop the build
        links_out = bet_links(name_index, games_by_id, now)
    except Exception as ex:
        links_out = {}
        log.append(f"build: bet-slip links skipped ({type(ex).__name__}: {str(ex)[:80]})")
    try:  # other books are optional: a problem here must never stop the build
        books_out = book_lines(name_index, games_by_id, now)
    except Exception as ex:
        books_out = {}
        log.append(f"build: other books skipped ({type(ex).__name__}: {str(ex)[:80]})")
    try:  # coach quote flags are optional: a problem here must never stop the build
        coach_flags = coach_feed.update(players, games, cur, now, log)
    except Exception as ex:
        coach_flags = read_json(DATA / "coach_flags.json", {})
        log.append(f"build: coach quote feed skipped ({type(ex).__name__}: {str(ex)[:80]})")
    out = {
        "generated_utc": iso(now),
        "repo": os.environ.get("GITHUB_REPOSITORY", ""),
        "season": 2026,
        "collection_start_utc": iso(COLLECTION_START_UTC),
        "current_week": cur,
        "weeks": weeks_with_games,
        "markets": [{"id": m[0], "key": m[1], "stat": m[2], "label": m[3], "pos": list(m[4])} for m in MARKETS],
        "players": sorted(players.values(), key=lambda p: (p["team"], p["pos"], p["name"])),
        "rows": rows_out,
        "coach_flags": coach_flags,
        "analysis": analysis_out,
        "slots": slots_out,
        # Top 40 for slotted players, plus up to 40 for extra players (shown only with "All players" on),
        # so extras never push a slotted player's lead off the list.
        "leads": sorted([l for l in leads if not players[l["pid"]].get("extra")][:40]
                        + [l for l in leads if players[l["pid"]].get("extra")][:40],
                        key=lambda x: -abs(x["pct5"] or 0)),
        "games": {g["game_id"]: {"wk": int(g["week"]), "home": g["home_team"], "away": g["away_team"],
                                 "ko": g["kickoff_utc"], "final": g.get("result", "") != "",
                                 "type": g.get("game_type", ""), "loc": g.get("location", ""),
                                 "stadium": g.get("stadium", ""), "wx": wx_out(g["game_id"]),
                                 # hourly forecast for the Weather page: current week only, to keep data.json small
                                 **({"wxh": wx_hours[g["game_id"]]} if int(g["week"]) == cur and g["game_id"] in wx_hours else {}),
                                 # final score (nflverse schedule), only once the game is final; used for game-script research tabs
                                 "as": _int_or_none(g.get("away_score")) if g.get("result", "") != "" else None,
                                 "hs": _int_or_none(g.get("home_score")) if g.get("result", "") != "" else None,
                                 "scr": scr_out(g["game_id"]),
                                 # nflverse spread_line: points the HOME team is favored by (negative = home underdog); None if not posted.
                                 # Once the game has kicked off: the value read at the last update before kickoff (spread_lock).
                                 "spread": spread_lock.spread_for(g, locks),
                                 # nflverse total_line (game over/under), None if not posted; shown in the Board's game header
                                 "total": totals.get(g["game_id"]),
                                 # starting QBs from the nflverse game file (a post-game record, so only for final games):
                                 # {"id": gsis id, "n": name} for the home ("hq") and away ("aq") team; used by the QBCH signal
                                 "hq": _starter(g, "home") if g.get("result", "") != "" else None,
                                 "aq": _starter(g, "away") if g.get("result", "") != "" else None,
                                 # QB with the most 1st-quarter plays (play-by-play; see q1_qb); what QBCH uses for "last game's QB"
                                 "hq1": q1_qb(g["game_id"], "h") if g.get("result", "") != "" else None,
                                 "aq1": q1_qb(g["game_id"], "a") if g.get("result", "") != "" else None} for g in games},
        "defrank": {pos: {mid: {t: list(v) for t, v in cur.get((pos, col), {}).items()}
                          for mid, _ok, col, _l, poss in MARKETS if pos in poss}
                    for pos in ("QB", "RB", "WR", "TE") for cur in [dranks.current()]},
        "sources": sources,
        "odds": {"captures": sum(1 for c in caps_all if ptype(c) == "pregame"),
                 "snapshot_captures": sum(1 for c in caps_all if ptype(c) != "pregame"),
                 "games_captured": len({p["game_id"] for p in last_ok}),
                 "last_capture_utc": max((p["attempted_utc"] for p in last_ok), default=""),
                 "credits_remaining": credits},
        "pull_log": [p for p in pull_rows if ptype(p) not in ("track", "poll")][-300:],
        "week_pulls": {"week": cur, "pulls": wk_pulls, "lines": pull_lines,
                       "tracked": {g: [[pid, v[0], v[1]] for pid, v in t.items()] for g, t in tracked.items()}},
        "unmatched": unmatched[-100:],
        "runs": runs[-150:],
        "links": links_out,
        "books": books_out,
        "updates": updates_out,
    }
    from .frozen_leads import update as update_frozen
    # Save pregame evidence before publishing. No decision is reconstructed after kickoff.
    out["frozen_research"] = update_frozen(d, players, rows_out, now)
    # Full feature snapshots stay in the audit ledger, not the site's payload.
    out["frozen_research"] = {**out["frozen_research"], "records": {
        k: {a: b for a, b in v.items() if a != "feature_snapshot"}
        for k, v in out["frozen_research"]["records"].items()}}
    from .challenger import update as update_challenger
    # T13 (challenger) is retired: existing ledgers are republished, no new decisions are logged.
    out['challenger'] = update_challenger(d, players, rows_out, now, log=False)
    # Descriptive learning slices reuse immutable pregame ledgers. They do not change
    # model inputs, fitted weights, qualifying decisions or odds-api calls.
    from .challenger_diagnostics import build_diagnostics
    from .challenger import ROOT as CHALLENGER_ROOT
    frozen_records = read_json(DATA/'frozen_leads.json', {}).get('records', {})
    challenger_records = {}
    for ledger in sorted((CHALLENGER_ROOT/'ledgers').glob('*.json')):
        for key, value in read_json(ledger, {}).get('records', {}).items():
            challenger_records.setdefault(key, value)
    out['challenger_diagnostics'] = build_diagnostics(out, frozen_records, challenger_records)
    from .challenger_theses import weekly_rollup
    out['research_theses'] = weekly_rollup(diagnostics=out['challenger_diagnostics'])
    try:  # expected line for the outlier pop-up; the pop-up falls back to its older list without it
        from . import expected
        out["expected"] = expected.build(d, players, rows_out, cur, now, log)
    except Exception as ex:
        out["expected"] = {}
        log.append(f"expected lines: skipped ({type(ex).__name__}: {str(ex)[:80]})")
    try:  # the yardage pop-up's lower half; it keeps its older list without this
        from . import why
        gaps = why.build(out, log)
        from . import line_flags
        line_flags.update(out, gaps, log, now=now)
    except Exception as ex:
        log.append(f"why: skipped ({type(ex).__name__}: {str(ex)[:80]})")
    write_json(OUT_PATH, out, compact=True)
    # tiny "data changed" stamp: the app checks this every 5 minutes and downloads data.json only when it differs
    (OUT_PATH.parent / "stamp.txt").write_text(out["generated_utc"] + "\n", encoding="utf-8")
    log.append(f"build: {len(players)} players ({n_extra} extra, with lines but not slotted), {len(slots)} slot rows, {len(leads)} leads, "
               f"{len(unmatched)} unmatched lines, {d.unmapped_snaps} unmapped snap rows")
    return out
