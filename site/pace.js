"use strict";
// Stix "replay last game" (NFL side): a player's most recent finished game drawn as a play-by-play animation, in the browser.
// Data: data/pace.json (pipeline/pace.py): per player, his latest finished game and, per market type (rec / rush / pass), the running
// yards at each catch, carry or completion. The count (catches, carries, completions) is the position in the list. The pre-game
// line and the final number come from the app's own rows, so they match the rest of the app.
// Entry points (player page, phone and desktop): the marker on the latest game's point in the by-week chart, the latest game's table
// row, and a "Replay last game" button. Nothing here changes any stored data; if pace.json is missing the entry points never appear.
(function () {
  const KEYS = {
    rec: { ym: "rec_yds", cm: "rec", yl: "rec yds", cl: "rec", cw: "Catches", title: "Receiving yards" },
    rush: { ym: "rush_yds", cm: "rush_att", yl: "rush yds", cl: "car", cw: "Carries", title: "Rushing yards" },
    pass: { ym: "pass_yds", cm: "pass_cmp", yl: "pass yds", cl: "cmp", cw: "Completions", title: "Passing yards" },
  };
  const KEY_OF = { rec: "rec", rec_yds: "rec", rush_att: "rush", rush_yds: "rush", pass_yds: "pass", pass_att: "pass", pass_cmp: "pass" };
  const DUR = 6100; // ms for the whole game (7000 ms made 15% faster, 2026-12-06)
  let PACE = null, LOADING = null, FAILED = false;

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v) => (v == null ? "" : Number.isInteger(v) ? String(v) : (Math.round(v * 10) / 10).toString());

  function load() {
    if (PACE || FAILED) return Promise.resolve(PACE);
    if (!LOADING) {
      LOADING = fetch("data/pace.json", { cache: "default" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((j) => { PACE = (j && j.players) || {}; sync(); return PACE; })
        .catch(() => { FAILED = true; sync(); return null; });
    }
    return LOADING;
  }
  // Start loading once the page is idle (about 16 KB gzipped); nothing waits on it.
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  idle(() => load());

  function series(pid, mid, gid) {
    const e = PACE && PACE[pid], k = KEY_OF[mid];
    return e && k && e.g === gid && e[k] && e[k].length ? e[k] : null;
  }
  // The latest finished game of this player that has an animation for this market's type: returns its game id, or "".
  // Until pace.json has loaded the entry points are drawn optimistically and sync() removes the ones without data.
  function gid(pid, rows, mid) {
    if (!KEY_OF[mid]) return "";
    const last = [...(rows || [])].reverse().find((r) => r.final && r.played !== false);
    if (!last) return "";
    if (FAILED) return "";
    if (!PACE) { load(); return last.gid; }
    return series(pid, mid, last.gid) ? last.gid : "";
  }
  function attrs(pid, mid, g) { return `data-pace-pid="${esc(pid)}" data-pace-mid="${esc(mid)}" data-pace-gid="${esc(g)}"`; }
  function btn(pid, mid, g) {
    return `<button type="button" class="pace-btn" ${attrs(pid, mid, g)} title="Replay his last game play by play">▶ Replay last game</button>`;
  }
  function rowTag(pid, mid, g) { return `${attrs(pid, mid, g)} title="Tap to replay this game"`; }
  function rowBtn(pid, mid, g) { return `<button type="button" class="pace-play" ${attrs(pid, mid, g)} title="Replay this game" aria-label="Replay this game">▶</button>`; }
  function chartMark(x, y, pid, mid, g) { // just a dashed ring around the latest game's dot (the Replay button and the table row say what it does)
    return `<g class="pace-mk" ${attrs(pid, mid, g)} role="button" aria-label="Replay this game"><circle cx="${x}" cy="${y}" r="20" fill="transparent"/>` +
      `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="3 2"/><title>Replay this game</title></g>`;
  }
  // Remove entry points for players with no animation (after pace.json loads).
  function sync() {
    document.querySelectorAll("[data-pace-gid]").forEach((el) => {
      if (el.closest(".pace-sheet")) return;
      if (!PACE || !series(el.dataset.pacePid, el.dataset.paceMid, el.dataset.paceGid)) {
        if (el.classList.contains("pace-row")) { el.classList.remove("pace-row"); el.removeAttribute("data-pace-gid"); el.removeAttribute("title"); } else el.remove();
      }
    });
  }

  // ---------- the sheet ----------
  let SH = null, RAF = 0, GURL = null;
  function close() {
    if (RAF) cancelAnimationFrame(RAF);
    RAF = 0;
    if (GURL) { URL.revokeObjectURL(GURL); GURL = null; }
    if (SH) { SH.remove(); SH = null; }
    document.removeEventListener("keydown", onKey);
    document.body.classList.remove("pace-open");
  }
  function onKey(e) { if (e.key === "Escape") close(); }
  const niceTick = (top) => { const s = [10, 20, 25, 50, 100, 200]; return s.find((v) => top / v <= 5) || 200; };

  function open(pid, mid, g) {
    load().then(() => {
      const ser = series(pid, mid, g);
      if (!ser) return;
      show(pid, mid, g, ser);
    });
  }
  function show(pid, mid, g, ser) {
    close();
    const k = KEY_OF[mid], K = KEYS[k];
    const p = (typeof playerById !== "undefined" && playerById[pid]) || { name: "Player", team: "" };
    const row = ((typeof D !== "undefined" && D.rows[pid]) || []).find((r) => r.gid === g) || {};
    const ym = row.m && row.m[K.ym], cm = row.m && row.m[K.cm];
    const yline = ym && ym.lstat === "ok" ? ym.line : null, cline = cm && cm.lstat === "ok" ? cm.line : null;
    const G = (typeof D !== "undefined" && D.games && D.games[g]) || null;
    const total = ser[ser.length - 1][1];
    const appTotal = ym && ym.act != null ? ym.act : total;
    const ot = ser.some((e) => e[0] > 3600);
    const maxT = ot ? 4200 : 3600;
    const W = 400, H = 250, L = 34, R = 14, T = 16, B = 26;
    const top = Math.max(total, appTotal, yline || 0, 10) * 1.1;
    const tick = niceTick(top), maxY = Math.ceil(top / tick) * tick;
    const xs = (t) => L + (W - L - R) * Math.min(t, maxT) / maxT;
    const ys = (v) => T + (H - T - B) * (1 - Math.max(v, 0) / maxY);
    let grid = "";
    for (let v = 0; v <= maxY; v += tick) grid += `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${ys(v) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${v}</text>`;
    const qs = ot ? [0, 900, 1800, 2700, 3600] : [0, 900, 1800, 2700];
    qs.forEach((q, i) => {
      const x2 = i === 4 ? xs(4200) : xs(q + 900);
      grid += `<line x1="${xs(q)}" x2="${xs(q)}" y1="${T}" y2="${H - B}" stroke="var(--line)" ${i ? 'stroke-dasharray="2 3"' : ""}/>` +
        `<text x="${(xs(q) + x2) / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${i === 4 ? "OT" : "Q" + (i + 1)}</text>`;
    });
    if (yline != null) grid += `<line x1="${L}" x2="${W - R}" y1="${ys(yline)}" y2="${ys(yline)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 4"/>` +
      `<text x="${L + 4}" y="${ys(yline) - 5}" font-size="11" font-weight="700" fill="var(--ink)">line ${fmt(yline)}</text>`;
    const opp = row.opp ? `${row.ha === "home" ? "vs" : "@"} ${esc(row.opp)}` : "";
    let score = "";
    if (G && row.team != null) {
      const ts = row.ha === "home" ? G.hs : G.as, os = row.ha === "home" ? G.as : G.hs;
      if (ts != null && os != null) score = ` · ${esc(row.team)} ${ts}, ${esc(row.opp)} ${os}`;
    }
    SH = document.createElement("div");
    SH.className = "pace-sheet";
    SH.setAttribute("role", "dialog"); SH.setAttribute("aria-modal", "true"); SH.setAttribute("aria-label", "Play-by-play replay");
    SH.innerHTML = `<div class="pace-card">
      <div class="pace-top"><div><div class="pace-name">${esc(p.name)}</div><div class="pace-sub">Week ${esc(row.wk)} ${opp}${score}</div></div>
        <button type="button" class="pace-x" aria-label="Close">✕</button></div>
      <div class="pace-read"><div><span class="pace-big" id="pc-y">0</span> <span class="pace-unit">${K.yl}</span></div>
        <div><span class="pace-big" id="pc-n">0</span> <span class="pace-unit">${K.cl}</span>${cline != null ? ` <span class="pace-ln">line ${fmt(cline)}</span>` : ""}</div></div>
      <svg viewBox="0 0 ${W} ${H}" class="pace-svg" role="img" aria-label="${esc(K.cw)} and yards through the game">${grid}<path id="pc-path" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/><g id="pc-dots"></g></svg>
      <div class="pace-foot"><span class="muted small">Play-by-play: nflverse${yline != null ? " · Line: pre-game" : ""}</span>
        <span class="pace-acts"><button type="button" class="pace-again">↻ Replay</button><button type="button" class="pace-gif" title="Make a GIF to share">GIF</button></span></div>
      <div class="pace-gifbox"><img class="pace-img" alt="GIF of ${esc(p.name)}'s last game">
        <div class="pace-gifbtns"><button type="button" class="pace-share pace-main">Share…</button><a class="pace-save">Save GIF</a><button type="button" class="pace-back">Back</button></div>
        <p class="small muted pace-msg"></p></div></div>`;
    document.body.appendChild(SH);
    document.body.classList.add("pace-open");
    document.addEventListener("keydown", onKey);
    SH.addEventListener("click", (e) => { if (e.target === SH || e.target.closest(".pace-x")) close(); });
    const path = SH.querySelector("#pc-path"), dots = SH.querySelector("#pc-dots"), yEl = SH.querySelector("#pc-y"), nEl = SH.querySelector("#pc-n");
    const every = ser.length > 14 ? 5 : 1;
    function draw(t, done) {
      let d = `M${xs(0)},${ys(0)}`, y = 0, n = 0, dh = "";
      ser.forEach((e, i) => {
        if (e[0] > t) return;
        d += ` L${xs(e[0])},${ys(y)} L${xs(e[0])},${ys(e[1])}`; y = e[1]; n = i + 1;
        const crowded = i + 1 < ser.length && ser[i + 1][0] <= t && xs(ser[i + 1][0]) - xs(e[0]) < 14; // next dot is right on top of this one: its number wins
        const lab = !crowded && (every === 1 || n % every === 0 || i === ser.length - 1);
        dh += `<circle cx="${xs(e[0])}" cy="${ys(e[1])}" r="3.6" fill="var(--accent)"/>` +
          (lab ? `<text x="${xs(e[0])}" y="${ys(e[1]) - 7}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--ink)">${n}</text>` : "");
      });
      d += ` L${xs(Math.min(t, maxT))},${ys(y)}`;
      path.setAttribute("d", d); dots.innerHTML = dh;
      const shownY = done ? appTotal : y;
      yEl.textContent = fmt(shownY); nEl.textContent = String(n);
      yEl.style.color = yline != null && shownY > yline ? "var(--over)" : "";
      nEl.style.color = cline != null && n > cline ? "var(--over)" : "";
    }
    function play() {
      if (RAF) cancelAnimationFrame(RAF);
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) { draw(maxT, true); return; }
      const t0 = performance.now();
      const step = (now) => {
        const f = Math.min(1, (now - t0) / DUR);
        draw(f * maxT, f >= 1);
        RAF = f < 1 ? requestAnimationFrame(step) : 0;
      };
      draw(0, false); RAF = requestAnimationFrame(step);
    }
    SH.querySelector(".pace-again").addEventListener("click", play);
    // GIF: drawn frame by frame on a canvas in this browser (site/pacegif.js), then shared or saved. Two taps (make, then share) because
    // phones only allow the share sheet right after a tap.
    const oppT = row.opp ? `${row.ha === "home" ? "vs" : "@"} ${row.opp}` : "";
    let scoreT = "";
    if (G && row.team != null) { const ts = row.ha === "home" ? G.hs : G.as, os = row.ha === "home" ? G.as : G.hs; if (ts != null && os != null) scoreT = ` · ${row.team} ${ts}, ${row.opp} ${os}`; }
    const card = SH.querySelector(".pace-card"), gb = SH.querySelector(".pace-gif"), msg = SH.querySelector(".pace-msg");
    const spec = { name: p.name, sub: `Week ${row.wk} ${oppT}${scoreT}`, K, ser, yline, cline, appTotal, total, maxT, ot, book: ym && ym.book };
    const base = `stix-${String(p.name).replace(/\W+/g, "-").toLowerCase()}-wk${row.wk}-${k}`;
    gb.addEventListener("click", async () => {
      if (!window.STIX_PACEGIF) { gb.textContent = "GIF unavailable"; return; }
      if (RAF) cancelAnimationFrame(RAF);
      gb.disabled = true;
      try {
        const blob = await window.STIX_PACEGIF.make(spec, (f) => { gb.textContent = `Making GIF ${Math.round(f * 100)}%`; });
        if (!SH) return;
        if (GURL) URL.revokeObjectURL(GURL);
        GURL = URL.createObjectURL(blob);
        const file = new File([blob], base + ".gif", { type: "image/gif" });
        const link = `${location.origin}${location.pathname}#/player/${pid}`;
        SH.querySelector(".pace-img").src = GURL;
        const sv = SH.querySelector(".pace-save"); sv.href = GURL; sv.download = base + ".gif";
        msg.textContent = `GIF · ${(blob.size / 1048576).toFixed(1)} MB`;
        SH.querySelector(".pace-share").onclick = async () => {
          try {
            if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], text: link });
            else msg.textContent = "This browser can't share files. Use Save GIF.";
          } catch (e) { if (e && e.name !== "AbortError") msg.textContent = "Share didn't go through. Use Save GIF instead."; }
        };
        card.classList.add("gifmode");
      } catch (e) { console.error("gif failed", e); msg.textContent = "Couldn't make the GIF on this device."; card.classList.add("gifmode"); }
      gb.disabled = false; gb.textContent = "GIF";
    });
    SH.querySelector(".pace-back").addEventListener("click", () => { card.classList.remove("gifmode"); play(); });
    play();
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest("[data-pace-gid]");
    if (!el || el.closest(".pace-sheet")) return;
    if (el.classList.contains("pace-row") && e.target.closest("a, button, input, select, [data-note]")) return; // links and buttons inside a row keep their job
    e.preventDefault();
    open(el.dataset.pacePid, el.dataset.paceMid, el.dataset.paceGid);
  });

  window.STIX_PACE = { load, gid, btn, rowTag, rowBtn, chartMark, open, close, sync };
})();
