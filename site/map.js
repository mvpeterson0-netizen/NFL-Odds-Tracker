"use strict";
// Map (More+ menu, NFL side, #/map). UI only: it reads data the Board already loads (slots, rows, games) and changes
// nothing in the pipeline or the stored data. One dot per WR1 / WR2 with a receiving-yards line this week:
//   X = line change vs his previous game's line, Y = last-3 target share (% of team targets),
//   color = opponent defense strength vs WRs (same top-quarter / bottom-quarter rule as the Board's Opp D rank).
// Tap a dot to open his card (LINE / LAST WK / CHANGE / OPP D, targets, last 8 games as bars).
// Zoom: mouse wheel, pinch, or double-tap; drag to pan while zoomed; the reset icon returns to the full view.
(function () {
  const MINUS = "\u2212";
  const W = 366, H = 338, PL = 34, PR = 12, PT = 12, PB = 36;
  const MP = { sel: "", key: "", v: null, def: null, dots: [], labels: [] };

  const sg = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "") + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0);
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const pct = (v) => (v == null ? "" : `${Math.round(v * 100)}%`);
  const short = (n) => {
    const p = String(n || "").replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/i, "").trim().split(/\s+/);
    return p.length < 2 ? n : `${p[0][0]}. ${p.slice(1).join(" ")}`;
  };
  const MID = "color-mix(in srgb,var(--muted) 40%,var(--panel))";
  const mix = (a, b, t) => `color-mix(in srgb,${a} ${Math.round((1 - t) * 100)}%,${b})`;
  // tough (rank 1) red -> neutral -> soft green; fewer than 3 games of rank data = neutral
  function dcol(m) {
    if (!m || m.drk == null || !m.dof || m.dn < 3) return MID;
    const t = (m.drk - 1) / Math.max(1, m.dof - 1);
    return t < 0.5 ? mix("var(--under)", MID, t * 2) : mix(MID, "var(--over)", (t - 0.5) * 2);
  }
  const rankCls = (m) => (!m || m.dn < 3 ? "" : m.drk <= Math.round(m.dof / 4) ? "tough" : m.drk > m.dof - Math.round(m.dof / 4) ? "easy" : "");

  // The line used for a row: the graded pre-game line, or the latest snapshot until it arrives.
  function lineOf(m) {
    if (!m) return null;
    if (m.lstat === "ok" && m.line != null) return m.line;
    const sn = m.lstat === "pending" ? latestSnap(m) : null;
    return sn ? sn.line : null;
  }

  function build() {
    const wk = S.wk, out = [];
    for (const s of slotsFor(wk)) {
      if (s.slot !== "WR1" && s.slot !== "WR2") continue;
      const r = rowFor(s.pid, wk); if (!r || !r.m || !r.m.rec_yds) continue;
      if (S.game && r.gid !== S.game) continue;
      const m = r.m.rec_yds, line = lineOf(m); if (line == null) continue;
      const prior = (D.rows[s.pid] || []).filter((x) => x.wk < wk && x.final && x.played === true).sort((a, b) => a.wk - b.wk);
      const prev = prior.slice().reverse().find((x) => x.m && x.m.rec_yds && x.m.rec_yds.lstat === "ok" && x.m.rec_yds.line != null);
      if (!prev) continue;
      const starts = prior.filter((x) => ["WR1", "WR2", "WR3"].includes(x.slot) && x.tshare != null);
      if (starts.length < 4) continue;
      const ts = starts.map((x) => x.tshare), tg = starts.filter((x) => x.tgt != null).map((x) => x.tgt);
      const l3 = starts.slice(-3), last = starts[starts.length - 1];
      const games = prior.filter((x) => x.m && x.m.rec_yds && x.m.rec_yds.lstat === "ok" && x.m.rec_yds.line != null && x.m.rec_yds.act != null)
        .slice(-8).map((x) => ({ wk: x.wk, line: x.m.rec_yds.line, act: x.m.rec_yds.act }));
      out.push({
        pid: s.pid, name: s.name, team: r.team || s.team, opp: r.opp, ha: r.ha, slot: s.slot, m, line, last: prev.m.rec_yds.line,
        chg: line - prev.m.rec_yds.line, ts3: mean(l3.map((x) => x.tshare)), tsA: mean(ts),
        tgtLast: last.tgt, tsLast: last.tshare, tgtL3: mean(l3.filter((x) => x.tgt != null).map((x) => x.tgt)), tgtA: mean(tg), games,
      });
    }
    return out;
  }

  const niceTicks = (lo, hi, n) => {
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    const step = (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p, t = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) t.push(Math.round(v * 1000) / 1000);
    return t;
  };

  function defaults(dots) {
    const mx = Math.max(10, ...dots.map((d) => Math.abs(d.chg))), x = Math.ceil((mx + 2) / 5) * 5;
    const my = Math.max(...dots.map((d) => d.ts3 * 100)), y = Math.max(20, Math.ceil((my + 3) / 10) * 10);
    return { x0: -x, x1: x, y0: 0, y1: y };
  }
  const zoomed = () => MP.v && MP.def && (MP.v.x1 - MP.v.x0 < MP.def.x1 - MP.def.x0 - 1e-6 || MP.v.y1 - MP.v.y0 < MP.def.y1 - MP.def.y0 - 1e-6);

  const sx = (x) => PL + ((x - MP.v.x0) / (MP.v.x1 - MP.v.x0)) * (W - PL - PR);
  const sy = (y) => PT + ((MP.v.y1 - y) / (MP.v.y1 - MP.v.y0)) * (H - PT - PB);

  // Labels: priority list first (biggest raise and cut, highest and lowest share, highest line), then the rest by line.
  // A label is skipped when it would overlap one already placed; fewer labels at full view, more when zoomed in.
  function pickLabels(vis) {
    const by = (f) => vis.slice().sort((a, b) => f(b) - f(a));
    const pri = [by((d) => d.chg)[0], by((d) => -d.chg)[0], by((d) => d.ts3)[0], by((d) => d.line)[0], by((d) => -d.ts3)[0], by((d) => d.ts3 * (rankCls(d.m) === "tough" ? 1 : 0))[0]];
    const seen = new Set(), order = [];
    for (const d of pri.concat(by((d) => d.line))) if (d && !seen.has(d.pid)) { seen.add(d.pid); order.push(d); }
    const cap = zoomed() ? 16 : 6, boxes = [], res = [];
    for (const d of order) {
      if (res.length >= cap) break;
      const t = short(d.name), w = t.length * 6.4, x = sx(d.chg), y = sy(d.ts3 * 100), left = x > W - PR - w - 18;
      const bx = left ? x - 11 - w : x + 11, box = [bx, y - 8, bx + w, y + 6];
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      boxes.push(box); res.push({ d, t, left });
    }
    return res;
  }

  function plotSvg() {
    const v = MP.v, vis = MP.dots.filter((d) => d.chg >= v.x0 && d.chg <= v.x1 && d.ts3 * 100 >= v.y0 && d.ts3 * 100 <= v.y1);
    let s = `<defs><clipPath id="mp-clip"><rect x="${PL}" y="${PT}" width="${W - PL - PR}" height="${H - PT - PB}"/></clipPath></defs>`;
    for (const t of niceTicks(v.x0, v.x1, 4)) {
      const x = sx(t);
      s += `<line x1="${x}" x2="${x}" y1="${PT}" y2="${H - PB}" class="mp-g${t === 0 ? " z" : ""}"/><text x="${x}" y="${H - PB + 15}" text-anchor="middle" class="mp-t">${t === 0 ? 0 : sg(t)}</text>`;
    }
    for (const t of niceTicks(v.y0, v.y1, 5)) {
      const y = sy(t);
      s += `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" class="mp-g"/><text x="${PL - 6}" y="${y + 4}" text-anchor="end" class="mp-t">${t}%</text>`;
    }
    s += `<text x="${(PL + W - PR) / 2}" y="${H - 6}" text-anchor="middle" class="mp-t">Line change vs last game</text>${zoomed() ? "" : `<text x="${PL + 6}" y="${PT + 12}" class="mp-t">Target share, last 3 games</text>`}`;
    s += `<g clip-path="url(#mp-clip)">`;
    for (const d of MP.dots.slice().sort((a, b) => (b.m.drk || 0) - (a.m.drk || 0)))
      s += `<circle cx="${sx(d.chg).toFixed(1)}" cy="${sy(d.ts3 * 100).toFixed(1)}" r="6.5" class="mp-dot" style="fill:${dcol(d.m)}"/>`;
    const sel = MP.dots.find((d) => d.pid === MP.sel);
    if (sel) s += `<circle cx="${sx(sel.chg).toFixed(1)}" cy="${sy(sel.ts3 * 100).toFixed(1)}" r="10" class="mp-sel"/>`;
    MP.labels = pickLabels(vis);
    for (const { d, t, left } of MP.labels)
      s += `<text x="${(sx(d.chg) + (left ? -11 : 11)).toFixed(1)}" y="${(sy(d.ts3 * 100) + 4).toFixed(1)}" text-anchor="${left ? "end" : "start"}" class="mp-n">${esc(t)}</text>`;
    return s + `</g>`;
  }

  function barsHtml(d) {
    const g = d.games; if (!g.length) return "";
    const top = Math.max(...g.map((x) => Math.max(x.act, x.line))) * 1.1, BH = 104;
    return `<div class="mp-bars">` + g.map((x) => {
      const col = x.act > x.line ? "var(--over)" : x.act < x.line ? "var(--under)" : "var(--push)";
      const h = Math.max(18, (x.act / top) * BH), ly = (x.line / top) * BH;
      return `<div class="mp-bc"><div class="mp-bt" style="height:${BH + 14}px">
        <div class="mp-bar" style="height:${h.toFixed(1)}px;background:${col}"><span>${num(x.act, 0)}</span></div>
        <div class="mp-tick" style="bottom:${ly.toFixed(1)}px"></div>
        <div class="mp-bl" style="bottom:${(ly + 3).toFixed(1)}px">${num(x.line)}</div></div><div class="mp-bw">W${x.wk}</div></div>`;
    }).join("") + `</div>`;
  }
  function cardHtml(d) {
    const st = (l, v, c = "") => `<div><div class="mp-sl">${l}</div><div class="mp-sv ${c}">${v}</div></div>`;
    const rk = d.m.drk != null ? ordinal(d.m.drk) : "—";
    const tgt = d.tgtLast != null
      ? `<div class="mp-tg">Targets <b>${num(d.tgtLast, 0)}</b> last${tshareTxt(d.tsLast)} · <b>${num(d.tgtL3)}</b> last 3${tshareTxt(d.ts3)} · <b>${num(d.tgtA)}</b> avg${tshareTxt(d.tsA)}</div>` : "";
    return `<div class="mp-card"><a class="mp-who" href="#/player/${esc(d.pid)}">${headshot(d.pid, 44)}<span><b>${esc(d.name)}</b><span class="muted">${esc(d.team)} · ${d.slot} · ${d.ha === "home" ? "vs" : "@"} ${esc(d.opp)}</span></span></a>
      <div class="mp-stats">${st("LINE", num(d.line))}${st("LAST WK", num(d.last))}${st("CHANGE", sg(d.chg))}${st("OPP D", rk, rankCls(d.m))}</div>${tgt}${barsHtml(d)}</div>`;
  }

  const RESET = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>`;

  function view() {
    const key = `${S.wk}|${S.game}`;
    MP.dots = build();
    if (MP.key !== key) { MP.key = key; MP.sel = ""; MP.v = null; }
    if (MP.sel && !MP.dots.some((d) => d.pid === MP.sel)) MP.sel = "";
    const head = `${gameBar(S.wk)}${weekSlider(S.wk)}<div class="tv-tabs"><span class="tv-tab on">WR rec yds</span></div>`;
    if (!MP.dots.length) return `<div class="tv mp" id="mp">${head}<p class="muted pad">No WR1 or WR2 receiving-yards lines are posted for this selection yet.</p></div>`;
    MP.def = defaults(MP.dots); if (!MP.v) MP.v = { ...MP.def };
    const sel = MP.dots.find((d) => d.pid === MP.sel);
    const sw = [1, 6, 11, 16, 21, 26, 32].map((r) => `<span style="background:${dcol({ drk: r, dof: 32, dn: 13 })}"></span>`).join("");
    return `<div class="tv mp" id="mp">${head}
      <div class="mp-plot"><svg id="mp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of WR receiving-yards lines: line change against target share, colored by opponent defense">${plotSvg()}</svg>
      <button type="button" id="mp-reset" class="mp-reset" aria-label="Reset zoom" title="Reset zoom" ${zoomed() ? "" : "hidden"}>${RESET}</button></div>
      <div class="mp-key muted">Opp D <span class="mp-sw">${sw}</span></div>
      <div id="mp-card">${sel ? cardHtml(sel) : ""}</div></div>`;
  }

  // ---- interaction (zoom, pan, tap) ----
  function redraw() {
    const svg = document.getElementById("mp-svg"); if (!svg) return;
    svg.innerHTML = plotSvg();
    svg.style.touchAction = zoomed() ? "none" : "pan-y";
    const rb = document.getElementById("mp-reset"); if (rb) rb.hidden = !zoomed();
  }
  function clamp(v) {
    const d = MP.def, minW = (d.x1 - d.x0) / 16, minH = (d.y1 - d.y0) / 16;
    let w = Math.min(d.x1 - d.x0, Math.max(minW, v.x1 - v.x0)), h = Math.min(d.y1 - d.y0, Math.max(minH, v.y1 - v.y0));
    let x0 = v.x0 + ((v.x1 - v.x0) - w) / 2, y0 = v.y0 + ((v.y1 - v.y0) - h) / 2;
    x0 = Math.min(Math.max(x0, d.x0), d.x1 - w); y0 = Math.min(Math.max(y0, d.y0), d.y1 - h);
    return { x0, x1: x0 + w, y0, y1: y0 + h };
  }
  function toData(svg, cx, cy) {
    const r = svg.getBoundingClientRect(), px = ((cx - r.left) / r.width) * W, py = ((cy - r.top) / r.height) * H, v = MP.v;
    return { x: v.x0 + ((px - PL) / (W - PL - PR)) * (v.x1 - v.x0), y: v.y1 - ((py - PT) / (H - PT - PB)) * (v.y1 - v.y0), px, py };
  }
  function zoomAt(svg, cx, cy, f) {
    const p = toData(svg, cx, cy), v = MP.v;
    MP.v = clamp({ x0: p.x - (p.x - v.x0) / f, x1: p.x + (v.x1 - p.x) / f, y0: p.y - (p.y - v.y0) / f, y1: p.y + (v.y1 - p.y) / f });
    redraw();
  }
  function tapAt(svg, cx, cy) {
    const p = toData(svg, cx, cy); let best = null, bd = 18;
    for (const d of MP.dots) {
      const dd = Math.hypot(sx(d.chg) - p.px, sy(d.ts3 * 100) - p.py);
      if (dd < bd) { bd = dd; best = d; }
    }
    if (!best) return;
    MP.sel = best.pid; redraw();
    const c = document.getElementById("mp-card"); if (c) c.innerHTML = cardHtml(best);
  }

  function bind() {
    const svg = document.getElementById("mp-svg"); if (!svg) return;
    svg.style.touchAction = zoomed() ? "none" : "pan-y";
    const ptrs = new Map(); let moved = 0, last = null, pinch = null, lastTap = null;
    svg.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(svg, e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0022)); }, { passive: false });
    svg.addEventListener("pointerdown", (e) => {
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; last = { x: e.clientX, y: e.clientY };
      try { svg.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) }; }
    });
    svg.addEventListener("pointermove", (e) => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved += Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y);
      if (ptrs.size === 2 && pinch) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.d > 0 && d > 0) zoomAt(svg, (a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
        pinch.d = d; return;
      }
      if (ptrs.size === 1 && zoomed()) {
        const r = svg.getBoundingClientRect(), v = MP.v;
        const dx = ((e.clientX - prev.x) / r.width) * W * ((v.x1 - v.x0) / (W - PL - PR)), dy = ((e.clientY - prev.y) / r.height) * H * ((v.y1 - v.y0) / (H - PT - PB));
        MP.v = clamp({ x0: v.x0 - dx, x1: v.x1 - dx, y0: v.y0 + dy, y1: v.y1 + dy }); redraw();
      }
    });
    const end = (e) => {
      const was = ptrs.size; ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
      if (was === 1 && moved < 8 && e.type === "pointerup") {
        const now = Date.now();
        if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 28) { zoomAt(svg, e.clientX, e.clientY, 2.4); lastTap = null; }
        else { lastTap = { t: now, x: e.clientX, y: e.clientY }; tapAt(svg, e.clientX, e.clientY); }
      }
    };
    svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end);
    const rb = document.getElementById("mp-reset");
    if (rb) rb.addEventListener("click", () => { MP.v = { ...MP.def }; redraw(); });
  }

  window.STIX_MAP = { view, bind };
})();
