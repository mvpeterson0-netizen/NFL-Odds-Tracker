"""Factor library for signal mining: yes/no conditions fixed before any result is looked at.

    python -m research.signal_mining.factors     # reads table.pkl, writes matrix.pkl, coverage.csv, FACTORS.md

A factor that lacks its input (no earlier game, no QB line that season, ...) is False. The search uses at most one
factor from each `family`, because factors in a family are nested or cannot both be true.
"""
from __future__ import annotations

import csv, pickle
from collections import defaultdict
from datetime import date
from pathlib import Path

from research.signal_mining.build import CACHE, OUT, MKTS, rd

HERE = Path(__file__).resolve().parent
REC, RUSH, PASS = ("rec", "rec_yds"), ("rush_yds",), ("pass_yds",)
ALL = MKTS
# line-size cut-offs differ by market: (small <=, mid-or-higher >=, high >=, very high >=)
LINE = {"rec": (2.5, 3.5, 4.5, 5.5), "rec_yds": (19.5, 29.5, 45.5, 60.5), "rush_yds": (24.5, 39.5, 54.5, 69.5),
        "pass_yds": (199.5, 219.5, 239.5, 259.5)}
BIG = {"rec": 8, "rec_yds": 100, "rush_yds": 100, "pass_yds": 300}
TURF_NOT = {"grass"}

FACTORS = []   # (id, group, family, label, markets, hindsight, fn)


def F(fid, group, family, label, fn, markets=ALL, hind=False):
    FACTORS.append((fid, group, family, label, markets, hind, fn))


def has(*keys):
    """Wrap a test so that a missing input gives False."""
    def deco(test):
        def fn(c):
            return all(c.get(k) is not None for k in keys) and bool(test(c))
        return fn
    return deco


def ge(k, v):
    return has(k)(lambda c: c[k] >= v)


def le(k, v):
    return has(k)(lambda c: c[k] <= v)


def flag(k):
    return lambda c: bool(c.get(k))


# ---------------- game environment (hindsight: nflverse closing-type spread and total) ----------------
for fid, fam, lab, fn in [
    ("tot_gt50", "tot_hi", "Game total over 50", has("total")(lambda c: c["total"] > 50)),
    ("tot_gt47", "tot_hi", "Game total over 47", has("total")(lambda c: c["total"] > 47)),
    ("tot_lt41", "tot_hi", "Game total under 41", has("total")(lambda c: c["total"] < 41)),
    ("tot_lt38", "tot_hi", "Game total under 38", has("total")(lambda c: c["total"] < 38)),
    ("fav3", "spread", "Team favored by 3+", ge("fav", 3)),
    ("fav7", "spread", "Team favored by 7+", ge("fav", 7)),
    ("dog3", "spread", "Team underdog by 3+", le("fav", -3)),
    ("dog7", "spread", "Team underdog by 7+", le("fav", -7)),
    ("close", "spread", "Spread 2.5 or smaller", has("fav")(lambda c: abs(c["fav"]) <= 2.5)),
    ("imp_ge26", "implied", "Team implied points 26+", ge("imp", 26)),
    ("imp_ge24", "implied", "Team implied points 24+", ge("imp", 24)),
    ("imp_le20", "implied", "Team implied points 20 or less", le("imp", 20)),
    ("imp_le17", "implied", "Team implied points 17.5 or less", le("imp", 17.5)),
]:
    F(fid, "Game line", fam, lab, fn, hind=True)

# ---------------- this prop's line and price ----------------
for i, (fid, lab) in enumerate([("line_small", "Small line (rec <=2.5, rec yds <=19.5, rush <=24.5, pass <=199.5)"),
                                ("line_mid", "Line at least mid (rec 3.5+, rec yds 29.5+, rush 39.5+, pass 219.5+)"),
                                ("line_high", "High line (rec 4.5+, rec yds 45.5+, rush 54.5+, pass 239.5+)"),
                                ("line_vhigh", "Very high line (rec 5.5+, rec yds 60.5+, rush 69.5+, pass 259.5+)")]):
    F(fid, "Line and price", "line_size", lab,
      (lambda j: (lambda c: c["line"] <= LINE[c["mid"]][0]) if j == 0 else (lambda c: c["line"] >= LINE[c["mid"]][j]))(i))
F("over_juiced", "Line and price", "price_over", "Over price -130 or worse", le("op", -130))
F("over_plus", "Line and price", "price_over", "Over price +100 or better", ge("op", 100))
F("under_juiced", "Line and price", "price_under", "Under price -130 or worse", le("up", -130))
F("under_plus", "Line and price", "price_under", "Under price +100 or better", ge("up", 100))

# ---------------- line movement game to game ----------------
for fid, lab, fn in [("lm_up10", "Line up 10%+ from his last game", ge("lchg", 0.10)),
                     ("lm_up20", "Line up 20%+ from his last game", ge("lchg", 0.20)),
                     ("lm_dn10", "Line down 10%+ from his last game", le("lchg", -0.10)),
                     ("lm_dn20", "Line down 20%+ from his last game", le("lchg", -0.20)),
                     ("lm_same", "Line same as his last game", has("lchg")(lambda c: c["lchg"] == 0))]:
    F(fid, "Line movement", "line_chg", lab, fn)
F("lm3_up15", "Line movement", "line_chg3", "Line 15%+ above his average of last 3 lines", ge("lchg3", 0.15))
F("lm3_dn15", "Line movement", "line_chg3", "Line 15%+ below his average of last 3 lines", le("lchg3", -0.15))
F("vs_avg_hi", "Line movement", "vs_avg", "Line 20%+ above his last-5-game average", ge("lva", 0.20))
F("vs_avg_lo", "Line movement", "vs_avg", "Line 20%+ below his last-5-game average", le("lva", -0.20))
F("vs_l3_above", "Line movement", "vs_l3", "Line above each of his last 3 games", flag("above3"))
F("vs_l3_below", "Line movement", "vs_l3", "Line below each of his last 3 games", flag("below3"))

# ---------------- quarterbacks (passing lines exist 2025-26 only) ----------------
F("qb_hi", "QB", "own_qb", "Own QB pass line 249.5+", ge("qbl", 249.5))
F("qb_lo", "QB", "own_qb", "Own QB pass line 199.5 or lower", le("qbl", 199.5))
F("oqb_hi", "QB", "opp_qb", "Opposing QB pass line 249.5+", ge("oqbl", 249.5))
F("oqb_lo", "QB", "opp_qb", "Opposing QB pass line 199.5 or lower", le("oqbl", 199.5))
F("qbgap30", "QB", "qb_gap", "QB pass lines 30+ apart (either way)", has("qgap")(lambda c: abs(c["qgap"]) >= 30))
F("qbgap_own30", "QB", "qb_gap", "Own QB line 30+ higher than opposing QB", ge("qgap", 30))
F("qbgap_opp30", "QB", "qb_gap", "Own QB line 30+ lower than opposing QB", le("qgap", -30))
F("qbgap_small", "QB", "qb_gap", "QB pass lines within 10", has("qgap")(lambda c: abs(c["qgap"]) <= 10))
F("qb_up15", "QB", "qb_chg", "Own QB line up 15+ yards from his last one", ge("qchg", 15))
F("qb_dn15", "QB", "qb_chg", "Own QB line down 15+ yards from his last one", le("qchg", -15))
F("qb_new", "QB", "qb_new", "QB differs from team's previous game", flag("qbnew"))
F("qb_green", "QB", "qb_exp", "QB has fewer than 8 career regular-season starts", has("qbstarts")(lambda c: c["qbstarts"] < 8))
F("qb_vet", "QB", "qb_exp", "QB has 48+ career regular-season starts", ge("qbstarts", 48))

# ---------------- usage ----------------
F("snap_hi", "Usage", "snap", "Averaged 75%+ of snaps, last 3 games", ge("snap3", 75))
F("snap_lo", "Usage", "snap", "Averaged under 50% of snaps, last 3 games", has("snap3")(lambda c: c["snap3"] < 50))
F("snap_up", "Usage", "snap_tr", "Snap share trend up 10+ points (last 2 vs earlier, this season)", ge("snaptr", 10))
F("snap_dn", "Usage", "snap_tr", "Snap share trend down 10+ points (last 2 vs earlier, this season)", le("snaptr", -10))
F("snap_drop", "Usage", "snap_last", "Last game snaps 20+ points under the 3 before", le("snaplast", -20))
F("tsh_hi", "Usage", "tshare", "Target share 25%+, last 3 games", ge("tsh3", 25), REC)
F("tsh_lo", "Usage", "tshare", "Target share 12% or less, last 3 games", le("tsh3", 12), REC)
F("tsh_up", "Usage", "tshare_tr", "Last-game target share 8+ points above the 3 before", ge("tshtr", 8), REC)
F("tsh_dn", "Usage", "tshare_tr", "Last-game target share 8+ points below the 3 before", le("tshtr", -8), REC)
F("tgt_10", "Usage", "tgt_last", "10+ targets last game", ge("tgt1", 10), REC)
F("tgt_2", "Usage", "tgt_last", "2 or fewer targets last game", le("tgt1", 2), REC)
F("car_hi", "Usage", "carries", "15+ carries a game, last 3", ge("car3", 15), RUSH)
F("car_lo", "Usage", "carries", "7 or fewer carries a game, last 3", le("car3", 7), RUSH)
F("adot_hi", "Usage", "adot", "aDOT 12+ (last 8 games)", ge("adot", 12), REC)
F("adot_lo", "Usage", "adot", "aDOT 7 or less (last 8 games)", le("adot", 7), REC)
F("wopr_hi", "Usage", "wopr", "WOPR 0.60+ (last 3 games)", ge("wopr", 0.60), REC)
F("wopr_lo", "Usage", "wopr", "WOPR 0.25 or less (last 3 games)", le("wopr", 0.25), REC)
F("ypc_hi", "Player", "ypc", "Yards per catch 13+ (since 2022, 20+ catches)", ge("ypc", 13), REC)
F("ypc_lo", "Player", "ypc", "Yards per catch 9 or less (since 2022, 20+ catches)", le("ypc", 9), REC)
F("cr_hi", "Player", "catch_rate", "Catch rate 75%+ (last 8 games)", ge("crate", 0.75), REC)
F("cr_lo", "Player", "catch_rate", "Catch rate 58% or less (last 8 games)", le("crate", 0.58), REC)

# ---------------- recent results ----------------
F("zero5", "Recent form", "zero", "A 0-catch game in his last 5 games played", flag("zero5"), REC)
F("zero1", "Recent form", "zero_last", "0 catches last game", flag("zero1"), REC)
F("last_2x", "Recent form", "last_vs_line", "Last game was 2x today's line or more", ge("r1", 2.0))
F("last_half", "Recent form", "last_vs_line", "Last game was half today's line or less", le("r1", 0.5))
F("huge5", "Recent form", "huge", "Huge game in last 5 (8+ catches / 100+ yds / 300+ pass)", flag("huge5"))
F("long1", "Recent form", "long", "Caught a 20+ yard pass last game", flag("long1"), REC)
F("nolong3", "Recent form", "long", "No 20+ yard catch in last 3 games", flag("nolong3"), REC)
F("td1", "Recent form", "td", "Scored a rushing or receiving TD last game", flag("td1"), REC + RUSH)
F("notd5", "Recent form", "td", "No rushing or receiving TD in last 5 games", flag("notd5"), REC + RUSH)
F("clear4", "Recent form", "clear5", "Beat today's line in 4+ of last 5 games", ge("clear5", 4))
F("clear1", "Recent form", "clear5", "Beat today's line in 1 or fewer of last 5 games", le("clear5", 1))
F("over2", "Recent form", "streak", "Over his posted line 2 straight", ge("ostreak", 2))
F("over3", "Recent form", "streak", "Over his posted line 3 straight", ge("ostreak", 3))
F("under2", "Recent form", "streak", "Under his posted line 2 straight", ge("ustreak", 2))
F("under3", "Recent form", "streak", "Under his posted line 3 straight", ge("ustreak", 3))
F("lp_over", "Recent form", "last_prop", "Went over his last posted line", flag("lpover"))
F("lp_under", "Recent form", "last_prop", "Went under his last posted line", flag("lpunder"))
F("lp_beat50", "Recent form", "last_margin", "Beat his last line by 50%+", ge("lpm", 0.5))
F("lp_miss50", "Recent form", "last_margin", "Missed his last line by 50%+", le("lpm", -0.5))

# ---------------- role and player ----------------
F("slot1", "Role", "slot", "1st at his position by recent snaps (among lined teammates)", lambda c: c.get("slot") == 1)
F("slot2", "Role", "slot", "2nd at his position by recent snaps", lambda c: c.get("slot") == 2)
F("slot3", "Role", "slot", "3rd or lower at his position by recent snaps", ge("slot", 3))
F("rank1", "Role", "rank", "Team's highest line in this market", lambda c: c.get("rank") == 1, REC + RUSH)
F("rank2", "Role", "rank", "Team's 2nd-highest line in this market", lambda c: c.get("rank") == 2, REC + RUSH)
F("rank3", "Role", "rank", "Team's 3rd-highest line or lower", ge("rank", 3), REC + RUSH)
F("rookie", "Player", "exp", "Rookie", has("exp")(lambda c: c["exp"] == 0))
F("vet7", "Player", "exp", "7+ years of experience", ge("exp", 7))
F("age_le23", "Player", "age", "Age 23 or younger", le("age", 23.999))
F("age_ge30", "Player", "age", "Age 30 or older", ge("age", 30))
F("newteam", "Player", "newteam", "Different team than last season", flag("newteam"))
F("back1", "Player", "missed", "Returning after missing 1+ team games", ge("missed", 1))
F("back3", "Player", "missed", "Returning after missing 3+ team games", ge("missed", 3))

# ---------------- teammates ----------------
F("mate_top_gone", "Teammates", "mate_gone", "Team's top receiver line from last game is missing today", flag("topgone"), REC + PASS)
F("mate_any_gone", "Teammates", "mate_gone_any", "A teammate with a 39.5+ rec yds line last game has none today", flag("anygone"), REC + PASS)
F("mate_rb_gone", "Teammates", "rb_gone", "Team's top rushing line from last game is missing today", flag("rbgone"))
F("mates_up", "Teammates", "mate_lines", "Other receivers' rec yds lines up 10+ combined vs last game", ge("mchg", 10), REC)
F("mates_dn", "Teammates", "mate_lines", "Other receivers' rec yds lines down 10+ combined vs last game", le("mchg", -10), REC)

# ---------------- opponent and team (season to date, 3+ games) ----------------
F("def_soft", "Opponent", "def_pos", "Opponent top quarter in this stat allowed to his position", lambda c: c.get("defq") == 1)
F("def_tough", "Opponent", "def_pos", "Opponent bottom quarter in this stat allowed to his position", lambda c: c.get("defq") == -1)
F("pd_soft", "Opponent", "def_pass", "Opponent top quarter in pass yards allowed", lambda c: c.get("pdq") == 1)
F("pd_tough", "Opponent", "def_pass", "Opponent bottom quarter in pass yards allowed", lambda c: c.get("pdq") == -1)
F("rd_soft", "Opponent", "def_rush", "Opponent top quarter in rush yards allowed", lambda c: c.get("rdq") == 1)
F("rd_tough", "Opponent", "def_rush", "Opponent bottom quarter in rush yards allowed", lambda c: c.get("rdq") == -1)
F("opp_pa_hi", "Opponent", "opp_pts", "Opponent allows 26+ points a game", ge("opa", 26))
F("opp_pa_lo", "Opponent", "opp_pts", "Opponent allows 19 or fewer points a game", le("opa", 19))
F("tm_ps_hi", "Team", "tm_pts", "Team scores 26+ a game", ge("tps", 26))
F("tm_ps_lo", "Team", "tm_pts", "Team scores 19 or fewer a game", le("tps", 19))
F("tm_pass_hi", "Team", "tm_pass", "Team throws 36+ passes a game", ge("tpa", 36))
F("tm_pass_lo", "Team", "tm_pass", "Team throws 29 or fewer passes a game", le("tpa", 29))
F("won14", "Team", "prev_res", "Team won its last game by 14+", ge("prevm", 14))
F("lost14", "Team", "prev_res", "Team lost its last game by 14+", le("prevm", -14))
F("cov_no", "Team", "ats", "Team failed to cover last game", lambda c: c.get("cov") == -1)
F("cov_yes", "Team", "ats", "Team covered last game", lambda c: c.get("cov") == 1)
F("ocov_no", "Opponent", "opp_ats", "Opponent failed to cover last game", lambda c: c.get("ocov") == -1)
F("ocov_yes", "Opponent", "opp_ats", "Opponent covered last game", lambda c: c.get("ocov") == 1)

# ---------------- schedule ----------------
F("home", "Schedule", "home", "Home", lambda c: c["home"] and not c["neutral"])
F("away", "Schedule", "home", "Away", lambda c: not c["home"] and not c["neutral"])
F("neutral", "Schedule", "home", "Neutral site", flag("neutral"))
F("rest_short", "Schedule", "rest", "Short rest (6 days or fewer)", le("rest", 6))
F("rest_long", "Schedule", "rest", "Long rest (10+ days)", ge("rest", 10))
F("prime", "Schedule", "slot_time", "Kickoff 7 PM ET or later", flag("prime"))
F("thursday", "Schedule", "day", "Thursday game", lambda c: c["weekday"] == "Thursday")
F("monday", "Schedule", "day", "Monday game", lambda c: c["weekday"] == "Monday")
F("division", "Schedule", "div", "Division game", flag("div"))
F("wk1_4", "Schedule", "week", "Weeks 1-4", lambda c: c["wk"] <= 4)
F("wk5_9", "Schedule", "week", "Weeks 5-9", lambda c: 5 <= c["wk"] <= 9)
F("wk10_14", "Schedule", "week", "Weeks 10-14", lambda c: 10 <= c["wk"] <= 14)
F("wk15_18", "Schedule", "week", "Weeks 15-18", lambda c: c["wk"] >= 15)

# ---------------- venue and weather ----------------
F("indoors", "Venue and weather", "roof", "Dome or closed roof", lambda c: c["roof"] in ("dome", "closed"))
F("outdoors", "Venue and weather", "roof", "Outdoors or open roof", lambda c: c["roof"] in ("outdoors", "open"))
F("grass", "Venue and weather", "surface", "Grass field", lambda c: c["surface"] == "grass")
F("turf", "Venue and weather", "surface", "Artificial turf", lambda c: c["surface"] not in ("", "grass"))
F("wind10", "Venue and weather", "wind", "Wind 10+ mph (outdoors)", ge("wind", 10), hind=True)
F("wind15", "Venue and weather", "wind", "Wind 15+ mph (outdoors)", ge("wind", 15), hind=True)
F("cold40", "Venue and weather", "temp", "Temperature 40F or lower (outdoors)", le("temp", 40), hind=True)
F("cold32", "Venue and weather", "temp", "Temperature 32F or lower (outdoors)", le("temp", 32), hind=True)
F("warm75", "Venue and weather", "temp", "Temperature 75F or higher (outdoors)", ge("temp", 75), hind=True)


# ======================================================================================================
def contexts(d):
    """One dict of pre-game values per graded prop, in the order of d['graded']."""
    games, logs, rost, props = d["games"], d["logs"], d["rost"], d["props"]
    order = lambda g: (g["season"], g["wk"])
    hist = defaultdict(list)                       # (pid, mid) -> every posted line, oldest first
    for p in sorted(props, key=lambda p: (p["season"], p["wk"])):
        hist[(p["pid"], p["mid"])].append(p)
    tgames = defaultdict(list)                     # (season, team) -> gids by week
    for gid, g in sorted(games.items(), key=lambda kv: order(kv[1])):
        tgames[(g["season"], g["home"])].append(gid)
        tgames[(g["season"], g["away"])].append(gid)
    lines = defaultdict(dict)                      # (gid, team, mid) -> pid -> line
    anyline = defaultdict(set)                     # (gid, team) -> pids with any line
    ppos = {}
    for p in props:
        lines[(p["gid"], p["team"], p["mid"])][p["pid"]] = p["line"]
        anyline[(p["gid"], p["team"])].add(p["pid"])
        ppos[p["pid"]] = p["pos"]

    def prev_game(s, team, wk):
        x = [g for g in tgames[(s, team)] if games[g]["wk"] < wk]
        return x[-1] if x else None

    def before(pid, s, wk):
        return [e for e in logs.get(pid, []) if (e["season"], e["wk"]) < (s, wk)]

    # team QB pass line per game, and QB starts from the game file
    qbl = {}
    for (gid, team, mid), m in lines.items():
        if mid == "pass_yds":
            ln, pid = max((v, k) for k, v in m.items())
            qbl[(gid, team)] = (ln, pid)
    starter = {}
    starts = defaultdict(list)                     # qb -> [(season, wk)], whole career (game file starts in 1999)
    for r in rd(CACHE / "games.csv"):
        if r["game_type"] == "REG" and r["home_score"] != "":
            for q in (r["home_qb_id"], r["away_qb_id"]):
                if q:
                    starts[q].append((int(r["season"]), int(r["week"])))
    for gid, g in games.items():
        for team, q in ((g["home"], g["home_qb"]), (g["away"], g["away_qb"])):
            if q:
                starter[(gid, team)] = q
    # season-to-date team tables
    allowed, teamst = defaultdict(float), defaultdict(float)
    for pid, ents in logs.items():
        for e in ents:
            g = games[e["gid"]]
            dfn = g["away"] if e["team"] == g["home"] else g["home"]
            pos = ppos.get(pid) or e.get("rpos")
            for mid in MKTS:
                allowed[(e["gid"], dfn, pos, mid)] += e[mid]
                allowed[(e["gid"], dfn, "ANY", mid)] += e[mid]
            teamst[(e["gid"], e["team"])] += e["att"]
    teams_by_season = defaultdict(set)
    for (s, t) in tgames:
        teams_by_season[s].add(t)
    qcache = {}

    def quart(s, wk, pos, mid):
        k = (s, wk, pos, mid)
        if k not in qcache:
            v = {}
            for t in teams_by_season[s]:
                past = [g for g in tgames[(s, t)] if games[g]["wk"] < wk and games[g]["hs"] is not None]
                if len(past) >= 3:
                    v[t] = sum(allowed.get((g, t, pos, mid), 0.0) for g in past) / len(past)
            o = sorted(v, key=lambda t: (v[t], t))
            n = len(o)
            qcache[k] = {t: -1 if i < n / 4 else 1 if i >= n - n / 4 else 0 for i, t in enumerate(o)}
        return qcache[k]

    def margin(gid, team):
        g = games[gid]
        return g["hs"] - g["as_"] if team == g["home"] else g["as_"] - g["hs"]

    def covered(gid, team):
        g = games[gid]
        if g["spread"] is None or g["hs"] is None:
            return None
        m = margin(gid, team) - (g["spread"] if team == g["home"] else -g["spread"])
        return 1 if m > 0 else -1 if m < 0 else 0

    def snapavg(pid, s, wk, team):
        h = [e for e in before(pid, s, wk) if e["snap"] is not None]
        same = [e["snap"] for e in h if e["team"] == team][-3:] or [e["snap"] for e in h][-3:]
        return sum(same) / len(same) if same else -1.0

    out = []
    for p in d["graded"]:
        s, wk, gid, pid, mid, team, line = p["season"], p["wk"], p["gid"], p["pid"], p["mid"], p["team"], p["line"]
        g = games[gid]
        home = team == g["home"]
        opp = g["away"] if home else g["home"]
        c = dict(mid=mid, wk=wk, line=line, op=p["op"], up=p["up"], home=home, neutral=g["neutral"], div=g["div"],
                 weekday=g["weekday"], prime=(g["gametime"] or "") >= "19:00", roof=g["roof"], surface=g["surface"],
                 rest=g["home_rest"] if home else g["away_rest"], total=g["total"])
        out.append(c)
        if g["roof"] in ("outdoors", "open"):
            c["wind"], c["temp"] = g["wind"], g["temp"]
        if g["spread"] is not None:
            c["fav"] = g["spread"] if home else -g["spread"]
            if g["total"] is not None:
                c["imp"] = g["total"] / 2 + c["fav"] / 2
        # ---- his earlier lines, this season ----
        past = [q for q in hist[(pid, mid)] if q["season"] == s and q["wk"] < wk]
        if past:
            last = past[-1]
            if last["line"]:
                c["lchg"] = round((line - last["line"]) / last["line"], 6)
            if last["res"] in ("over", "under"):
                c["lpover"], c["lpunder"] = last["res"] == "over", last["res"] == "under"
                c["lpm"] = (last["act"] - last["line"]) / last["line"]
            for side, key in (("over", "ostreak"), ("under", "ustreak")):
                n = 0
                for q in reversed([q for q in past if q["res"] != "void"]):
                    if q["res"] != side:
                        break
                    n += 1
                c[key] = n
        if len(past) >= 3:
            m = sum(q["line"] for q in past[-3:]) / 3
            if m:
                c["lchg3"] = (line - m) / m
        # ---- his game log (spans seasons) ----
        h = before(pid, s, wk)
        if h:
            e1 = h[-1]
            act = [e[mid] for e in h]
            c["r1"] = e1[mid] / line if line else None
            c["zero1"] = e1["rec"] == 0
            c["long1"] = e1["rec20"] > 0
            c["td1"] = e1["td"] > 0
            c["tgt1"] = e1["tgt"]
        if len(h) >= 3:
            act3 = act[-3:]
            c["above3"], c["below3"] = line > max(act3), line < min(act3)
            c["nolong3"] = not any(e["rec20"] > 0 for e in h[-3:])
            c["car3"] = sum(e["car"] for e in h[-3:]) / 3
            c["tsh3"] = sum(e["tshare"] for e in h[-3:]) / 3
            w = [e["wopr"] for e in h[-3:] if e["wopr"] is not None]
            c["wopr"] = sum(w) / len(w) if w else None
            sn = [e["snap"] for e in h[-3:] if e["snap"] is not None]
            c["snap3"] = sum(sn) / len(sn) if sn else None
        if len(h) >= 4:
            c["tshtr"] = h[-1]["tshare"] - sum(e["tshare"] for e in h[-4:-1]) / 3
            sn = [e["snap"] for e in h[-4:]]
            if None not in sn:
                c["snaplast"] = sn[-1] - sum(sn[:-1]) / 3
        if len(h) >= 5:
            act5 = act[-5:]
            avg = sum(act5) / 5
            if avg > 0:
                c["lva"] = (line - avg) / avg
            c["zero5"] = any(e["rec"] == 0 for e in h[-5:])
            c["clear5"] = sum(a > line for a in act5)
            c["huge5"] = max(act5) >= BIG[mid]
            c["notd5"] = not any(e["td"] > 0 for e in h[-5:])
        cur = [e["snap"] for e in h if e["season"] == s and e["snap"] is not None]
        if len(cur) >= 4:
            c["snaptr"] = sum(cur[-2:]) / 2 - sum(cur[:-2]) / len(cur[:-2])
        l8 = h[-8:]
        tg = sum(e["tgt"] for e in l8)
        if tg >= 10:
            c["adot"] = sum(e["ay"] for e in l8) / tg
            c["crate"] = sum(e["rec"] for e in l8) / tg
        rc = sum(e["rec"] for e in h)
        if rc >= 20:
            c["ypc"] = sum(e["rec_yds"] for e in h) / rc
        prevs = [e for e in h if e["season"] == s - 1]
        if prevs:
            c["newteam"] = prevs[-1]["team"] != team
        mine = [e for e in h if e["season"] == s and e["team"] == team]
        if mine:
            c["missed"] = sum(1 for x in tgames[(s, team)] if mine[-1]["wk"] < games[x]["wk"] < wk)
        r = rost.get((s, pid))
        if r:
            c["exp"] = r["exp"]
            if r["birth"]:
                y, mo, dy = map(int, r["birth"][:10].split("-"))
                c["age"] = (date(s, 9, 1) - date(y, mo, dy)).days / 365.25
        # ---- role ----
        same = [x for x in anyline[(gid, team)] if ppos.get(x) == p["pos"]]
        ranked = sorted(same, key=lambda x: (-snapavg(x, s, wk, team), x))
        c["slot"] = ranked.index(pid) + 1
        m = lines[(gid, team, mid)]
        c["rank"] = 1 + sum(1 for k, v in m.items() if v > line and (mid != "rush_yds" or ppos.get(k) == p["pos"]))
        # ---- teammates vs the team's previous game ----
        pg = prev_game(s, team, wk)
        if pg:
            before_rec, now_rec = lines.get((pg, team, "rec_yds"), {}), lines.get((gid, team, "rec_yds"), {})
            here = anyline[(gid, team)]
            if before_rec and now_rec:
                top = max(before_rec, key=lambda k: (before_rec[k], k))
                c["topgone"] = top != pid and top not in here
                c["anygone"] = any(v >= 39.5 and k not in here and k != pid for k, v in before_rec.items())
                both = [k for k in now_rec if k in before_rec and k != pid]
                if both:
                    c["mchg"] = sum(now_rec[k] - before_rec[k] for k in both)
            before_rush, now_rush = lines.get((pg, team, "rush_yds"), {}), lines.get((gid, team, "rush_yds"), {})
            rb = {k: v for k, v in before_rush.items() if ppos.get(k) == "RB"}
            if rb and now_rush:
                top = max(rb, key=lambda k: (rb[k], k))
                c["rbgone"] = top != pid and top not in here
            c["prevm"] = margin(pg, team)
            c["cov"] = covered(pg, team)
        po = prev_game(s, opp, wk)
        if po:
            c["ocov"] = covered(po, opp)
        # ---- quarterbacks ----
        mine_q, opp_q = qbl.get((gid, team)), qbl.get((gid, opp))
        if mine_q:
            c["qbl"] = mine_q[0]
            older = [q for q in hist[(mine_q[1], "pass_yds")] if q["season"] == s and q["wk"] < wk]
            if older:
                c["qchg"] = mine_q[0] - older[-1]["line"]
        if opp_q:
            c["oqbl"] = opp_q[0]
        if mine_q and opp_q:
            c["qgap"] = mine_q[0] - opp_q[0]
        q = starter.get((gid, team))
        if q:
            c["qbstarts"] = sum(1 for x in starts[q] if x < (s, wk))
            if pg and starter.get((pg, team)):
                c["qbnew"] = starter[(pg, team)] != q
        # ---- opponent and team, season to date ----
        for key, pos, m_ in (("defq", p["pos"], mid), ("pdq", "ANY", "pass_yds"), ("rdq", "ANY", "rush_yds")):
            c[key] = quart(s, wk, pos, m_).get(opp)
        for key, t, sign in (("opa", opp, -1), ("tps", team, 1)):
            past_g = [x for x in tgames[(s, t)] if games[x]["wk"] < wk and games[x]["hs"] is not None]
            if len(past_g) >= 3:
                pts = [games[x]["hs"] if (games[x]["home"] == t) == (sign == 1) else games[x]["as_"] for x in past_g]
                c[key] = sum(pts) / len(pts)
                if sign == 1:
                    c["tpa"] = sum(teamst[(x, t)] for x in past_g) / len(past_g)
    return out


def main():
    d = pickle.load(open(OUT / "table.pkl", "rb"))
    ctx = contexts(d)
    g = d["graded"]
    M = []
    for fid, group, fam, label, mkts, hind, fn in FACTORS:
        M.append([p["mid"] in mkts and bool(fn(c)) for p, c in zip(g, ctx)])
    assert len({f[0] for f in FACTORS}) == len(FACTORS), "duplicate factor id"
    pickle.dump(dict(meta=[f[:6] for f in FACTORS], M=M, ctx=ctx), open(OUT / "matrix.pkl", "wb"))
    # coverage: how often each factor occurs (no outcomes)
    rows = []
    for (fid, group, fam, label, mkts, hind, _), col in zip(FACTORS, M):
        sel = [p for p, v in zip(g, col) if v]
        r = dict(id=fid, group=group, family=fam, condition=label, markets="+".join(mkts) if mkts != ALL else "all",
                 hindsight="yes" if hind else "", props=len(sel), games=len({p["gid"] for p in sel}))
        for mid in MKTS:
            r[mid] = sum(p["mid"] == mid for p in sel)
        for s in (2023, 2024, 2025, 2026):
            r[f"y{s}"] = sum(p["season"] == s for p in sel)
        rows.append(r)
    for path in (OUT / "coverage.csv", HERE / "coverage.csv"):
        with open(path, "w", newline="") as f:
            w = csv.DictWriter(f, list(rows[0]))
            w.writeheader()
            w.writerows(rows)
    md = ["# Signal-mining factor list (draft for Michael's review)", "",
          f"{len(FACTORS)} yes/no conditions. Counts are how often each occurs in the {len(g):,} graded props "
          "(pushes and voids excluded, regular season 2023 to 2026 week 14). No outcomes were aggregated.",
          "H = hindsight input (closing-type spread/total, or observed weather). At most one condition per family in a rule.",
          "", "To change the list, reply with IDs: remove `id`, change `id` to a new cut-off, or add a condition in plain words.",
          "How inputs are defined: see README.md in this folder.", "",
          "**Search slices (also changeable):** receptions, receiving yards, and both pooled, each for WR, TE, RB and all three; "
          "rushing yards for RB, QB and all; passing yards for QB. Each is searched Over and Under."]
    last = None
    for r in rows:
        if r["group"] != last:
            last = r["group"]
            md += ["", f"## {last}", "", "| ID | Condition | Family | Markets | Props | Games | 2023 | 2024 | 2025 | 2026 |",
                   "|---|---|---|---|---|---|---|---|---|---|"]
        md.append(f"| {r['id']}{' (H)' if r['hindsight'] else ''} | {r['condition']} | {r['family']} | {r['markets']} | "
                  f"{r['props']:,} | {r['games']} | " + " | ".join(f"{r[f'y{s}']:,}" for s in (2023, 2024, 2025, 2026)) + " |")
    (HERE / "FACTORS.md").write_text("\n".join(md) + "\n")
    print(len(FACTORS), "factors;", len(g), "props;", len({f[2] for f in FACTORS}), "families")
    for r in rows:
        print(f"{r['id']:14} {r['props']:6} {r['games']:4} " + " ".join(f"{r[f'y{s}']:5}" for s in (2023, 2024, 2025, 2026)))
    # Michael's example, occurrence only
    ix = {f[0]: M[i] for i, f in enumerate(FACTORS)}
    for names in (("tot_gt50",), ("zero5",), ("tot_gt50", "zero5"), ("tot_gt50", "zero5", "qbgap30")):
        sel = [p for i, p in enumerate(g) if p["mid"] in REC and all(ix[n][i] for n in names)]
        print("EXAMPLE", names, len(sel), "props", len({(p["pid"], p["gid"]) for p in sel}), "player-games",
              len({p["gid"] for p in sel}), "games", {s: sum(p["season"] == s for p in sel) for s in (2023, 2024, 2025, 2026)})


if __name__ == "__main__":
    main()
