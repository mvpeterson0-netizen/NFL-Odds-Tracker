"use strict";
// Picks dashboard for phones (Michael, 2026-12-26; NFL side): records on top (Overall, Week, Today), then one tile per game
// with every pick on one line: stat so far against the line, an even-pace mark, and the number so far (units once settled).
// Drawn inside #lv-panel so live.js's 30-second redraw refreshes it. No saving, grading or locking happens here.
(function () {
  const PHONE = window.matchMedia("(max-width: 760px)");
  const LP = 85; // where the line mark sits on every bar, %
  const SHORT = { pass_yds: "pass", rush_yds: "rush", rec_yds: "rec yd", rec: "rec", pass_att: "pass att", pass_cmp: "cmp", rush_att: "car" };
  const open = new Set(); // earlier-day game tiles the user has opened
  let sel = null; // the not-yet-started pick showing its Edit / Remove buttons
  let ruling = null; // admin: the pick whose Rule Hit / Rule Miss buttons are showing (hold the row; hidden otherwise)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  const sign = (v, d) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`;
  const tone = (v) => (v > 0 ? "pk-up" : v < 0 ? "pk-down" : "");
  const shortName = (n) => { const p = String(n || "").split(" "); return p.length < 2 || p[0].length <= 2 ? n : `${p[0][0]}. ${p.slice(1).join(" ")}`; };
  const on = () => PHONE.matches && !!window.STIX_PICKS && !!window.STIX_PICKS.dashData && !!window.STIX_LIVE;
  const what = (x) => (x.mid === "td" ? `anytime TD${x.stake && x.stake !== 1 ? ` · ${x.stake} u` : ""}` : `${x.side}${num(x.line)} ${SHORT[x.mid] || x.mid}`);
  const isDay = (ko) => !!ko && new Date(ko).toDateString() === new Date().toDateString();

  function bar(cur, line, status, f) {
    const td = line == null, fill = td ? (status === "hit" ? 100 : 0) : cur == null ? 0 : Math.max(0, Math.min((cur / line) * LP, 100));
    const pace = f != null && f > 0 && f < 1 ? `<s style="left:${(f * LP).toFixed(1)}%"></s>` : "";
    return `<span class="dx-bar"><i class="dx-f-${status}" style="width:${fill.toFixed(1)}%"></i>${td ? "" : `${pace}<u style="left:${LP}%"></u>`}</span>`;
  }
  const who = (x, sub) => `<span class="dx-who"><a href="#/player/${esc(x.pid)}">${esc(shortName(x.name))}</a><small>${sub}</small></span>`;
  // Admin buttons stay hidden until the row is held. Rows with nothing to rule get no hold.
  const ruleAttr = (id, rule) => (rule ? ` data-dxrule="${esc(id)}"` : "");
  const ruleBox = (id, rule) => (rule ? `<div class="dx-rule"${ruling === String(id) ? "" : " hidden"}>${rule}</div>` : "");
  function showRuling(id) {
    ruling = id;
    document.querySelectorAll("[data-dxrule]").forEach((row) => { const box = row.querySelector(".dx-rule"); if (box) box.hidden = row.dataset.dxrule !== id; });
  }
  function liveRow(r) {
    const x = r.x, td = x.mid === "td", done = r.locked;
    const tg = r.tgt != null ? ` · ${num(r.tgt)}${r.tgtShare != null ? ` (${r.tgtShare}%)` : ""}` : "";
    const sig = x.codes.length ? ` · <b>${x.codes.map(esc).join(", ")}</b>` : "";
    const note = r.room && /did not play|admin/i.test(r.room) ? ` · ${esc(r.room.startsWith("Did not") ? "DNP" : "ruled")}` : "";
    // One number column: the stat while the pick is open, its units once settled (the stat then moves into the label).
    const stat = r.cur == null ? "–" : num(r.cur);
    const val = !done ? stat : r.units == null ? "–" : `<span class="${tone(r.units)}">${sign(r.units, 2)}</span>`;
    const rule = window.STIX_PICKS.ruleBtns(x, x.gr);
    return `<div class="dx-row ${done ? "dx-done" : ""}"${ruleAttr(x.pickId, rule)}>${who(x, `${what(x)}${done ? ` · ${stat}` : tg}${sig}${note}`)}${bar(r.cur, td ? null : x.line, r.status, done ? null : r.f)}<span class="dx-n">${val}</span>${ruleBox(x.pickId, rule)}</div>`;
  }
  // Not kicked off yet: tap the pick for Edit / Remove (holding the price still edits).
  function openRow(p) {
    const book = { DraftKings: "DK", FanDuel: "FD" }[p.book] || p.book || "";
    const odds = p.odds == null ? "no odds" : `${p.odds > 0 ? "+" : ""}${p.odds}`, hook = `data-pkedit="${esc(p.id)}" data-pkedit-side="nfl"`;
    const price = p.saving ? "saving…" : `<span class="dx-hold" ${hook}>${esc(odds)} ${esc(book)}</span>`;
    const on_ = sel === p.id && !p.saving;
    return `<div class="dx-row dx-open${on_ ? " on" : ""}" data-dxrow="${esc(p.id)}">${who(p, what({ ...p, stake: window.STIX_PICKS.stake(p) }))}<span class="dx-price">${price}</span><button type="button" class="dx-more" aria-label="Edit or remove this pick" aria-expanded="${on_}">›</button>
      <div class="dx-menu"><button type="button" class="dx-edit" ${hook}>Edit ${p.mid === "td" ? "price and units" : "line and price"}</button><button type="button" class="dx-del" data-dxdel="${esc(p.id)}">Remove</button></div></div>`;
  }
  const waitRow = (x) => {
    const rule = window.STIX_PICKS.ruleBtns(x.p, x.g);
    return `<div class="dx-row"${ruleAttr(x.p.id, rule)}>${who(x.p, `${what({ ...x.p, stake: 1 })} · ${esc(x.g.why || "locked")}`)}<span></span><span class="dx-n">–</span>${ruleBox(x.p.id, rule)}</div>`;
  };

  function totals(rows) {
    let w = 0, l = 0, ps = 0, pl = 0, stk = 0, bets = 0;
    for (const r of rows) {
      if (!r.locked) continue;
      if (r.status === "hit") w++; else if (r.status === "dead") l++; else if (r.status === "push") ps++;
      if (r.units != null) { pl += r.units; if (r.status === "hit" || r.status === "dead") { stk += r.x.stake || 1; bets++; } }
    }
    return { w, l, ps, pl, stk, bets };
  }
  const rec = (name, txt, pct, pl, stk, extra) => {
    const roi = stk > 0 ? (pl / stk) * 100 : null;
    return `<div class="dx-tile"><div class="dx-rec"><span>${name}</span><b>${txt}</b><b>${pct}</b><b class="${tone(pl)}">${stk > 0 ? `${sign(pl, 2)}u` : "—"}</b><b class="${tone(roi)}">${roi == null ? "—" : `${sign(roi, 1)}%`}</b></div>${extra || ""}</div>`;
  };
  const recOf = (name, t, extra) => rec(name, `${t.w}–${t.l}${t.ps ? `–${t.ps}` : ""}`, t.w + t.l ? `${Math.round((100 * t.w) / (t.w + t.l))}%` : "—", t.pl, t.stk, extra);

  function html() {
    const P = window.STIX_PICKS, L = window.STIX_LIVE, d = P.dashData();
    let rows = [];
    try { rows = L.dashRows().filter((r) => r.x.pickId); } catch (e) { console.error("dashboard live rows failed", e); }
    const todayOn = P.todayOnly(); // Sunday kickoff-window buttons
    const inToday = (gid) => { const g = D.games[gid]; return !!g && (todayOn ? P.isToday(g.ko) : isDay(g.ko)); };
    const today = rows.filter((r) => inToday(r.x.gid));
    const T = totals(today), arbT = d.arbToday;
    if (arbT) { T.pl += arbT.units; T.stk += arbT.stakeU; }
    let pace = "";
    if (today.some((r) => !r.locked && (r.status === "ok" || r.status === "risk"))) {
      let w = 0, l = 0, est = 0;
      for (const r of today) { if (r.status === "hit" || r.status === "ok") w++; else if (r.status === "dead" || r.status === "risk") l++; est += r.units || 0; }
      if (arbT) est += arbT.units;
      pace = `<div class="dx-sub">On pace <b>${w}–${l}</b> · est. <b class="${tone(est)}">${sign(est, 2)}u</b></div>`;
    }
    const age = L.feedNote();
    let h = `<div class="dx" id="lv-panel">`;
    h += `${age ? `<p class="dx-warn">${age}</p>` : ""}<div class="dx-cols"><span></span><em>RECORD</em><em>HIT</em><em>UNITS</em><em>ROI</em></div>`;
    h += rec("Overall", d.overall.txt, d.overall.pct, d.overall.pl, d.overall.stk) + recOf("Week", totals(rows)) + recOf("Today", T, pace);
    h += `<div class="dx-act"><span>${d.sub}</span><button type="button" class="dx-note" data-nt-add="">+ Note</button>${d.nShare ? `<button type="button" class="dx-share" data-dxshare>Share (${d.nShare})</button>` : ""}</div>${d.filter}`;

    // one entry per game
    const games = new Map();
    const at = (gid) => games.get(gid) || games.set(gid, { gid, live: [], open: [], wait: [] }).get(gid);
    const show = (gid) => !todayOn || inToday(gid);
    for (const r of rows) if (show(r.x.gid)) at(r.x.gid).live.push(r);
    for (const x of d.open) if (show(x.p.gid)) at(x.p.gid).open.push(x.p);
    for (const x of d.locked) if (show(x.p.gid)) at(x.p.gid).wait.push(x);
    const list = [...games.values()].map((g) => {
      const playing = g.live.some((r) => !r.locked) && g.live.some((r) => r.ev && r.ev.state === "in");
      const done = !g.open.length && !g.wait.length && g.live.length && g.live.every((r) => r.locked);
      const final = (D.games[g.gid] || {}).final || g.live.some((r) => r.ev && r.ev.state === "post") || (done && g.live.every((r) => r.gr && r.gr.st !== "locked" && r.gr.st !== "open"));
      const inPlay = !final && g.live.some((r) => r.ev && r.ev.state === "in");
      return { ...g, ko: (D.games[g.gid] || {}).ko || "9999", playing: playing || inPlay, final };
    });
    const busy = list.some((g) => g.playing || inToday(g.gid)); // earlier days fold away only when there is something newer to show
    const rank = (g) => (g.playing ? 0 : !g.final ? 1 : inToday(g.gid) ? 2 : 3);
    list.sort((a, b) => rank(a) - rank(b) || (rank(a) >= 2 ? b.ko.localeCompare(a.ko) : a.ko.localeCompare(b.ko)) || a.gid.localeCompare(b.gid));
    for (const g of list) {
      const m = D.games[g.gid], name = m ? `${m.away} @ ${m.home}` : g.gid;
      const ev = (g.live.find((r) => r.ev) || {}).ev, clock = (g.live.find((r) => r.ev) || {}).clock;
      const byRoom = (a, b) => a.locked - b.locked || a.x.name.localeCompare(b.x.name);
      const body = g.live.sort(byRoom).map(liveRow).join("") + g.wait.map(waitRow).join("") + g.open.map(openRow).join("");
      let title = `<b>${esc(name)}</b>`, info = "", right = "";
      if (g.playing && ev) {
        const f = (g.live.find((r) => r.f != null) || {}).f;
        if (ev.as != null && ev.hs != null && m) title = `<b><span class="dx-dot"></span>${esc(m.away)} ${ev.as}  ${esc(m.home)} ${ev.hs}</b>`;
        info = `${esc(clock)}${f != null ? ` · ${Math.round(f * 100)}% played` : ""}`;
        right = `<em class="dx-kp">▏pace</em> <em>▏line</em>`;
      } else if (g.final) {
        const t = totals(g.live);
        info = "Final";
        right = `${t.w}–${t.l}${t.ps ? `–${t.ps}` : ""}${t.bets ? ` · ${sign(t.pl, 2)}u` : ""}`;
      } else info = m && m.ko ? esc(fmtTime(m.ko)) : "";
      const head = `${title}<i>${info}</i><span>${right}</span>`;
      if (g.final && busy && !inToday(g.gid)) h += `<details class="dx-old" data-dxg="${esc(g.gid)}" ${open.has(g.gid) ? "open" : ""}><summary class="dx-gh">${head}<span class="dx-chev">›</span></summary><div class="dx-tile">${body}</div></details>`;
      else h += `<div class="dx-gh">${head}</div><div class="dx-tile">${body}</div>`;
    }
    if (!list.length) h += `<p class="muted small dx-none">${todayOn ? "No picks for these games." : "No picks this week yet. Tap Over or Under on a player page."}</p>`;
    return h + `</div>`;
  }

  document.addEventListener("click", (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    const del = t.closest("[data-dxdel]");
    if (del) { window.STIX_PICKS.removePick(del.dataset.dxdel); return; }
    if (t.closest("[data-dxshare]")) { window.STIX_PICKS.sharePicks(); return; }
    const ed = t.closest(".dx-edit");
    if (ed) { ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return; } // pickedit.js opens on Enter
    const row = t.closest("[data-dxrow]");
    if (!row || t.closest("a, .dx-menu")) return;
    sel = sel === row.dataset.dxrow ? null : row.dataset.dxrow;
    document.querySelectorAll("[data-dxrow]").forEach((el) => { const is = el.dataset.dxrow === sel; el.classList.toggle("on", is); el.querySelector(".dx-more").setAttribute("aria-expanded", is); });
  });
  // Hold a row for half a second to show its ruling buttons; tap anywhere else to hide them.
  let timer = 0, at = null, held = false;
  const stop = () => { clearTimeout(timer); timer = 0; };
  document.addEventListener("pointerdown", (e) => {
    held = false; stop();
    const t = e.target && e.target.closest ? e.target : null;
    const row = t && t.closest("[data-dxrule]");
    if (!row || t.closest(".dx-rule") || e.button > 0) return;
    const id = row.dataset.dxrule; at = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = 0; held = true;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) { /* optional */ }
      showRuling(id);
    }, 500);
  });
  document.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) stop(); });
  ["pointerup", "pointercancel", "dragstart", "scroll"].forEach((n) => document.addEventListener(n, stop, true));
  document.addEventListener("contextmenu", (e) => { if (e.target.closest && e.target.closest("[data-dxrule]")) e.preventDefault(); });
  // The release after a hold must not open the player page; a tap elsewhere puts the buttons away.
  document.addEventListener("click", (e) => {
    const t = e.target && e.target.closest ? e.target : null; if (!t) return;
    if (held) { held = false; if (t.closest("[data-dxrule]")) { e.preventDefault(); e.stopPropagation(); return; } }
    if (ruling != null && !t.closest(".dx-rule")) showRuling(null);
  }, true);
  document.addEventListener("toggle", (e) => {
    const g = e.target && e.target.dataset && e.target.dataset.dxg;
    if (g) { if (e.target.open) open.add(g); else open.delete(g); }
  }, true);
  window.STIX_DASH = { on, html };
})();
