"use strict";
// Welcome page (#/welcome; replaces the tap-through tour of 2026-10-27; Michael, 2026-12-24). One real player explains the app in a
// short story that plays by itself on one screen (Michael, 2026-12-24: auto play, not scrolling): his past lines and results fill in left to right, his last game plays catch by catch while that week's bar is outlined,
// the outline moves to this week's line, then his game on the real Board with his row bordered comes in on its own.
// Everything is drawn from the data the app already loads, so it stays current: it moves on when the Board changes week (midnight
// Central going into Tuesday), not when his game ends. The play-by-play comes from data/pace.json (pace.js); if his last game isn't in
// it, the bar fills without the replay. Missing lines say so; nothing is filled in.
// Shown automatically only on a browser's first-ever visit: no Stix setting saved in this browser yet, nobody signed
// in, and the visit opens on the Board (a shared player link or a sign-in link opens as usual). Returning browsers
// never see it again unless they open #/welcome themselves (link in the footer).
(function () {
  // ---------- first visit: decide before the rest of the app starts (this file loads first) ----------
  let firstVisit = false;
  try {
    const keys = Object.keys(localStorage);
    const known = keys.some((k) => k.startsWith("stix_") || k.startsWith("sb-"));
    const h = location.hash || "";
    const opensBoard = h === "" || h === "#" || h === "#/" || h.startsWith("#/board");
    if (!known && opensBoard && !/access_token|error/.test(h + location.search)) firstVisit = true;
    localStorage.setItem("stix_seen_before", "1");
  } catch (e) { firstVisit = false; } // storage blocked: never force the page, since we couldn't remember it was seen
  if (firstVisit) history.replaceState(null, "", location.pathname + location.search + "#/welcome");

  const PID = "00-0038543", MID = "rec_yds"; // Jaxon Smith-Njigba, receiving yards (Michael's pick)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const n1 = (v) => (Number.isInteger(v) ? String(v) : (Math.round(v * 10) / 10).toString());
  const clamp = (v) => Math.min(1, Math.max(0, v)), rg = (v, a, b) => clamp((v - a) / (b - a));
  const out = (t) => 1 - (1 - t) ** 3, smooth = (t) => t * t * (3 - 2 * t);
  const oppOf = (r) => `${r.ha === "home" ? "vs" : "@"} ${r.opp}`;
  let PACE = null; // data/pace.json players, once loaded
  // The clock survives redraws (a data refresh, a turned phone); leaving the page resets it.
  const START = 600, RUN = 10800, HOLD = 1000, WAIT = 2500; // ms: before it starts, the story, on this week's line, longest wait for the play-by-play
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let clock = 0, waited = 0, scene = "story"; // "story", then "board"

  // ---------- his data ----------
  function story() {
    const B = window.STIX_BOARD, p = playerById[PID];
    if (!B || !p) return null;
    const wk = B.week(), rows = D.rows[PID] || [];
    const line = (r) => (((r.m || {})[MID] || {}).lstat === "ok" ? r.m[MID].line : null);
    const games = rows.filter((r) => r.wk < wk && r.played === true && r.final && line(r) != null && r.m[MID].act != null)
      .sort((a, b) => a.wk - b.wk).slice(-5).map((r) => ({ wk: r.wk, gid: r.gid, opp: oppOf(r), line: line(r), act: r.m[MID].act, book: r.m[MID].book }));
    if (games.length < 2) return null;
    const last = games[games.length - 1], r = rows.find((x) => x.wk === wk), now = r ? B.line((r.m || {})[MID]) : null;
    const e = PACE && PACE[PID], hit = e ? [e, e.prev].find((x) => x && x.g === last.gid && x.rec && x.rec.length) : null;
    return { p, wk, games, last, now, opp: r ? oppOf(r) : "", plays: hit ? hit.rec : null };
  }

  // ---------- page ----------
  function view() {
    const s = story();
    const fine = '<p class="wp-fine">For adults 21+. A research tool, not predictions.<br><a href="about.html">About</a><a href="privacy.html">Privacy</a></p>';
    const cta = '<div class="wp-fix"><a class="wl-cta wp-cta" href="#/board">Open the Board</a></div>';
    const again = s && !still.matches ? '<button type="button" class="linkbtn wp-again">↻ Replay</button>' : "";
    const board = `<section class="wp-board"><div class="wp-bh"><h2>Now read the whole game</h2>${again}</div><div class="gmb">${window.STIX_BOARD ? window.STIX_BOARD.game(PID) : ""}</div>${fine}</section>`;
    Promise.resolve().then(setup); // after the page is in place, before it is painted
    if (!s) return `<div class="wl-pg wp"><h1 class="wp-solo">Every prop line, next to what happened.</h1>${board}${cta}</div>`;
    return `<div class="wl-pg wp ${still.matches ? "wp-still" : "on-" + scene}"><section class="wp-stage"><div class="wp-pin">
      <h1>Learn Stix in one player.</h1>
      <div class="wp-who">${headshot(PID, 52)}<div class="wp-id"><b>${esc(s.p.name)}</b><span>Receiving yards</span></div>
        <div class="wp-num"><b></b><span></span></div></div>
      <div class="wp-cap"><b></b><span></span></div>
      <div class="wp-charts"></div></div></section>${board}${cta}</div>`;
  }

  // ---------- drawing: every shape is made once, then only attributes change while it plays ----------
  let P = null; // the page being shown: { stage, pin, draw }
  const text = (x, y, size, fill, str, more) => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle" ${more || ""}>${esc(str)}</text>`;
  const HALO = 'stroke="var(--bg)" stroke-width="3" paint-order="stroke"';

  // Yards label for each catch: above the dot if it is free, else the nearest free spot.
  function labels(pts, W) {
    const boxes = pts.map((q) => [q.x - 8, q.y - 8, q.x + 8, q.y + 8]), done = [];
    const cross = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    return pts.map((q, i) => {
      const w = q.t.length * 7 + 2, at = [[q.x - w / 2, q.y - 24], [q.x + 21, q.y - 6], [q.x - w - 11, q.y - 7], [q.x - w - 4, q.y - 24], [q.x + 11, q.y + 5], [q.x - w / 2, q.y - 38], [q.x - w - 12, q.y - 36]];
      let best = null;
      at.forEach(([x, y], k) => {
        x = Math.min(W - w, Math.max(0, x));
        const b = [x, y, x + w, y + 13];
        const cost = k * 0.1 + done.filter((d) => cross(b, d)).length * 4 + boxes.filter((d, j) => j !== i && cross(b, d)).length * 3 + (y < 0 ? 5 : 0) +
          (pts[i + 1] && b[2] > pts[i + 1].x - 1 && b[0] < pts[i + 1].x + 1 && b[1] < q.y && b[3] > pts[i + 1].y ? 1 : 0);
        if (!best || cost < best.cost) best = { cost, b };
      });
      done.push(best.b);
      return { x: (best.b[0] + best.b[2]) / 2, y: best.b[1] + 11 };
    });
  }

  function setup() {
    const root = document.querySelector(".wp"), stage = root && root.querySelector(".wp-stage");
    P = null;
    if (!root) return;
    const mine = root.querySelector(`.wp-board [data-gbp="${PID}"]`);
    if (mine) mine.classList.add("wp-me");
    const s = stage && story();
    if (!s || (scene === "board" && !still.matches)) return;
    const pin = stage.querySelector(".wp-pin"), box = stage.querySelector(".wp-charts"), q = (sel) => stage.querySelector(sel);
    // The stage is exactly one screen: it starts at the top of the page, under the top bar (and the stale-data notice when it shows).
    stage.style.marginTop = "0px";
    const natural = stage.getBoundingClientRect().top + window.scrollY, app = document.getElementById("app");
    const head = natural - parseFloat(getComputedStyle(app).paddingTop);
    stage.style.marginTop = `${-Math.round(natural)}px`;
    pin.style.paddingTop = `${Math.round(head) + (pin.clientHeight < 640 ? 8 : 16)}px`;
    pin.classList.toggle("wp-tight", pin.clientHeight < 640);
    // Charts take whatever height this phone has left above the button.
    const W = box.clientWidth, btn = root.querySelector(".wp-fix").getBoundingClientRect(), gap = 10;
    const room = Math.max(btn.top, pin.clientHeight - 90) - (box.getBoundingClientRect().top - pin.getBoundingClientRect().top) - 14 - (btn.bottom > window.innerHeight ? btn.bottom - window.innerHeight : 0);
    const plays = s.plays, H = Math.round(Math.max(110, Math.min(plays ? 246 : 320, (room - (plays ? gap : 0)) * (plays ? 0.54 : 1)))), RH = plays ? Math.round(Math.max(96, Math.min(214, room - gap - H))) : 0;
    const G = s.games, N = G.length, cols = N + 1, st = W / cols, bw = Math.min(46, st * 0.75), base = H - 20;
    const now = s.now ? s.now.v : null, mx = Math.max(...G.map((g) => Math.max(g.act, g.line)), now || 0, 1), Y = (v) => base - ((base - 20) * Math.max(0, v)) / mx;
    const X = (i) => st * i + st / 2, color = (g) => (g.act > g.line ? "var(--over)" : g.act < g.line ? "var(--under)" : "var(--push)");

    let h = `<svg class="wp-bars" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(`${s.p.name}, receiving yards against his line: ` + G.map((g) => `week ${g.wk}, line ${n1(g.line)}, ${n1(g.act)} yards`).join("; ") + (now != null ? `; week ${s.wk}, line ${n1(now)}` : ""))}"><line x1="0" x2="${W}" y1="${base}" y2="${base}" stroke="var(--line)"/>`;
    G.forEach((g, i) => { h += `<g class="b"><rect x="${X(i) - bw / 2}" width="${bw}" y="${base}" height="0" rx="5" fill="${color(g)}"/>${text(X(i), base - 7, 16, color(g), "0", 'font-weight="800"')}</g>`; });
    G.forEach((g, i) => { if (i) h += `<line class="s" x1="${X(i - 1)}" y1="${Y(G[i - 1].line)}" x2="${X(i)}" y2="${Y(g.line)}" stroke="var(--ink)" stroke-width="1.5"/>`; });
    G.forEach((g, i) => { h += `<g class="d"><circle cx="${X(i)}" cy="${Y(g.line)}" r="3.6" fill="var(--ink)"/>${text(X(i), Y(g.line) - 9, 13.5, "var(--ink)", n1(g.line), `font-weight="650" ${HALO}`)}</g>${text(X(i), H - 4, 12, "var(--muted)", "W" + g.wk, 'class="w"')}`; });
    h += `<g class="now">` + (now != null ? `<line x1="${X(N - 1)}" y1="${Y(s.last.line)}" x2="${X(N)}" y2="${Y(now)}" stroke="var(--ink)" stroke-width="1.5" opacity=".55"/><circle cx="${X(N)}" cy="${Y(now)}" r="5.5" fill="var(--accent)"/>${text(X(N), Y(now) - 12, Math.min(18, st * 0.3), "var(--accent)", n1(now), `font-weight="800" ${HALO}`)}`
      : text(X(N), base - 24, 12, "var(--muted)", "No line") + text(X(N), base - 9, 12, "var(--muted)", "yet")) + `${text(X(N), H - 4, 12, "var(--ink)", "W" + s.wk, 'font-weight="700"')}</g>`;
    h += `<rect class="hl" y="2" width="${st - 4}" height="${H - 3}" rx="9" fill="none" stroke-width="2"/></svg>`;

    let pts = [], end = 3600;
    if (plays) {
      end = plays.some((e) => e[0] > 3600) ? 4200 : 3600;
      const T = 22, B = 18, top = Math.max(s.last.line, s.last.act, plays[plays.length - 1][1]) * 1.05, ry = (v) => RH - B - ((RH - T - B) * Math.max(0, v)) / top, xs = (t) => 1 + ((W - 2) * Math.min(t, end)) / end;
      let y = 0, path = `M${xs(0)},${ry(0)}`;
      pts = plays.map((e) => { const o = { at: e[0], x: xs(e[0]), y: ry(e[1]), t: `${e[1] - y} yds` }; path += ` L${o.x},${ry(y)} L${o.x},${o.y}`; y = e[1]; return o; });
      path += ` L${xs(end)},${ry(y)}`;
      const lab = labels(pts, W), many = pts.length > 9;
      h += `<svg class="wp-play" style="margin-top:${gap}px" viewBox="0 0 ${W} ${RH}" width="${W}" height="${RH}" role="img" aria-label="${esc(`Week ${s.last.wk}, catch by catch: ` + pts.map((o) => o.t).join(", "))}"><defs><clipPath id="wp-clip"><rect x="0" y="0" width="0" height="${RH}"/></clipPath></defs><line x1="0" x2="${W}" y1="${ry(0)}" y2="${ry(0)}" stroke="var(--line)"/>`;
      (end > 3600 ? ["Q1", "Q2", "Q3", "Q4", "OT"] : ["Q1", "Q2", "Q3", "Q4"]).forEach((k, i) => {
        const a = i * 900, b = i === 4 ? end : a + 900;
        h += (i ? `<line x1="${xs(a)}" x2="${xs(a)}" y1="${T}" y2="${ry(0)}" stroke="var(--line)"/>` : "") + text((xs(a) + xs(b)) / 2, RH - 4, 11.5, "var(--muted)", k);
      });
      h += `<line x1="0" x2="${W}" y1="${ry(s.last.line)}" y2="${ry(s.last.line)}" stroke="var(--ink)" stroke-width="1.6" stroke-dasharray="6 5" opacity=".8"/><text x="1" y="${ry(s.last.line) - 7}" font-size="13" font-weight="700" fill="var(--ink)">Line ${n1(s.last.line)}</text>` +
        `<path clip-path="url(#wp-clip)" d="${path}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>` +
        pts.map((o, i) => `<g class="c" opacity="0"><circle cx="${o.x}" cy="${o.y}" r="${many ? 7 : 8}" fill="currentColor"/>${text(o.x, o.y + 4, many ? 10 : 11, "var(--bg)", i + 1, 'font-weight="800"')}</g>`).join("") +
        pts.map((o, i) => text(lab[i].x, lab[i].y, many ? 12 : 13, "var(--ink)", o.t, `class="y" opacity="0" font-weight="700" ${HALO}`)).join("") + "</svg>";
    }
    box.innerHTML = h;

    const all = (sel) => [...box.querySelectorAll(sel)];
    const bars = all(".b").map((g) => ({ g, r: g.firstChild, t: g.lastChild, v: g.lastChild.firstChild })), segs = all(".s"), dots = all(".d"), wks = all(".w"), nowG = box.querySelector(".now"), hlR = box.querySelector(".hl");
    const playS = box.querySelector(".wp-play"), clip = box.querySelector("#wp-clip rect"), cs = all(".c"), ys = all(".y"), num = q(".wp-num"), cap = q(".wp-cap");
    const slot = (el) => { const n = document.createTextNode(""); el.replaceChildren(n); return n; }; // setup can run again on the same page (late replay file, Replay, a turned phone)
    const numV = slot(num.firstChild), numL = slot(num.lastChild), capA = slot(cap.firstChild), capB = slot(cap.lastChild);
    const put = (node, v) => { if (node.data !== v) node.data = v; };
    const move = now != null && s.now.book === s.last.book ? Math.round((now - s.last.line) * 10) / 10 : null; // a change is only stated within one sportsbook
    const nowCap = now == null ? ["This week's line isn't posted yet.", ""] : ["This week's line.", move == null ? "See it against his last games." : move ? `${move > 0 ? "Up" : "Down"} ${n1(Math.abs(move))} from last game.` : "Same as last game."];
    // Timeline, as shares of the story. A week takes DUR; the next one starts 54% of the way through it.
    const DUR = 0.13, STEP = 0.07, L0 = 0.005 + (N - 1) * STEP, P0 = L0 + 0.05, P1 = 0.8;
    const draw = (p) => {
      const t = end * rg(p, P0, P1), playing = p > P0, over = t >= end;
      let y = 0;
      if (playing) { if (over) y = s.last.act; else if (plays) { for (const e of plays) if (e[0] <= t) y = e[1]; } else y = Math.round(s.last.act * out(rg(p, P0, P1))); }
      const lit = rg(p, L0 + 0.02, P0), nx = smooth(rg(p, 0.84, 0.91)), dim = 1 - 0.5 * lit * (1 - nx);
      const c = y > s.last.line ? "var(--over)" : over && y < s.last.line ? "var(--under)" : "var(--ink)";
      G.forEach((g, i) => {
        const last = i === N - 1, a = 0.005 + i * STEP, on = i ? rg(p, a, a + DUR * 0.18) : 1, k = i ? out(rg(p, a + DUR * 0.15, a + DUR)) : 1, v = last ? y : g.act * k;
        const bh = Math.max(0, base - Y(v)), b = bars[i], show = last ? playing : k > 0.6; // a past week only ever shows its real total, never a number on the way up
        b.r.setAttribute("y", base - bh); b.r.setAttribute("height", bh); b.r.setAttribute("opacity", last ? 0.34 : 0.28 * dim);
        b.t.setAttribute("opacity", show ? (last ? 1 : dim) : 0); put(b.v, n1(last ? y : g.act));
        if (last) { b.r.setAttribute("fill", c); b.t.setAttribute("fill", c); }
        if (i) segs[i - 1].setAttribute("opacity", on * 0.55 * (last ? 1 : dim));
        dots[i].setAttribute("opacity", on * (last ? 1 : dim)); wks[i].setAttribute("opacity", on);
        if (last) { const f = lit > 0.5 && nx < 0.5; wks[i].setAttribute("fill", f ? "var(--ink)" : "var(--muted)"); wks[i].setAttribute("font-weight", f ? 700 : 400); }
      });
      nowG.setAttribute("opacity", nx);
      const up = nx > 0.5;
      hlR.setAttribute("x", st * (N - 1 + nx) + 2); hlR.setAttribute("opacity", lit); hlR.setAttribute("stroke", up ? "var(--accent)" : "var(--ink)");
      if (playS) {
        playS.style.opacity = rg(p, L0, P0) * (1 - 0.55 * nx); playS.style.color = c;
        clip.setAttribute("width", playing ? 2.5 + ((W - 2) * t) / end : 0);
        pts.forEach((o, i) => { const v = playing && o.at <= t ? 1 : 0; cs[i].setAttribute("opacity", v); ys[i].setAttribute("opacity", v); });
      }
      num.style.opacity = up && now == null ? 0 : lit; num.firstChild.style.color = up ? "var(--accent)" : c;
      put(numV, up ? (now == null ? "" : n1(now)) : n1(y)); put(numL, up ? `Week ${s.wk} ${s.opp}` : `Week ${s.last.wk} ${s.last.opp}`);
      const k = p < L0 + 0.02 ? ["Every past line, next to what he did.", "See how his line shifts week to week."] : !up ? [plays ? "His last game, catch by catch." : "His last game.", ""] : nowCap;
      put(capA, k[0]); put(capB, k[1]);
    };
    P = { stage, pin, draw, w: window.innerWidth, h: pin.clientHeight, ready: !!plays };
    if (still.matches) draw(1); else { show(); play(); }
  }

  let raf = 0, prev = 0;
  // The first week is already there at the start, so the page never opens on an empty chart.
  function show() { P.draw(0.07 + 0.93 * clamp((clock - START) / RUN)); }
  function play() { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(step); } }
  function step(t) {
    raf = 0;
    if (!P || !P.stage.isConnected || scene !== "story") return;
    const dt = Math.min(100, Math.max(0, t - prev)); // a hidden tab pauses the story instead of skipping it
    prev = t;
    if (!P.ready && !PACE && waited < WAIT) waited += dt; // hold for the play-by-play file, but not forever
    else clock += dt;
    show();
    if (clock >= START + RUN + HOLD) return toBoard();
    raf = requestAnimationFrame(step);
  }
  function toBoard() {
    scene = "board"; P = null;
    const root = document.querySelector(".wp");
    if (!root) return;
    root.classList.replace("on-story", "on-board");
    window.scrollTo(0, 0);
  }
  function reset() { clock = 0; waited = 0; scene = "story"; }
  document.addEventListener("click", (e) => {
    if (!e.target.closest || !e.target.closest(".wp-again")) return;
    reset();
    document.querySelector(".wp").classList.replace("on-board", "on-story");
    window.scrollTo(0, 0);
    setup();
  });
  window.addEventListener("resize", () => { if (P && (window.innerWidth !== P.w || Math.abs(P.pin.clientHeight - P.h) > 2)) setup(); });

  // The play-by-play file loads after the first screen; the replay joins when it arrives.
  function loadPlays() {
    if (PACE || !window.STIX_PACE || !window.STIX_PACE.load) return;
    window.STIX_PACE.load().then((x) => { if (x) { PACE = x; if (document.querySelector(".wp-stage")) setup(); } else waited = WAIT; });
  }
  const onPage = () => { if (/^#\/welcome/.test(location.hash)) loadPlays(); };
  window.addEventListener("hashchange", () => { onPage(); if (/^#\/welcome/.test(location.hash)) window.scrollTo(0, 0); else reset(); });
  window.addEventListener("load", onPage);

  window.STIX_WELCOME = { view, firstVisit: () => firstVisit };
})();
