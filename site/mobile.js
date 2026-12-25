"use strict";
// Stix phone layout. Loaded before app.js; only takes over the Board and player pages on narrow
// screens (<= 760px). It uses app.js helpers at render time. If anything here throws, app.js
// catches it and renders the normal desktop view, so the desktop layout never depends on this file.
(function () {
  const MQ = window.matchMedia("(max-width: 760px)");

  // ---------- season average + trend (rules: STARTER_SLOTS / TREND_RULES in app.js, shown on the Guide tab) ----------
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  function form(pid, mid, pos, beforeWk) {
    const R = TREND_RULES;
    const starts = (D.rows[pid] || []).filter((r) => r.wk < beforeWk && r.final && r.played === true &&
      STARTER_SLOTS.includes(r.slot) && r.m[mid] && r.m[mid].act != null);
    const acts = starts.map((r) => r.m[mid].act);
    const avg = mean(acts);
    const out = { n: starts.length, avg, trend: null, usage: "" };
    if (starts.length < R.minGames) return out;
    const last = acts.slice(-R.lastN), lastAvg = mean(last);
    out.lastAvg = lastAvg;
    let dir = 0;
    if (avg === 0) dir = lastAvg > 0 ? 1 : 0;
    else { const ch = ((lastAvg - avg) / avg) * 100; out.pctCh = ch; dir = ch >= R.pct ? 1 : ch <= -R.pct ? -1 : 0; }
    out.trend = dir;
    const uKey = pos === "WR" || pos === "TE" ? "tshare" : pos === "RB" ? "snap" : null;
    if (uKey && dir !== 0) {
      const u = starts.map((r) => r[uKey]).filter((v) => v != null);
      const uAvg = mean(u), uLast = mean(starts.slice(-R.lastN).map((r) => r[uKey]).filter((v) => v != null));
      if (uAvg && uLast != null) {
        const uch = ((uLast - uAvg) / uAvg) * 100;
        const udir = uch >= R.usagePct ? 1 : uch <= -R.usagePct ? -1 : 0;
        out.usage = udir === 0 ? "" : udir === dir ? (dir > 0 ? "usage ↑" : "usage ↓") : "mixed";
      }
    }
    return out;
  }
  // Targets (WR / TE / RB): last played game, last 3 played games, and season average over starts.
  const TGT_POS = ["WR", "TE", "RB"];
  function targets(pid, pos, beforeWk) {
    if (!TGT_POS.includes(pos)) return null;
    const played = (D.rows[pid] || []).filter((r) => r.wk < beforeWk && r.final && r.played === true && r.tgt != null);
    if (!played.length) return { n: 0 };
    const last = played[played.length - 1];
    const starts = played.filter((r) => STARTER_SLOTS.includes(r.slot));
    const shr = (rs) => { const v = rs.map((r) => r.tshare).filter((x) => x != null); return v.length ? mean(v) : null; }; // average of per-game shares
    return { n: played.length, last: last.tgt, lastWk: last.wk, lastShare: last.tshare,
             last3: mean(played.slice(-3).map((r) => r.tgt)), last3Share: shr(played.slice(-3)),
             avg: starts.length ? mean(starts.map((r) => r.tgt)) : null, avgShare: shr(starts), nStarts: starts.length };
  }
  const pctS = (v) => (v == null ? "" : ` (${Math.round(v * 100)}%)`);
  function tgtLine(t) {
    if (!t) return "";
    if (!t.n) return `<div class="mtgt muted">Targets: no games yet</div>`;
    return `<div class="mtgt" title="Last game: week ${t.lastWk}. (%) = his share of the team's targets (averaged per game for last 3 and avg). Season avg counts starts only.">` +
      `Targets <b>${num(t.last, 0)}</b> last${pctS(t.lastShare)}, <b>${num(t.last3)}</b> last 3${pctS(t.last3Share)}, <b>${t.avg == null ? "—" : num(t.avg)}</b> avg${t.avg == null ? "" : pctS(t.avgShare)}</div>`;
  }

  function trendHtml(f, big) {
    if (f.trend == null) return `<span class="na" title="Fewer than ${TREND_RULES.minGames} starts">—</span>`;
    const t = f.trend > 0 ? ["↑", "Rising", "up"] : f.trend < 0 ? ["↓", "Falling", "down"] : ["→", "Steady", "flat"];
    const tip = `Last ${TREND_RULES.lastN} starts avg ${num(f.lastAvg)} vs season ${num(f.avg)}` + (f.pctCh != null ? ` (${f.pctCh > 0 ? "+" : ""}${Math.round(f.pctCh)}%)` : "");
    return `<span class="mtrend ${t[2]}" title="${esc(tip)}">${t[0]}${big ? " " + t[1] : ""}</span>${f.usage ? `<span class="musage ${f.usage === "mixed" ? "mixed" : ""}">${esc(f.usage)}</span>` : ""}`;
  }
  // Chip for a line in the player page's Line movement panel: the day and time it was posted, in the viewer's time zone (e.g. "Wed 8 AM"). Board tiles are unchanged (Michael 2026-11-18).
  // Falls back to the stored label (Mon / Thu / Sun AM / Check) only if the time is missing. Full time stays in the hover text.
  function snapChip(sn) {
    const d = sn && sn.cap ? new Date(sn.cap) : null;
    const t = d && !isNaN(d) ? d.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(",", "") : "";
    return `<span class="chip snapchip" title="${esc(sn.label)} line · posted ${esc(fmtTime(sn.cap))}">${esc(t || sn.label)}</span>`;
  }
  // noDay: leave out the Mon / Thu / Sun AM chip (player page shows the day only under Line movement).
  function lineHtml(m, noDay) {
    if (!m) return `<span class="na">—</span>`;
    if (m.lstat === "ok") {
      const res = m.res && m.res !== "pending" ? ` <span class="res ${m.res}">${m.res}</span>` : "";
      return `<b>${num(m.line)}</b>${res}`;
    }
    const sn = m.lstat === "pending" ? latestSnap(m) : null;
    if (sn) return noDay || sn.label === "Check" ? `<b>${num(sn.line)}</b>` : `<b>${num(sn.line)}</b> <span class="chip snapchip">${esc(sn.label)}</span>`; // no chip for line checks (Michael 2026-11-14)
    const t = { not_collected: "n/c", pending: "pending", no_pregame: "none", not_offered: "n/o", not_requested: "n/r" }[m.lstat] || "—";
    return `<span class="na" title="${esc(m.lnote || m.lstat || "")}">${t}</span>`;
  }
  function oppHtml(m) {
    if (!m || m.drk == null) return `<span class="na">—</span>`;
    const cls = m.dn < 3 ? "" : m.drk <= Math.round(m.dof / 4) ? "tough" : m.drk > m.dof - Math.round(m.dof / 4) ? "easy" : "";
    return `<span class="drk ${cls}">${ordinal(m.drk)}</span>`;
  }
  function wxShort(gid) {
    const g = D.games[gid]; if (!g) return "";
    const w = g.wx || {};
    if (w.roof === "dome") return `<span class="wxb dome">Dome</span>`;
    const s = wxSummary(w); if (!s) return "";
    const v = wxValues(w);
    return `<span class="wxb ${s.nice ? "nice" : "bad"}">${esc(s.label)}</span> <span class="muted">${v.t}°F, ${v.wind} mph</span>`;
  }

  // ---------- Board (cards) ----------
  function board(selPid) {
    const wk = S.wk, q = S.q.trim().toLowerCase();
    if (S.game && !(D.games[S.game] && D.games[S.game].wk === wk)) S.game = "";
    let slots = typeof slotsShown === "function" ? slotsShown(wk) : slotsFor(wk);
    if (S.team) slots = slots.filter((s) => s.team === S.team);
    if (S.pos) slots = slots.filter((s) => s.slot.startsWith(S.pos));
    if (q) slots = slots.filter((s) => s.name.toLowerCase().includes(q));
    const items = [];
    for (const s of slots) {
      const r = rowFor(s.pid, wk);
      if (!r || (S.game && r.gid !== S.game)) continue;
      items.push({ s, r });
    }
    // Players with a line showing come first (hasLineNow, app.js); then, within each group, finished games' players
    // go to the bottom (same order as the game chip row), then kickoff, game, team, slot.
    items.sort((a, b) => (hasLineNow(a.r) ? 0 : 1) - (hasLineNow(b.r) ? 0 : 1) || (a.r.final ? 1 : 0) - (b.r.final ? 1 : 0) || a.r.ko.localeCompare(b.r.ko) || a.r.gid.localeCompare(b.r.gid) || a.s.team.localeCompare(b.s.team) || slotRank(a.s.slot) - slotRank(b.s.slot));
    let h = (typeof introStrip === "function" ? introStrip() : "") + gameBar(wk) + `<div class="filters mfilters">
      <div class="flab">Week ${weekSlider(wk)}</div>
      <label>Player <span class="qw"><input type="search" id="f-q" placeholder="Search name" value="${esc(S.q)}"><button type="button" class="qx" id="f-qx" aria-label="Clear search"${S.q ? "" : " hidden"}>×</button></span></label></div>`;
    if (!items.length) return h + `<p class="muted">No slotted players match these filters for week ${wk}.</p>`;
    let lastGid = null;
    for (const { s, r } of items) {
      if (r.gid !== lastGid) {
        if (lastGid) h += `</section>`;
        h += `<section class="mgame${S.game ? " one" : ""}"><div class="mgame-h"><div><b>${esc(gameLabel(r.gid))}</b> <span class="muted">${fmtTime(r.ko)}</span></div><div class="small">${wxShort(r.gid)}</div></div>`;
        lastGid = r.gid;
      }
      const pos = s.slot.slice(0, 2);
      let rows = "";
      for (const mk of marketsFor(pos)) {
        const m = r.m[mk.id];
        const f = form(s.pid, mk.id, pos, wk);
        rows += `<div class="mrow"><span class="mlab">${esc(mk.label)}</span><span>${lineHtml(m)}</span><span>${f.avg == null ? `<span class="na">—</span>` : num(f.avg)}</span><span>${oppHtml(m)}</span><span>${trendHtml(f)}</span></div>`;
      }
      h += `<a class="mcard${selPid && selPid === s.pid ? " sel" : ""}" href="#/player/${s.pid}">
        <div class="mcard-h">${headshot(s.pid, 52)}<div><div class="mname">${esc(s.name)} ${window.STIX_NEWS ? window.STIX_NEWS.icon(s.pid) : ""}</div><div class="muted small">${esc(s.team)} <span class="chip ${s.change ? "chg" : ""} ${s.extra ? "xtra" : ""}">${s.slot}${s.change ? " ↺" : ""}</span></div>${tgtLine(targets(s.pid, pos, wk))}</div><span class="mchev">›</span></div>
        <div class="mrow mhead"><span></span><span>LINE</span><span>AVG</span><span>OPP</span><span>TREND</span></div>${rows}</a>`;
    }
    return h + `</section>`;
  }

  // Game log panel (phone player page; also the review queue card, review.js). max = newest rows to show.
  function gameLog(pid, mid, rows, max = Infinity, withPace = false) {
    const p = playerById[pid];
    const showT = TGT_POS.includes(p.pos) && TGT_MARKETS.includes(mid); // targets only for Receptions / Rec yds
    let h = `<div class="panel"><h3>Game log</h3><div class="mlog"><div class="mlog-r mhead ${showT ? "t" : ""}"><span>Wk</span><span>Opp</span><span>Line</span><span>Act</span>${showT ? "<span>Tgt</span>" : ""}<span>Snap</span></div>`;
    const pg = withPace && window.STIX_PACE ? window.STIX_PACE.gid(pid, rows, mid) : ""; // latest finished game's replay (player page only)
    for (const r of [...rows].reverse().slice(0, max)) {
      const mm = r.m[mid] || {};
      const w = D.games[r.gid] && D.games[r.gid].wx ? wxSummary(D.games[r.gid].wx) : null;
      const em = D.games[r.gid] && D.games[r.gid].wx && D.games[r.gid].wx.roof === "dome" ? "🏟️" : w ? (w.label.match(/\p{Extended_Pictographic}/u) || [""])[0] : "";
      const pr = pg && r.gid === pg;
      h += `<div class="mlog-r ${showT ? "t" : ""}${pr ? " pace-row" : ""}"${pr ? ` ${window.STIX_PACE.rowTag(pid, mid, pg)}` : ""}><span>${r.wk}</span><span>${window.STIX_RESEARCH ? window.STIX_RESEARCH.oppLink(r.gid, r.team, p.pos, pid, `${r.ha === "home" ? "vs" : "@"} ${esc(r.opp)}`) : `${r.ha === "home" ? "vs" : "@"} ${esc(r.opp)}`} ${oppHtml(mm)} ${em}${window.STIX_RESEARCH ? window.STIX_RESEARCH.badge(r.gid, r.team, p.pos, pid) : ""}${STARTER_SLOTS.includes(r.slot) ? "" : ` <span class="muted small">${esc(r.slot || "not slotted")}</span>`}</span>
        <span>${lineHtml(mm, true)}</span><span>${actualCell(r, mm)}</span>${showT ? `<span>${r.tgt == null ? "" : num(r.tgt, 0) + `<span class="tsh">${pctS(r.tshare)}</span>`}</span>` : ""}<span>${snapCell(r)}</span>${showT && depthTxt(r) ? `<span class="mlog-depth muted small">${depthTxt(r)}</span>` : ""}</div>`;
    }
    return h + `</div></div>`;
  }

  // Player page game log (2026-12-24 preview): one line per game, table style. The review queue keeps gameLog above.
  function logTable(pid, mid, rows) {
    const p = playerById[pid], showT = TGT_POS.includes(p.pos) && TGT_MARKETS.includes(mid), R = window.STIX_RESEARCH;
    const nxt = Math.min(...rows.filter((r) => !r.final).map((r) => r.wk), 99);
    const pg = window.STIX_PACE ? window.STIX_PACE.gid(pid, rows, mid) : "";
    let mark = false;
    const body = [...rows].reverse().filter((r) => r.wk <= nxt).map((r) => {
      const mm = r.m[mid] || {}, g = D.games[r.gid] || {}, w = g.wx ? wxSummary(g.wx) : null, up = !r.final;
      const em = g.wx && g.wx.roof === "dome" ? "🏟️" : w ? (w.label.match(/\p{Extended_Pictographic}/u) || [""])[0] : "";
      const name = `${r.ha === "home" ? "vs" : "@"} ${esc(r.opp)}`, b = R ? R.badge(r.gid, r.team, p.pos, pid) : "";
      const big = /Led big/.test(b) ? "▲" : /Trailed big/.test(b) ? "▼" : ""; if (big) mark = true;
      const sn = mm.lstat === "ok" ? mm.line : (latestSnap(mm) || {}).line;
      const dnp = r.played === false && mm.act == null, pr = pg && r.gid === pg;
      const act = up ? "" : dnp ? "DNP" : mm.act == null ? "−" : num(mm.act);
      const cls = mm.act != null && mm.lstat === "ok" ? (mm.act > mm.line ? "o" : mm.act < mm.line ? "u" : "") : "";
      const ad = r.tgt && r.ay != null ? (r.ay / r.tgt).toFixed(1).replace("-", "−") : "";
      return `<div class="lt-r${up ? " up" : ""}${dnp ? " dnp" : ""}"${pr ? ` ${window.STIX_PACE.rowTag(pid, mid, pg)}` : ""}><span>${r.wk}</span><span>${R ? R.oppLink(r.gid, r.team, p.pos, pid, name) : name} ${oppHtml(mm)}${em ? ` <i>${em}</i>` : ""}${big ? `<em class="${big === "▲" ? "led" : "trl"}">${big}</em>` : ""}</span><span>${sn == null ? "−" : num(sn)}</span><span><b class="lt-a ${cls}">${act}</b></span>` +
        (showT ? `<span>${r.tgt == null ? "" : num(r.tgt, 0) + `<small>${pctS(r.tshare)}</small>`}</span><span>${ad}</span><span>${r.yac == null || !r.tgt ? "" : num(r.yac, 0)}</span>` : "") + `<span>${snapCell(r)}</span></div>`;
    }).join("");
    return `<div class="panel"><h3>Game log</h3><div class="lt${showT ? " t" : ""}"><div class="lt-r lt-h"><span>Wk</span><span>Opp</span><span>Line</span><span>Act</span>${showT ? "<span>Tgt</span><span>aDOT</span><span>YAC</span>" : ""}<span>Snap</span></div>${body}</div>${mark ? `<div class="lt-k"><em class="led">▲</em> led big <em class="trl">▼</em> trailed big</div>` : ""}</div>`;
  }

  // ---------- Player page ----------
  function player(pid) {
    const p = playerById[pid];
    if (!p) return `<p>Player not found. <a href="#/board">Back</a></p>`;
    const rows = window.STIX_MYBOOKS ? window.STIX_MYBOOKS.rows(pid) : D.rows[pid] || [];
    const ms = marketsFor(p.pos), T = window.STIX_TD, td = !!T && S.market[pid] === "td";
    const mid = S.market[pid] && ms.some((m) => m.id === S.market[pid]) ? S.market[pid] : ms[0].id;
    const mk = mkt[mid];
    // His next game that isn't finished (so a finished game's lines and line movement give way to next week's);
    // a week the viewer picked on the Board takes priority.
    const cur = (S.wkUser && rows.find((r) => r.wk === S.wk)) || rows.find((r) => !r.final) || rows[rows.length - 1];
    const m = cur ? cur.m[mid] : null;
    const pg = window.STIX_PACE ? window.STIX_PACE.gid(pid, rows, mid) : ""; // latest finished game's replay for this market, or ""
    const f = cur ? form(pid, mid, p.pos, cur.wk) : { n: 0, avg: null, trend: null };
    let h = `<div class="mplayer mpc">
      <div class="mp-top"><a href="#/board" class="mback" id="m-back">‹ Board</a><button class="sharebtn" data-share="${esc(pid)}" title="Share as image" aria-label="Share as image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></button></div>
      <div class="mp-h">${headshot(pid, 72)}<div class="mp-info"><h2>${esc(p.name)} ${window.STIX_NEWS ? window.STIX_NEWS.icon(pid) : ""}</h2><div class="muted">${esc(p.team)} · ${esc(cur && cur.slot ? cur.slot : p.pos)}</div>
        ${cur ? `<div class="small">W${cur.wk} · ${esc(rowGame(cur))} · ${new Date(cur.ko).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</div><div class="small">${wxShort(cur.gid)}${(() => { const w = (D.games[cur.gid] || {}).wx || {}, v = w.roof === "dome" ? null : wxValues(w); return v && v.pp != null ? `<span class="muted">, ${v.pp}% rain</span>` : ""; })()}</div>` : ""}</div>
        <div class="mtiles">
          <div><span>OPP</span>${td ? T.opp(p, cur) : oppHtml(m) + (m && m.dav != null ? `<small>${num(m.dav)}/g</small>` : "")}</div>
          ${window.STIX_RESEARCH ? window.STIX_RESEARCH.signalsTile(pid) : ""}
        </div></div>
      <div class="mtabs">${T ? `<button data-mid="td" class="${td ? "on" : ""}">Anytime TD</button>` : ""}${ms.map((x) => `<button data-mid="${x.id}" class="${!td && x.id === mid ? "on" : ""}">${esc(x.label)}</button>`).join("")}</div>`;
    if (td) return h + T.page(pid, D.rows[pid] || []) + "</div>";
    h += `
      ${typeof betBox === "function" ? betBox(pid, mid) : ""}
      ${typeof pickBoxSafe === "function" ? pickBoxSafe(pid, mid) : ""}
      <div class="panel"><h3>${esc(mk.label)} by week${pg ? window.STIX_PACE.btn(pid, mid, pg) : ""}</h3><div class="chart">${chartSVG(rows, mid, { W: 400, H: 188, L: 30, R: 26, T: 26, B: 24, fs: 12, edgeAbove: true, thinWeeks: true, pace: pg ? { pid, gid: pg } : null })}</div>
        <div class="legend"><span><i style="border-color:var(--accent)"></i>Actual</span><span><i style="border-color:var(--ink);border-top-width:3px"></i>Pre-game line</span><span><i style="border-color:var(--warn-ink);border-top-width:3px;border-top-style:dashed"></i>Snapshot</span></div></div>`;
    // Line movement for this week's game
    if (m && (m.snaps || m.chk || m.lstat === "ok")) {
      // One row per line: the best Over number (lowest line) and the best Under number (highest line) across DraftKings and FanDuel, newest
      // on top with a box around the current line, oldest at the bottom (Michael 2026-11-24). Ties go to the better price. Lines only;
      // hover a cell for the time. Snapshots carry the second book in x.alt.
      const dc = (v) => (v > 0 ? 1 + v / 100 : 1 + 100 / Math.abs(v));
      const best = (x, side) => {
        const bs = [x].concat(x.alt || []).filter((y) => y.line != null && (m.mine || y[side] != null));
        if (!bs.length) return null;
        const sgn = side === "op" ? 1 : -1; // Over wants the lowest line, Under the highest
        return bs.sort((p, q) => sgn * (p.line - q.line) || dc(q[side]) - dc(p[side]))[0];
      };
      const cell = (x, side) => {
        const c = best(x, side);
        return c ? `<span title="${esc(c.book)} · ${esc(fmtTime(c.cap || x.cap))}"><b>${num(c.line)}</b> <span class="muted">${esc(c.book)}</span></span>` : `<span class="muted">—</span>`;
      };
      // Three lines are shown when available (Michael 2026-12-06, 2026-12-13): the first line pulled, the most recent, and one in the
      // middle: one that differs from both ends if the line went somewhere else in between, else the closest in time to halfway.
      // m.chk = line checks between scheduled pulls. All stored lines are kept in the data.
      // m.first = the very first pull when later fill-ins of the same type replaced it (pipeline/build.py); oldest first.
      const all = (m.first ? [m.first] : []).concat(m.snaps || [], m.chk || []).sort((a, b) => Date.parse(a.cap) - Date.parse(b.cap)).map((x) => ({ chip: snapChip(x), x }));
      if (m.lstat === "ok") all.push({ chip: `<span class="chip" title="${m.live ? "Current line, updating until kickoff" : "Graded line"} (${esc(m.book)}) · ${esc(fmtTime(m.cap))}">${{ Now: "Now", Close: "Close", Pre: "Pre-game" }[lineWord(m)]}</span>`, x: m });
      let picked = all;
      if (all.length > 3) {
        const ts = all.map((l) => Date.parse(l.x.cap));
        const half = (ts[0] + ts[ts.length - 1]) / 2;
        const span = (x) => { const v = [x].concat(x.alt || []).map((y) => y.line).filter((v) => v != null); return Math.min(...v) + "/" + Math.max(...v); };
        const ends = [span(all[0].x), span(all[all.length - 1].x)];
        const rank = (i) => (ends.includes(span(all[i].x)) ? 1 : 0);
        let mi = 1;
        for (let i = 2; i < all.length - 1; i++) if ((rank(i) - rank(mi) || Math.abs(ts[i] - half) - Math.abs(ts[mi] - half)) < 0) mi = i;
        picked = [all[0], all[mi], all[all.length - 1]];
      }
      const lines = picked.slice().reverse(); // newest on top
      h += `<div class="panel"><h3>Line movement (W${cur.wk})</h3><div class="body mlist lmgrid"><div class="lmrow lmh"><span></span><span><b class="legtag over">OVER</b></span><span><b class="legtag under">UNDER</b></span></div>`;
      lines.forEach((l, i) => { h += `<div class="lmrow${i === 0 ? " cur" : ""}"${i === 0 ? ` title="Current line"` : ""}>${l.chip}${cell(l.x, "op")}${cell(l.x, "up")}</div>`; });
      h += `</div></div>`;
    }
    // Game log
    h += logTable(pid, mid, rows);
    // Weather sits in the header now; other books stay at the very bottom.
    h += `${window.STIX_BOOKS ? window.STIX_BOOKS.box(pid, mid) : ""}</div>`; // other books: very bottom (Michael)
    return h;
  }

  // ---------- iPhone duo mode (foldable iPhone, two panes) ----------
  // Signed-in users can switch it on from the Account box (account.js; saved on this device as stix_duo).
  // It only applies on the NFL side, and only while the screen is wide (600-1100 px: an unfolded foldable, or a phone
  // turned sideways). Board + player pages show the card list on the left and the player page on the right.
  const DUO_MQ = window.matchMedia("(min-width: 600px) and (max-width: 1100px)");
  const duoPref = () => { try { return localStorage.getItem("stix_duo") === "1"; } catch (e) { return false; } };
  function duoOn() {
    const a = window.STIX_ACCOUNT;
    return !!(a && a.signedIn && a.signedIn()) && duoPref() && DUO_MQ.matches && !/^#\/cfb/.test(location.hash || "");
  }
  // Keeps the page's look in step with duo mode: body class + the phone stylesheet (normally only <= 760 px).
  function duoSync() {
    const on = duoOn();
    document.body.classList.toggle("duo-on", on);
    const link = document.querySelector('link[href="mobile.css"]');
    if (link) link.media = on ? "all" : "(max-width: 760px)";
  }
  let duoKeep = null;
  function duoView(tab, arg) {
    const l = document.querySelector(".duo-l"), r = document.querySelector(".duo-r");
    duoKeep = { l: l ? l.scrollTop : 0, r: r && r.dataset.pid === (arg || "") ? r.scrollTop : 0 };
    const sel = tab === "player" && playerById[arg] ? arg : "";
    const right = sel ? player(arg) : `<div class="duo-empty"><b>Pick a player</b><span class="muted small">Tap a card on the left to see his chart, line movement and game log here.</span></div>`;
    return `<div class="duo"><div class="duo-l">${tab !== "list" && window.STIX_BOARD ? window.STIX_BOARD.view() : board(sel)}</div><div class="duo-r" data-pid="${esc(sel)}">${right}</div></div>`;
  }
  function duoBind() {
    const app = document.getElementById("app"), l = document.querySelector(".duo-l"), r = document.querySelector(".duo-r");
    if (!app || !l) return;
    document.documentElement.style.setProperty("--duo-top", Math.max(0, Math.round(app.getBoundingClientRect().top + window.scrollY)) + "px");
    const k = duoKeep; duoKeep = null;
    if (k && k.l) l.scrollTop = k.l;
    else { const sel = l.querySelector(".mcard.sel"); if (sel) l.scrollTop = Math.max(0, sel.offsetTop - l.clientHeight / 3); }
    if (k && k.r && r) r.scrollTop = k.r;
  }

  // ---------- Board scroll feel: a short haptic tick as each card crosses the middle band ----------
  // Android Chrome: navigator.vibrate. iPhone Safari has no vibrate(); a hidden switch-checkbox is the known workaround on newer iOS
  // (best effort: not verified on a real iPhone, and it may only fire from a real tap, not from scrolling). Skipped for reduced motion.
  const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");
  let hapEl = null, hapIO = null;
  function tick() {
    if (REDUCED.matches) return;
    try {
      if (navigator.vibrate) { navigator.vibrate(6); return; }
      if (!hapEl) {
        hapEl = document.createElement("label"); hapEl.setAttribute("aria-hidden", "true");
        hapEl.style.cssText = "position:fixed;left:-99px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
        const i = document.createElement("input"); i.type = "checkbox"; i.setAttribute("switch", ""); i.tabIndex = -1;
        hapEl.appendChild(i); document.body.appendChild(hapEl);
      }
      hapEl.click();
    } catch (e) { /* haptics are optional */ }
  }
  // Height of the pinned top bar, so each game's header can pin right under it (CSS --top-h).
  function topH() { const t = document.querySelector(".top"); if (t) document.documentElement.style.setProperty("--top-h", Math.round(t.getBoundingClientRect().height) + "px"); }
  window.addEventListener("resize", topH);
  function flowBind() {
    topH();
    if (hapIO) { hapIO.disconnect(); hapIO = null; }
    const cards = document.querySelectorAll(".mcard");
    if (!cards.length || !("IntersectionObserver" in window) || document.body.classList.contains("duo-on")) return;
    let ready = false; setTimeout(() => { ready = true; }, 600); // ignore the cards already on screen at load
    hapIO = new IntersectionObserver((es) => { if (ready && es.some((e) => e.isIntersecting)) tick(); }, { rootMargin: '-40% 0px -55% 0px', threshold: 0 });
    cards.forEach((c) => { hapIO.observe(c); c.addEventListener("pointerdown", tick, { passive: true }); });
  }

  // Speed (Michael 2026-12-05): the phone Board draws the top two games first, then adds the rest right after that first
  // screen is showing. Same cards, same order.
  let later = "";
  function firstFirst(html) {
    const parts = html.split(/(?=<section class="mgame">)/);
    later = parts.length > 3 ? parts.slice(3).join("") : "";
    return later ? parts.slice(0, 3).join("") + `<span id="m-later" hidden></span>` : html;
  }
  function addLater() {
    const mark = document.getElementById("m-later"), rest = later; later = "";
    if (!mark || !rest) return;
    requestAnimationFrame(() => setTimeout(() => {
      if (!mark.isConnected) return; // another page was drawn meanwhile
      mark.insertAdjacentHTML("afterend", rest); mark.remove(); flowBind();
    }, 0));
  }

  window.STIX_MOBILE = {
    active: () => MQ.matches,
    duo: duoOn,
    sync: duoSync,
    form, // season avg / trend rules, reused by the share image (share.js)
    gameLog, // game log panel, reused by the review queue (review.js)
    render(tab, arg) {
      duoSync();
      if (duoOn() && (tab === "player" || tab === "list" || !tab || tab === "board" || tab === "")) return duoView(tab, arg);
      if (tab === "player") return player(arg);
      if (tab === "list") return firstFirst(board());
      return null; // other tabs use the shared views
    },
    bind(tab) {
      const back = document.getElementById("m-back");
      if (back) back.addEventListener("click", (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } });
      if (document.querySelector(".duo")) duoBind();
      flowBind();
      addLater();
    },
  };
  // Re-render when crossing the phone/desktop breakpoint (e.g. rotating a tablet), or when duo mode is switched on/off / the fold opens.
  const onChange = () => { try { if (typeof render === "function" && D) render(); } catch (e) { /* app not ready yet */ } };
  if (MQ.addEventListener) { MQ.addEventListener("change", onChange); DUO_MQ.addEventListener("change", onChange); }
  else if (MQ.addListener) { MQ.addListener(onChange); DUO_MQ.addListener(onChange); }
  window.addEventListener("stix-duo", onChange);
})();
