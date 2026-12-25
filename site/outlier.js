"use strict";
// Outlier pop-up (Board, NFL side): tapping an amber box shows the move, its chart, Over/Under buttons and the expected
// line with the facts behind it (yardage lines), else the facts that fit or go against the move. UI only: reads data, changes nothing.
(function () {
  const MINUS = "\u2212";
  const MARKET = { rec_yds: "Receiving yards", rush_yds: "Rushing yards", pass_yds: "Passing yards", rec: "Receptions", pass_cmp: "Completions" };
  const SHORT = { rec_yds: "Rec yds", rush_yds: "Rush yds", pass_yds: "Pass yds", rec: "Receptions", pass_cmp: "Completions" };
  const whole = (v) => Math.round(Math.abs(v));
  const chg = (d, unit, base) => `${d > 0 ? "+" : d < 0 ? MINUS : ""}${whole(d)}${unit ? " " + unit : ""}${base > 0 ? ` (${d > 0 ? "+" : d < 0 ? MINUS : ""}${whole((d / base) * 100)}%)` : ""}`;
  const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + "…" : s);
  const lineAt = (m) => { const s = latestSnap(m); return m && m.lstat === "ok" && m.line != null ? m.line : s ? s.line : null; };
  const openAt = (m) => (m && m.hist && m.hist.length ? m.hist[0][1] : m && m.snaps && m.snaps.length ? m.snaps[0].line : null);
  const gradedAt = (pid, wk, mid) => { const m = ((rowFor(pid, wk) || {}).m || {})[mid]; return m && m.lstat === "ok" ? m.line : null; };

  function weeksOf(o) {
    return D.weeks.filter((w) => w < o.wk).slice(-5).map((w) => {
      const x = rowFor(o.pid, w) || {}, m = (x.m || {})[o.mid] || {}, on = x.played === true;
      return { wk: w, opp: x.opp || "", on, bye: x.wk == null, line: m.lstat === "ok" ? m.line : null, act: on && m.act != null ? m.act : null, snap: on ? x.snap : null };
    });
  }

  // Teammates ruled out this week who had a real role in the last three weeks.
  function ruledOut(o, group) {
    const g = D.games[o.r.gid], since = Date.parse(g.ko) - 6 * 864e5, out = [];
    for (const p of D.players) {
      if (p.id === o.pid || !group.includes(p.pos)) continue;
      const r = rowFor(p.id, o.wk);
      if (!r || (r.team || p.team) !== o.team) continue;
      const gone = /^Out\b/i.test(r.inj || "") || (D.updates[p.id] || []).some((u) => Date.parse(u.t) >= since &&
        ((u.kind === "Roster" && /reserve list/i.test(u.text)) || (u.kind === "Injury" && /status: Out\b/i.test(u.text)) || (u.kind === "ESPN" && /^(Out|Injured Reserve):/i.test(u.text))));
      // A real role: he played and had a graded prop line in one of the last three weeks.
      const role = (D.rows[p.id] || []).some((x) => x.wk < o.wk && x.wk >= o.wk - 3 && x.played === true && Object.values(x.m || {}).some((m) => m.lstat === "ok" && m.line != null));
      if (gone && role) out.push(p.name);
    }
    return out;
  }

  // Each fact: tag "fit" (points the same way as the move), "vs" (the other way), "no" (does not explain it) or "note".
  function reasons(o, kind, up) {
    const out = [], g = D.games[o.r.gid], w = g.wx || {}, prev = weeksOf(o).filter((x) => x.line != null).pop();
    const rb = o.p.pos === "RB", rushing = o.mid === "rush_yds" && !o.qb, passing = !rushing && o.mid !== "rush_yds";
    const add = (pushUp, title, sub) => out.push({ tag: pushUp == null ? "no" : pushUp === up ? "fit" : "vs", title, sub });
    const group = rushing || rb ? ["RB"] : ["WR", "TE"];
    const gone = ruledOut(o, group);
    if (gone.length) add(kind === "snap" || !o.qb, `${gone.slice(0, 3).join(", ")} ruled out`, o.qb ? "Fewer of his usual targets are available." : "Their work has to go to someone.");
    const inj = (o.r.inj || "").match(/Questionable|Doubtful/i);
    if (inj) add(false, "His own injury status", o.r.inj);
    const missed = weeksOf(o).filter((x) => !x.on && !x.bye).map((x) => "W" + x.wk);
    if (missed.length && kind !== "open" && !up) add(false, `Missed ${missed.join(", ")}`, "No game played in those weeks.");
    const line = kind !== "snap"; // weather, defense and projected volume speak to a line, not to last game's snaps
    if (line && passing && w.roof !== "dome") {
      const v = wxValues(w), bad = [];
      if (v) {
        if (v.pp >= 60) bad.push(`rain ${v.pp}%`);
        if (v.wind >= 15 || v.gust >= 25) bad.push(`wind ${v.wind} mph, gusts ${v.gust} mph`);
        if (v.t <= 32) bad.push(`${v.t}°F`);
      }
      if (bad.length) add(false, "Bad passing weather", bad.join(" · "));
    }
    const opp = o.r.opp, pos = o.p.pos, rank = (t) => (((D.defrank || {})[pos] || {})[o.mid] || {})[t];
    const own = (o.r.m[o.mid] || {}), c = own.drk != null ? [own.drk, own.dav, own.dn, own.dof] : rank(opp);
    if (line && c && c[2] >= 3) {
      const tough = c[0] <= Math.round(c[3] / 4), easy = c[0] > c[3] - Math.round(c[3] / 4);
      const last = kind === "week" && prev ? rank(prev.opp) : null;
      const what = MARKET[o.mid].toLowerCase();
      add(tough ? false : easy ? true : null, `${opp} ${tough ? "allows little" : easy ? "allows a lot" : "is mid-pack"} to ${pos}s`,
        `${c[1]} ${what} a game, ${ordinal(c[0])} of ${c[3]} (1st = fewest).` + (last ? ` ${prev.opp} (W${prev.wk}): ${last[1]}, ${ordinal(last[0])}.` : ""));
    }
    // Projected volume: carries for a rushing line, the starting QB's pass attempts for a catching line.
    let vol = null;
    if (!line) vol = null;
    else if (rushing) vol = { pid: o.pid, mid: "rush_att", label: "Carries line" };
    else if (passing && !o.qb) {
      const q = slotsFor(o.wk).find((s) => s.slot === "QB1" && (rowFor(s.pid, o.wk) || {}).gid === o.r.gid && rowFor(s.pid, o.wk).team === o.team);
      if (q) vol = { pid: q.pid, mid: "pass_att", label: `${q.name} pass attempts line` };
    }
    if (vol) {
      const m = ((rowFor(vol.pid, o.wk) || {}).m || {})[vol.mid], now = lineAt(m);
      const from = kind === "open" ? openAt(m) : prev ? gradedAt(vol.pid, prev.wk, vol.mid) : null;
      if (now != null && from != null) add(now === from ? null : now > from, vol.label, `${num(from)} → ${num(now)}`);
      else if (now != null) {
        // No earlier carries line: compare with the carries he actually had in the last game.
        const car = rushing ? (D.rows[o.pid] || []).filter((x) => x.wk < o.wk && x.played === true && x.final && x.car != null).sort((a, b) => a.wk - b.wk).pop() : null;
        if (car) add(now === car.car ? null : now > car.car, vol.label, `${num(now)} this week, ${num(car.car)} carries in W${car.wk}`);
        else out.push({ tag: "no", title: vol.label, sub: `${num(now)} this week` });
      }
    }
    if (line && rushing && g.spread) {
      const fav = g.spread > 0 ? g.home : g.away, by = Math.abs(g.spread);
      if (by >= 3) add(fav === o.team, fav === o.team ? "His team is favored" : "His team is the underdog", `${fav} ${MINUS}${by}`);
    }
    if (kind === "open") {
      const mates = D.players.filter((p) => p.id !== o.pid && group.includes(p.pos)).map((p) => {
        const r = rowFor(p.id, o.wk); if (!r || r.gid !== o.r.gid || (r.team || p.team) !== o.team) return null;
        const m = r.m[o.mid], a = openAt(m), b = lineAt(m);
        return a != null && b != null && a !== b ? { name: p.name, a, b } : null;
      }).filter(Boolean).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a));
      const t = mates[0];
      if (t && Math.abs(t.b - t.a) >= 3) {
        const same = t.b > t.a === up;
        out.push({ tag: same ? "fit" : "no", title: `${t.name} moved ${t.b > t.a ? "up" : "down"}${same ? " too" : ""}`, sub: `${num(t.a)} → ${num(t.b)} since open` });
      }
    }
    const order = { fit: 0, vs: 1, no: 2 };
    out.sort((a, b) => order[a.tag] - order[b.tag]);
    const list = out.slice(0, 4); // four at most, so the pop-up fits a phone screen
    // The newest injury or roster note the app holds from this week, shown as written (no tag judgement).
    const from = Date.parse(g.ko) - 3.5 * 864e5;
    const notes = (D.updates[o.pid] || []).filter((u) => /^(ESPN|Injury|Practice)/.test(u.kind) && Date.parse(u.t) >= from);
    const n = notes.find((u) => u.kind === "ESPN") || notes[0];
    if (n) list.push({ tag: "note", title: "Latest note", sub: clip(n.text, 140) });
    return list;
  }

  // Weekly bars (actual) with the line on the same y axis; "Now" is the line only.
  function weekChart(o, snaps) {
    const cols = weeksOf(o).concat([{ now: true, opp: o.r.opp, line: o.now, snap: null, on: true, act: null }]);
    const W = 358, cw = W / cols.length, base = 150, H = base + 30;
    const vals = cols.flatMap((c) => (snaps ? [c.snap] : [c.line, c.act])).filter((v) => v != null);
    const max = Math.max(...vals, 1), Y = (v) => base - ((base - 20) * Math.max(v, 0)) / max;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${snaps ? "Snap share" : "Line and actual"} by week"><line x1="6" x2="${W - 6}" y1="${base}" y2="${base}" class="ol-grid"/>`;
    cols.forEach((c, i) => {
      const cx = i * cw + cw / 2, bw = Math.min(cw * 0.66, 40), v = snaps ? c.snap : c.act;
      if (v != null) {
        const col = snaps ? "var(--push)" : c.line == null || c.act === c.line ? "var(--muted)" : c.act > c.line ? "var(--over)" : "var(--under)";
        const h = Math.max(2, base - Y(v));
        s += `<rect x="${cx - bw / 2}" y="${base - h}" width="${bw}" height="${h}" rx="${Math.min(5, h / 2)}" fill="${col}" opacity=".26"/><text x="${cx}" y="${base - 5}" class="ol-act" fill="${col}">${snaps ? Math.round(v) + "%" : num(v)}</text>`;
      } else if (!c.now) s += `<text x="${cx}" y="${base - 5}" class="ol-ax">${c.bye ? "bye" : c.on ? MINUS : "out"}</text>`;
      s += `<text x="${cx}" y="${base + 13}" class="ol-ax">${c.now ? "Now" : "W" + c.wk}</text><text x="${cx}" y="${base + 25}" class="ol-ax">${esc(c.opp)}</text>`;
    });
    if (!snaps) {
      const pts = cols.map((c, i) => ({ i, x: i * cw + cw / 2, v: c.line, now: c.now })).filter((p) => p.v != null);
      pts.slice(1).forEach((p, k) => { const a = pts[k]; s += `<line x1="${a.x}" y1="${Y(a.v)}" x2="${p.x}" y2="${Y(p.v)}" class="ol-link"${p.i - a.i > 1 ? ' stroke-dasharray="3 4"' : ""}/>`; });
      for (const p of pts) {
        const col = p.now ? "var(--accent)" : "var(--ink)";
        s += `<circle cx="${p.x}" cy="${Y(p.v)}" r="3.2" fill="${col}"/><text x="${p.x}" y="${Y(p.v) - 7}" class="ol-ln" fill="${col}">${num(p.v)}</text>`;
      }
    }
    return s + "</svg>";
  }

  // Every DraftKings line recorded this week, as steps.
  function openChart(o) {
    const h = o.hist, W = 358, H = 140, L = 8, R = 36, T = 16, B = 20, vals = h.map((p) => p.v);
    const lo = Math.min(...vals) - 2, hi = Math.max(...vals) + 2;
    const t0 = h[0].t, t1 = Math.max(Date.now(), h[h.length - 1].t), X = (t) => L + ((W - L - R) * (t - t0)) / Math.max(1, t1 - t0), Y = (v) => T + ((H - T - B) * (hi - v)) / (hi - lo);
    let d = `M${X(h[0].t).toFixed(1)} ${Y(h[0].v).toFixed(1)}`;
    for (const p of h.slice(1)) d += `H${X(p.t).toFixed(1)}V${Y(p.v).toFixed(1)}`;
    d += `H${W - R}`;
    const day = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Chicago" });
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="DraftKings line since first capture">`, seen = day.format(t0), lastX = X(t0);
    s += `<text x="${L}" y="${H - 5}" class="ol-ax ol-start">${seen}</text>`;
    for (let t = t0; t <= t1; t += 36e5) {
      const n = day.format(t);
      if (n !== seen) { seen = n; const x = X(t); s += `<line x1="${x}" x2="${x}" y1="${T}" y2="${H - B}" class="ol-grid"/>`; if (x - lastX > 30) { s += `<text x="${x + 3}" y="${H - 5}" class="ol-ax ol-start">${n}</text>`; lastX = x; } }
    }
    s += `<path d="${d}" fill="none" stroke="var(--ink)" stroke-width="2"/><circle cx="${X(t0)}" cy="${Y(o.open)}" r="3.2" fill="var(--ink)"/><text x="${X(t0)}" y="${Y(o.open) - 7}" class="ol-ln ol-start" fill="var(--ink)">${num(o.open)}</text>`;
    s += `<circle cx="${W - R}" cy="${Y(o.now)}" r="3.4" fill="var(--accent)"/><text x="${W - R + 6}" y="${Y(o.now) + 4}" class="ol-ln ol-start" fill="var(--accent)">${num(o.now)}</text>`;
    return s + "</svg>";
  }

  // Small chart floating in the card's corner, no axes: actual as bars, the prop line as a line, ending at this week's line.
  function miniChart(o) {
    const cols = weeksOf(o).concat([{ now: true, line: o.now, act: null }]), W = 114, cw = W / cols.length, base = 54, zero = base - 11; // room for the actual inside its bar
    const max = Math.max(...cols.flatMap((c) => [c.line, c.act]).filter((v) => v != null), 1), Y = (v) => zero - ((zero - 10) * Math.max(v, 0)) / max;
    let over = 0, under = 0, bars = "", pts = [];
    cols.forEach((c, i) => {
      const cx = i * cw + cw / 2, side = c.line == null || c.act == null || c.act === c.line ? "" : c.act > c.line ? "over" : "under";
      if (side === "over") over++; else if (side === "under") under++;
      const col = side ? `var(--${side})` : "var(--muted)";
      if (c.act != null) bars += `<rect x="${cx - 7.5}" y="${Y(c.act)}" width="15" height="${base - Y(c.act)}" rx="2" fill="${col}" opacity=".28"/><text x="${cx}" y="${base - 3}" fill="${col}">${num(c.act)}</text>`;
      if (c.line != null) pts.push({ x: cx, y: Y(c.line), v: c.line, now: c.now });
    });
    if (!bars) return "";
    const path = `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(" ")}"/>` +
      pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${p.now ? 2.4 : 1.5}" fill="${p.now ? "var(--accent)" : "var(--ink)"}"/>`).join("");
    const labels = pts.map((p) => `<text class="ol-mln" x="${p.x}" y="${p.y - 4}" fill="${p.now ? "var(--accent)" : "var(--ink)"}">${num(p.v)}</text>`).join("");
    return `<div class="ol-mini"><svg viewBox="0 0 ${W} ${base}" role="img" aria-label="${MARKET[o.mid]} by week: actual as bars, line as a line. Over ${over}, under ${under}.">${bars}${path}${labels}</svg>` +
      `<div>${SHORT[o.mid]}</div></div>`;
  }

  // Over / Under buttons. They reuse the player page's markup (data-bet), so "Save to My picks" behaves the same.
  // DraftKings, the book the pop-up charts; FanDuel when DraftKings has no link for that side.
  // With no link from either, a short notice takes the buttons' place, so the pop-up never just leaves them out.
  function buttons(o) {
    const L = ((D.links || {})[o.pid] || {})[o.mid] || {}, g = D.games[o.r.gid];
    if (new Date(g.ko) <= new Date()) return "";
    const live = (k) => (k && k.gid === o.r.gid && k.point != null ? k : null), dk = live(L.draftkings), fd = live(L.fanduel);
    const pick = (key) => {
      const d = dk && dk[key] && DK_SLIP.test(dk[key].url || "") ? { book: "draftkings", ent: dk, x: dk[key] } : null;
      const f = fd && fd[key] && FD_SLIP.test(fd[key].url || "") ? { book: "fanduel", ent: fd, x: fd[key] } : null;
      return d || f;
    };
    const over = pick("o"), under = pick("u");
    if (!over && !under) return `<p class="ol-nobet">No DraftKings or FanDuel bet link for this right now, so there is nothing to put on a slip. The line may have been taken down.</p>`;
    const mixed = over && under && over.book !== under.book, name = (c) => (c.book === "draftkings" ? "DraftKings" : "FanDuel");
    const a = (side, key, c) => (c ? `<a class="ol-bet" href="${esc(c.x.url)}" target="_blank" rel="noopener" data-bet="${key}" data-book="${c.book}" data-pid="${esc(o.pid)}" data-bmid="${esc(o.mid)}"><b>${side} ${num(c.ent.point)}</b> <span>${c.x.price == null ? "" : odds(c.x.price)}${mixed ? ` ${c.book === "draftkings" ? "DK" : "FD"}` : ""}</span></a>` : "");
    const opt = window.STIX_PICKS && window.STIX_PICKS.fdOptions ? window.STIX_PICKS.fdOptions(o.pid, o.mid) : { label: "", note: "" };
    return `<div class="betbox ol-bets"><div class="ol-btns">${a("Over", "o", over)}${a("Under", "u", under)}</div><div class="ol-book">${mixed ? "DraftKings and FanDuel" : name(over || under)} ↗</div>${opt.label}${opt.note}</div>`;
  }

  // Expected line (pipeline/expected.py): what the known facts usually do to a line since his last lined game (back 1) or three
  // lined games ago (back 3). It explains a line; it is not a pick. Rows: [base week, base line, expected, low, high].
  const expRow = (o, back) => { const e = ((D.expected || {})[o.pid] || {})[o.mid]; return o.wk === D.current_week && e && e[back] ? { back, wk: e[back][0], base: e[back][1], exp: e[back][2], lo: e[back][3], hi: e[back][4] } : null; };
  // Stuck (Michael 2026-12-24): the facts called for 10%+ and 3+ yards, the line moved less than half of that, and it is still
  // 5+ yards and 15%+ away from the expected line.
  function stuck(o) {
    if (o.now == null) return null;
    return ["1", "3"].map((b) => expRow(o, b)).find((x) => {
      if (!x) return false;
      const want = x.exp - x.base, off = Math.abs(o.now - x.exp);
      return Math.abs(want) >= 3 && Math.abs(want) / x.base >= 0.1 && Math.abs(o.now - x.base) < Math.abs(want) / 2 && off >= 5 && off / x.exp >= 0.15;
    }) || null;
  }
  let LOADING = null, STAMP = "";
  const loadFacts = () => (LOADING && STAMP === D.generated_utc) ? LOADING : (STAMP = D.generated_utc, LOADING = fetch("data/expected.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))).catch((e) => { LOADING = null; throw e; }));

  function rangeBox(x, now) {
    const W = 334, a = Math.min(x.lo, now), b = Math.max(x.hi, now), pad = (b - a) * 0.09, X = (v) => (14 + ((W - 28) * (v - a + pad)) / (b - a + 2 * pad)).toFixed(1);
    const odd = now < x.lo || now > x.hi, col = odd ? "var(--push)" : "var(--accent)", word = odd ? (now > x.hi ? "Above normal range" : "Below normal range") : "In normal range";
    return `<div class="ol-xl"><div class="ol-xh">Expected <b>${Math.round(x.exp)}</b><i${odd ? ' class="odd"' : ""}>${word}</i></div>` +
      `<svg viewBox="0 0 ${W} 56" role="img" aria-label="Line ${num(now)}, expected ${Math.round(x.exp)}, normal range ${Math.round(x.lo)} to ${Math.round(x.hi)}"><rect x="${X(x.lo)}" y="24" width="${(X(x.hi) - X(x.lo)).toFixed(1)}" height="8" rx="4" fill="var(--ink)" opacity=".16"/>` +
      `<text x="${X(x.lo)}" y="49">${Math.round(x.lo)}</text><text x="${X(x.hi)}" y="49">${Math.round(x.hi)}</text><line x1="${X(x.exp)}" x2="${X(x.exp)}" y1="18" y2="38" stroke="var(--ink)" stroke-width="2.5" stroke-linecap="round"/>` +
      `<circle cx="${X(now)}" cy="28" r="6.5" fill="${col}"/><text x="${X(now)}" y="13" class="now" style="fill:${col}">${num(now)}</text></svg></div>`;
  }
  // Expected = points the way the line moved since the base week. A line that has not moved went along with nothing.
  const tagOf = (pct, moved) => (pct == null ? null : moved && pct > 0 === moved > 0 ? "ok" : "no");
  const WORD = { ok: "Expected", no: "Against" }, pctText = (v) => `${v > 0 ? "+" : MINUS}${Math.abs(v)}%`;
  function factRows(x, d, now) {
    return d.f.map((f, i) => {
      const t = tagOf(f[0], now - x.base);
      return `<button type="button" class="ol-f ol-xf" data-fact="${i}"><span class="ol-xp ${t || "z"}">${t ? `${pctText(f[0])}<em>${WORD[t]}</em>` : "Not<br>counted"}</span><span class="ol-xt"><b>${esc(f[2])}</b><small>${esc(f[3])}</small></span><i>›</i></button>`;
    }).join("") || `<p class="ol-none">Nothing we track should have moved this line much.</p>`;
  }
  const HOW = {
    usual: "Lines tend to drift back toward a player’s own average.",
    form: "Lines usually follow only part of a run of results.",
    def: "Yards allowed to his position, this opponent against that one. Early-season numbers are pulled toward average.",
    qb: "A change of starting quarterback since then.",
    out: "Teammates who played then and are out now leave work behind.",
    ret: "Teammates who missed that game and are active now take work back.",
    health: "His own injury tag and any games missed since then.",
    spread: "How much more or less his team is favored.",
    total: "A higher total usually means more yards for everyone.",
    wx: "Wind of 15 mph or more, or 32°F or colder, in one game and not the other.",
    place: "Home or away, indoors or out, and days of rest.",
    role: "How much of the team’s running back work is his.",
    down: "Not in the expected line, because a line coming down does not say why.",
    rain: "Not in the expected line: there are too few rain games on record to size it.",
  };
  const SRC = { usual: "DraftKings and FanDuel pre-game lines.", form: "Results, snaps and usage: nflverse. Lines: pre-game.", spread: "nflverse schedule. Not a sportsbook feed.", total: "nflverse schedule. Not a sportsbook feed.", wx: "Open-Meteo forecast.", rain: "Open-Meteo forecast.", down: "DraftKings and FanDuel line checks; usage from nflverse.", out: "Injury report, rosters and usage: nflverse.", ret: "Injury report, rosters and usage: nflverse.", health: "Injury report: nflverse." };
  let sub = null;
  const closeFact = () => { if (sub) { sub.remove(); sub = null; } };
  function openFact(x, d, f, now) {
    closeFact();
    const t = tagOf(f[0], now - x.base), years = d.y[0] === d.y[1] ? `${d.y[0]}` : `${d.y[0]} to ${d.y[1]}`;
    const at = (iso) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
    const size = f[0] == null ? "" : ` Across ${d.n.toLocaleString("en-US")} past ${x.back === "1" ? "game-to-game" : "three-game"} line changes (${years}), a change like this goes with a line about ${Math.abs(f[0])}% ${f[0] > 0 ? "higher" : "lower"}.`;
    sub = document.createElement("div");
    sub.className = "ol-back ol-sub2";
    sub.innerHTML = `<div class="ol-xd" role="dialog" aria-modal="true" aria-label="${esc(f[2])}"><div class="ol-xdh">${esc(f[2])}${t ? `<span class="${t}">${pctText(f[0])} ${WORD[t]}</span>` : `<span>Not counted</span>`}</div>` +
      `<table>${f[4].map((r) => `<tr><td>${esc(r[0])}${r[2] && r[2] !== "utc" ? `<small>${esc(r[2])}</small>` : ""}</td><td>${esc(r[2] === "utc" ? at(r[1]) : r[1])}</td></tr>`).join("")}</table>` +
      `<h4>How it’s computed</h4><p>${HOW[f[1]] || ""}${size}</p><h4>Source</h4><p>${SRC[f[1]] || "nflverse, games before this week."}</p><button type="button" class="ol-xc">Close</button></div>`;
    sub.addEventListener("click", (e) => { if (e.target === sub || e.target.closest(".ol-xc")) closeFact(); });
    document.body.appendChild(sub);
    sub.querySelector(".ol-xc").focus({ preventScroll: true });
  }

  let el = null;
  // Close the outline along the bottom only when everything shows without scrolling.
  function fit() {
    const s = el && el.firstElementChild;
    if (!s) return;
    s.classList.add("ol-fits");
    if (s.scrollHeight > s.clientHeight + 1) s.classList.remove("ol-fits");
  }
  function close() {
    if (!el) return;
    closeFact();
    el.remove(); el = null; document.body.classList.remove("ol-open");
    removeEventListener("keydown", onKey); removeEventListener("hashchange", close); removeEventListener("resize", fit);
  }
  const onKey = (e) => { if (e.key === "Escape") { if (sub) closeFact(); else close(); } };

  // o = the Board's player object; kind = "open" (moved since open), "week" (vs last game) or "snap". A "week" or "snap"
  // box can also be there for a recent trend only; then the header and figures describe the trend.
  function open(o, kind) {
    close();
    const snap = kind === "snap";
    const single = snap ? o.snapAvg != null && o.snap1 != null && Math.abs(o.snap1 - o.snapAvg) >= 15
      : kind !== "week" || (o.lastLine > 0 && Math.abs(o.now - o.lastLine) >= 10 && Math.abs(o.now - o.lastLine) / o.lastLine >= 0.1);
    const trend = single ? null : snap ? o.snapTr : o.lineTr;
    const stk = kind === "week" && !single && !trend ? stuck(o) : null;
    // The expected line needs a yardage line and an earlier game to compare with; otherwise the pop-up keeps the older list.
    const x = snap ? null : stk || expRow(o, trend ? "3" : "1") || expRow(o, "1");
    const from = stk ? stk.base : trend ? trend.from : kind === "open" ? o.open : kind === "week" ? o.lastLine : o.snapAvg, to = trend ? trend.to : snap ? o.snap1 : o.now, flat = to === from, up = to > from;
    const show = (v) => (snap ? Math.round(v) + "%" : num(v));
    const chip = stk ? "Stuck" : trend ? (snap ? "3-game trend" : "3-week trend") : { open: "Since open", week: "Vs last game", snap: "Vs season" }[kind];
    const g = D.games[o.r.gid], when = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(g.ko));
    const list = x ? [] : reasons(o, kind, up), TAG = { fit: "Fits", vs: "Against", no: "Doesn’t explain", note: "Note" };
    const color = ((window.STIX_TEAM_COLORS || {})[o.team === "LAR" ? "LA" : o.team] || [])[0];
    const oldList = () => `<div class="ol-sec">What could explain it</div>` +
      (list.some((f) => f.tag === "fit") ? "" : `<p class="ol-none">Nothing in the app’s data points the same way as this move.</p>`) +
      list.map((f) => `<div class="ol-f"><span class="ol-tag ${f.tag}">${TAG[f.tag]}</span><div><b>${esc(f.title)}</b><small>${esc(f.sub)}</small></div></div>`).join("");
    el = document.createElement("div");
    el.className = "ol-back";
    el.innerHTML = `<div class="ol-sheet ol-tall" role="dialog" aria-modal="true" aria-label="${esc(o.p.name)}: ${chip}"${color ? ` style="--team:${color}"` : ""}>` +
      `<div class="ol-head">${headshot(o.pid, 48)}<div><div class="ol-name">${esc(o.p.name)}</div><div class="ol-sub">${esc(o.p.pos)} · ${esc(rowGame(o.r))} · ${esc(when)}</div></div><button type="button" class="ol-x" aria-label="Close">×</button></div>` +
      `<div class="ol-chart${kind === "week" ? "" : " has-mini"}">${kind === "week" ? "" : miniChart(o)}<div class="ol-ct">${snap ? "Snap %" : MARKET[o.mid]} · <em>${chip}</em> <span class="ol-d">${chg(to - from, snap ? "pts" : o.mid === "rec" || o.mid === "pass_cmp" ? "" : "yds", snap ? 0 : from)}</span></div>` +
      `<div class="ol-hero"><span class="ol-from">${show(from)}</span><svg class="ol-arrow ${flat ? "" : up ? "up" : "dn"}" viewBox="0 0 26 26" aria-label="${flat ? "still" : up ? "up to" : "down to"}"><path d="M3 13H22M15 6l7 7-7 7"/></svg><span class="ol-to ${up || flat ? "up" : "dn"}">${show(to)}</span></div>` +
      `${kind === "open" ? openChart(o) : weekChart(o, snap)}${kind === "open" ? `<div class="ol-leg">DraftKings, every line recorded this week</div>` : ""}</div>` +
      buttons(o) +
      (x ? `${rangeBox(x, o.now)}<div class="ol-sec">What should have moved it since W${x.wk}</div><div class="ol-xfs"><p class="ol-none">Loading…</p></div>` : oldList()) +
      `</div>`;
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest(".ol-x")) close(); });
    document.body.appendChild(el);
    document.body.classList.add("ol-open");
    // The move stays on one line and clear of the corner chart: shrink the big number if the figures are long.
    const hero = el.querySelector(".ol-hero"), big = el.querySelector(".ol-to");
    for (let px = parseFloat(getComputedStyle(big).fontSize); px > 24 && hero.scrollWidth > hero.clientWidth; px--) big.style.fontSize = px - 1 + "px";
    fit(); addEventListener("resize", fit);
    addEventListener("keydown", onKey); addEventListener("hashchange", close);
    if (x) {
      const me = el, box = el.querySelector(".ol-xfs");
      loadFacts().then((j) => {
        if (el !== me) return;
        const d = j.wk === o.wk && ((j.p[o.pid] || {})[o.mid] || {})[x.back];
        box.innerHTML = d ? factRows(x, d, o.now) : `<p class="ol-none">The facts behind this are not available right now.</p>`;
        box.addEventListener("click", (e) => { const b = d && e.target.closest("[data-fact]"); if (b) openFact(x, d, d.f[+b.dataset.fact], o.now); });
        fit();
      }).catch(() => { if (el === me) box.innerHTML = `<p class="ol-none">The facts behind this could not be loaded.</p>`; });
    }
  }

  window.STIX_OUTLIER = { open, close, stuck };
})();
