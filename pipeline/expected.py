"""Expected line and what should have moved it (outlier pop-up on the NFL Board; Michael 2026-12-24).

For each current-week yardage line, compares with two earlier lines of the same player, market and book: his last lined game
(back 1) and three lined games ago (back 3). A small regression fitted once on 2023-25 lines (pipeline/expected_model.json, plain
numbers, no fitting here) says how much the known facts usually move a line. Study: project doc expected-line-study-2026-12-24.

It explains lines; it does not predict results. Betting toward the expected line lost in every season tested, so nothing here feeds
a signal, a pick or a grade. Standard library only, no network. A failure leaves the pop-up on its older list of reasons.

Outputs: out["expected"] in data.json = {pid: {market: {back: [base week, base line, expected, low, high]}}} (what the Board needs),
and site/data/expected.json = the facts behind each one (loaded when a pop-up opens).
"""
from __future__ import annotations

import math
from collections import defaultdict

from .common import DATA, ROOT, SEASON, SITE, parse_iso, read_csv, read_json, to_float, write_json

MODEL_PATH = ROOT / "pipeline" / "expected_model.json"
FACTS_PATH = DATA / "game_facts.csv"  # total, roof and rest per game (nflverse.refresh_schedule)
OUT_PATH = SITE / "data" / "expected.json"
COL = {"rec_yds": "receiving_yards", "rush_yds": "rushing_yards", "pass_yds": "passing_yards"}
SHARE = {"rec_yds": "ts", "rush_yds": "cs", "pass_yds": "att"}
MATES = {"rec_yds": ("WR", "TE", "RB"), "rush_yds": ("RB",), "pass_yds": ()}
MIN_LINE = 10      # smaller lines were not modelled
SHOW_PCT = 2       # facts worth less than this are left out
SPLIT, LEAD = .6, .6
DOWN_SHARE = {"rec_yds": .10, "rush_yds": .15}  # a teammate's pulled line is mentioned from this share of targets / carries
MATE_OUT = {"rec_yds": 18, "rush_yds": 48}  # usual % when a 15%+ teammate is out (rushing: split backfields only)


def _mean(a):
    return sum(a) / len(a)


def _clip(x, a, b):
    return max(a, min(b, x))


def _pct(x):
    return round(100 * (math.exp(x) - 1))


def _pos(p):
    return "RB" if p == "FB" else p


def _sg(v, unit=""):
    v = round(v)
    return f"{'+' if v > 0 else chr(0x2212) if v < 0 else ''}{abs(v)}{unit}"


def _num(v):
    return f"{v:g}"


def _ord(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _names(a):
    a = [x.split(" ", 1)[1] if " " in x else x for x in a]
    return a[0] if len(a) == 1 else ", ".join(a[:-1]) + " and " + a[-1] if len(a) < 4 else f"{a[0]}, {a[1]} and {len(a) - 2} more"


class Season:
    """This season's player games, defenses and game facts, indexed the way the study built them."""

    def __init__(self, d, players, cur):
        self.d, self.players, self.cur = d, players, cur
        self.games = {g["game_id"]: g for g in d.games if g.get("game_type") == "REG"}
        self.gid = {}
        self.played = defaultdict(list)
        self.starts = defaultdict(list)
        for g in self.games.values():
            w = int(g["week"])
            for side in ("home", "away"):
                t = g[f"{side}_team"]
                self.gid[(t, w)] = g["game_id"]
                if g.get("result", "") != "":
                    self.played[t].append(w)
                    self.starts[(t, g.get(f"{side}_qb_id"))].append(w)
        self.teams = sorted(self.played)
        self.pg = defaultdict(dict)
        self.allowed = defaultdict(float)
        cars = defaultdict(float)
        for (gid, pid), r in d.stats.items():
            g = self.games.get(gid)
            if not g:
                continue
            w, t, pos = int(g["week"]), r.get("team"), _pos(r.get("position") or "")
            opp = g["away_team"] if g["home_team"] == t else g["home_team"]
            e = {"team": t, "pos": pos, "ts": to_float(r.get("target_share")) or 0.0, "car": to_float(r.get("carries")) or 0.0,
                 "att": to_float(r.get("attempts")) or 0.0, "snap": None}
            for m, c in COL.items():
                e[m] = to_float(r.get(c)) or 0.0
                self.allowed[(opp, w, pos, m)] += e[m]
            self.pg[pid][w] = e
            cars[(t, w)] += e["car"]
        for (gid, pid), r in d.snaps.items():
            g = self.games.get(gid)
            if not g or not (to_float(r.get("offense_snaps")) or 0):
                continue
            w = int(g["week"])
            e = self.pg[pid].setdefault(w, {"team": r.get("team"), "pos": _pos(r.get("position") or ""), "ts": 0.0, "car": 0.0,
                                            "att": 0.0, **{m: 0.0 for m in COL}})
            e["snap"] = to_float(r.get("offense_pct"))
        self.byteam = defaultdict(set)
        for pid, ws in self.pg.items():
            for w, e in ws.items():
                e.setdefault("snap", None)
                e["cs"] = e["car"] / cars[(e["team"], w)] if cars[(e["team"], w)] else 0.0
                self.byteam[e["team"]].add(pid)
        self.facts = {r["game_id"]: r for r in read_csv(FACTS_PATH)}
        self.wx = {r["game_id"]: r for r in read_csv(DATA / "weather.csv")}
        self._def = {}

    def defense(self, w, pos, m):
        """(ratio to league average, pulled toward 1 early on; rank 1 = fewest; yards a game; games) per team, games before week w."""
        k = (w, pos, m)
        if k not in self._def:
            per = {}
            for t in self.teams:
                ws = [x for x in self.played[t] if x < w]
                per[t] = (sum(self.allowed.get((t, x, pos, m), 0.0) for x in ws), len(ws))
            n = sum(c for _a, c in per.values())
            lg = sum(a for a, _c in per.values()) / n if n else 0
            r = {t: 1 + ((a / c / lg if c and lg else 1.0) - 1) * c / (c + 4) for t, (a, c) in per.items()}
            rank = {t: i + 1 for i, t in enumerate(sorted(self.teams, key=lambda t: r[t]))}
            self._def[k] = {t: (r[t], rank[t], per[t][0] / per[t][1] if per[t][1] else 0, per[t][1]) for t in self.teams}
        return self._def[k]

    def env(self, gid, team):
        g, f, x = self.games[gid], self.facts.get(gid, {}), self.wx.get(gid, {})
        home = g["home_team"] == team
        sp = to_float(g.get("spread_line"))
        dome = x.get("roof") == "dome" or f.get("roof") in ("dome", "closed")

        def wx(*cols):
            return None if dome else next((to_float(x.get(c)) for c in cols if to_float(x.get(c)) is not None), None)
        wind, temp = wx("pre_wind_mph", "fc_wind_mph", "obs_wind_mph"), wx("fc_temp_f", "obs_temp_f")
        qb = g.get("home_qb_id" if home else "away_qb_id") if g.get("result", "") != "" else self.qb1(team)
        return {"opp": g["away_team"] if home else g["home_team"], "home": 0.0 if g.get("location") == "Neutral" else 1.0 if home else -1.0,
                "fav": None if sp is None else sp if home else -sp, "tot": to_float(f.get("total_line")), "dome": float(dome), "windv": wind,
                "tempv": temp, "wind": float((wind or 0) >= 15), "cold": float(temp is not None and temp <= 32),
                "rest": to_float(f.get("home_rest" if home else "away_rest")) or 7, "qb": qb}

    def qb1(self, team):
        return next((p["id"] for p in self.players.values() if p.get("team") == team and p.get("slots", {}).get(str(self.cur)) == "QB1"), None)

    def name(self, pid):
        return (self.d.player_info.get(pid) or {}).get("name") or pid

    def report(self, w, team, pid):
        return (self.d.injuries.get((w, team, pid)) or {}).get("report_status") or ""

    def backfield(self, team, w, pid):
        c = defaultdict(float)
        for x in [x for x in sorted(self.played[team]) if x < w][-3:]:
            for q in self.byteam[team]:
                e = self.pg[q].get(x)
                if e and e["team"] == team and e["pos"] == "RB":
                    c[q] += e["car"]
        n = sum(c.values())
        return (c[pid] / n, max(c.values()) / n) if n else (None, None)


def compare(s, pid, pos, mid, team, w, a, back, lines):
    """Features (as in the study) and the facts behind them, for week w against the earlier line a = (week, line)."""
    H = s.pg.get(pid, {})
    pl = [x for x in sorted(H) if x < w]
    w0, v0 = a
    if not pl or (team, w) not in s.gid or (team, w0) not in s.gid:
        return None
    e0, e1 = s.env(s.gid[(team, w0)], team), s.env(s.gid[(team, w)], team)
    f, info = {}, {}
    # his usual line
    avg = _mean([v for _w, v in lines])
    f["drift"] = math.log(avg / v0)
    info["usual"] = {"rows": [["His average line this season", f"{avg:.0f}", f"{len(lines)} games"], [f"His W{w0} line", _num(v0)]],
                     "title": "His usual line", "sub": f"Season average is {avg:.0f}; W{w0} was {_num(v0)}"}
    # recent form
    sh = SHARE[mid]
    last, l3 = H[pl[-1]][mid], pl[-3:]
    av3 = _mean([H[x][mid] for x in l3])
    recent, early = pl[-back:], pl[:-back]
    sn = lambda z: [H[x]["snap"] for x in z if H[x]["snap"] is not None]
    dsn = _mean(sn(recent)) - _mean(sn(early)) if sn(recent) and sn(early) else 0.0
    dsh = _mean([H[x][sh] for x in recent]) - _mean([H[x][sh] for x in early]) if early else 0.0
    f.update(f1_last=_clip(last / v0 - 1, -1, 1.5), f1_avg3=_clip(av3 / v0 - 1, -1, 1.5), f1_snap=dsn, f1_share=dsh / 40 if mid == "pass_yds" else dsh)
    ys = [f"{H[x][mid]:.0f}" for x in l3]
    capped = lambda v: "Counted as +150%, the cap" if v / v0 - 1 > 1.5 else ""
    since = "Last game vs earlier" if back == 1 else "Last 3 games vs earlier"
    rows = [[f"Average of his last {len(l3)}", f"{av3:.0f} yds", ", ".join(f"W{x} {y}" for x, y in zip(l3, ys))], [f"His W{w0} line", _num(v0)],
            ["Average vs that line", _sg(100 * (av3 / v0 - 1), "%"), capped(av3)], ["Last game vs that line", _sg(100 * (last / v0 - 1), "%"), capped(last)]]
    if early:
        if sn(recent) and sn(early):
            rows.append(["Snap share", _sg(100 * dsn, " pts"), since])
        rows.append(["Pass attempts", _sg(dsh), since] if mid == "pass_yds" else
                    [{"rec_yds": "Target share", "rush_yds": "Carry share"}[mid], _sg(100 * dsh, " pts"), since])
    if back == 1 and pl[-1] == w0:
        sub = f"{ys[-1]} yards on a {_num(v0)} line last game"
    else:
        sub = f"{', '.join(ys[:-1])} and {ys[-1]} yards in his last {len(ys)}" if len(ys) > 1 else f"{ys[0]} yards in his only game"
    info["form"] = {"rows": rows, "title": "Recent results", "sub": sub}
    # defense
    D1, D0 = s.defense(w, pos, mid).get(e1["opp"]), s.defense(w0, pos, mid).get(e0["opp"])
    f["f2_def"] = math.log(D1[0] / D0[0]) if D1 and D0 and D1[0] > 0 and D0[0] > 0 else 0.0
    if D1 and D0:
        n = len(s.teams)
        info["def"] = {"title": f"{e1['opp']} defense", "sub": f"{_ord(D1[1])} of {n} against {pos}s; {e0['opp']} was {_ord(D0[1])}",
                       "rows": [[f"{e1['opp']} allows to {pos}s", f"{D1[2]:.1f} yds a game", f"{_ord(D1[1])} of {n} (1st = fewest), {D1[3]} games"],
                                [f"{e0['opp']} allowed before W{w0}", f"{D0[2]:.1f} yds a game", f"{_ord(D0[1])} of {n}, {D0[3]} games"]]}
    # quarterback
    f["f3_in"] = f["f3_back"] = 0.0
    if pos != "QB" and e1["qb"] and e0["qb"] and e1["qb"] != e0["qb"]:
        s1, s0 = (sum(x < w for x in s.starts[(team, q)]) for q in (e1["qb"], e0["qb"]))
        f["f3_in" if s1 < s0 else "f3_back"] = 1.0
        info["qb"] = {"title": "Backup QB in" if s1 < s0 else "Starting QB back", "sub": f"{s.name(e1['qb'])} now, {s.name(e0['qb'])} in W{w0}",
                      "rows": [[s.name(e1["qb"]), f"{s1} starts", "Listed first on the depth chart this week"], [s.name(e0["qb"]), f"{s0} starts", f"Started W{w0}"]]}
    # teammates out and back
    word = "carries" if mid == "rush_yds" else "targets"
    out, ret = [], []
    for q in s.byteam[team] if MATES[mid] else ():
        Q = s.pg[q]
        pq = [x for x in sorted(Q) if x < w and Q[x]["team"] == team]
        if q == pid or not pq or Q[pq[-1]]["pos"] not in MATES[mid]:
            continue
        share = _mean([Q[x][sh] for x in pq[-3:]])
        if share < .03:
            continue
        rep, ro = s.report(w, team, q), s.d.roster.get((w, q)) or {}
        gone = rep in ("Out", "Doubtful") or ro.get("status") in ("RES", "PUP", "NON", "SUS")
        label = f"{s.name(q)}, {Q[pq[-1]]['pos']}"
        if w0 in Q and gone:
            out.append((share, s.name(q), label, f"{rep} on the injury report" if rep in ("Out", "Doubtful") else "On a reserve list"))
        elif w0 not in Q and not gone and ro.get("team") == team and ro.get("status") == "ACT" and pq[-1] < w0:
            ret.append((share, s.name(q), label, f"Did not play W{w0}, last played W{pq[-1]}"))
    f["f4_out"], f["f4_ret"] = sum(x[0] for x in out), sum(x[0] for x in ret)
    for key, a_, t in (("out", out, "out"), ("ret", ret, "back")):
        if a_:
            a_.sort(reverse=True)
            tot = f"{100 * sum(x[0] for x in a_):.0f}%"
            info[key] = {"title": f"{_names([x[1] for x in a_])} {t}", "sub": f"{tot} of {word}" + (" between them" if len(a_) > 1 else ""),
                         "rows": [[x[2], f"{100 * x[0]:.0f}%", x[3]] for x in a_] + [[f"Share of {word}", tot, "Average of the last 3 games each played"]]}
    # his own health
    tag = {x: s.report(x, team, pid) for x in (w, w0)}
    q_ = lambda t: float(t in ("Questionable", "Doubtful"))
    miss = [x for x in sorted(s.played[team]) if w0 < x < w and x not in H]
    f.update(f5_q=q_(tag[w]) - q_(tag[w0]), f5_miss=float(bool(miss)), f5_missn=float(min(len(miss), 4)))
    info["health"] = {"title": "His own health", "sub": f"Missed {', '.join(f'W{x}' for x in miss)}" if miss else f"{tag[w] or 'No injury tag'} now, {tag[w0] or 'no tag'} in W{w0}",
                      "rows": [["Injury tag now", tag[w] or "None"], [f"Injury tag in W{w0}", tag[w0] or "None"], ["Games missed since", str(len(miss))]]}
    # spread, total, weather, setting
    dd = lambda k: 0.0 if e1[k] is None or e0[k] is None else e1[k] - e0[k]
    line = lambda v: "none" if v is None else "even" if v == 0 else f"{chr(0x2212) if v > 0 else '+'}{_num(abs(v))}"
    f.update(f6_fav=dd("fav") / 10, f6_tot=dd("tot") / 10, f7_wind=dd("wind"), f7_cold=dd("cold"), f8_home=dd("home") / 2, f8_dome=dd("dome"),
             f8_short=float(e1["rest"] <= 5) - float(e0["rest"] <= 5), f8_long=float(e1["rest"] >= 10) - float(e0["rest"] >= 10))
    was = "last game" if back == 1 else f"in W{w0}"
    if e1["fav"] is not None and e0["fav"] is not None:
        info["spread"] = {"title": "Spread", "sub": f"{team} {line(e0['fav'])} {was}, {line(e1['fav'])} now", "rows": [["Spread now", line(e1["fav"])], [f"Spread in W{w0}", line(e0["fav"])]]}
    if e1["tot"] is not None and e0["tot"] is not None:
        info["total"] = {"title": "Game total", "sub": f"{_num(e0['tot'])} {was}, {_num(e1['tot'])} now", "rows": [["Total now", _num(e1["tot"])], [f"Total in W{w0}", _num(e0["tot"])]]}
    # With both known, spread and total read as one fact: the points each side is expected to score (Michael 2026-12-25).
    score = "spread" in info and "total" in info
    if score:
        (us0, them0), (us1, them1) = (((e["tot"] + e["fav"]) / 2, (e["tot"] - e["fav"]) / 2) for e in (e0, e1))
        them = f"{e1['opp']} {_num(them0)} {chr(0x2192)} {_num(them1)}" if e0["opp"] == e1["opp"] else f"Opponent: {e0['opp']} {_num(them0)} {chr(0x2192)} {e1['opp']} {_num(them1)}"
        info["spread"] = {"title": "Expected score", "sub": f"{team} {_num(us0)} {chr(0x2192)} {_num(us1)}. {them}",
                          "rows": info["spread"]["rows"] + info.pop("total")["rows"]}
    wx = lambda e: "Indoors" if e["dome"] else " · ".join(x for x in (f"{e['tempv']:.0f}°F" if e["tempv"] is not None else "", f"{e['windv']:.0f} mph" if e["windv"] is not None else "") if x) or "No reading"
    info["wx"] = {"title": "Wind and cold", "sub": f"{wx(e0)} {was}, {wx(e1)} now", "rows": [["This game", wx(e1)], [f"W{w0}", wx(e0)]]}
    place = lambda e: ("Neutral site" if e["home"] == 0 else "Home" if e["home"] > 0 else "Away") + (", indoors" if e["dome"] else "")
    info["place"] = {"title": "Site and rest", "sub": f"{place(e0)} {was}, {place(e1).lower()} now",
                     "rows": [["This game", place(e1), f"{e1['rest']:.0f} days of rest"], [f"W{w0}", place(e0), f"{e0['rest']:.0f} days of rest"]]}
    # backfield
    own = top = None
    if pos == "RB" and mid == "rush_yds":
        own, top = s.backfield(team, w, pid)
        _o, top0 = s.backfield(team, w0, pid)
        f["f9_own"], f["f9_conc"] = own if own is not None else .5, top - top0 if top is not None and top0 is not None else 0.0
        if own is not None:
            info["role"] = {"title": "His share of the backfield", "sub": f"{100 * own:.0f}% of RB carries in the last 3 games",
                            "rows": [["His share of RB carries", f"{100 * own:.0f}%", "Team's last 3 games"], ["Largest share on the team", f"{100 * top:.0f}%"]]}
    return f, info, (own, top)


GROUPS = {"usual": ("drift",), "form": ("f1_last", "f1_avg3", "f1_snap", "f1_share"), "def": ("f2_def",), "qb": ("f3_in", "f3_back"), "out": ("f4_out",),
          "ret": ("f4_ret",), "health": ("f5_q", "f5_miss", "f5_missn"), "spread": ("f6_fav",), "total": ("f6_tot",), "wx": ("f7_wind", "f7_cold"),
          "place": ("f8_home", "f8_dome", "f8_short", "f8_long"), "role": ("f9_own", "f9_conc")}


def predict(model, f, v0):
    """(expected line, low, high): the range held 90% of the model's misses on past lines of this size."""
    e = model["const"] + sum(c * f.get(k, 0.0) for k, c in model["coef"].items())
    t = sum(v0 >= x for x in model["cuts"])
    return v0 * math.exp(e), v0 * math.exp(e + model["lo"][t]), v0 * math.exp(e + model["hi"][t])


def taken_down(week, now):
    """{(pid, market): time} for this week's lines whose newest DraftKings and FanDuel rows are both "line removed" markers, for
    games not started. A marker trimmed from an earlier day (pipeline/trim.py) is not seen."""
    from .odds import TRACK_DIR
    key = {"player_reception_yds": "rec_yds", "player_rush_yds": "rush_yds"}
    last = {}
    for p in [TRACK_DIR / f"week_{week:02d}.csv"] + sorted(TRACK_DIR.glob(f"week_{week:02d}_poll_*.csv")) + [DATA / "prop_captures.csv"]:
        for r in read_csv(p):
            m, ko = key.get(r.get("market")), parse_iso(r.get("kickoff_utc") or "")
            if not m or not r.get("gsis_id") or not ko or ko <= now or not r["game_id"].startswith(f"{SEASON}_{week:02d}_"):
                continue
            k = (r["gsis_id"], m, r["book"])
            if k not in last or r["captured_utc"] >= last[k][0]:
                last[k] = (r["captured_utc"], to_float(r.get("line")) is None)
    out = {}
    for (pid, m, _b) in last:
        rows = [v for (p, mm, b), v in last.items() if p == pid and mm == m and b in ("draftkings", "fanduel")]
        if rows and all(gone for _t, gone in rows):
            out[(pid, m)] = max(t for t, _g in rows)
    return out


def build(d, players, rows_out, cur, now, log):
    if cur is None:
        return {}
    models = read_json(MODEL_PATH, {}) or {}
    s = Season(d, players, cur)
    gone = taken_down(cur, now)
    summary, detail = {}, {}
    for pid, p in players.items():
        rows = {r["wk"]: r for r in rows_out.get(pid) or []}
        r = rows.get(cur)
        if not r or r["gid"] not in s.games:
            continue
        for mid in COL:
            m = (r.get("m") or {}).get(mid)
            model_key = f"rush_{p['pos']}" if mid == "rush_yds" else mid
            now_ = m if m and m.get("lstat") == "ok" else (m or {}).get("snaps", [None])[-1] if m and m.get("lstat") == "pending" else None
            if not now_ or now_.get("line") is None or f"{model_key}|1" not in models:
                continue
            past = [(w, rows[w]["m"][mid], rows[w]["team"]) for w in sorted(rows) if w < cur and rows[w].get("final") and (rows[w].get("m") or {}).get(mid, {}).get("lstat") == "ok"]
            lines = [(w, x["line"]) for w, x, _t in past]
            for back in (1, 3):
                if len(past) < back:
                    continue
                w0, x0, t0 = past[-back]
                if x0["line"] < MIN_LINE or t0 != r["team"] or x0.get("book") != now_.get("book"):
                    continue
                got = compare(s, pid, p["pos"], mid, r["team"], cur, (w0, x0["line"]), back, lines)
                if not got:
                    continue
                f, info, (own, top) = got
                model = models[f"{model_key}|{back}"]
                exp, lo, hi = predict(model, f, x0["line"])
                facts, sizes = [], {}
                for g, cols in GROUPS.items():
                    if g == "spread" and info.get("spread", {}).get("title") == "Expected score":
                        cols += GROUPS["total"]  # one row, so one size: both effects together
                    elif g == "total" and g not in info:
                        continue
                    raw = sum(model["coef"].get(c, 0.0) * f.get(c, 0.0) for c in cols)
                    v = _pct(raw)
                    if g in info:  # every size, small ones too, for the pop-up's other items
                        sizes[g] = round(100 * (math.exp(raw) - 1), 1)
                    if g in info and abs(v) >= SHOW_PCT:
                        facts.append([v, g, info[g]["title"], info[g]["sub"], info[g]["rows"]])
                facts.sort(key=lambda x: -abs(x[0]))
                skip = not_counted(s, pid, mid, r, cur, gone, own, top, m)
                summary.setdefault(pid, {}).setdefault(mid, {})[str(back)] = [w0, x0["line"], round(exp, 1), round(lo, 1), round(hi, 1)]
                detail.setdefault(pid, {}).setdefault(mid, {})[str(back)] = {"f": facts[:3] + skip if skip and skip[0][1] == "down" else (facts + skip)[:4], "s": sizes, "n": model["n"], "y": [model["seasons"][0], model["seasons"][-1]]}
    write_json(OUT_PATH, {"wk": cur, "p": detail}, compact=True)
    log.append(f"expected lines: {sum(len(v) for v in summary.values())} for {len(summary)} players")
    return summary


def not_counted(s, pid, mid, r, cur, gone, own, top, m):
    """The one fact worth showing that the model cannot size: a real teammate's line taken down, else likely rain."""
    team, best = r["team"], None
    for (q, mm), at in gone.items():
        e = s.pg.get(q) or {}
        ws = [x for x in sorted(e) if x < cur and e[x]["team"] == team]
        if mm != mid or q == pid or not ws or q not in s.byteam[team] or e[ws[-1]]["pos"] not in MATES[mid] or s.report(cur, team, q) in ("Out", "Doubtful"):
            continue
        share = _mean([e[x][SHARE[mid]] for x in ws[-3:]])
        if share >= DOWN_SHARE[mid] and (best is None or share > best[0]):
            best = (share, q, at)
    if best:
        share, q, at = best
        hist = m.get("hist") or []
        before = [v for t, v in hist if t < at]
        after = [v for t, v in hist if t <= at]
        moved = after[-1] - before[-1] if before and after else 0
        split = mid != "rush_yds" or (own is not None and own < LEAD and top < SPLIT)
        word = "carries" if mid == "rush_yds" else "targets"
        sub = f"{_sg(moved)} yds at the same check" if abs(moved) >= 3 else f"{100 * share:.0f}% of team {word}"
        rows = [[s.name(q), f"{100 * share:.0f}%", f"Of team {word}, last 3 games he played"], ["Gone from both books", at, "utc"]]
        if abs(moved) >= 3:
            rows.append(["His line at that check", f"{_num(before[-1])} to {_num(after[-1])}"])
        if split and share >= .15:  # the usual move was only measured for teammates this involved
            rows.append(["Usual move if he is out", f"+{MATE_OUT[mid]}%", "Split backfields, 2024 to 2025" if mid == "rush_yds" else "Teammate with 15% or more of targets, 2023 to 2025"])
        return [[None, "down", f"{s.name(q)}’s line taken down", sub, rows]]
    x = s.wx.get(r["gid"], {})
    pp = to_float(x.get("fc_precip_prob"))
    if x.get("roof") == "open" and pp is not None and pp >= 60:
        return [[None, "rain", f"Rain {pp:.0f}%", "Too few rain games to size", [["Chance of rain", f"{pp:.0f}%"], ["Forecast amount", f"{to_float(x.get('fc_precip_in')) or 0:g} in", "Kickoff hour and the next 3"]]]]
    return []
