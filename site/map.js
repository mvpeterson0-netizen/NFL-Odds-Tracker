"use strict";
// Map (Board page switch: List, Map, Grid; NFL side, #/map). UI only: it reads data the Board already loads (slots, rows, games) and changes
// nothing in the pipeline or the stored data. One tab per market; one dot per player with a line in that market this week:
//   X = line change vs his previous game's line, color = opponent defense strength vs his position (same top-quarter /
//   bottom-quarter rule as the Board's Opp D rank).
//   Y = last-3 target share (% of team targets) on the two receiving tabs, and his last-3 average of the stat on the rest.
// Tap a dot to put his name on the chart and open his card (LINE / LAST WK / CHANGE / OPP D, usage, last 8 games as bars
// plus this week's line as the next bar).
// Zoom: mouse wheel, pinch, double-tap, or the + / - buttons; drag to pan while zoomed; the reset icon returns to the full
// view. Pinching on the chart zooms only the chart, never the whole page.
(function () {
  const MINUS = "\u2212";
  const W = 366, H = 338, PL = 34, PR = 12, PT = 12, PB = 36;
  const MP = { mk: "rec_yds", sel: "", key: "", v: null, def: null, dots: [], labels: [] };
  // One tab per market (same order and labels as the Team view). y: "tshare" = last-3 target share, "avg" = last-3 average
  // of the stat. xs / xmin = step and smallest half-width of the X axis, ys = step of the Y axis, in the market's own units.
  const TABS = [
    { id: "rec_yds", label: "Rec yds", slots: ["WR1", "WR2"], y: "tshare", yl: "Target share, last 3 games", xs: 5, xmin: 10, ys: 10 },
    { id: "rec", label: "Receptions", slots: ["WR1", "WR2"], y: "tshare", yl: "Target share, last 3 games", xs: 1, xmin: 2, ys: 10 },
    { id: "rush_yds", label: "Rush yds", slots: ["RB1", "RB2", "QB1"], y: "avg", yl: "Rush yds, last 3 avg", xs: 5, xmin: 10, ys: 10 },
    { id: "rush_att", label: "Rush att", slots: ["RB1", "RB2"], y: "avg", yl: "Carries, last 3 avg", xs: 1, xmin: 2, ys: 5 },
    { id: "pass_yds", label: "Pass yds", slots: ["QB1"], y: "avg", yl: "Pass yds, last 3 avg", xs: 10, xmin: 20, ys: 25 },
    { id: "pass_att", label: "Pass att", slots: ["QB1"], y: "avg", yl: "Pass att, last 3 avg", xs: 2, xmin: 4, ys: 5 },
    { id: "pass_cmp", label: "Completions", slots: ["QB1"], y: "avg", yl: "Completions, last 3 avg", xs: 2, xmin: 3, ys: 5 },
  ];
  const tab = () => TABS.find((t) => t.id === MP.mk) || TABS[0];
  const yfmt = (t) => (tab().y === "tshare" ? `${t}%` : String(t));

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
    const wk = S.wk, tb = tab(), id = tb.id, out = [];
    for (const s of slotsFor(wk)) {
      if (!tb.slots.includes(s.slot)) continue;
      const r = rowFor(s.pid, wk); if (!r || !r.m || !r.m[id]) continue;
      if (S.game && r.gid !== S.game) continue;
      const m = r.m[id], line = lineOf(m); if (line == null) continue;
      const prior = (D.rows[s.pid] || []).filter((x) => x.wk < wk && x.final && x.played === true).sort((a, b) => a.wk - b.wk);
      const ok = (x) => x.m && x.m[id] && x.m[id].lstat === "ok" && x.m[id].line != null;
      const prev = prior.slice().reverse().find(ok);
      if (!prev) continue;
      const games = prior.filter((x) => ok(x) && x.m[id].act != null)
        .slice(-8).map((x) => ({ wk: x.wk, line: x.m[id].line, act: x.m[id].act, opp: x.opp, ha: x.ha }));
      const d = {
        pid: s.pid, name: s.name, team: r.team || s.team, opp: r.opp, ha: r.ha, ko: r.ko, slot: s.slot, m, line, last: prev.m[id].line,
        chg: line - prev.m[id].line, games,
      };
      if (tb.y === "tshare") {
        const starts = prior.filter((x) => ["WR1", "WR2", "WR3"].includes(x.slot) && x.tshare != null);
        if (starts.length < 4) continue;
        const ts = starts.map((x) => x.tshare), tg = starts.filter((x) => x.tgt != null).map((x) => x.tgt);
        const l3 = starts.slice(-3), last = starts[starts.length - 1];
        Object.assign(d, {
          ts3: mean(l3.map((x) => x.tshare)), tsA: mean(ts), tgtLast: last.tgt, tsLast: last.tshare,
          tgtL3: mean(l3.filter((x) => x.tgt != null).map((x) => x.tgt)), tgtA: mean(tg),
        });
        d.yv = d.ts3 * 100;
      } else {
        if (m.mean3 == null) continue;
        d.yv = m.mean3;
        if (id.startsWith("rush")) {
          const cs = prior.filter((x) => x.car != null).map((x) => x.car);
          if (cs.length) Object.assign(d, { carLast: cs[cs.length - 1], carL3: mean(cs.slice(-3)), carA: mean(cs) });
        }
      }
      out.push(d);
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
    const tb = tab(), mx = Math.max(tb.xmin, ...dots.map((d) => Math.abs(d.chg))), x = Math.ceil((mx + tb.xs * 0.4) / tb.xs) * tb.xs;
    const my = Math.max(...dots.map((d) => d.yv)), mn = Math.min(...dots.map((d) => d.yv));
    if (tb.y === "tshare") return { x0: -x, x1: x, y0: 0, y1: Math.max(20, Math.ceil((my + 3) / 10) * 10) };
    const y0 = Math.max(0, Math.floor((mn - tb.ys * 0.6) / tb.ys) * tb.ys);
    let y1 = Math.ceil((my + tb.ys * 0.6) / tb.ys) * tb.ys; if (y1 - y0 < tb.ys * 2) y1 = y0 + tb.ys * 2;
    return { x0: -x, x1: x, y0, y1 };
  }
  const zoomed = () => MP.v && MP.def && (MP.v.x1 - MP.v.x0 < MP.def.x1 - MP.def.x0 - 1e-6 || MP.v.y1 - MP.v.y0 < MP.def.y1 - MP.def.y0 - 1e-6);

  const sx = (x) => PL + ((x - MP.v.x0) / (MP.v.x1 - MP.v.x0)) * (W - PL - PR);
  const sy = (y) => PT + ((MP.v.y1 - y) / (MP.v.y1 - MP.v.y0)) * (H - PT - PB);

  // Labels: priority list first (biggest raise and cut, highest and lowest share, highest line), then the rest by line.
  // A label is skipped when it would overlap one already placed; fewer labels at full view, more when zoomed in.
  function pickLabels(vis) {
    const by = (f) => vis.slice().sort((a, b) => f(b) - f(a));
    const selD = vis.find((d) => d.pid === MP.sel);
    const pri = [selD, by((d) => d.chg)[0], by((d) => -d.chg)[0], by((d) => d.yv)[0], by((d) => d.line)[0], by((d) => -d.yv)[0], by((d) => d.yv * (rankCls(d.m) === "tough" ? 1 : 0))[0]];
    const seen = new Set(), order = [];
    for (const d of pri.concat(by((d) => d.line))) if (d && !seen.has(d.pid)) { seen.add(d.pid); order.push(d); }
    const cap = zoomed() ? 16 : 6, boxes = [], res = [];
    for (const d of order) {
      if (res.length >= cap) break;
      const t = short(d.name), isSel = d.pid === MP.sel, w = t.length * (isSel ? 7.2 : 6.4), o = isSel ? 14 : 11, x = sx(d.chg), y = sy(d.yv), left = x > W - PR - w - 18;
      const bx = left ? x - o - w : x + o, box = [bx, y - 8, bx + w, y + 6];
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      boxes.push(box); res.push({ d, t, left, sel: d.pid === MP.sel });
    }
    return res;
  }

  function plotSvg() {
    const v = MP.v, vis = MP.dots.filter((d) => d.chg >= v.x0 && d.chg <= v.x1 && d.yv >= v.y0 && d.yv <= v.y1);
    let s = `<defs><clipPath id="mp-clip"><rect x="${PL}" y="${PT}" width="${W - PL - PR}" height="${H - PT - PB}"/></clipPath></defs>`;
    for (const t of niceTicks(v.x0, v.x1, 4)) {
      const x = sx(t);
      s += `<line x1="${x}" x2="${x}" y1="${PT}" y2="${H - PB}" class="mp-g${t === 0 ? " z" : ""}"/><text x="${x}" y="${H - PB + 15}" text-anchor="middle" class="mp-t">${t === 0 ? 0 : sg(t)}</text>`;
    }
    for (const t of niceTicks(v.y0, v.y1, 5)) {
      const y = sy(t);
      s += `<line x1="${PL}" x2="${W - PR}" y1="${y}" y2="${y}" class="mp-g"/><text x="${PL - 6}" y="${y + 4}" text-anchor="end" class="mp-t">${yfmt(t)}</text>`;
    }
    s += `<text x="${(PL + W - PR) / 2}" y="${H - 6}" text-anchor="middle" class="mp-t">Line change vs last game</text>${zoomed() ? "" : `<text x="${PL + 6}" y="${PT + 12}" class="mp-t">${esc(tab().yl)}</text>`}`;
    s += `<g clip-path="url(#mp-clip)">`;
    for (const d of MP.dots.slice().sort((a, b) => (b.m.drk || 0) - (a.m.drk || 0)))
      s += `<circle cx="${sx(d.chg).toFixed(1)}" cy="${sy(d.yv).toFixed(1)}" r="6.5" class="mp-dot" style="fill:${dcol(d.m)}"/>`;
    const sel = MP.dots.find((d) => d.pid === MP.sel);
    if (sel) s += `<circle cx="${sx(sel.chg).toFixed(1)}" cy="${sy(sel.yv).toFixed(1)}" r="10" class="mp-sel"/>`;
    MP.labels = pickLabels(vis);
    for (const { d, t, left, sel } of MP.labels)
      s += `<text x="${(sx(d.chg) + (left ? -1 : 1) * (sel ? 14 : 11)).toFixed(1)}" y="${(sy(d.yv) + 4).toFixed(1)}" text-anchor="${left ? "end" : "start"}" class="mp-n${sel ? " mp-ns" : ""}">${esc(t)}</text>`;
    return s + `</g>`;
  }

  // Last 8 games as bars (number = actual, tick = that game's line), then the upcoming week as a dashed box up to this week's line.
  const oppTxt = (ha, opp) => `${ha === "home" ? "vs" : "@"}${esc(opp || "")}`;
  function barsHtml(d) {
    const g = d.games; if (!g.length) return "";
    const top = Math.max(d.line, ...g.map((x) => Math.max(x.act, x.line))) * 1.1, BH = 104;
    const cols = g.map((x) => {
      const col = x.act > x.line ? "var(--over)" : x.act < x.line ? "var(--under)" : "var(--push)";
      const h = Math.max(18, (x.act / top) * BH), ly = (x.line / top) * BH;
      return `<div class="mp-bc"><div class="mp-bt" style="height:${BH + 14}px">
        <div class="mp-bar" style="height:${h.toFixed(1)}px;background:${col}"><span>${num(x.act, 0)}</span></div>
        <div class="mp-tick" style="bottom:${ly.toFixed(1)}px"></div>
        <div class="mp-bl" style="bottom:${(ly + 3).toFixed(1)}px">${num(x.line)}</div></div><div class="mp-bw">W${x.wk}</div><div class="mp-bo">${oppTxt(x.ha, x.opp)}</div></div>`;
    });
    const ny = (d.line / top) * BH;
    cols.push(`<div class="mp-bc mp-up" title="Upcoming game: line ${esc(num(d.line))}"><div class="mp-bt" style="height:${BH + 14}px">
      <div class="mp-bar mp-next" style="height:${Math.max(4, ny).toFixed(1)}px"></div>
      <div class="mp-tick" style="bottom:${ny.toFixed(1)}px"></div>
      <div class="mp-bl" style="bottom:${(ny + 3).toFixed(1)}px">${num(d.line)}</div></div><div class="mp-bw"><b>W${S.wk}</b></div><div class="mp-bo"><b>${oppTxt(d.ha, d.opp)}</b></div></div>`);
    return `<div class="mp-bars">` + cols.join("") + `</div>`;
  }
  function koTxt(ko) {
    if (!ko) return "";
    try { return new Date(ko).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }); } catch (e) { return ""; }
  }
  function cardHtml(d) {
    const st = (l, v, c = "") => `<div><div class="mp-sl">${l}</div><div class="mp-sv ${c}">${v}</div></div>`;
    const rk = d.m.drk != null ? ordinal(d.m.drk) : "—";
    let use = "";
    if (d.tgtLast != null) use = `<div class="mp-tg">Targets <b>${num(d.tgtLast, 0)}</b> last${tshareTxt(d.tsLast)} · <b>${num(d.tgtL3)}</b> last 3${tshareTxt(d.ts3)} · <b>${num(d.tgtA)}</b> avg${tshareTxt(d.tsA)}</div>`;
    else if (d.carLast != null) use = `<div class="mp-tg">Carries <b>${num(d.carLast, 0)}</b> last · <b>${num(d.carL3)}</b> last 3 · <b>${num(d.carA)}</b> avg</div>`;
    if (tab().y === "avg") use = `<div class="mp-tg">Last 3 avg <b>${num(d.yv)}</b> vs line <b>${num(d.line)}</b></div>` + (d.carLast != null ? use : "");
    const ko = koTxt(d.ko);
    return `<div class="mp-card"><a class="mp-who" href="#/player/${esc(d.pid)}" data-mpp="${esc(d.pid)}">${headshot(d.pid, 44)}<span><b>${esc(d.name)}</b><span class="muted">${esc(d.team)} · ${d.slot} · Week ${S.wk} ${d.ha === "home" ? "vs" : "@"} ${esc(d.opp)}${ko ? ` · ${esc(ko)}` : ""}</span></span></a>
      <div class="mp-stats">${st("LINE", num(d.line))}${st("LAST WK", num(d.last))}${st("CHANGE", sg(d.chg))}${st("OPP D", rk, rankCls(d.m))}</div>${use}${barsHtml(d)}</div>`;
  }

  const RESET = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>`;

  function view() {
    const key = `${S.wk}|${S.game}|${MP.mk}`;
    MP.dots = build();
    if (MP.key !== key) { MP.key = key; MP.sel = ""; MP.v = null; }
    if (MP.sel && !MP.dots.some((d) => d.pid === MP.sel)) MP.sel = "";
    const head = `${boardSwitch("map")}${gameBar(S.wk)}${weekSlider(S.wk)}<div class="tv-tabs" role="group" aria-label="Market">${TABS.map((t) => `<button type="button" class="tv-tab${t.id === MP.mk ? " on" : ""}" data-mpmk="${t.id}" aria-pressed="${t.id === MP.mk}">${esc(t.label)}</button>`).join("")}</div>`;
    if (!MP.dots.length) return `<div class="tv mp" id="mp">${head}<p class="muted pad">No ${esc(tab().label)} lines with enough history are posted for this selection yet.</p></div>`;
    MP.def = defaults(MP.dots); if (!MP.v) MP.v = { ...MP.def };
    const sel = MP.dots.find((d) => d.pid === MP.sel);
    const sw = [1, 6, 11, 16, 21, 26, 32].map((r) => `<span style="background:${dcol({ drk: r, dof: 32, dn: 13 })}"></span>`).join("");
    return `<div class="tv mp" id="mp">${head}
      <div class="mp-plot${zoomed() ? " mp-zoomed" : ""}"><svg id="mp-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of ${esc(tab().label)} lines: line change against ${esc(tab().yl.toLowerCase())}, colored by opponent defense">${plotSvg()}</svg>
      <div class="mp-zoom"><button type="button" id="mp-zin" class="mp-zb" aria-label="Zoom in" title="Zoom in">+</button><button type="button" id="mp-zout" class="mp-zb" aria-label="Zoom out" title="Zoom out">${MINUS}</button>
      <button type="button" id="mp-reset" class="mp-zb" aria-label="Reset zoom" title="Reset zoom" ${zoomed() ? "" : "hidden"}>${RESET}</button></div></div>
      <div class="mp-key muted">Opp D <span class="mp-sw">${sw}</span></div>
      <div id="mp-card">${sel ? cardHtml(sel) : ""}</div></div>`;
  }

  // ---- interaction (zoom, pan, tap) ----
  function redraw() {
    const svg = document.getElementById("mp-svg"); if (!svg) return;
    svg.innerHTML = plotSvg();
    const rb = document.getElementById("mp-reset"); if (rb) rb.hidden = !zoomed();
    if (svg.parentElement) svg.parentElement.classList.toggle("mp-zoomed", !!zoomed());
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
      const dd = Math.hypot(sx(d.chg) - p.px, sy(d.yv) - p.py);
      if (dd < bd) { bd = dd; best = d; }
    }
    if (!best) return;
    MP.sel = best.pid; redraw();
    const c = document.getElementById("mp-card"); if (c) c.innerHTML = cardHtml(best);
  }

  function bind() {
    const root = document.getElementById("mp");
    // The player card opens on the market this Map is showing.
    if (root) root.addEventListener("click", (e) => { const a = e.target.closest && e.target.closest("[data-mpp]"); if (a) S.market[a.dataset.mpp] = MP.mk; });
    if (root) root.querySelectorAll("[data-mpmk]").forEach((b) => b.addEventListener("click", () => {
      if (MP.mk === b.dataset.mpmk) return;
      MP.mk = b.dataset.mpmk; render();
    }));
    // The page is redrawn when a tab is picked, so slide the market strip back to the tab that is on.
    const strip = root && root.querySelector(".tv-tabs"), on = strip && strip.querySelector(".tv-tab.on");
    if (on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
    const svg = document.getElementById("mp-svg"); if (!svg) return;
    // Safari's own pinch-to-zoom gesture is cancelled here, so pinching or double-tapping the chart zooms only the chart.
    // At the full view the browser scrolls the page natively on a vertical drag (touch-action: pan-y in map.css); once the
    // chart is zoomed it owns every touch (class mp-zoomed, touch-action: none) so one finger pans the chart. The page is never
    // scrolled from script here: doing that from pointermove made iPhone scroll jump back and forth (2026-12-19).
    const plot = svg.parentElement;
    for (const t of ["gesturestart", "gesturechange", "gestureend"]) plot.addEventListener(t, (e) => e.preventDefault(), { passive: false });
    plot.addEventListener("dblclick", (e) => e.preventDefault());
    const center = () => { const r = svg.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
    const zin = document.getElementById("mp-zin"), zout = document.getElementById("mp-zout");
    if (zin) zin.addEventListener("click", () => zoomAt(svg, ...center(), 1.6));
    if (zout) zout.addEventListener("click", () => zoomAt(svg, ...center(), 1 / 1.6));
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
      if (ptrs.size === 1 && !zoomed()) return;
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
