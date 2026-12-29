"use strict";
// Matchup view (NFL side): a ring on the Board photo and a "Matchup" button on the player page open a sheet showing where
// a player gets his work against how this week's defense ranks there, compared with the defense he faced last game.
// Data: site/data/matchup.json (pipeline/matchup.py). Shown only before kickoff. Display only, not a signal.
(function () {
  let M = null;
  const WEAK = 22, STRONG = 11;              // defense rank by yards or EPA allowed, 1 = fewest
  const LEAN = 0.2;                          // ring: green or red when weak and strong shares differ by this much, else yellow
  const MARKET = { z: ["rec_yds", "Rec yds"], l: ["rush_yds", "Rush yds"], q: ["pass_yds", "Pass yds"] };
  const ZONES = ["deep", "medium", "short"].flatMap((d) => ["left", "middle", "right"].map((s) => `${d} ${s}`));
  const LANES = [["LE", "Left", "end", 27], ["LT", "Left", "tackle", 80], ["LG", "Left", "guard", 132], ["M", "Middle", "", 185], ["RG", "Right", "guard", 238], ["RT", "Right", "tackle", 290], ["RE", "Right", "end", 343]];
  const code = (t) => (t === "LAR" ? "LA" : t); // the data files use nflverse team codes
  const pc = (x) => Math.round(x * 100) + "%";
  const last = (n) => { const p = String(n || "").trim().split(/\s+/); while (p.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p[p.length - 1])) p.pop(); return p.length > 1 ? p.slice(1).join(" ") : p[0] || ""; };
  const nth = (r) => (r == null ? "\u2013" : ordinal(r));

  // Everything one player's sheet needs, or null when there is no view for him (no data, no game, or already kicked off).
  function facts(pid) {
    const e = M && M.p[pid], p = playerById[pid];
    if (!e || !p || !window.STIX_BOARD) return null;
    const wk = window.STIX_BOARD.week(), r = (D.rows[pid] || []).find((x) => x.wk === wk);
    const g = r && D.games[r.gid];
    if (!g || g.final || !(Date.parse(g.ko) > Date.now())) return null;
    const type = e.z ? "z" : e.l ? "l" : "q", def = M.def[code(r.opp)];
    if (!def) return null;
    const played = (D.rows[pid] || []).filter((x) => x.wk < wk && x.final && x.played !== false && !x.dnp);
    const before = played[played.length - 1], prev = before && M.def[code(before.opp)] ? before : null;
    const [mid, label] = MARKET[type], line = window.STIX_BOARD.line(r.m && r.m[mid]);
    return { pid, p, e, r, type, def, opp: r.opp, prev, prevDef: prev ? M.def[code(prev.opp)] : null, mid, label, line, name: last(p.name) };
  }
  // Share of the player's work that falls where this defense is weak.
  function weak(f, def) {
    if (f.type === "z") return f.e.z.reduce((a, s, i) => a + (def.z[i] >= WEAK ? s : 0), 0);
    if (f.type === "l") return f.e.l.reduce((a, s, i) => a + (def.l[i] >= WEAK ? Math.max(s, 0) : 0), 0);
    return ["nb", "bz"].reduce((a, k) => a + (def.s[k][0] >= WEAK ? f.e.q[k].share : 0), 0);
  }

  // Ring colour: the share of his work against weak spots minus the share against strong ones.
  function strong(f, def) {
    if (f.type === "z") return f.e.z.reduce((a, s, i) => a + (def.z[i] != null && def.z[i] <= STRONG ? s : 0), 0);
    if (f.type === "l") return f.e.l.reduce((a, s, i) => a + (def.l[i] != null && def.l[i] <= STRONG ? Math.max(s, 0) : 0), 0);
    return ["nb", "bz"].reduce((a, k) => a + (def.s[k][0] != null && def.s[k][0] <= STRONG ? f.e.q[k].share : 0), 0);
  }
  function verdict(f) {
    const net = weak(f, f.def) - strong(f, f.def);
    return net >= LEAN ? ["good", "favorable"] : net <= -LEAN ? ["bad", "tough"] : ["even", "mixed"];
  }

  // ---------- summary sentence ----------
  function change(diff, big, small) {
    if (diff >= big) return "Much softer than";
    if (diff >= small) return "Softer than";
    if (diff <= -big) return "Much tougher than";
    if (diff <= -small) return "Tougher than";
    return "About the same as";
  }
  function shareSummary(f, what, spots) {
    const now = weak(f, f.def);
    if (!f.prev) return `${pc(now)} of ${f.name}\u2019s ${what} are in weak ${spots}.`;
    const was = weak(f, f.prevDef);
    return `${change(now - was, 0.15, 0.05)} last game. ${pc(now)} of ${f.name}\u2019s ${what} are in weak ${spots}, vs ${pc(was)} against ${f.prev.opp}.`;
  }
  // QB: the situation where the two defenses differ most. RB box count: the box the player sees most.
  function sitSummary(f, sits, key) {
    const names = { nb: "without a blitz", bz: "against the blitz", pa: "against play action", lt: "against light boxes", b7: "with 7 in the box", st: "against stacked boxes" };
    const dr = f.def.s[key][0], mine = sits[key].r;
    const you = mine == null ? "" : ` ${f.name} is ${ordinal(mine)}.`;
    if (dr == null) return `${f.opp} has too few plays ${names[key]} to rank.`;
    const was = f.prev ? f.prevDef.s[key][0] : null;
    if (was == null) return `${f.opp} ranks ${ordinal(dr)} ${names[key]}.${you}`;
    return `${change(dr - was, 12, 5)} last game ${names[key]}. ${f.opp} ranks ${ordinal(dr)}, ${f.prev.opp} was ${ordinal(was)}.${you}`;
  }
  function result(f) {
    if (!f.prev) return "";
    const m = f.prev.m && f.prev.m[f.mid];
    if (!m || m.act == null) return "";
    return `vs ${f.prev.opp} last game: ${m.act} yds${m.line != null ? `, line ${m.line}` : ""}`;
  }

  // ---------- drawings ----------
  const FILL = ["#ff5a4f", "#ff5a4f", "#8b929c", "#2fe07a", "#2fe07a"], ALPHA = [0.5, 0.27, 0.16, 0.27, 0.5];
  const tier = (r) => (r >= 27 ? 4 : r >= WEAK ? 3 : r > STRONG ? 2 : r >= 7 ? 1 : 0);
  const tone = (r) => (r >= WEAK ? "#2fe07a" : r <= STRONG ? "#ff5a4f" : "#d5d9df");
  const persp = (H, y0, k) => (u, v) => { const s = 1 / (1 + k * v); return [185 + u * 183 * s, y0 - H * v * (1 + k) * s]; };
  const poly = (pts) => pts.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ");
  const seg = (a, b, c, w, o, dash) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${c}" stroke-width="${w}" opacity="${o}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
  const turf = (pr, top, n) => Array.from({ length: n }, (_, i) => { const a = (top * i) / n, b = (top * (i + 1)) / n; return `<polygon points="${poly([pr(-1, a), pr(1, a), pr(1, b), pr(-1, b)])}" fill="${i % 2 ? "#0e1c16" : "#12241c"}"/>`; }).join("");

  function field(f) {
    const pr = persp(462, 474, 0.45);
    let s = turf(pr, 1, 6);
    const depth = { short: 0, medium: 1, deep: 2 }, side = { left: 0, middle: 1, right: 2 };
    const cells = ZONES.map((z, n) => { const [d, x] = z.split(" "); return { i: depth[d], j: side[x], share: f.e.z[n], rank: f.def.z[n] }; });
    for (const c of cells) {
      const u = -1 + (c.j * 2) / 3, a = c.i / 3, b = (c.i + 1) / 3, t = tier(c.rank);
      s += `<polygon points="${poly([pr(u, a), pr(u + 2 / 3, a), pr(u + 2 / 3, b), pr(u, b)])}" fill="${FILL[t]}" opacity="${ALPHA[t]}"/>`;
    }
    for (let i = 1; i < 30; i++) {
      if (i % 10 === 0) continue;
      const v = i / 30, w = 7 / (1 + 0.45 * v);
      for (const u of [-1, -0.12, 0.12, 1]) { const p = pr(u, v), x = u === 1 ? p[0] - w : p[0]; s += seg([x, p[1]], [x + w, p[1]], "#fff", 1, 0.35); }
    }
    for (const i of [1, 2, 3]) s += seg(pr(-1, i / 3), pr(1, i / 3), "#fff", 2, 0.7);
    for (const u of [-1, 1]) s += seg(pr(u, 0), pr(u, 1), "#fff", 2, 0.6);
    for (const u of [-1 / 3, 1 / 3]) s += seg(pr(u, 0), pr(u, 1), "#fff", 1.3, 0.45, "6 7");
    ["SHORT", "MID", "LONG"].forEach((t, i) => { const p = pr(-1, (i + 0.87) / 3); s += `<text x="${p[0] + 5}" y="${p[1]}" font-size="10" font-weight="800" letter-spacing="1" fill="#fff" opacity=".85">${t}</text>`; });
    [[1 / 3, "+10"], [2 / 3, "+20"]].forEach(([v, t]) => { const p = pr(1, v); s += `<text x="${p[0] + 4}" y="${p[1] + 4}" font-size="11" font-weight="700" fill="#aeb6c0">${t}</text>`; });
    for (const c of cells) {
      const u = -2 / 3 + (c.j * 2) / 3, p = pr(u, (c.i + 0.49) / 3), q = pr(u, (c.i + 0.12) / 3);
      const rad = Math.max(12, Math.min(10 + Math.sqrt(c.share) * 66, c.i === 2 ? 42 : 50));
      s += `<circle cx="${p[0]}" cy="${p[1]}" r="${rad + 3}" fill="#000" opacity=".35"/><circle cx="${p[0]}" cy="${p[1]}" r="${rad}" fill="#f1f1ef"/>` +
        `<text x="${p[0]}" y="${p[1] + 5}" text-anchor="middle" font-size="${rad > 26 ? 17 : 13}" font-weight="800" fill="#141517">${pc(c.share)}</text>` +
        `<text x="${q[0]}" y="${q[1] + 1}" text-anchor="middle" font-size="12" font-weight="800" fill="#fff" stroke="#0b130f" stroke-width="3" paint-order="stroke">${nth(c.rank)}</text>`;
    }
    s += seg(pr(-1, 0), pr(1, 0), "#4f8dff", 4, 1) + `<text x="2" y="489" font-size="10.5" font-weight="800" fill="#7aa7ff">LOS</text>`;
    const key = ["#c4544c", "#8a4a45", "#474a52", "#2c6e4b", "#2f9e62"].map((c) => `<i style="background:${c}"></i>`).join("");
    return `<svg viewBox="0 0 370 492" role="img" aria-label="Share of targets by field area over ${esc(f.opp)} defense rank">${s}</svg><div class="mx-key">${esc(f.opp)} yards allowed: fewest${key}most</div>`;
  }

  function lanes(f) {
    const pr = persp(400, 408, 0.3), cells = LANES.map(([id, a, b, x], n) => ({ id, a, b, x, share: f.e.l[n], rank: f.def.l[n] }));
    let s = `<defs><filter id="mx-glow" x="-60%" y="-20%" width="220%" height="140%"><feGaussianBlur stdDeviation="5"/></filter></defs>` +
      `<text x="185" y="12" text-anchor="middle" font-size="10.5" font-weight="800" letter-spacing="1.4" fill="#aeb6c0">${esc(f.opp)} DEFENSE RANK</text>`;
    for (const c of cells) {
      const col = tone(c.rank);
      s += `<text x="${c.x}" y="34" text-anchor="middle" font-size="17" font-weight="800" fill="${col}">${nth(c.rank)}</text>` +
        `<text x="${c.x}" y="50" text-anchor="middle" font-size="11" font-weight="700" fill="${col}">${c.a}</text><text x="${c.x}" y="63" text-anchor="middle" font-size="11" font-weight="700" fill="${col}">${c.b}</text>`;
    }
    s += `<g transform="translate(0,54)">` + turf(pr, 0.94, 7);
    for (let i = 1; i < 6; i++) s += seg(pr(-1, i * 0.157), pr(1, i * 0.157), "#fff", 1.2, 0.22);
    for (const u of [-1, 1]) s += seg(pr(u, 0), pr(u, 0.94), "#fff", 2, 0.45);
    const los = pr(0, 0.29)[1];
    s += seg([pr(-1, 0.29)[0], los], [pr(1, 0.29)[0], los], "#4f8dff", 3, 0.95);
    for (const c of [...cells].sort((a, b) => b.share - a.share)) {
      const col = c.rank >= WEAK ? "#2fe07a" : c.rank <= STRONG ? "#ff5a4f" : "#8b929c", share = Math.max(c.share, 0);
      const w = Math.min(5 + share * 105, 36), hw = Math.min(52, Math.max(42, w + 16)), x = c.x;
      const d = `M185 370 C185 ${los + 34} ${x} ${los + 44} ${x} ${los - 28} L${x} 66`;
      s += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w + 6}" opacity=".55" filter="url(#mx-glow)"/><path d="${d}" fill="none" stroke="${col}" stroke-width="${w}"/>` +
        `<path d="M${x - hw / 2} 68 L${x} 18 L${x + hw / 2} 68 Z" fill="${col}" stroke="#0b130f" stroke-width="1.5" stroke-linejoin="round"/>` +
        `<text x="${x}" y="60" text-anchor="middle" font-size="12.5" font-weight="800" fill="${c.rank > STRONG && c.rank < WEAK ? "#fff" : "#07140d"}">${pc(c.share)}</text>`;
    }
    for (const x of [106, 158.5, 211.5, 264]) s += `<circle cx="${x}" cy="${los}" r="6" fill="#0b130f" stroke="#fff" stroke-width="2" opacity=".9"/>`;
    s += `<circle cx="185" cy="382" r="20" fill="#f1f1ef"/><text x="185" y="387" text-anchor="middle" font-size="12" font-weight="800" fill="#141517">RB</text></g>`;
    return `<svg viewBox="0 0 370 462" role="img" aria-label="Share of rushing yards by run direction with ${esc(f.opp)} defense rank">${s}</svg><div class="mx-key">Arrow size and % = share of ${esc(f.name)}\u2019s yards. 32nd = gives up most</div>`;
  }

  // Head to head: the player's rank on the left, the defense's on the right.
  const BG = ["#c4544c", "#8a4a45", "#474a52", "#2c6e4b", "#2f9e62"];
  const good = (r, of) => { const v = of > 1 ? 1 - (r - 1) / (of - 1) : 0.5; return v >= 0.8 ? 4 : v >= 0.6 ? 3 : v >= 0.4 ? 2 : v >= 0.2 ? 1 : 0; };
  function versus(f, sits, rows) {
    const first = sits[rows[0][0]];
    let h = `<div class="mx-vh"><div>${esc(f.name)}<span>of ${first.of}</span></div><div></div><div>${esc(f.opp)} D<span>of 32</span></div></div>`;
    for (const [k, title] of rows) {
      const c = sits[k], [dr, fr] = f.def.s[k], was = f.prev ? f.prevDef.s[k][0] : null;
      const often = k === "pa" ? (c.often ? `${esc(f.name)}: ${ordinal(c.often)} most` : "") : fr ? `${esc(f.opp)}: ${ordinal(fr)} most` : "";
      const mine = c.r == null ? `<div class="mx-n mx-none">\u2013<small>few plays</small></div>` :
        `<div class="mx-n" style="background:${BG[good(c.r, c.of)]}">${ordinal(c.r)}${c.of !== first.of ? `<small>of ${c.of}</small>` : ""}</div>`;
      h += `<div class="mx-vs">${mine}<div class="mx-m"><b>${title}</b><span>${often}</span></div>` +
        `<div class="mx-n${dr == null ? " mx-none" : ""}"${dr == null ? "" : ` style="background:${BG[tier(dr)]}"`}>${nth(dr)}${was == null ? "" : `<small>${esc(f.prev.opp)} was ${ordinal(was)}</small>`}</div></div>`;
    }
    if (f.type === "q") h += `<div class="mx-hit"><b>Hit or sacked</b><span>${esc(f.opp)} does it <em>${nth(f.def.s.hit[1])} most</em></span></div>`;
    return h + `<div class="mx-key">Ranks by EPA per play, 1st = best</div>`;
  }

  // ---------- sheet ----------
  const FTN = `<p class="mx-src">Charting: FTN Data via nflverse (CC BY-SA 4.0)</p>`;
  const QB_ROWS = [["nb", "No blitz"], ["bz", "Blitz"], ["pa", "Play action"]], RB_ROWS = [["lt", "Light box"], ["b7", "7 in box"], ["st", "Stacked box"]];
  function body(f, view) {
    let sum, art;
    if (f.type === "z") { sum = shareSummary(f, "targets", "spots"); art = field(f); }
    else if (f.type === "l" && view !== "box") { sum = shareSummary(f, "yards", "holes"); art = lanes(f); }
    else {
      const sits = f.type === "q" ? f.e.q : f.e.box, rows = f.type === "q" ? QB_ROWS : RB_ROWS;
      const gap = (k) => (f.prev && f.def.s[k][0] != null && f.prevDef.s[k][0] != null ? Math.abs(f.def.s[k][0] - f.prevDef.s[k][0]) : -1);
      const key = rows.map(([k]) => k).sort((a, b) => (f.type === "q" && gap(b) !== gap(a) ? gap(b) - gap(a) : sits[b].share - sits[a].share))[0];
      sum = sitSummary(f, sits, key); art = versus(f, sits, rows) + FTN;
    }
    const tabs = f.type === "l" && f.e.box ? `<div class="mx-tabs" role="group">${[["run", "Run lanes"], ["box", "Box count"]].map(([v, t]) => `<button type="button" data-mxv="${v}" class="${v === (view || "run") ? "on" : ""}" aria-pressed="${v === (view || "run")}">${t}</button>`).join("")}</div>` : "";
    const sub = result(f);
    return `<div class="mx-h"><b>${esc(f.name)} vs ${esc(f.opp)}</b><span>${f.line ? `${f.label} ${f.line.v}` : ""}</span><button type="button" class="mx-x" data-mxx aria-label="Close">\u00d7</button></div>` +
      `<div class="mx-sum">${esc(sum)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>${tabs}${art}`;
  }

  let open = null, back = null;
  function show(pid) {
    const f = facts(pid);
    if (!f) return;
    close();
    back = document.activeElement;
    open = document.createElement("div");
    open.className = "mx-wrap";
    open.innerHTML = `<div class="mx-sheet" role="dialog" aria-modal="true" aria-label="${esc(f.p.name)} matchup" tabindex="-1">${body(f)}</div>`;
    open.addEventListener("click", (ev) => {
      if (ev.target === open || ev.target.closest("[data-mxx]")) return close();
      const v = ev.target.closest("[data-mxv]");
      if (v) open.firstChild.innerHTML = body(f, v.dataset.mxv);
    });
    document.body.appendChild(open);
    document.body.classList.add("mx-open");
    open.firstChild.focus({ preventScroll: true });
  }
  function close() {
    if (!open) return;
    open.remove(); open = null;
    document.body.classList.remove("mx-open");
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }

  // ---------- entry points ----------
  // A ring around the photo on the Board, and a button beside the name on the player page. Added after each redraw.
  function decorate() {
    if (!M || !D || document.body.classList.contains("cfb-on")) return;
    document.querySelectorAll("#gmb .gmb-t > .hs").forEach((img) => {
      const row = img.closest("[data-gbp]"), f = row && facts(row.dataset.gbp);
      if (!f) return;
      const ring = document.createElement("span");
      const [tint, word] = verdict(f);
      ring.className = `mx-ring ${tint}`;
      ring.dataset.mx = f.pid;
      ring.setAttribute("role", "button");
      ring.setAttribute("tabindex", "0");
      ring.setAttribute("aria-label", `${f.p.name} matchup: ${word}`);
      img.replaceWith(ring);
      ring.appendChild(img);
    });
    const head = document.querySelector("#app .mp-top, #app .ph"), at = location.hash.match(/^#\/player\/([^/?]+)/);
    if (head && at && !head.querySelector(".mx-btn")) {
      const f = facts(decodeURIComponent(at[1]));
      if (f) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mx-btn"; b.dataset.mx = f.pid; b.textContent = `Matchup vs ${f.opp}`;
        head.insertBefore(b, head.querySelector(".sharebtn"));
      }
    }
  }
  // Capture phase, so tapping the ring does not also follow the row's link to the player page.
  function tap(ev) {
    const t = ev.target.closest && ev.target.closest("[data-mx]");
    if (!t) return;
    ev.preventDefault(); ev.stopPropagation();
    show(t.dataset.mx);
  }
  document.addEventListener("click", tap, true);
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") close();
    else if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches && ev.target.matches(".mx-ring")) tap(ev);
  }, true);
  window.addEventListener("hashchange", close);

  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; decorate(); }); } };
  new MutationObserver(later).observe(document.getElementById("app"), { childList: true, subtree: true });
  window.addEventListener("load", () => fetch("data/matchup.json", { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && j.p && j.def) { M = j; later(); } })
    .catch((err) => console.warn("matchup data not loaded", err)));
})();
