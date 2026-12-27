"""The lower half of the yardage outlier pop-up (NFL Board; Michael 2026-12-27): why a line differs from the player's last
lined game, in yards, from the team's other lines.

Works from the built site data (the `out` dict of build.py) plus the final roof state in data/game_facts.csv, so it needs no
network. The yardage
split comes from a small regression fitted once on 2026 weeks 2-15 lines (pipeline/why_model.json, plain numbers, no fitting
here). Sizes are estimates, not proven causes. What the facts do not cover is the gap; a big gap is shown as "this line looks
high / low". That wording describes the line. It is not a tested bet.

Output: site/data/why.json, loaded when a pop-up opens. Receiving yards (WR, TE, RB) and RB rushing yards.
"""
from __future__ import annotations

import csv
import math
import re

from .common import ROOT, SITE, read_json, write_json

MODEL_PATH = ROOT / "pipeline" / "why_model.json"
OUT_PATH = SITE / "data" / "why.json"
GROUP = {"rec_yds": ("WR", "TE", "RB"), "rush_yds": ("RB",), "pass_yds": ("QB",)}
NEW_ROLE = 15                      # snap share up this much (last two games against earlier ones): don't call the line high
MIN_BASE = 15                      # smaller lines were not fitted
FLAG_YDS, FLAG_SHARE = 8, 0.15     # a gap this big, in yards and as a share of the line, is called out
MINUS, ARROW = "\u2212", "\u2192"


def num(v):
    return f"{v:g}"


def signed(v):
    v = round(v)
    return f"{'+' if v > 0 else MINUS if v < 0 else ''}{abs(v)}"


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def names(a):
    if len(a) <= 2:
        return " and ".join(a)
    return f"{a[0]}, {a[1]} and {len(a) - 2} more"


def last_name(n):
    parts = n.split(" ")
    if len(parts) > 2 and parts[-1] in ("Jr.", "Sr.", "II", "III", "IV", "V"):
        return parts[-2]
    return parts[-1]


class Site:
    """This season's lines and games, indexed from the built site data."""

    def __init__(self, out):
        self.out, self.cur = out, out["current_week"]
        self.players = {p["id"]: p for p in out["players"]}
        self.rows = {pid: {r["wk"]: r for r in rs} for pid, rs in out["rows"].items()}
        self.team = {}
        for pid, rs in self.rows.items():
            for w, r in rs.items():
                if r.get("team"):
                    self.team.setdefault((r["team"], w), []).append(pid)
        self.games = {}
        for gid, g in out["games"].items():
            self.games[(g["home"], g["wk"])] = self.games[(g["away"], g["wk"])] = g
        self.roof = {}                     # (team, week) -> how the roof really was, once known
        path = ROOT / "data" / "game_facts.csv"
        if path.exists():
            with open(path, newline="", encoding="utf-8") as fh:
                closed = {x["game_id"] for x in csv.DictReader(fh) if x.get("roof") in ("dome", "closed")}
            for gid, g in out["games"].items():
                if gid in closed:
                    self.roof[(g["home"], g["wk"])] = self.roof[(g["away"], g["wk"])] = "closed"

    def pos(self, pid):
        return (self.players.get(pid) or {}).get("pos")

    def name(self, pid):
        return (self.players.get(pid) or {}).get("name") or pid

    def market(self, pid, w, mid):
        return ((self.rows.get(pid, {}).get(w) or {}).get("m") or {}).get(mid)

    def short(self, pid):
        """Last name, or the full first and last when a current teammate shares the last name."""
        name = self.name(pid)
        last = last_name(name)
        r = self.rows.get(pid, {}).get(self.cur) or {}
        twin = any(x != pid and last_name(self.name(x)) == last for x in self.team.get((r.get("team"), self.cur), []))
        return f"{name.split(' ')[0]} {last}" if twin else last

    def line(self, pid, w, mid):
        """The graded line, else (this week) the newest snapshot. Same rule as the Board."""
        m = self.market(pid, w, mid)
        if not m:
            return None
        if m.get("lstat") == "ok" and m.get("line") is not None:
            return m["line"]
        if m.get("lstat") == "pending" and m.get("snaps"):
            return m["snaps"][-1].get("line")
        return None

    def book(self, pid, w, mid):
        m = self.market(pid, w, mid) or {}
        if m.get("lstat") == "ok":
            return m.get("book")
        return m["snaps"][-1].get("book") if m.get("snaps") else None

    def ruled_out(self, pid):
        """Ruled out this week: the injury report, or a newer ESPN / roster note (as the pop-up's older list reads it)."""
        r = self.rows.get(pid, {}).get(self.cur) or {}
        if re.match(r"(Out|Doubtful)\b", r.get("inj") or "", re.I):
            return True
        for u in (self.out.get("updates") or {}).get(pid) or []:
            k, t = u.get("kind"), u.get("text") or ""
            if (k == "Roster" and re.search("reserve list", t, re.I)) or (k == "ESPN" and re.match("(Out|Injured Reserve):", t, re.I)):
                return True
        return False

    def played(self, pid, w):
        return (self.rows.get(pid, {}).get(w) or {}).get("played") is True

    def qb(self, team, w):
        """(passing-yards line, player) of the team's lined quarterback."""
        c = [(self.line(p, w, "pass_yds"), p) for p in self.team.get((team, w), []) if self.pos(p) == "QB"
             and self.line(p, w, "pass_yds") and not (w == self.cur and self.ruled_out(p))]
        return max(c) if c else (None, None)

    def env(self, team, w):
        g = self.games.get((team, w))
        if not g or g.get("spread") is None or g.get("total") is None:
            return None
        home = g["home"] == team
        fav = g["spread"] if home else -g["spread"]
        return {"fav": fav, "total": g["total"], "pts": (g["total"] + fav) / 2, "opp": g["away"] if home else g["home"],
                "at": "vs" if home else "@", "wx": {**(g.get("wx") or {}), **({"roof": self.roof[(team, w)]} if (team, w) in self.roof else {})},
                "final": g.get("final")}

    def rank(self, team, mid):
        pos, m = ("QB", "pass_yds") if mid == "rec_yds" else ("RB", "rush_yds")
        v = (((self.out.get("defrank") or {}).get(pos) or {}).get(m) or {}).get(team)
        return v[0] if v else None


def weather(e):
    """(text, wind mph or None, indoors)."""
    w = e["wx"]
    if w.get("roof") in ("dome", "closed"):
        return "Indoors", None, True
    pre = "obs_" if e["final"] else "fc_"
    wind, gust, rain = (_f(w.get(pre + k)) for k in ("wind_mph", "gust_mph", "precip_in"))
    if wind is None:
        return "No reading", None, False
    text = f"{wind:.0f} mph" + (f", gusts {gust:.0f}" if gust is not None and gust >= 25 else "")
    if rain and rain >= 0.1:
        text = "Rain, " + text
    return text, wind, False


def _windy(e):
    """Wind in mph as it affects passing: 0 indoors or with no reading."""
    _text, wind, indoors = weather(e)
    return 0.0 if indoors or wind is None else wind


def _f(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def facts(s, pid, mid, team, a):
    """Model inputs and the details behind them for this week against week a."""
    b = s.cur
    l0, l1 = s.line(pid, a, mid), s.line(pid, b, mid)
    e0, e1 = s.env(team, a), s.env(team, b)
    if l0 is None or l1 is None or l0 < MIN_BASE or not e0 or not e1:
        return None
    f, info = {}, {"l0": l0, "l1": l1, "e0": e0, "e1": e1}
    group, mate = GROUP[mid], mid
    if mid == "pass_yds":          # a quarterback's teammates are his receivers, sized from their receiving lines
        group, mate = GROUP["rec_yds"], "rec_yds"
        f["fav"] = (e1["fav"] - e0["fav"]) / 10
        f["pts"] = (e1["pts"] - e0["pts"]) / 10
        d0, d1 = s.rank(e0["opp"], mid), s.rank(e1["opp"], mid)
        f["def"] = ((d1 or 16) - (d0 or 16)) / 32
        info["def"] = (d0, d1)
        f["wind"] = (_windy(e1) - _windy(e0)) / 10
        pool = lambda w: sum(s.line(x, w, mate) or 0 for x in s.team.get((team, w), []) if s.pos(x) in group
                             and not (w == b and s.ruled_out(x)))
        base0, base1 = pool(a), pool(b)
    elif mid == "rec_yds":
        (q0, i0), (q1, i1) = s.qb(team, a), s.qb(team, b)
        if not q0 or not q1:
            return None
        f["pie"] = math.log(q1 / q0)
        info["qb"] = (i0, i1, q0, q1)
        base0, base1 = q0, q1
    else:
        f["fav"] = (e1["fav"] - e0["fav"]) / 10
        f["pts"] = (e1["pts"] - e0["pts"]) / 10
        d0, d1 = s.rank(e0["opp"], mid), s.rank(e1["opp"], mid)
        f["def"] = ((d1 or 16) - (d0 or 16)) / 32
        info["def"] = (d0, d1)
        pool = lambda w: sum(s.line(x, w, mid) or 0 for x in s.team.get((team, w), []) if s.pos(x) == "RB"
                             and not (w == b and s.ruled_out(x)))
        base0, base1 = pool(a), pool(b)
    if not base0 or not base1:
        return None
    out, ret = [], []
    for x in sorted(set(s.team.get((team, a), [])) | set(s.team.get((team, b), []))):
        if x == pid or s.pos(x) not in group:
            continue
        gone, x0, x1 = s.ruled_out(x), s.line(x, a, mate), s.line(x, b, mate)
        if s.played(x, a) and gone and x0:
            out.append((x, x0))
        elif not s.played(x, a) and not gone and x1 is not None and (s.rows.get(x, {}).get(a) is not None):
            ret.append((x, x1))
    out.sort(key=lambda z: -z[1])
    ret.sort(key=lambda z: -z[1])
    f["out"] = sum(v for _x, v in out) / base0
    f["ret"] = sum(v for _x, v in ret) / base1
    if mid == "rush_yds":
        f["out"] = min(f["out"], 1.2)
    games = [s.rows[pid][w] for w in sorted(s.rows[pid]) if w < b and s.rows[pid][w].get("played")]
    if not games:
        return None
    last = games[-1]
    last_line = s.line(pid, last["wk"], mid) or l0
    act = ((last.get("m") or {}).get(mid) or {}).get("act")
    if mid != "pass_yds":
        key = "tshare" if mid == "rec_yds" else "car"
        hist = [g.get(key) or 0 for g in games]
        f["role"] = (hist[-1] - sum(hist[:-1][-6:]) / len(hist[:-1][-6:])) / (1 if key == "tshare" else 40) if len(hist) > 1 else 0.0
    snaps = [g["snap"] for g in games if g.get("snap") is not None]
    info["snap_up"] = sum(snaps[-2:]) / 2 - sum(snaps[:-2][-6:]) / len(snaps[:-2][-6:]) if len(snaps) > 3 else 0.0
    f["perf"] = max(-1.0, min(1.5, (act or 0) / last_line - 1)) if act is not None else 0.0
    info.update(out=out, ret=ret, games=games, last=(last["wk"], last_line, act))
    return f, info


def split(model, f, l0, l1):
    """Yards per fact, taken one after another, and what is left over."""
    run, yards = 0.0, {}
    for k, v in f.items():
        d = model["coef"].get(k, 0.0) * v
        yards[k] = l0 * (math.exp(run + d) - math.exp(run))
        run += d
    return yards, l1 - l0 * math.exp(run)


def movers(s, pid, mid, team, a, limit=6):
    """Teammates with a line both weeks: (name, change). For a quarterback these are his receivers."""
    if mid == "pass_yds":
        mid = "rec_yds"
    rows = []
    for x in s.team.get((team, s.cur), []):
        if x == pid or s.pos(x) not in GROUP[mid] or s.ruled_out(x):
            continue
        x0, x1 = s.line(x, a, mid), s.line(x, s.cur, mid)
        if x0 is not None and x1 is not None:
            rows.append((s.short(x), x1 - x0, x1))
    rows.sort(key=lambda z: -z[2])
    return [(n, d) for n, d, _v in rows[:limit - 1]]


def bars(label, games, key, scale=1.0):
    v = [[f"W{g['wk']}", round((g.get(key) or 0) * scale)] for g in games[-5:] if g.get(key) is not None]
    return {"label": label, "v": v} if len(v) > 1 else None


def backfield(s, pid, team):
    """Carries in the team's last five games, this player and the other backs who had any."""
    weeks = sorted(w for (t, w) in s.games if t == team and w < s.cur and s.games[(t, w)].get("final"))[-5:]
    backs = [x for x in s.rows if s.pos(x) == "RB" and any((s.rows[x].get(w) or {}).get("team") == team for w in weeks)]
    cell = lambda x, w: (s.rows[x].get(w) or {})
    total = {x: sum(cell(x, w).get("car") or 0 for w in weeks) for x in backs}
    keep = [pid] + sorted((x for x in backs if x != pid and total[x] >= 3), key=lambda x: -total[x])[:3]
    rows = []
    for x in keep:
        vals = []
        for w in weeks:
            r = cell(x, w)
            vals.append("out" if r.get("played") is False else "\u2013" if r.get("car") is None else f"{r['car']:g}")
        rows.append([s.short(x)] + vals)
    if len(rows) < 2:
        return None
    notes = [f"{s.short(x)} is questionable." for x in keep[1:]
             if re.match("Questionable", (cell(x, s.cur).get("inj") or ""), re.I) and not s.ruled_out(x)]
    return {"t": "Backfield carries", "p": notes, "tbl": {"head": [""] + [f"W{w}" for w in weeks], "rows": rows, "me": 0}}


def script(s, pid, mid, team, a, info, yards):
    """The game script row: one sentence, then last game against this one."""
    e0, e1 = info["e0"], info["e1"]
    spread = lambda e: "Even" if e["fav"] == 0 else f"{team} {MINUS if e['fav'] > 0 else '+'}{num(abs(e['fav']))}"
    bits = []
    d_tot = e1["total"] - e0["total"]
    if abs(d_tot) >= 3:
        bits.append("higher-scoring" if d_tot > 0 else "lower-scoring")
    if abs(e1["fav"]) <= 3 < abs(e0["fav"]):
        bits.append("closer")
    elif e1["fav"] >= 3 and e1["fav"] - e0["fav"] >= 3:
        bits.append(f"{team} more favored")
    elif e1["fav"] <= -3 and e0["fav"] - e1["fav"] >= 3:
        bits.append(f"{team} a bigger underdog")
    (t0, w0, in0), (t1, w1, in1) = weather(e0), weather(e1)
    if (w0 or 0) - (w1 or 0) >= 10:
        bits.append("calmer weather")
    elif (w1 or 0) >= 15 and (w1 or 0) - (w0 or 0) >= 5:
        bits.append("windier")
    r0, r1 = s.rank(e0["opp"], mid), s.rank(e1["opp"], mid)
    kind = "run" if mid == "rush_yds" else "pass"
    if r0 and r1 and abs(r1 - r0) >= 8:
        bits.append(f"a {'weaker' if r1 > r0 else 'tougher'} {kind} defense")
    text = ("Compared with last game: " + ", ".join(bits) + ".") if bits else "Much like last game."
    rows = [["Spread", spread(e0), spread(e1)], ["Total", num(e0["total"]), num(e1["total"])]]
    if r0 and r1:
        rows.append([f"{kind.title()} D (1st = best)", ordinal(r0), ordinal(r1)])
    if (w0 or 0) >= 12 or (w1 or 0) >= 12 or t0.startswith("Rain") or t1.startswith("Rain") or in0 != in1:
        rows.append(["Weather", t0, t1])
    lines = [("rush_att", "carries", pid)] if mid == "rush_yds" else [("pass_att", "attempts", pid)] if mid == "pass_yds" else []
    q0, q1 = s.qb(team, a)[1], s.qb(team, s.cur)[1]
    if mid == "rec_yds" and q0 and q0 == q1:
        lines = [("pass_yds", "pass yds", q1), ("pass_att", "attempts", q1)]
    elif mid == "rush_yds" and q0 and q0 == q1:
        lines.append(("pass_att", "attempts", q1))
    for m, label, who in lines:
        x0, x1 = s.line(who, a, m), s.line(who, s.cur, m)
        if x0 is not None and x1 is not None:
            rows.append([f"{s.short(who)} {label}", num(x0), num(x1)])
    head = ["", f"W{a} {e0['at']} {e0['opp']}", f"{e1['at']} {e1['opp']}"]
    return {"y": round(yards) if abs(yards) >= 0.5 else None, "t": "Game script", "p": [text], "tbl": {"head": head, "rows": rows, "gs": 1}}


def explain(s, pid, mid, team, a, model):
    got = facts(s, pid, mid, team, a)
    if not got:
        return None
    f, info = got
    l0, l1 = info["l0"], info["l1"]
    y, gap = split(model, f, l0, l1)
    flag = "hi" if gap >= FLAG_YDS and gap >= FLAG_SHARE * l1 else "lo" if -gap >= FLAG_YDS and -gap >= FLAG_SHARE * l1 else None
    big, small, rest = [], [], 0.0        # big: rows with their own yards; heads: (size, headline)
    heads = []
    qbc = mid == "rec_yds" and info["qb"][0] != info["qb"][1]
    mv = movers(s, pid, mid, team, a)
    me = [s.short(pid), l1 - l0, 1]     # his own bar, except beside a quarterback: passing and receiving yards aren't alike
    moved = {"label": None, "v": ([] if mid == "pass_yds" else [me]) + [[n, d, 0] for n, d in mv]} if mv else None
    if qbc:
        i0, i1, q0, q1 = info["qb"]
        big.append({"y": y["pie"], "t": "QB change", "kv": [["QB", s.short(i0), s.short(i1)], ["QB pass yds", num(q0), num(q1)]],
                    **({"cap": f"Other {team} receivers", "mv": [[n, d, 0] for n, d in mv]} if mv else {})})
        back = any(s.played(i1, w) for w in s.rows.get(i1, {}) if w < a)
        heads.append((abs(y["pie"]), f"{s.name(i1)} is {'back' if back else 'in'} at QB."))
    for key, people, word in (("out", info["out"], "out"), ("ret", info["ret"], "back")):
        if not people:
            continue
        label = names([s.short(x) for x, _v in people]) + " " + word
        if abs(y[key]) < 1:
            rest += y[key]
            continue
        row = {"y": y[key], "t": label, "kv": [[f"{s.short(x)} line", num(v) if key == "out" else "none",
                                                "Out" if key == "out" else num(v)] for x, v in people[:3]]}
        if key == "out" and moved:
            row.update(cap="His receivers\u2019 lines" if mid == "pass_yds" else "Teammates\u2019 lines", mv=moved["v"])
        big.append(row)
        heads.append((abs(y[key]), label + "."))
    if "wind" in y and abs(y["wind"]) >= 1.5:
        w0, w1 = weather(info["e0"])[0], weather(info["e1"])[0]
        big.append({"y": y["wind"], "t": "Weather", "kv": [["Wind", w0, w1]]})
        heads.append((abs(y["wind"]), "Better passing weather." if y["wind"] > 0 else "Worse passing weather."))
    else:
        rest += y.get("wind", 0.0)
    if "def" in y and abs(y["def"]) >= 2:
        d0, d1 = info["def"]
        kind, versus = ("pass", "QBs") if mid == "pass_yds" else ("run", "RBs")
        big.append({"y": y["def"], "t": f"Opponent {kind} defense",
                    "kv": [[f"Rank vs {versus} (1st = best)", f"{info['e0']['opp']} {ordinal(d0)}", f"{info['e1']['opp']} {ordinal(d1)}"]]} if d0 and d1 else {"y": y["def"], "t": f"Opponent {kind} defense"})
        heads.append((abs(y["def"]), f"A {'softer' if y['def'] > 0 else 'tougher'} {kind} defense."))
    elif "def" in y:
        rest += y["def"]
    wk, ll, act = info["last"]
    if act is not None and abs(y["perf"]) >= 1:
        row = {"y": y["perf"], "t": "Last game", "kv": [["Line, result", num(ll), f"{act:g} yds"]]}
        share = info["games"][-1].get("tshare")
        if mid == "rec_yds" and share and share >= 0.25 and act < ll:
            row["p"] = [f"{100 * share:.0f}% of targets, so the role held up."]
        big.append(row)
        heads.append((abs(y["perf"]), "A big last game." if y["perf"] > 0 else "A quiet last game."))
    else:
        rest += y["perf"]
    if abs(y.get("role", 0.0)) >= 2:
        b = bars("Target share" if mid == "rec_yds" else "Carries", info["games"], "tshare" if mid == "rec_yds" else "car", 100 if mid == "rec_yds" else 1)
        big.append({"y": y["role"], "t": "Bigger role" if y["role"] > 0 else "Smaller role", **({"bars": {**b, "u": "%" if mid == "rec_yds" else ""}} if b else {})})
        heads.append((abs(y["role"]), "His role grew." if y["role"] > 0 else "His role shrank."))
    else:
        rest += y.get("role", 0.0)
    if mid == "rush_yds":
        bf = backfield(s, pid, team)
        if bf:
            big.append({"y": None, **bf})
    big.sort(key=lambda r: -abs(r["y"]) if r["y"] is not None else 0)

    scripted = 0.0 if qbc else y.get("pie", 0.0) if mid == "rec_yds" else y["fav"] + y["pts"]
    if scripted:
        heads.append((abs(scripted), "The game script points to " + ("more yards." if scripted > 0 else "fewer yards.")))
    new_role = flag == "hi" and info["snap_up"] >= NEW_ROLE
    if new_role:                   # a role that just opened is something these numbers size badly (Reggie Virgil, W16)
        flag = None
    total_gap = gap + rest
    fill = [x for x, v in info["out"] if v > l0 and s.pos(x) == s.pos(pid)]     # a bigger role just opened up
    rows = []
    flag_row = None
    if flag:
        past = [s.line(pid, w, mid) for w in s.rows[pid] if w < s.cur and s.line(pid, w, mid) is not None]
        why = []
        if flag == "hi" and past and l1 > max(past):
            why.append(f"His highest line this season (was {num(max(past))}).")
        if flag == "lo" and past and l1 < min(past):
            why.append(f"His lowest line this season (was {num(min(past))}).")
        if not info["out"] and flag == "hi":
            why.append("No teammate with a line is newly out.")
        if mv and flag == "lo" and l1 < l0 and all(d > 0 for _n, d in mv):
            why.append(f"Every other {team} player here with a line went up; he went down.")
        if flag == "hi" and fill:
            why.append(f"He is filling in for {s.short(fill[0])}, and fill-in roles are hard to size.")
        flag_row = {"y": gap, "t": "More than the facts support" if flag == "hi" else "Less than the facts support", "flag": 1,
                    "p": [" ".join(why)] if why else [], **({"mv": moved["v"]} if moved else {})}
        total_gap = rest
    if flag_row:
        rows.append(flag_row)
    rows += big
    if abs(total_gap) >= 1.5:
        note = "Small moves with no single cause."
        played = [w for w in sorted(s.rows[pid]) if w < a]
        missed = 0
        for w in reversed(played):
            if s.rows[pid][w].get("played") is False and s.rows[pid][w].get("opp"):
                missed += 1
            else:
                break
        before = [s.line(pid, w, mid) for w in played if s.line(pid, w, mid) is not None]
        if missed >= 2 and before:
            note = f"W{a} was his first game back after missing {missed}. His line was {num(before[-1])} before that."
        if new_role:
            rows.append({"y": total_gap, "t": "New role, hard to size",
                         "p": [f"His snap share is up {info['snap_up']:.0f} points over his last two games."]})
        elif not flag and abs(total_gap) >= 5:      # too big to call small moves: say it, without the "looks high" box
            past = [s.line(pid, w, mid) for w in played if s.line(pid, w, mid) is not None]
            why = [note] if note.startswith("W") else []
            if total_gap > 0 and past and l1 > max(past):
                why.append(f"His highest line this season (was {num(max(past))}).")
            if total_gap > 0 and not info["out"]:
                why.append("No teammate with a line is newly out.")
            rows.append({"y": total_gap, "t": "More than the facts support" if total_gap > 0 else "Less than the facts support",
                         "p": [" ".join(why)] if why else [], **({"mv": moved["v"]} if moved and not qbc else {})})
        else:
            rows.append({"y": total_gap, "t": "Everything else", "p": [note]})
    rows.append(script(s, pid, mid, team, a, info, scripted))
    for r in rows:
        if r.get("y") is not None:
            r["y"] = round(r["y"])
    heads.sort(key=lambda h: -h[0])
    head = ("A new, bigger role." if new_role else "This line looks high." if flag == "hi" else "This line looks low." if flag == "lo"
            else f"A bit {'higher' if total_gap > 0 else 'lower'} than the facts support." if abs(total_gap) >= 5 and (not heads or abs(total_gap) > heads[0][0])
            else heads[0][1] if heads and heads[0][0] >= 3 else "Small moves add up.")
    return {"a": a, "l0": l0, "l1": l1, "book": s.book(pid, s.cur, mid), "head": head, "flag": flag, "gap": round(gap, 1),
            "fill": bool(fill), "new_role": new_role, "rows": rows}


def build(out, log, path=OUT_PATH):
    model = read_json(MODEL_PATH, {}) or {}
    cur = out.get("current_week")
    result = {}
    if cur is not None and model:
        s = Site(out)
        for pid, rs in s.rows.items():
            r = rs.get(cur)
            if not r or s.ruled_out(pid):
                continue
            for mid in GROUP:
                if mid not in model or s.pos(pid) not in GROUP[mid] or s.line(pid, cur, mid) is None:
                    continue
                team = r.get("team")
                past = [w for w in sorted(rs) if w < cur and cur - w <= 3 and s.line(pid, w, mid) is not None and rs[w].get("played")]
                if not past or rs[past[-1]].get("team") != team:
                    continue
                got = explain(s, pid, mid, team, past[-1], model[mid])
                if got:
                    result.setdefault(pid, {})[mid] = got
    write_json(path, {"wk": cur, "p": result}, compact=True)
    log.append(f"why: {sum(len(v) for v in result.values())} pop-ups")
    return result
