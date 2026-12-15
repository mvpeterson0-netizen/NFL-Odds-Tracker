"""Second, separate rebuild of the top 25 candidates from the raw files. Imports nothing from build/factors/run/review;
the only thing read from them is review.json (rule names and the numbers to compare against). 2023-25 lines come from the
raw odds responses, 2026 from prop_captures.csv, stats and snaps from nflverse, and "20+ yard catch" from play-by-play.

    python -m research.signal_mining.verify_top      # after review
"""
from __future__ import annotations

import csv, gzip, io, json, re, sys, unicodedata
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE, OUT = Path("/tmp/nfl_cache"), Path("/tmp/signal_mining")
SEASONS = (2023, 2024, 2025, 2026)
MK = {"player_receptions": "rec", "player_reception_yds": "rec_yds", "player_rush_yds": "rush_yds", "player_pass_yds": "pass_yds"}
STAT = {"rec": "receptions", "rec_yds": "receiving_yards", "rush_yds": "rushing_yards", "pass_yds": "passing_yards"}


def rows(p):
    return list(csv.DictReader(open(p, encoding="utf-8-sig")))


def f(x):
    return float(x) if x not in (None, "", "NA") else None


def plain(s):
    return unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()


def norm(s):
    s = plain(s)
    s = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b\.?", "", s.lower())
    return re.sub(r"[^a-z]", "", s)


def implied(a):
    return -a / (-a + 100) if a < 0 else 100 / (a + 100)


ALLG = rows(CACHE / "games.csv")
G = {r["game_id"]: r for r in ALLG if r["game_type"] == "REG" and 2022 <= int(r["season"]) <= 2026}
WX = {r["game_id"]: r for r in rows(ROOT / "data" / "weather.csv")}
surf = {}
for r in sorted(G.values(), key=lambda r: (int(r["season"]), int(r["week"]))):
    if r["surface"].strip():
        surf[r["stadium_id"]] = r["surface"].strip()
STATS, SNAPS, PFR, ROST = {}, {}, {}, defaultdict(list)
for s in range(2022, 2027):
    for r in rows(CACHE / f"stats_{s}.csv"):
        if r["season_type"] == "REG":
            STATS[s, int(r["week"]), r["player_id"]] = r
    for r in rows(CACHE / f"roster_{s}.csv"):
        if r.get("gsis_id") and r.get("game_type", "REG") == "REG":
            ROST[s, r["gsis_id"]].append(r)
            if r.get("pfr_id"):
                PFR[r["gsis_id"]] = r["pfr_id"]
    for r in rows(CACHE / f"snaps_{s}.csv"):
        if r["game_type"] == "REG" and (f(r["offense_snaps"]) or 0) > 0:
            SNAPS[s, int(r["week"]), r["pfr_player_id"]] = r
LONG20 = set()
for s in range(2022, 2027):
    for r in csv.DictReader(io.TextIOWrapper(gzip.open(CACHE / f"pbp_{s}.csv.gz"), encoding="utf-8")):
        if r["season_type"] == "REG" and r["complete_pass"] == "1" and (f(r["receiving_yards"]) or 0) >= 20:
            LONG20.add((s, int(r["week"]), r["receiver_player_id"]))


def game_log(pid):
    out = []
    for s in range(2022, 2027):
        for w in range(1, 19):
            st, sn = STATS.get((s, w, pid)), SNAPS.get((s, w, PFR.get(pid, "")))
            if st is None and sn is None:
                continue
            team = st["team"] if st else sn["team"]
            out.append(dict(s=s, w=w, team=team, st=st, snap=100 * f(sn["offense_pct"]) if sn else None))
    return out


LOGC = {}


def log(pid):
    if pid not in LOGC:
        LOGC[pid] = game_log(pid)
    return LOGC[pid]


def val(e, col):
    return (f(e["st"].get(col)) or 0.0) if e["st"] else 0.0


# ---------------- posted lines ----------------
names = {}
for (s, pid), rr in ROST.items():
    for r in rr:
        names.setdefault((s, r["team"]), {}).setdefault(norm(r["full_name"]), set()).add(pid)
unmatched = []


def match(s, teams, name, w):
    name = plain(name)
    hits = set().union(*(names.get((s, t), {}).get(norm(name), set()) for t in teams))
    if len(hits) != 1:      # nickname / spelling: same last name and first initial on either roster
        parts = re.sub(r"\b(jr|sr|ii|iii|iv|v)\b\.?", "", name.lower()).split()
        last = re.sub(r"[^a-z]", "", "".join(parts[1:]))
        hits = set()
        for t in teams:
            for k, v in names.get((s, t), {}).items():
                if k.endswith(last) and k[0] == norm(name)[0]:
                    hits |= v
    if len(hits) > 1:       # two players with one name: keep the one rostered on either team that week
        hits = {h for h in hits if any(int(r["week"]) == w and r["team"] in teams for r in ROST[s, h])}
    return hits.pop() if len(hits) == 1 else None


LINES = {}      # (season, gid, pid, mid) -> (line, over, under, book)
for s in (2023, 2024, 2025):
    for gid, g in G.items():
        if int(g["season"]) != s:
            continue
        books = []
        for sub in ("odds", "odds_rec"):
            p = ROOT / "data" / f"history_{s}" / sub / f"{gid}.json"
            if p.exists():
                books += json.load(open(p))["response"]["data"].get("bookmakers", [])
        for book in ("fanduel", "draftkings"):          # DraftKings written last, so it wins
            pts = defaultdict(lambda: defaultdict(dict))
            for b in books:
                if b["key"] == book:
                    for m in b["markets"]:
                        if m["key"] in MK:
                            for o in m["outcomes"]:
                                pts[o["description"], MK[m["key"]]][o["point"]][o["name"]] = o["price"]
            for (name, mid), pp in pts.items():
                pid = match(s, (g["home_team"], g["away_team"]), name, int(g["week"]))
                if not pid:
                    unmatched.append((s, name)); continue
                both = {k: v for k, v in pp.items() if len(v) == 2} or pp
                k = min(both, key=lambda k: (abs(implied(both[k].get("Over", -110)) - implied(both[k].get("Under", -110))), k))
                LINES[s, gid, pid, mid] = (float(k), both[k].get("Over"), both[k].get("Under"), book)
first = {}
for r in rows(ROOT / "data" / "prop_captures.csv"):
    if r["pull_type"] == "pregame" and r["captured_utc"] < r["kickoff_utc"] and r["market"] in MK \
            and r["book"] in ("draftkings", "fanduel") and r["game_id"] in G:
        g = G[r["game_id"]]
        pid = r["gsis_id"] or match(2026, (g["home_team"], g["away_team"]), r["player_book_name"], int(g["week"]))
        if not pid:
            unmatched.append((2026, r["player_book_name"])); continue
        k = (r["game_id"], pid, MK[r["market"]], r["book"])
        if k not in first or r["captured_utc"] < first[k]["captured_utc"]:
            first[k] = r
for book in ("fanduel", "draftkings"):
    for (gid, pid, mid, b), r in first.items():
        if b == book and gid in G and int(G[gid]["week"]) <= 14:
            LINES[2026, gid, pid, mid] = (float(r["line"]), f(r["over_price"]), f(r["under_price"]), book)


def position(s, w, pid):
    st = STATS.get((s, w, pid))
    p = st["position"] if st else ROST[s, pid][-1]["position"] if ROST.get((s, pid)) else ""
    if p not in ("QB", "RB", "FB", "WR", "TE") and ROST.get((s, pid)):
        p = ROST[s, pid][-1]["position"]
    return "RB" if p == "FB" else p


def team_of(s, w, gid, pid):
    g = G[gid]
    both = (g["home_team"], g["away_team"])
    st, sn = STATS.get((s, w, pid)), SNAPS.get((s, w, PFR.get(pid, "")))
    for t in ((st or {}).get("team"), (sn or {}).get("team")):
        if t in both:
            return t
    rr = sorted(ROST.get((s, pid), []), key=lambda r: abs(int(r["week"]) - w))
    return next((r["team"] for r in rr if r["team"] in both), None)


PROPS = []
for (s, gid, pid, mid), (line, op, up, book) in LINES.items():
    w = int(G[gid]["week"])
    team, pos = team_of(s, w, gid, pid), position(s, w, pid)
    if not team or pos not in ("QB", "RB", "WR", "TE"):
        continue
    st, sn = STATS.get((s, w, pid)), SNAPS.get((s, w, PFR.get(pid, "")))
    act = (f(st[STAT[mid]]) or 0.0) if st else 0.0 if sn else None
    res = "void" if act is None else "over" if act > line else "under" if act < line else "push"
    PROPS.append(dict(s=s, w=w, gid=gid, pid=pid, mid=mid, line=line, op=op, up=up, team=team, pos=pos, act=act, res=res))
GRADED = [p for p in PROPS if p["res"] in ("over", "under") and (p["op"] is not None or p["up"] is not None)]

# ---------------- team tables ----------------
tg = defaultdict(list)                       # (season, team) -> games in week order
for gid, g in sorted(G.items(), key=lambda kv: int(kv[1]["week"])):
    for t in (g["home_team"], g["away_team"]):
        tg[int(g["season"]), t].append(gid)


def done(s, t, w):
    return [x for x in tg[s, t] if int(G[x]["week"]) < w and G[x]["home_score"] != ""]


def margin(gid, t):
    g = G[gid]
    return (int(g["home_score"]) - int(g["away_score"])) * (1 if t == g["home_team"] else -1)


def covered(gid, t):
    g = G[gid]
    return margin(gid, t) - float(g["spread_line"]) * (1 if t == g["home_team"] else -1) > 0


yds_allowed, attempts = defaultdict(float), defaultdict(float)
for (s, w, pid), st in STATS.items():
    gid = next((x for x in tg[s, st["team"]] if int(G[x]["week"]) == w), None)
    if gid is None:
        continue
    opp = G[gid]["away_team"] if st["team"] == G[gid]["home_team"] else G[gid]["home_team"]
    yds_allowed[gid, opp, "pass"] += f(st["passing_yards"]) or 0
    yds_allowed[gid, opp, "rush"] += f(st["rushing_yards"]) or 0
    attempts[gid, st["team"]] += f(st["attempts"]) or 0
RANK = {}


def quarter(s, w, kind, team):
    if (s, w, kind) not in RANK:
        v = {}
        for (ss, t) in list(tg):
            past = done(ss, t, w) if ss == s else []
            if len(past) >= 3:
                v[t] = sum(yds_allowed[x, t, kind] for x in past) / len(past)
        order = sorted(v, key=lambda t: (v[t], t))
        RANK[s, w, kind] = {t: "tough" if i < len(order) / 4 else "soft" if i >= len(order) * 3 / 4 else "" for i, t in enumerate(order)}
    return RANK[s, w, kind].get(team)


# ---------------- line history and teammates ----------------
hist, onteam, has_line = defaultdict(list), defaultdict(dict), defaultdict(set)
for p in sorted(PROPS, key=lambda p: (p["s"], p["w"])):
    hist[p["s"], p["pid"], p["mid"]].append(p)
    onteam[p["gid"], p["team"], p["mid"]][p["pid"]] = p["line"]
    has_line[p["gid"], p["team"]].add((p["pid"], p["pos"]))
starts = defaultdict(list)
for r in ALLG:
    if r["game_type"] == "REG" and r["home_score"] != "":
        for q in (r["home_qb_id"], r["away_qb_id"]):
            starts[q].append((int(r["season"]), int(r["week"])))


def before(p):
    return [e for e in log(p["pid"]) if (e["s"], e["w"]) < (p["s"], p["w"])]


def recent_snap(pid, p):
    h = [e for e in log(pid) if (e["s"], e["w"]) < (p["s"], p["w"]) and e["snap"] is not None]
    x = [e["snap"] for e in h if e["team"] == p["team"]][-3:] or [e["snap"] for e in h][-3:]
    return sum(x) / len(x) if x else -1


def cond(name, p):
    s, w, gid, pid, mid, t = p["s"], p["w"], p["gid"], p["pid"], p["mid"], p["team"]
    g = G[gid]
    home = t == g["home_team"]
    opp = g["away_team"] if home else g["home_team"]
    neutral = g["location"] == "Neutral"
    outdoor = g["roof"] in ("outdoors", "open")
    total = f(g["total_line"])
    spread = f(g["spread_line"])
    fav = None if spread is None else spread if home else -spread
    temp, wind = f(g["temp"]), f(g["wind"])
    if s == 2026:
        temp = temp if temp is not None else f(WX.get(gid, {}).get("obs_temp_f"))
        wind = wind if wind is not None else f(WX.get(gid, {}).get("obs_wind_mph"))
    prev = done(s, t, w)[-1] if done(s, t, w) else None
    if name == "home": return home and not neutral
    if name == "away": return not home and not neutral
    if name == "neutral": return neutral
    if name == "outdoors": return outdoor
    if name == "indoors": return g["roof"] in ("dome", "closed")
    if name == "grass": return (g["surface"].strip() or surf.get(g["stadium_id"], "")) == "grass"
    if name == "prime": return g["gametime"] >= "19:00"
    if name == "wk5_9": return 5 <= w <= 9
    if name == "wk10_14": return 10 <= w <= 14
    if name == "wk15_18": return w >= 15
    if name == "wind10": return outdoor and wind is not None and wind >= 10
    if name == "wind15": return outdoor and wind is not None and wind >= 15
    if name == "cold40": return outdoor and temp is not None and temp <= 40
    if name == "tot_lt41": return total is not None and total < 41
    if name == "tot_gt47": return total is not None and total > 47
    if name == "dog7": return fav is not None and fav <= -7
    if name == "fav3": return fav is not None and fav >= 3
    if name == "fav7": return fav is not None and fav >= 7
    if name == "close": return fav is not None and abs(fav) <= 2.5
    if name == "rest_long": return int(g["home_rest" if home else "away_rest"]) >= 10
    if name == "won14": return prev is not None and margin(prev, t) >= 14
    if name in ("cov_yes", "cov_no"): return prev is not None and G[prev]["spread_line"] != "" and \
        (covered(prev, t) if name == "cov_yes" else margin(prev, t) - float(G[prev]["spread_line"]) * (1 if t == G[prev]["home_team"] else -1) < 0)
    if name == "ocov_yes":
        x = done(s, opp, w)
        return bool(x) and G[x[-1]]["spread_line"] != "" and covered(x[-1], opp)
    if name == "pd_tough": return quarter(s, w, "pass", opp) == "tough"
    if name == "pd_soft": return quarter(s, w, "pass", opp) == "soft"
    if name == "rd_tough": return quarter(s, w, "rush", opp) == "tough"
    if name == "rd_soft": return quarter(s, w, "rush", opp) == "soft"
    if name == "opp_pa_hi":
        x = done(s, opp, w)
        return len(x) >= 3 and sum(int(G[y]["away_score" if opp == G[y]["home_team"] else "home_score"]) for y in x) / len(x) >= 26
    if name in ("tm_ps_hi", "tm_pass_hi"):
        x = done(s, t, w)
        if len(x) < 3: return False
        if name == "tm_pass_hi": return sum(attempts[y, t] for y in x) / len(x) >= 36
        return sum(int(G[y]["home_score" if t == G[y]["home_team"] else "away_score"]) for y in x) / len(x) >= 26
    if name.startswith("qbgap") or name == "oqb_lo":
        own = onteam.get((gid, t, "pass_yds"), {}).values()
        oth = onteam.get((gid, opp, "pass_yds"), {}).values()
        a, b = (max(own) if own else None), (max(oth) if oth else None)
        if name == "oqb_lo": return b is not None and b <= 199.5
        if a is None or b is None: return False
        return a - b >= 30 if name == "qbgap_own30" else b - a >= 30 if name == "qbgap_opp30" else abs(a - b) >= 30
    if name == "qb_vet":
        q = g["home_qb_id" if home else "away_qb_id"]
        return bool(q) and sum(x < (s, w) for x in starts[q]) >= 48
    if name == "vet7":
        rr = ROST.get((s, pid))
        return bool(rr) and f(rr[-1]["years_exp"]) is not None and f(rr[-1]["years_exp"]) >= 7
    if name in ("slot1", "slot2"):
        same = [x for x, pos in has_line[gid, t] if pos == p["pos"]]
        order = sorted(same, key=lambda x: (-recent_snap(x, p), x))
        return order.index(pid) + 1 == int(name[-1])
    if name == "mate_top_gone":
        if mid not in ("rec", "rec_yds", "pass_yds") or prev is None: return False
        old, now = onteam.get((prev, t, "rec_yds"), {}), onteam.get((gid, t, "rec_yds"), {})
        if not old or not now: return False
        top = max(old, key=lambda k: (old[k], k))
        return top != pid and top not in {x for x, _ in has_line[gid, t]}
    if name in ("lm3_up15", "lm3_dn15", "lp_miss50"):
        past = [q for q in hist[s, pid, mid] if q["w"] < w]
        if name == "lp_miss50":
            return bool(past) and past[-1]["res"] in ("over", "under") and (past[-1]["act"] - past[-1]["line"]) / past[-1]["line"] <= -0.5
        if len(past) < 3: return False
        m = sum(q["line"] for q in past[-3:]) / 3
        x = (p["line"] - m) / m
        return x >= 0.15 if name == "lm3_up15" else x <= -0.15
    h = before(p)
    rec_mkt = mid in ("rec", "rec_yds")
    if name == "long1": return rec_mkt and bool(h) and (h[-1]["s"], h[-1]["w"], pid) in LONG20
    if name == "nolong3": return rec_mkt and len(h) >= 3 and not any((e["s"], e["w"], pid) in LONG20 for e in h[-3:])
    if name == "zero1": return rec_mkt and bool(h) and val(h[-1], "receptions") == 0
    if name == "tsh_lo": return rec_mkt and len(h) >= 3 and sum(100 * val(e, "target_share") for e in h[-3:]) / 3 <= 12
    if name == "tsh_up":
        return rec_mkt and len(h) >= 4 and 100 * (val(h[-1], "target_share") - sum(val(e, "target_share") for e in h[-4:-1]) / 3) >= 8
    if name in ("adot_lo", "ypc_hi"):
        if not rec_mkt: return False
        if name == "adot_lo":
            tgt = sum(val(e, "targets") for e in h[-8:])
            return tgt >= 10 and sum(val(e, "receiving_air_yards") for e in h[-8:]) / tgt <= 7
        c = sum(val(e, "receptions") for e in h)
        return c >= 20 and sum(val(e, "receiving_yards") for e in h) / c >= 13
    if name in ("snap_up", "snap_dn"):
        x = [e["snap"] for e in h if e["s"] == s and e["snap"] is not None]
        if len(x) < 4: return False
        d = sum(x[-2:]) / 2 - sum(x[:-2]) / (len(x) - 2)
        return d >= 10 if name == "snap_up" else d <= -10
    if name == "back3":
        mine = [e for e in h if e["s"] == s and e["team"] == t]
        return bool(mine) and sum(mine[-1]["w"] < int(G[x]["week"]) < w for x in tg[s, t]) >= 3
    raise SystemExit(f"no independent definition for {name}")


def payout(a):
    return a / 100 if a > 0 else 100 / -a


def profit(p, side):
    price = p["op"] if side == "over" else p["up"]
    return None if price is None else payout(price) if p["res"] == side else -1.0


def main():
    R = json.load(open(OUT / "review.json"))
    top = [r for r in R if r["id"] == r["group_lead"]][:25]
    base = {}
    for side in ("over", "under"):
        acc = defaultdict(list)
        for p in GRADED:
            x = profit(p, side)
            if x is not None:
                acc[p["s"], p["pos"], p["mid"]].append(x)
        base[side] = {k: sum(v) / len(v) for k, v in acc.items()}
    print(f"raw rebuild: {len(PROPS)} posted lines, {len(GRADED)} graded; {len(unmatched)} raw lines with no roster match")
    result = {}
    for r in top:
        sl, pos = r["market_and_pos"].rsplit(" ", 1)
        mids = sl.split("+")
        poss = ("RB", "WR", "TE") if pos == "all" and "pass_yds" not in mids and "rush_yds" not in mids else \
               ("RB", "QB") if pos == "all" else (pos,)
        side = r["side"].lower()
        ids = r["rule"].split(" & ")
        got = [p for p in GRADED if p["mid"] in mids and p["pos"] in poss and profit(p, side) is not None
               and all(cond(n, p) for n in ids)]
        n = len(got)
        w = sum(p["res"] == side for p in got)
        roi = 100 * sum(profit(p, side) for p in got) / n
        ex = 100 * sum(profit(p, side) - base[side][p["s"], p["pos"], p["mid"]] for p in got) / n
        d = dict(bets=n, wins=w, losses=n - w, roi=round(roi, 1), excess_roi=round(ex, 1), games=len({p["gid"] for p in got}))
        same = n == r["bets"] and w == r["wins"] and abs(roi - r["roi"]) <= 0.15
        d["status"] = "exact" if same else "close" if abs(n - r["bets"]) <= max(2, .03 * r["bets"]) and abs(roi - r["roi"]) <= 3 else "DIFFERS"
        result[r["id"]] = d
        print(f"{r['id']:7} table {r['bets']:4} {r['wins']}-{r['losses']} roi {r['roi']:6.1f} ex {r['excess_roi']:6.1f} | raw {n:4} {w}-{n-w} "
              f"roi {roi:6.1f} ex {ex:6.1f} | {d['status']}")
    json.dump(result, open(OUT / "verify_top.json", "w"))


if __name__ == "__main__":
    main()
