"use strict";
// Board (NFL side, #/board): every player in a game on one screen, game by game. UI only: it reads data the app already
// loads (games, rows, slots, defrank) and changes nothing in the pipeline or the stored data. Each player: row 1 = name,
// line move since it opened, snap % of his last game, aDOT (last 3); row 2 = line and actual for the last 5 weeks plus
// this week, and target share (pass attempts for QBs, carries on the Rush tab). The older list view is at #/list.
(function () {
  const MINUS = "\u2212";
  const GB = { tab: "yds", keepY: null, wk: null };
  const TABS = [
    { id: "yds", label: "Yards", qb: "pass_yds", other: "rec_yds", thr: true },
    { id: "rec", label: "Rec", qb: "pass_cmp", other: "rec", thr: false },
    { id: "rush", label: "Rush", qb: "rush_yds", other: "rush_yds", thr: true },
    { id: "td", label: "TD" },
  ];
  const tabDef = () => TABS.find((t) => t.id === GB.tab) || TABS[0];
  const C1 = 216, C2 = 160, H = 60;
  const TEAMN = { ARI: "Arizona Cardinals", ATL: "Atlanta Falcons", BAL: "Baltimore Ravens", BUF: "Buffalo Bills", CAR: "Carolina Panthers", CHI: "Chicago Bears", CIN: "Cincinnati Bengals", CLE: "Cleveland Browns", DAL: "Dallas Cowboys", DEN: "Denver Broncos", DET: "Detroit Lions", GB: "Green Bay Packers", HOU: "Houston Texans", IND: "Indianapolis Colts", JAX: "Jacksonville Jaguars", KC: "Kansas City Chiefs", LAC: "Los Angeles Chargers", LAR: "Los Angeles Rams", LA: "Los Angeles Rams", LV: "Las Vegas Raiders", MIA: "Miami Dolphins", MIN: "Minnesota Vikings", NE: "New England Patriots", NO: "New Orleans Saints", NYG: "New York Giants", NYJ: "New York Jets", PHI: "Philadelphia Eagles", PIT: "Pittsburgh Steelers", SEA: "Seattle Seahawks", SF: "San Francisco 49ers", TB: "Tampa Bay Buccaneers", TEN: "Tennessee Titans", WAS: "Washington Commanders" };
  const started = (g) => !g.final && Date.parse(g.ko) <= Date.now();
  // Ruled out: the injury report, or a newer ESPN / roster note this week (the same test the outlier pop-up uses).
  const isOut = (o) => { const g = D.games[o.r.gid], since = Date.parse(g.ko) - 6 * 864e5; return /^Out\b/i.test(o.r.inj || "") || ((D.updates || {})[o.pid] || []).some((u) => Date.parse(u.t) >= since && ((u.kind === "Roster" && /reserve list/i.test(u.text)) || (u.kind === "Injury" && /status: Out\b/i.test(u.text)) || (u.kind === "ESPN" && /^(Out|Injured Reserve):/i.test(u.text)))); };
  const f1 = (v) => v.toFixed(1);
  const whole = (v) => (v < 0 ? MINUS : "") + Math.abs(Math.round(v));
  const signed = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "") + num(Math.round(Math.abs(v) * 10) / 10);
  const lastName = (n) => {
    const p = String(n || "").trim().split(/\s+/);
    while (p.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p[p.length - 1])) p.pop();
    return p.length > 1 ? p.slice(1).join(" ") : p[0] || "";
  };

  // The Board always shows the current week: it changes at midnight Central between Monday and Tuesday (Michael 2026-12-24).
  // Times are compared as Central wall-clock readings.
  const central = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  const wall = (ms) => { const p = {}; for (const x of central.formatToParts(ms)) p[x.type] = +x.value; return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute); };
  function boardWeek() {
    const last = {};
    for (const g of Object.values(D.games)) { const t = Date.parse(g.ko); if (!(last[g.wk] >= t)) last[g.wk] = t; }
    const now = wall(Date.now());
    for (const w of D.weeks) {
      if (!last[w]) continue;
      const d = new Date(wall(last[w])), days = ((2 - d.getUTCDay() + 7) % 7) || 7; // the Tuesday after the week's last game
      if (now < Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days)) return w;
    }
    return D.weeks[D.weeks.length - 1];
  }

  // This week's line: the graded pre-game line, or the latest snapshot until it arrives.
  function nowLine(m) {
    if (!m) return null;
    if (m.lstat === "ok" && m.line != null) return { v: m.line, book: m.book };
    const sn = m.lstat === "pending" ? latestSnap(m) : null;
    return sn && sn.line != null ? { v: sn.line, book: sn.book } : null;
  }
  // Every stored line for this week from the same book as the current one, oldest first (the "since open" graph).
  function history(m, now) {
    const seen = new Map();
    const full = (m.mine || now.book === "DraftKings") && m.hist; // every line change (pipeline/build.py); else the listed checks
    for (const [cap, v] of full || []) seen.set(cap, v);
    for (const x of full ? [] : [...(m.chk || []), ...(m.snaps || [])]) {
      if (x.line != null && x.cap && (!now.book || x.book === now.book)) seen.set(x.cap, x.line);
    }
    const out = [...seen].map(([cap, v]) => ({ t: Date.parse(cap), v })).filter((p) => !isNaN(p.t)).sort((a, b) => a.t - b.t);
    if (!out.length || out[out.length - 1].v !== now.v) out.push({ t: out.length ? out[out.length - 1].t + 1 : 0, v: now.v });
    return out;
  }

  // Rows with the lines this viewer sees: the app's own, or those of the books picked in My books (mybooks.js).
  const rowsOf = (pid) => (window.STIX_MYBOOKS ? window.STIX_MYBOOKS.rows(pid) : D.rows[pid] || []);
  const tagOf = (book) => (window.STIX_MYBOOKS ? window.STIX_MYBOOKS.tag(book) : "");
  // His stat so far in a game being played (ESPN's box score, live.js), or null until he is in it.
  const liveStat = (r, team, p, mid) => (started(D.games[r.gid]) && window.STIX_LIVE ? window.STIX_LIVE.stat(r.gid, team, p.name, mkt[mid].stat) : null);
  function info(pid, team, slot, r, mid) {
    const p = playerById[pid], m = r.m[mid], now = nowLine(m);
    if (!p || !now) return null;
    const rows = rowsOf(pid), wk = r.wk || GB.wk;
    const played = rows.filter((x) => x.wk < GB.wk && x.played === true && x.final).sort((a, b) => a.wk - b.wk);
    const snaps = played.map((x) => x.snap).filter((v) => v != null);
    const l3 = played.slice(-3).filter((x) => x.tgt != null), tg = l3.reduce((s, x) => s + x.tgt, 0);
    const weeks = D.weeks.filter((w) => w < GB.wk).slice(-5).map((w) => {
      const x = rows.find((y) => y.wk === w) || {}, mm = (x.m || {})[mid] || {}, on = x.played === true;
      return { line: mm.lstat === "ok" ? mm.line : null, act: on && mm.act != null ? mm.act : null,
        share: on ? x.tshare : null, att: on ? ((x.m || {}).pass_att || {}).act : null, car: on ? (x.car ?? ((x.m || {}).rush_att || {}).act) : null };
    });
    const hist = history(m, now), prior = weeks.filter((w) => w.line != null), live = liveStat(r, team, p, mid);
    const snap1 = snaps.length ? snaps[snaps.length - 1] : null, prev = snaps.slice(0, -1);
    return { pid, p, team, slot, r, wk, mid, qb: p.pos === "QB", now: now.v, book: now.book, live, act: r.final && m.act != null ? m.act : live, hist, open: hist[0].v,
      weeks, lastLine: prior.length ? prior[prior.length - 1].line : null, snap1, volNow: (nowLine(r.m[p.pos === "QB" && GB.tab !== "rush" ? "pass_att" : "rush_att"]) || {}).v ?? null,
      snapAvg: prev.length ? prev.reduce((s, v) => s + v, 0) / prev.length : null,
      snapTr: p.pos === "QB" ? null : snapTrend(played.filter((x) => x.snap != null), GB.wk), lineTr: lineTrend(prior.map((w) => w.line), now.v),
      adot: p.pos === "QB" || !tg ? null : l3.reduce((s, x) => s + (x.ay || 0), 0) / tg };
  }

  // Recent trends (Michael 2026-12-24), so an outlier is not only about the latest game.
  // Snaps: the last 3 games average 15+ points from the games before them (3 or more), with all 3 on that side. Those 3
  // must fall inside the last 5 weeks, so games from before a long absence don't count as recent.
  function snapTrend(games, wk) {
    if (games.length < 6 || games[games.length - 3].wk < wk - 5) return null;
    const s = games.map((x) => x.snap);
    const avg = (a) => a.reduce((t, v) => t + v, 0) / a.length;
    const last = s.slice(-3), from = avg(s.slice(0, -3)), to = avg(last), d = to - from;
    return Math.abs(d) >= 15 && last.every((v) => (v - from) * d > 0) ? { from, to } : null;
  }
  // Line: moved the same way three weeks running (this week included), 10+ yards and 10%+ in total.
  function lineTrend(lines, now) {
    const s = lines.slice(-3).concat(now);
    if (s.length < 4 || !(s[0] > 0)) return null;
    const d = now - s[0], steady = s.slice(1).every((v, i) => (v - s[i]) * d > 0);
    return steady && Math.abs(d) >= 10 && Math.abs(d) / s[0] >= 0.1 ? { from: s[0], to: now } : null;
  }

  // Outliers (amber boxes). Line rules apply to the yardage tabs only.
  const AM = { op: 5, opp: .15, wk: 15, wkp: .2, sn: 25, min: 15, qop: 15, qopp: .08, qwk: 30, qwkp: .12 };
  const big = (o) => Math.max(o.now, o.open || 0) >= AM.min;
  const movedOpen = (o) => big(o) && Math.abs(o.now - o.open) >= (o.mid === "pass_yds" ? AM.qop : AM.op) && o.open > 0 && Math.abs(o.now - o.open) / o.open >= (o.mid === "pass_yds" ? AM.qopp : AM.opp);
  const movedWeek = (o) => o.lastLine > 0 && Math.abs(o.now - o.lastLine) >= (o.mid === "pass_yds" ? AM.qwk : AM.wk) && Math.abs(o.now - o.lastLine) / o.lastLine >= (o.mid === "pass_yds" ? AM.qwkp : AM.wkp);
  const movedSnap = (o) => !o.qb && big(o) && o.snap1 != null && o.snapAvg != null && Math.abs(o.snap1 - o.snapAvg) >= AM.sn;

  const scale = (vals, h, pt, pb, minSpan) => {
    const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, minSpan), mid = (hi + lo) / 2;
    return (v) => pt + (h - pt - pb) * (0.5 - (v - mid) / span);
  };
  function spark(o, t0, t1) {
    const w = 40, h = 13, vals = o.hist.map((p) => p.v), lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, o.open < 12 ? 1 : 4), mid = (hi + lo) / 2;
    const X = (t) => (t1 > t0 ? 2 + ((Math.max(t0, t) - t0) / (t1 - t0)) * (w - 4) : 2), Y = (v) => h / 2 - ((v - mid) / span) * (h - 5);
    let d = `M${f1(X(o.hist[0].t))} ${f1(Y(o.hist[0].v))}`;
    for (const p of o.hist.slice(1)) d += `H${f1(X(p.t))}V${f1(Y(p.v))}`;
    d += `H${w - 2}`;
    const c = o.now > o.open ? "var(--over)" : o.now < o.open ? "var(--under)" : "var(--muted)";
    return `<svg width="${w}" height="${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="${c}" stroke-width="1.6"/><circle cx="${w - 2}" cy="${f1(Y(o.now))}" r="2" fill="${c}"/></svg>`;
  }

  function chart(o, thr) {
    const step = C1 / 6, vals = o.weeks.map((w) => w.line).filter((v) => v != null).concat(o.now);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const ly = (v) => H - (23 + (hi > lo ? (v - lo) / (hi - lo) : 0.5) * 7);
    let s = `<svg viewBox="0 0 ${C1} ${H}" role="img" aria-label="Line and actual by week">`;
    const hit = thr && (movedWeek(o) || !!o.lineTr || !!(big(o) && window.STIX_OUTLIER && window.STIX_OUTLIER.stuck(o)));
    o.hitWk = hit;
    if (hit) s += `<rect class="gmb-box" x="${5 * step + 1}" y="1" width="${step - 2}" height="${H - 3}" rx="6"/>`;
    const cols = o.weeks.concat([{ line: o.now, act: o.act }]), off = 6 - cols.length;
    cols.forEach((c, i) => {
      const cx = step * (i + off) + step / 2;
      if (c.act == null) { if (i < cols.length - 1) s += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--muted)" opacity=".6">${MINUS}</text>`; return; }
      let top = H - 16, col = "var(--muted)";
      if (c.line > 0 && c.act !== c.line) {
        const t = ly(c.line), over = c.act > c.line, h = H - (H - t) * (c.act / c.line);
        top = over ? Math.max(14, Math.min(t - 4, h)) : Math.min(H - 14, Math.max(t + 4, h));
        col = over ? "var(--over)" : "var(--under)";
      }
      if (o.live != null && i === cols.length - 1) col = c.act > c.line ? "var(--over)" : "var(--accent)";
      s += `<rect x="${cx - 13}" y="${f1(top)}" width="26" height="${f1(H - top)}" rx="3" fill="${col}" opacity=".2"/><text x="${cx}" y="${H - 3.5}" text-anchor="middle" font-size="12" font-weight="700" fill="${col}">${whole(c.act)}</text>`;
    });
    const seq = cols.map((c, i) => ({ i: i + off, v: c.line, now: i === cols.length - 1 })).filter((c) => c.v != null);
    if (seq.length > 1) s += `<polyline fill="none" stroke="var(--ink)" stroke-width="1" opacity=".5" points="${seq.map((c) => `${f1(step * c.i + step / 2)},${f1(ly(c.v))}`).join(" ")}"/>`;
    for (const c of seq) {
      const cx = step * c.i + step / 2, col = c.now ? "var(--accent)" : "var(--ink)";
      s += `<circle cx="${cx}" cy="${f1(ly(c.v))}" r="${c.now ? 2.8 : 1.8}" fill="${col}"/><text x="${cx}" y="${f1(ly(c.v) - 5)}" text-anchor="middle" font-size="${c.now ? 13 : 11}" font-weight="${c.now ? 750 : 500}" fill="${c.now ? "var(--accent)" : "var(--muted)"}">${num(c.v)}</text>`;
    }
    // Tap target over the boxed column, on top of its bar and labels.
    if (hit) s += `<rect class="gmb-box-hit" data-gbo="week" x="${5 * step}" y="0" width="${step}" height="${H}" fill="transparent"/>`;
    return s + "</svg>";
  }

  // Second chart: target share; pass attempts for a QB; carries on the Rush tab. On the Rec (QB) and Rush tabs a sixth, blue
  // point is this week's line for that stat (Michael 2026-12-25); a minus sign there means no line is posted.
  function volume(o) {
    const rush = GB.tab === "rush", key = rush ? "car" : o.qb ? "att" : "share", pct = key === "share";
    const label = rush ? "Carries" : o.qb ? "Pass att" : "Target %", next = rush || (GB.tab === "rec" && o.qb), step = C2 / (next ? 6 : 5), off = 5 - o.weeks.length;
    const pts = o.weeks.map((w, i) => ({ i: i + off, v: w[key] })).filter((p) => p.v != null);
    let s = `<svg viewBox="0 0 ${C2} ${H}" role="img" aria-label="${label} by week${next ? ", then this week's line" : ""}"><text class="gmb-lab" x="${C2 - 2}" y="9.5" text-anchor="end">${label}</text>`;
    const line = next ? o.volNow : null, nx = step * 5.5;
    if (next && line == null) s += `<text x="${f1(nx)}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--muted)" opacity=".6">${MINUS}</text>`;
    if (pts.length || line != null) {
      const Y = scale(pts.map((p) => p.v).concat(line == null ? [] : line), H, 27, 6, pct ? 0.12 : 10);
      if (pts.length > 1) s += `<polyline fill="none" stroke="var(--push)" stroke-width="1.2" opacity=".55" points="${pts.map((p) => `${f1(step * p.i + step / 2)},${f1(Y(p.v))}`).join(" ")}"/>`;
      for (const p of pts) {
        const cx = step * p.i + step / 2;
        s += `<circle cx="${cx}" cy="${f1(Y(p.v))}" r="2.2" fill="var(--push)"/><text x="${cx}" y="${f1(Y(p.v) - 5.5)}" text-anchor="middle" font-size="11" fill="var(--ink)">${pct ? Math.round(p.v * 100) + "%" : whole(p.v)}</text>`;
      }
      if (line != null) s += `<circle cx="${f1(nx)}" cy="${f1(Y(line))}" r="2.8" fill="var(--accent)"/><text x="${f1(nx)}" y="${f1(Y(line) - 5.5)}" text-anchor="middle" font-size="12" font-weight="750" fill="var(--accent)">${num(line)}</text>`;
    }
    return s + "</svg>";
  }

  function row(o, t0, t1) {
    const td = tabDef(), d = o.now - o.open, inj = (o.r.inj || "").match(/Questionable|Doubtful|\bOut\b|Injured Reserve/i);
    const out = isOut(o), flag = out ? ' <b class="gmb-inj out">OUT</b>' : inj ? ` <b class="gmb-inj" title="${esc(o.r.inj)}">${{ q: "Q", d: "D", o: "O", i: "IR" }[inj[0][0].toLowerCase()]}</b>` : "";
    return `<a class="gmb-r${o.qb ? " qb" : ""}${out ? " isout" : ""}" data-q="${esc((o.p.name + " " + o.team + " " + (TEAMN[o.team] || "")).toLowerCase())}" href="#/player/${esc(o.pid)}" data-gbp="${esc(o.pid)}" data-gbm="${o.mid}"><div class="gmb-t">${headshot(o.pid, 24)}<span class="gmb-n">${esc(lastName(o.p.name))}${flag}</span><span class="gmb-pos">${esc(o.slot)}${tagOf(o.book)}</span>` +
      `<span class="gmb-mv${td.thr && movedOpen(o) ? ' gmb-hi" data-gbo="open' : ""}" title="Line since open">${spark(o, t0, t1)}<b class="${d > 0 ? "up" : d < 0 ? "dn" : "flat"}">${d === 0 ? "0" : signed(d)}</b></span>` +
      `<span class="gmb-m${movedSnap(o) || o.snapTr ? ' gmb-hi" data-gbo="snap' : ""}"><i>Snap</i> ${o.snap1 == null ? MINUS : Math.round(o.snap1) + "%"}</span>` +
      `<span class="gmb-m ad">${o.adot == null || GB.tab === "rush" ? "" : `<i>aDOT</i> ${o.adot < 0 ? MINUS : ""}${f1(Math.abs(o.adot))}`}</span></div>` +
      `<div class="gmb-g">${chart(o, td.thr)}${volume(o)}</div></a>`;
  }

  // ---------- TD tab ----------
  // Anytime-touchdown price before each of the last 5 games and now (DraftKings, else FanDuel) over his touchdowns that week, and
  // his red-zone carries + targets (td.js). A week with no price, or that he missed, shows no guess.
  const TX = () => window.STIX_TD, prob = (o) => TX().prob(o), odds = (o) => TX().fmt(o);
  const TD_LONGEST = 900; // longer prices (under a 10% chance) are left off the list
  function tdInfo(pid, team, slot, r) {
    const now = TX().price(pid, GB.wk), rows = D.rows[pid] || [], p = playerById[pid];
    if (now == null || now > TD_LONGEST) return null;
    const at = (w) => TX().got(pid, rows.find((y) => y.wk === w)), done = rows.filter((x) => x.final && at(x.wk));
    return { pid, p, team, slot, r, qb: false, now, mid: "td", tds: done.reduce((s, x) => s + at(x.wk)[0], 0), n: done.length,
      weeks: D.weeks.filter((w) => w <= GB.wk).slice(-6).map((w) => ({ o: TX().price(pid, w), got: at(w) })) };
  }
  function tdRow(o) {
    const s1 = C1 / 6, s2 = C2 / 5, off = 6 - o.weeks.length, have = o.weeks.filter((w) => w.o != null).map((w) => prob(w.o));
    const lo = Math.min(...have), hi = Math.max(...have), Y = (v) => 17 + (1 - (hi > lo ? (prob(v) - lo) / (hi - lo) : 0.5)) * 12, HT = 68;
    const line = [];
    let a = `<svg viewBox="0 0 ${C1} ${HT}" role="img" aria-label="Anytime touchdown price and touchdowns by week">`, dots = "";
    o.weeks.forEach((w, i) => {
      const cx = s1 * (i + off) + s1 / 2, last = i === o.weeks.length - 1;
      if (w.got && w.got[0]) { const h = 16 + Math.min(w.got[0] - 1, 2) * 7; a += `<rect x="${cx - 14}" y="${HT - 1 - h}" width="28" height="${h}" rx="3" fill="var(--over)" opacity=".25"/><text x="${cx}" y="${HT - h / 2 + 3.3}" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--over)">${w.got[0]}</text>`; }
      else if (w.got) a += `<rect x="${cx - 14}" y="${HT - 3}" width="28" height="2.5" rx="1.2" fill="var(--muted)" opacity=".55"/><text x="${cx}" y="${HT - 6.5}" text-anchor="middle" font-size="11.5" fill="var(--muted)">0</text>`;
      else if (!last) a += `<text x="${cx}" y="${HT - 5}" text-anchor="middle" font-size="11" fill="var(--muted)" opacity=".6">${MINUS}</text>`;
      if (w.o != null) {
        line.push(`${f1(cx)},${f1(Y(w.o))}`);
        dots += `<circle cx="${cx}" cy="${f1(Y(w.o))}" r="${last ? 2.8 : 1.8}" fill="${last ? "var(--accent)" : "var(--ink)"}"/><text x="${cx}" y="${f1(Y(w.o) - 5)}" text-anchor="middle" font-size="${last ? 13 : 11}" font-weight="${last ? 750 : 500}" fill="${last ? "var(--accent)" : "var(--muted)"}">${odds(w.o)}</text>`;
      }
    });
    if (line.length > 1) a += `<polyline fill="none" stroke="var(--ink)" stroke-width="1" opacity=".5" points="${line.join(" ")}"/>`;
    a += dots;
    const z = o.weeks.slice(0, -1), mx = Math.max(5, ...z.map((w) => (w.got && w.got[1]) || 0));
    const pts = z.map((w, i) => (w.got && w.got[1] != null ? [s2 * (i + 5 - z.length) + s2 / 2, 61 - (w.got[1] / mx) * 31, w.got[1]] : null)).filter(Boolean);
    let b = `<svg viewBox="0 0 ${C2} ${HT}" role="img" aria-label="Red-zone carries plus targets by week"><text class="gmb-lab rz" x="${C2 - 2}" y="9.5" text-anchor="end">RZ carries + tgts</text>`;
    if (pts.length > 1) b += `<polyline fill="none" stroke="var(--push)" stroke-width="1.2" opacity=".55" points="${pts.map((q) => `${f1(q[0])},${f1(q[1])}`).join(" ")}"/>`;
    for (const q of pts) b += `<circle cx="${f1(q[0])}" cy="${f1(q[1])}" r="2.2" fill="var(--push)"/><text x="${f1(q[0])}" y="${f1(q[1] - 5.5)}" text-anchor="middle" font-size="11.5" fill="var(--ink)">${q[2]}</text>`;
    const out = isOut(o);
    return `<a class="gmb-r${out ? " isout" : ""}" data-q="${esc((o.p.name + " " + o.team + " " + (TEAMN[o.team] || "")).toLowerCase())}" href="#/player/${esc(o.pid)}" data-gbp="${esc(o.pid)}" data-gbm="${o.mid}"><div class="gmb-t">${headshot(o.pid, 24)}<span class="gmb-n">${esc(lastName(o.p.name))}${out ? ' <b class="gmb-inj out">OUT</b>' : ""}</span><span class="gmb-pos">${esc(o.slot)}</span>` +
      `<span class="gmb-td"><b>${o.tds}</b> TD in ${o.n}</span><span class="gmb-td nd">needs <b>${Math.round(prob(o.now) * 100)}%</b></span></div><div class="gmb-g">${a}</svg>${b}</svg></div></a>`;
  }

  // Players in a game with a line in this tab's market: the week's slots first, then anyone else with a line.
  function players(gid) {
    const td = tabDef(), slot = {};
    for (const s of slotsFor(GB.wk)) slot[s.pid] = s;
    const out = [];
    for (const p of D.players) {
      const raw = rowFor(p.id, GB.wk);
      if (!raw || raw.gid !== gid) continue;
      const r = rowsOf(p.id).find((x) => x.wk === GB.wk) || raw;
      if (td.id === "td") { const t = tdInfo(p.id, r.team || p.team, slot[p.id] ? slot[p.id].slot : p.pos, r); if (t) out.push(t); continue; }
      const mid = p.pos === "QB" ? td.qb : td.other;
      const o = info(p.id, r.team || p.team, slot[p.id] ? slot[p.id].slot : p.pos, r, mid);
      if (o) out.push(o);
    }
    if (td.id === "td") return out.sort((a, b) => (isOut(a) ? 1 : 0) - (isOut(b) ? 1 : 0) || prob(b.now) - prob(a.now) || slotRank(a.slot) - slotRank(b.slot));
    return out.sort((a, b) => (isOut(a) ? 1 : 0) - (isOut(b) ? 1 : 0) || (a.qb ? 0 : 1) - (b.qb ? 0 : 1) || b.now - a.now || slotRank(a.slot) - slotRank(b.slot));
  }

  // Team heading with the defense this team faces: the opponent's rank by position, the same number as on each player's page.
  function teamHead(team, opp, mine) {
    const td = tabDef();
    if (td.id === "td") return `<div class="gmb-th"><b>${esc(team)}</b></div>`;
    const chip = (pos, mk) => {
      const own = mine.map((o) => (o.p.pos === pos && o.mid === mk ? o.r.m[mk] : null)).find((m) => m && m.drk != null);
      const t = (((D.defrank || {})[pos] || {})[mk] || {})[opp];
      const c = own ? [own.drk, 0, own.dn, own.dof] : t;
      if (!c) return "";
      const cls = c[2] < 3 ? "" : c[0] <= Math.round(c[3] / 4) ? "tough" : c[0] > c[3] - Math.round(c[3] / 4) ? "easy" : "";
      return `<span class="gmb-dp ${cls}"><i>${pos}</i> <b>${ordinal(c[0])}</b></span>`;
    };
    const chips = td.id === "rush" ? chip("QB", "rush_yds") + chip("RB", "rush_yds") : chip("QB", td.qb) + ["WR", "TE", "RB"].map((p) => chip(p, td.other)).join("");
    return `<div class="gmb-th"><b>${esc(team)}</b><span class="gmb-def" title="${esc(opp)} defense rank against each position, 1 = fewest allowed">${chips ? `<i>vs ${esc(opp)} D</i>` : ""}${chips}</span></div>`;
  }

  function gameHead(gid, g) {
    const live = started(g) && window.STIX_LIVE ? window.STIX_LIVE.score(gid) : "";
    const sp = g.spread, w = g.wx || {}, bits = [g.final ? "Final" : started(g) ? live || "In progress" : new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(g.ko))];
    if (sp != null && !started(g)) bits.push(sp === 0 ? "Pick'em" : `${sp > 0 ? g.home : g.away} ${MINUS}${Math.abs(sp)}`);
    if (w.roof === "dome") bits.push("Dome");
    else {
      const v = wxValues(w);
      if (v) { bits.push(`${v.t}°F`, `${v.wind} mph`); if (v.pp != null) bits.push(`Rain ${v.pp}%`); }
    }
    return `<div class="gmb-gh"><b>${esc(g.away)} @ ${esc(g.home)}</b>${bits.map((x, i) => `<span${!i && started(g) ? ' class="gmb-live"' : ""}>${esc(x)}</span>`).join("")}</div>`;
  }

  const shown = {}; // the player objects on screen, for the outlier pop-up

  function section(gid, g, list) {
    const times = list.flatMap((o) => (o.hist || []).map((p) => p.t)).filter((t) => t > 0);
    const t0 = times.length ? Math.min(...times) : 0, t1 = times.length ? Math.max(...times) : 0;
    const teams = [g.away, g.home].map((t) => {
      const mine = list.filter((o) => o.team === t);
      return mine.length ? `<div class="gmb-team" data-t="${esc(t)}">${teamHead(t, t === g.home ? g.away : g.home, mine)}${mine.map((o) => (o.tds != null ? tdRow(o) : row(o, t0, t1))).join("")}</div>` : "";
    }).join("");
    const none = GB.tab !== "td" ? `No ${esc(tabDef().label.toLowerCase())} lines posted yet.` : "No touchdown prices posted yet.";
    return `<section class="gmb-game" data-gsec="${esc(gid)}">${gameHead(gid, g)}${teams || (GB.tab === "td" && !TX().ready() ? TX().wait() : `<p class="muted small gmb-none">${none}</p>`)}</section>`;
  }
  // New live numbers: redraw only the games being played, in place, so scrolling and the search box are left alone.
  function live(gids) {
    const root = document.getElementById("gmb"); if (!root || !GB.wk) return;
    for (const gid of gids) {
      const el = root.querySelector(`[data-gsec="${gid}"]`), g = D.games[gid]; if (!el || !g) continue;
      const list = GB.tab === "td" && !TX().ready() ? [] : players(gid);
      for (const o of list) shown[o.pid] = o;
      const t = document.createElement("div"); t.innerHTML = section(gid, g, list);
      el.replaceWith(t.firstElementChild);
    }
    filter(root);
  }
  // A real player for the "How to read a player" card (howto.js): five past lines, both an over and an under, and a move since open.
  function example() {
    const tab = GB.tab; GB.tab = "yds"; GB.wk = GB.wk || boardWeek();
    try {
      const all = gamesFor(GB.wk).filter(([, g]) => !g.final && !started(g)).flatMap(([gid]) => players(gid)).filter((o) => !o.qb && !isOut(o) && o.now !== o.open &&
        o.weeks.length === 5 && o.weeks.every((w) => w.line != null && w.act != null && w.share != null) && o.weeks.some((w) => w.act > w.line) && o.weeks.some((w) => w.act < w.line));
      const o = all.find((x) => movedOpen(x) && !movedSnap(x) && !x.snapTr) || all.find(movedOpen) || all[0]; if (!o) return null;
      const last = o.weeks[4], d = o.now - o.open, ts = o.hist.map((p) => p.t);
      return { html: row(o, Math.min(...ts), Math.max(...ts)), now: num(o.now), past: num(last.line), act: whole(last.act), over: last.act > last.line, move: signed(d), amber: movedOpen(o), share: Math.round(last.share * 100) + "%" };
    } finally { GB.tab = tab; }
  }

  function view() {
    GB.wk = boardWeek();
    if (S.game && !(D.games[S.game] && D.games[S.game].wk === GB.wk)) S.game = "";
    if (GB.tab === "td") TX().load();
    const gs = gamesFor(GB.wk).sort((a, b) => (a[1].final ? 1 : 0) - (b[1].final ? 1 : 0)).filter(([gid]) => !S.game || gid === S.game);
    const lists = gs.map(([gid, g]) => [gid, g, GB.tab === "td" && !TX().ready() ? [] : players(gid)]);
    for (const [, , list] of lists) for (const o of list) shown[o.pid] = o;
    const tabs = `<div class="gmb-tabs" role="group" aria-label="Market">${TABS.map((t) => `<button type="button" class="${t.id === GB.tab ? "on" : ""}" data-gbt="${t.id}" aria-pressed="${t.id === GB.tab}">${t.label}</button>`).join("")}</div>`;
    const search = `<input type="search" id="gmb-q" placeholder="Search" aria-label="Search player or team" autocomplete="off" value="${esc(S.q)}">`;
    const h = lists.map(([gid, g, list]) => section(gid, g, list)).join("");
    const mine = window.STIX_MYBOOKS ? window.STIX_MYBOOKS.bar() : "", intro = typeof introStrip === "function" ? introStrip() : "";
    return `<div class="gmb" id="gmb">${intro}${mine}${gameBar(GB.wk, { spread: true })}<div class="gmb-bar">${tabs}${search}</div>${h ? `<div class="gmb-games">${h}</div>` : `<p class="muted pad">No games found for week ${GB.wk}.</p>`}<p class="muted pad" id="gmb-nomatch" hidden>No player or team with a line matches.</p></div>`;
  }

  // One player's game on the yards tab, his team first (welcome page). If he has no game this week: the week's first game.
  function game(pid) {
    const tab = GB.tab;
    GB.tab = "yds"; GB.wk = boardWeek();
    try {
      const r = rowFor(pid, GB.wk), gs = gamesFor(GB.wk), hit = gs.find(([gid]) => r && gid === r.gid) || gs[0];
      if (!hit) return "";
      const [gid, g] = hit, list = players(gid), times = list.flatMap((o) => o.hist.map((p) => p.t)).filter((t) => t > 0);
      const t0 = times.length ? Math.min(...times) : 0, t1 = times.length ? Math.max(...times) : 0;
      const his = list.find((o) => o.pid === pid), order = his && his.team === g.home ? [g.home, g.away] : [g.away, g.home];
      return `<section class="gmb-game">${gameHead(gid, g)}${order.map((t) => {
        const mine = list.filter((o) => o.team === t);
        return mine.length ? `<div class="gmb-team" data-t="${esc(t)}">${teamHead(t, t === g.home ? g.away : g.home, mine)}${mine.map((o) => row(o, t0, t1)).join("")}</div>` : "";
      }).join("") || '<p class="muted small gmb-none">No lines posted yet.</p>'}</section>`;
    } finally { GB.tab = tab; }
  }

  // Search hides the other players in place (no redraw, so the keyboard stays up).
  function filter(root) {
    const q = S.q.trim().toLowerCase();
    root.querySelectorAll(".gmb-r").forEach((a) => { a.hidden = !!q && !a.dataset.q.includes(q); });
    for (const sel of [".gmb-team", ".gmb-game"]) root.querySelectorAll(sel).forEach((el) => { el.hidden = !!q && !el.querySelector(".gmb-r:not([hidden])"); });
    root.querySelector("#gmb-nomatch").hidden = !q || !!root.querySelector(".gmb-r:not([hidden])");
  }

  function bind() {
    const root = document.getElementById("gmb"); if (!root) return;
    root.querySelectorAll("[data-gbt]").forEach((b) => b.addEventListener("click", () => { if (GB.tab !== b.dataset.gbt) { GB.tab = b.dataset.gbt; render(); } }));
    root.querySelector("#gmb-q").addEventListener("input", (e) => { S.q = e.target.value; filter(root); });
    filter(root);
    // Tapping an amber box opens its outlier pop-up; anywhere else on a player opens his page on the market shown,
    // and coming back returns to the same spot.
    root.addEventListener("click", (e) => {
      const a = e.target.closest("[data-gbp]"); if (!a) return;
      const box = e.target.closest("[data-gbo]");
      if (box && window.STIX_OUTLIER) {
        try { window.STIX_OUTLIER.open(shown[a.dataset.gbp], box.dataset.gbo); e.preventDefault(); return; }
        catch (err) { console.error("outlier popup failed", err); } // fall through to the player page
      }
      S.market[a.dataset.gbp] = a.dataset.gbm; S.wk = GB.wk; GB.keepY = window.scrollY;
    });
    if (GB.keepY != null) { const y = GB.keepY; GB.keepY = null; setTimeout(() => window.scrollTo(0, y), 0); }
  }

  window.STIX_BOARD = { view, bind, live, example, game, week: boardWeek, line: nowLine }; // game, week, line: welcome.js
})();
