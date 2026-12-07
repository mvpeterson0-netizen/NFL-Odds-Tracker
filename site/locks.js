"use strict";
// 🔒 Mortal Locks (Michael, 2026-12-06; NFL side): a private group-parlay page under More+.
// Michael (admin) enters a parlay: one leg per person (a person may sit one out), the total wagered and the FINAL parlay price.
// Legs are tracked live like the Picks tab (player props reuse live.js; spreads and game totals use the ESPN score it already reads).
// Once every leg is decided: a LOST parlay's cost is split equally among the people whose legs lost (winners pay nothing);
// a parlay that hits pays its profit out equally to everyone who had a leg in it. Individual leg prices are never used.
// Who can open it: admins plus accounts an admin grants (database function can_view_locks, supabase/023_mortal_locks.sql).
// Granted accounts are view only; every change goes through admin-only database functions. This page only displays what the
// database lets the signed-in account read, so hiding the menu item is a convenience, not the protection.
(function () {
  const MEMBERS = ["Michael", "Matt", "Austin", "Mike", "Carter", "Brad"];
  // Venmo usernames (Michael, 2026-12-06: fixed, hard-coded on purpose). Michael is the one who requests, so he is never a recipient.
  const VENMO = { Matt: "MBiggs05", Austin: "Austin-Hilbrands", Mike: "Michael-Orness", Carter: "Carter-Rau-1", Brad: "Brad-Biegger" };
  const ACC = () => window.STIX_ACCOUNT, LIVE = () => window.STIX_LIVE, PK = () => window.STIX_PICKS;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LK = { access: null, admin: false, uid: null, parlays: [], loaded: false, loading: false, err: "", tab: "live", form: null, saving: false,
    confirmDel: null, open: {}, acc: { list: null, users: null, err: "", msg: "", busy: false } };
  let timer = null;

  // ---------- formatting ----------
  const fmtN = (v) => (Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toString());
  const money = (v) => { const r = Math.round(v * 100) / 100; return "$" + (Number.isInteger(r) ? r.toLocaleString("en-US") : r.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })); };
  const clean = (v) => String(v ?? "").replace(/[\u2212\u2013\u2014\uFF0D]/g, "-").replace(/\uFF0B/g, "+"); // phone keyboards can type a real minus sign
  const priceTxt = (p) => (p > 0 ? `+${p}` : String(p));
  const signed = (v) => (v > 0 ? `+${fmtN(v)}` : fmtN(v));
  const profitOf = (p) => Number(p.wagered) * (p.price > 0 ? p.price / 100 : 100 / -p.price);
  const sideWord = (s) => (s === "o" ? "Over" : "Under");
  const mLabel = (id) => { const m = (D.markets || []).find((x) => x.id === id); return m ? m.label : id; };
  const gameName = (gid) => { const g = D.games[gid]; return g ? `${g.away} @ ${g.home}` : gid; };

  // ---------- access ----------
  function menu() { const el = document.getElementById("mm-locks"); if (el) el.hidden = !LK.access; }
  async function check() {
    if (!ACC() || !ACC().signedIn()) { LK.access = false; LK.admin = false; LK.uid = null; LK.parlays = []; LK.loaded = false; menu(); return; }
    const uid = ACC().user().id;
    if (LK.uid === uid && LK.access !== null) { menu(); return; }
    const r = await ACC().db("/rest/v1/rpc/can_view_locks", { method: "POST", body: {}, timeoutMs: 12000, retries: 1 });
    if (!r.ok) { menu(); return; } // couldn't ask (offline): stay hidden, try again next time
    LK.access = r.data === true; LK.uid = uid; LK.admin = false;
    if (LK.access) { const a = await ACC().db("/rest/v1/rpc/is_admin", { method: "POST", body: {} }); LK.admin = a.ok && a.data === true; }
    menu();
    if (onPage()) rerender();
  }
  const onPage = () => (location.hash || "").startsWith("#/locks");
  function rerender() { if (typeof render === "function" && typeof D !== "undefined" && D) { const y = window.scrollY; render(); window.scrollTo(0, y); } }

  // ---------- loading ----------
  async function load(force) {
    if (LK.loading || !LK.access || (LK.loaded && !force)) return;
    LK.loading = true; LK.err = "";
    const r = await ACC().db("/rest/v1/lock_parlays?select=*,lock_legs(*)&order=created_at.desc", { timeoutMs: 12000, retries: 1 });
    LK.loading = false;
    if (r.ok && Array.isArray(r.data)) { LK.parlays = r.data.map((p) => ({ ...p, price: Number(p.price), wagered: Number(p.wagered), legs: (p.lock_legs || []).map((l) => ({ ...l, line: Number(l.line) })) })); LK.loaded = true; }
    else LK.err = `Couldn't load parlays: ${r.error}`;
    if (onPage()) rerender();
  }

  // ---------- leg results ----------
  // Official result once the stats are final in the app's own data (same rule as the Picks tab); otherwise null.
  function officialProp(l) {
    const row = (D.rows[l.player_id] || []).find((x) => x.gid === l.game_id), m = row ? row.m[l.market] : null;
    if (m && m.act != null) return { st: m.act === l.line ? "push" : (l.side === "o") === (m.act > l.line) ? "hit" : "miss", act: m.act };
    if (row && row.final && row.played === false) return { st: "void" };
    return null;
  }
  const RULED = { hit: ["hit", "Hit"], miss: ["dead", "Miss"], push: ["push", "Push"], void: ["void", "Void"] };
  const LOCKED = new Set(["hit", "dead", "push", "void"]);
  function propPlay(l) {
    const row = (D.rows[l.player_id] || []).find((x) => x.gid === l.game_id) || {};
    return { pid: l.player_id, name: l.player_name, pos: l.pos, team: row.team || (playerById[l.player_id] || {}).team, opp: row.opp, ha: row.ha, gid: l.game_id, mid: l.market,
      side: l.side, line: l.line, odds: null, pickId: null, codes: [], gr: officialProp(l) };
  }
  function gameScore(gid) {
    const g = D.games[gid], F = LIVE() ? LIVE()._t.FEED : { ev: {} }, ev = F.ev[gid];
    if (g && g.final && g.hs != null && g.as != null) return { hs: g.hs, as: g.as, state: "post", ev: ev || { state: "post" }, g };
    if (ev && ev.state && ev.hs != null && ev.as != null) return { hs: ev.hs, as: ev.as, state: ev.state, ev, g };
    return null;
  }
  function evalLeg(l) {
    const out = { st: "wait", chip: "Not started", room: "", locked: false, pct: null, pace: null, now: "", p: null };
    if (l.ruling) { const [st, chip] = RULED[l.ruling]; return { ...out, st, chip, room: "Ruled by admin", locked: true, now: "" }; }
    const t = LIVE() && LIVE()._t;
    if (l.kind === "prop") {
      if (!t) return out;
      const r = t.evalPlay(propPlay(l)), g0 = D.games[l.game_id];
      if (r.status === "wait" && g0 && g0.ko && new Date(g0.ko).getTime() > Date.now()) return { ...out, now: `${gameName(l.game_id)} · ${fmtTime(g0.ko)}` };
      return { ...out, st: r.status, chip: r.chip, room: r.room, locked: LOCKED.has(r.status), pct: r.cur == null ? null : r.pct, pace: r.pace,
        now: r.cur == null ? "Waiting for live stats" : `${fmtN(r.cur)} now · ${gameName(l.game_id)} ${r.clock || ""}`.trim() };
    }
    const s = gameScore(l.game_id);
    if (!s) return { ...out, now: gameName(l.game_id) };
    const final = s.state === "post", live = s.state === "in", g = s.g || D.games[l.game_id] || {};
    const fr = t ? t.frac(s.ev) || 0 : 0, clock = t ? t.clockTxt(s.ev) : "";
    const score = `${g.away} ${s.as} – ${g.home} ${s.hs}`;
    if (s.state === "pre") return { ...out, now: gameName(l.game_id) };
    if (l.kind === "spread") {
      const mine = l.team === g.home ? s.hs : s.as, opp = l.team === g.home ? s.as : s.hs, margin = mine + l.line - opp;
      const base = { ...out, now: `${score} · ${final ? "Final" : clock}`, pct: null };
      if (final) return margin > 0 ? { ...base, st: "hit", chip: "Hit", room: `Covered by ${fmtN(margin)}`, locked: true } : margin < 0 ? { ...base, st: "dead", chip: "Miss", room: `Missed by ${fmtN(-margin)}`, locked: true } : { ...base, st: "push", chip: "Push", room: "Exactly on the number", locked: true };
      return margin > 0 ? { ...base, st: "ok", chip: "Covering", room: `Covering by ${fmtN(margin)}` } : { ...base, st: "risk", chip: "Not covering", room: margin === 0 ? "Right on the number" : `${fmtN(-margin)} short` };
    }
    // game total
    const tot = s.hs + s.as, over = l.side === "o", base = { ...out, now: `${score} · ${final ? "Final" : clock}`, pct: Math.max(Math.min((tot / l.line) * 0.8, 1), 0) * 100, pace: live ? fr * 80 : null };
    if (over && tot > l.line) return { ...base, st: "hit", chip: "Hit", room: `Cleared by ${fmtN(tot - l.line)}`, locked: true };
    if (!over && tot > l.line) return { ...base, st: "dead", chip: "Miss", room: `Over by ${fmtN(tot - l.line)}`, locked: true };
    if (final) return tot === l.line ? { ...base, st: "push", chip: "Push", room: "Exactly on the total", locked: true }
      : over ? { ...base, st: "dead", chip: "Miss", room: `Short by ${fmtN(l.line - tot)}`, locked: true } : { ...base, st: "hit", chip: "Hit", room: `Under by ${fmtN(l.line - tot)}`, locked: true };
    const f = Math.max(fr, 0.02), w = Math.min(f / 0.5, 1) * 0.5, exp = tot + (1 - f) * ((1 - w) * l.line + w * (tot / f));
    const ok = over ? exp >= l.line : exp <= l.line;
    return { ...base, st: ok ? "ok" : "risk", chip: ok ? "On track" : "At risk", room: over ? `${fmtN(l.line - tot)} pts to go` : `${fmtN(l.line - tot)} pts of room` };
  }

  // ---------- parlay results ----------
  // done = every leg decided. Lost parlay: cost split equally among the people whose legs MISSED (pushes / voids / hits pay nothing).
  function parlayState(p) {
    const legs = p.legs.slice().sort((a, b) => MEMBERS.indexOf(a.member) - MEMBERS.indexOf(b.member)).map((l) => ({ l, e: evalLeg(l) }));
    const miss = legs.filter((x) => x.e.st === "dead"), hit = legs.filter((x) => x.e.st === "hit");
    const done = legs.every((x) => x.e.locked);
    const status = !done ? (miss.length ? "lost-live" : "live") : miss.length ? "lost" : hit.length ? "hit" : "refund";
    const share = done && miss.length ? Math.round((Number(p.wagered) / miss.length) * 100) / 100 : 0;
    // A hit parlay's profit is split equally among everyone who had a leg in it (including legs that were voided or pushed).
    const winShare = status === "hit" ? Math.round((profitOf(p) / legs.length) * 100) / 100 : 0;
    return { p, legs, miss, hit, done, status, share, winShare, losers: done ? miss.map((x) => x.l.member) : [] };
  }

  // ---------- rendering: live / settled ----------
  function legRow(x) {
    const { l, e } = x, tag = `<span class="lv-tag pick">${esc(l.member)}</span>`;
    let who, what;
    if (l.kind === "prop") {
      const t = (playerById[l.player_id] || {}).team || "";
      who = `<a class="pname" href="#/player/${esc(l.player_id)}">${esc(l.player_name)}</a> <span class="muted small">${esc(l.pos || "")} · ${esc(t)}</span>`;
      what = `${sideWord(l.side)} ${fmtN(l.line)} ${esc(mLabel(l.market).toLowerCase())}`;
    } else if (l.kind === "spread") {
      const g = D.games[l.game_id] || {}, opp = l.team === g.home ? g.away : g.home;
      who = `<b>${esc(l.team)}</b> <span class="muted small">spread${opp ? ` vs ${esc(opp)}` : ""}</span>`; what = `${esc(l.team)} ${signed(l.line)}`;
    } else { who = `<b>Game total</b> <span class="muted small">${esc(gameName(l.game_id))}</span>`; what = `${sideWord(l.side)} ${fmtN(l.line)} points`; }
    const bar = e.pct == null ? "" : `<div class="lv-bar"><div class="lv-fill lv-f-${e.st}" style="width:${e.pct.toFixed(1)}%"></div>${e.pace != null && !e.locked ? `<div class="lv-pace" style="left:${e.pace.toFixed(1)}%" title="Even pace"></div>` : ""}<div class="lv-line" title="Line"></div></div>`;
    return `<div class="lv-row"><div class="lv-top"><div class="lv-who">${tag}${who}</div><span class="lv-chip lv-${e.st}">${esc(e.chip)}</span></div>
      <div class="lv-l2 small muted"><span>${what}</span><span class="lv-room lv-t-${e.st}">${esc(e.room)}</span></div>${bar}
      <div class="lv-l2 small muted"><span>${esc(e.now || gameName(l.game_id))}</span></div></div>`;
  }
  const STATUS = { live: ["Live", "ok"], "lost-live": ["Lost · others still live", "dead"], lost: ["Lost", "dead"], hit: ["Hit", "hit"], refund: ["Refunded", "push"] };
  // One-tap Venmo requests for a lost parlay: one group request to everyone who owes, plus a single link per person as a backup.
  function venmoHtml(s) {
    if (!LK.admin || s.status !== "lost" || !(s.share > 0)) return "";
    const who = s.miss.map((x) => x.l.member).filter((m) => VENMO[m]); if (!who.length) return "";
    const amt = s.share.toFixed(2), note = encodeURIComponent(`${s.p.title || "Parlay"} - Mortal Locks`);
    // Venmo's group request treats the amount as a TOTAL, split evenly among the recipients plus "You" (included by default).
    // Michael lost: send the whole stake, so he stays in the split. Michael did not lose: send share x people, and he taps the minus on "You".
    const meLost = s.miss.some((x) => x.l.member === "Michael"), total = meLost ? Number(s.p.wagered) : s.share * who.length;
    const group = `venmo://paycharge?txn=charge&recipients=${who.map((m) => encodeURIComponent(VENMO[m])).join(",")}&amount=${total.toFixed(2)}&note=${note}`;
    return `<div class="lk-venmo"><a class="lk-btn lk-save" href="${esc(group)}">Request ${money(s.share)} each from ${who.length === 1 ? esc(who[0]) : `all ${who.length}`} on Venmo</a>
      ${who.length > 1 && !meLost ? `<span class="muted small">In Venmo, tap the − on “You” so you're not charged a share.</span>` : ""}
      ${who.length > 1 ? `<span class="muted small">Or one at a time: ${who.map((m) => `<a href="${esc(`https://venmo.com/${encodeURIComponent(VENMO[m])}?txn=charge&amount=${amt}&note=${note}`)}">${esc(m)}</a>`).join(" · ")}</span>` : ""}</div>`;
  }
  function parlayCard(s) {
    const p = s.p, st = STATUS[s.status], sat = MEMBERS.filter((m) => !p.legs.some((l) => l.member === m));
    const dec = s.legs.filter((x) => x.e.locked).length;
    const result = s.status === "lost" ? `<p class="lk-owe"><b>Cost ${money(p.wagered)} split ${s.miss.length} way${s.miss.length === 1 ? "" : "s"}:</b> ${s.miss.map((x) => `${esc(x.l.member)} ${money(s.share)}`).join(" · ")}<span class="muted small"> — ${s.legs.filter((x) => x.e.st === "hit").map((x) => esc(x.l.member)).join(", ") || "nobody"} pay${s.legs.filter((x) => x.e.st === "hit").length === 1 ? "s" : ""} nothing</span></p>`
      : s.status === "hit" ? `<p class="lk-owe"><b>Parlay hit — nobody owes.</b> Profit ${money(profitOf(p))} split ${s.legs.length} ways: <b>${money(s.winShare)} each</b> <span class="muted small">(${s.legs.map((x) => esc(x.l.member)).join(", ")})</span></p>`
      : s.status === "refund" ? `<p class="lk-owe"><b>Every leg pushed or voided — nobody owes.</b></p>`
      : s.status === "lost-live" ? `<p class="lk-owe muted small">Already lost (${s.miss.map((x) => esc(x.l.member)).join(", ")}). The split is set once every leg is decided.</p>` : "";
    return `<div class="panel lk-card"><h3><span>${esc(p.title || "Parlay")} <span class="muted small">· ${money(p.wagered)} to win ${money(profitOf(p))} at ${priceTxt(p.price)}</span></span><span class="lv-chip lv-${st[1]}">${st[0]}</span></h3><div class="body">
      <div class="lv-sum"><span>${dec} of ${s.legs.length} legs decided · ${s.hit.length} hit${s.miss.length ? ` · ${s.miss.length} missed` : ""}</span>${sat.length ? `<span class="muted small">Sat out: ${sat.map(esc).join(", ")}</span>` : ""}</div>
      ${s.legs.map(legRow).join("")}${result}${venmoHtml(s)}
      ${LK.admin ? `<details class="lk-ruleD small"><summary class="muted">Rule a leg by hand</summary>${s.legs.map((x) => `<label class="lk-rule">${esc(x.l.member)} <select data-f="rule" data-leg="${esc(x.l.id)}">${[["", "Automatic"], ["hit", "Hit"], ["miss", "Miss"], ["push", "Push"], ["void", "Void"]].map(([v, t]) => `<option value="${v}" ${(x.l.ruling || "") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>`).join("")}</details>
      <div class="lk-admin"><button type="button" class="lk-btn" data-act="edit" data-id="${esc(p.id)}">Edit</button>
        <button type="button" class="lk-btn ${LK.confirmDel === p.id ? "lk-danger" : ""}" data-act="del" data-id="${esc(p.id)}">${LK.confirmDel === p.id ? "Tap again to delete" : "Delete"}</button></div>` : ""}</div></div>`;
  }
  function liveHtml() {
    const S = LK.parlays.map(parlayState).filter((s) => !s.done);
    if (!S.length) return `<p class="muted pad">No parlays in progress.${LK.admin ? " Tap “New parlay” to enter one." : ""}</p>`;
    return S.map(parlayCard).join("") + `<p class="muted small">Prop legs use the same live numbers as the Picks tab (ESPN, provisional until final); spreads and totals use the live score. The parlay price is the final price entered, not the individual legs.</p>`;
  }
  function settledHtml() {
    const S = LK.parlays.map(parlayState).filter((s) => s.done);
    if (!S.length) return `<p class="muted pad">Nothing settled yet. A parlay moves here once every leg is decided.</p>`;
    const T = Object.fromEntries(MEMBERS.map((m) => [m, { n: 0, w: 0, l: 0, ps: 0, owe: 0, won: 0 }]));
    let wag = 0, won = 0;
    for (const s of S) {
      for (const x of s.legs) { const t = T[x.l.member]; t.n++; t.won += s.winShare; if (x.e.st === "hit") t.w++; else if (x.e.st === "dead") { t.l++; t.owe += s.share; } else t.ps++; }
      if (s.status === "lost") wag += Number(s.p.wagered); else if (s.status === "hit") won += profitOf(s.p);
    }
    const rows = MEMBERS.map((m) => ({ m, ...T[m], net: T[m].won - T[m].owe })).filter((r) => r.n).sort((a, b) => a.net - b.net || a.m.localeCompare(b.m));
    const nt = (v) => (v > 0 ? `<span class="lv-t-hit">+${money(v)}</span>` : v < 0 ? `<span class="lv-t-dead">−${money(-v)}</span>` : "$0");
    const tot = `<div class="panel lk-card"><h3>Totals · ${S.length} settled parlay${S.length === 1 ? "" : "s"}</h3><div class="body">
      <table class="dtable lk-tot"><thead><tr><th>Person</th><th class="num">Legs W–L–P</th><th class="num">Won</th><th class="num">Owed</th><th class="num">Net</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${esc(r.m)}</b><br><span class="muted small">${r.n} parlay${r.n === 1 ? "" : "s"}</span></td><td class="num">${r.w}–${r.l}–${r.ps}</td><td class="num">${r.won ? money(r.won) : "$0"}</td><td class="num">${r.owe ? money(r.owe) : "$0"}</td><td class="num"><b>${nt(r.net)}</b></td></tr>`).join("")}
      </tbody></table>
      <p class="lv-sum"><span>Lost parlays cost <b>${money(wag)}</b></span><span>Hit parlays won <b>${money(won)}</b></span><span>Group net <b>${(won - wag) >= 0 ? "+" : "−"}${money(Math.abs(won - wag))}</b></span></p>
      <p class="muted small">Owed = each lost parlay's cost split equally among the people whose legs missed (rounded to the cent); people whose legs hit, pushed or were voided pay nothing for that parlay. Won = each hit parlay's profit (from the final price entered) split equally among everyone who had a leg in it. Net = Won − Owed. Results use ESPN until the app's official stats post.</p></div></div>`;
    return tot + S.map((s) => `<details class="panel lk-card lk-det" data-key="${esc(s.p.id)}" ${LK.open[s.p.id] ? "open" : ""}><summary><b>${esc(s.p.title || "Parlay")}</b> <span class="muted small">· ${money(s.p.wagered)} at ${priceTxt(s.p.price)} · ${new Date(s.p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
      <span class="lv-chip lv-${STATUS[s.status][1]}">${STATUS[s.status][0]}</span></summary><div class="body">${parlayCardBody(s)}</div></details>`).join("");
  }
  function parlayCardBody(s) { return parlayCard(s).replace(/^<div class="panel lk-card"><h3>.*?<\/h3><div class="body">/s, "").replace(/<\/div><\/div>$/, ""); }

  // ---------- rendering: new / edit form ----------
  const blankLeg = () => ({ mode: "out", q: "", pid: "", pname: "", pos: "", gid: "", mid: "", side: "o", team: "", line: "", ruling: "" });
  const blankForm = () => ({ id: null, title: "", wagered: "", price: "", legs: Object.fromEntries(MEMBERS.map((m) => [m, blankLeg()])), err: "" });
  function fromParlay(p) {
    const f = blankForm(); f.id = p.id; f.title = p.title || ""; f.wagered = String(p.wagered); f.price = String(p.price);
    for (const l of p.legs) f.legs[l.member] = { mode: l.kind, q: l.player_name || "", pid: l.player_id || "", pname: l.player_name || "", pos: l.pos || "", gid: l.game_id, mid: l.market || "", side: l.side || "o", team: l.team || "", line: String(l.line), ruling: l.ruling || "" };
    return f;
  }
  const upcomingRow = (pid) => (D.rows[pid] || []).filter((r) => r.ko && !r.final).sort((a, b) => a.ko.localeCompare(b.ko))[0] || null;
  function gameOptions(sel) {
    const now = Date.now(), list = Object.entries(D.games).filter(([, g]) => g.ko && !g.final && new Date(g.ko).getTime() > now - 12 * 3600e3 && new Date(g.ko).getTime() < now + 9 * 86400e3)
      .sort((a, b) => a[1].ko.localeCompare(b[1].ko));
    if (sel && !list.some(([id]) => id === sel) && D.games[sel]) list.unshift([sel, D.games[sel]]);
    return `<option value="">Choose a game…</option>` + list.map(([id, g]) => `<option value="${esc(id)}" ${id === sel ? "selected" : ""}>${esc(g.away)} @ ${esc(g.home)} · ${esc(fmtTime(g.ko))}</option>`).join("");
  }
  function searchHits(q) {
    q = q.trim().toLowerCase(); if (q.length < 2) return [];
    return (D.players || []).filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && p.name.toLowerCase().includes(q)).map((p) => ({ p, row: upcomingRow(p.id) }))
      .sort((a, b) => (!!b.row - !!a.row) || a.p.name.localeCompare(b.p.name)).slice(0, 6);
  }
  const hitsHtml = (m, q) => searchHits(q).map(({ p, row }) => `<button type="button" class="lk-hit" data-act="pick-player" data-m="${m}" data-pid="${esc(p.id)}"><b>${esc(p.name)}</b> <span class="muted small">${esc(p.pos)} · ${esc(p.team)}${row ? ` · ${esc(gameName(row.gid))}` : " · no upcoming game"}</span></button>`).join("");
  function legForm(m, L) {
    const modes = [["out", "Sits out"], ["prop", "Player prop"], ["spread", "Spread"], ["total", "Game total"]];
    let body = "";
    if (L.mode === "prop") {
      const mks = L.pid ? (D.markets || []).filter((x) => x.pos.includes(L.pos)) : [];
      body = `<input type="search" class="lk-in" placeholder="Search a player" autocomplete="off" value="${esc(L.q)}" data-f="q" data-m="${m}"><div class="lk-hits" id="lk-hits-${m}">${L.pid ? "" : hitsHtml(m, L.q)}</div>`;
      if (L.pid) body += `<div class="lk-row"><span class="muted small">${esc(L.pname)} · ${esc(L.pos)} · ${esc(gameName(L.gid))}</span></div>
        <div class="lk-row"><select class="lk-in" data-f="mid" data-m="${m}">${mks.map((x) => `<option value="${x.id}" ${x.id === L.mid ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select>
        <select class="lk-in" data-f="side" data-m="${m}"><option value="o" ${L.side === "o" ? "selected" : ""}>Over</option><option value="u" ${L.side === "u" ? "selected" : ""}>Under</option></select>
        <input class="lk-in lk-num" type="text" inputmode="decimal" placeholder="Line" value="${esc(L.line)}" data-f="line" data-m="${m}"></div>`;
    } else if (L.mode === "spread") {
      const g = D.games[L.gid];
      body = `<select class="lk-in" data-f="gid" data-m="${m}">${gameOptions(L.gid)}</select>
        <div class="lk-row"><select class="lk-in" data-f="team" data-m="${m}"><option value="">Team…</option>${g ? [g.away, g.home].map((t) => `<option ${t === L.team ? "selected" : ""}>${esc(t)}</option>`).join("") : ""}</select>
        <span class="lk-sg lk-sg-n"><input class="lk-in" type="text" inputmode="text" autocapitalize="off" autocorrect="off" placeholder="Spread, e.g. -8.5" value="${esc(L.line)}" data-f="line" data-m="${m}"><button type="button" class="lk-btn lk-flip" data-act="flip" data-fld="line" data-m="${m}" title="Switch + / −" aria-label="Switch plus or minus">+/−</button></span></div>`;
    } else if (L.mode === "total") {
      body = `<select class="lk-in" data-f="gid" data-m="${m}">${gameOptions(L.gid)}</select>
        <div class="lk-row"><select class="lk-in" data-f="side" data-m="${m}"><option value="o" ${L.side === "o" ? "selected" : ""}>Over</option><option value="u" ${L.side === "u" ? "selected" : ""}>Under</option></select>
        <input class="lk-in lk-num" type="text" inputmode="decimal" placeholder="Total, e.g. 44.5" value="${esc(L.line)}" data-f="line" data-m="${m}"></div>`;
    }
    return `<div class="lk-leg"><div class="lk-leg-h"><b>${m}</b><span class="lk-modes">${modes.map(([v, t]) => `<button type="button" class="gchip ${L.mode === v ? "on" : ""}" data-act="mode" data-m="${m}" data-v="${v}">${t}</button>`).join("")}</span></div>${body}</div>`;
  }
  function formHtml() {
    const f = LK.form, n = MEMBERS.filter((m) => f.legs[m].mode !== "out").length;
    const wg = parseFloat(f.wagered), pr = parseInt(clean(f.price).replace(/[+\s]/g, ""), 10), win = wg > 0 && Math.abs(pr) >= 100 ? wg * (pr > 0 ? pr / 100 : 100 / -pr) : null;
    return `<div class="panel lk-card"><h3>${f.id ? "Edit parlay" : "New parlay"}</h3><div class="body lk-form">
      <input class="lk-in" type="text" placeholder="Name (optional), e.g. Week 13 Sunday" value="${esc(f.title)}" data-f="title">
      <div class="lk-row"><label class="lk-lab">Total wagered ($)<input class="lk-in" type="text" inputmode="decimal" placeholder="20" value="${esc(f.wagered)}" data-f="wagered"></label>
        <label class="lk-lab">Final parlay price<span class="lk-sg"><input class="lk-in" type="text" inputmode="text" autocapitalize="off" autocorrect="off" placeholder="+1200 or -150" value="${esc(f.price)}" data-f="price"><button type="button" class="lk-btn lk-flip" data-act="flip" data-fld="price" title="Switch + / −" aria-label="Switch plus or minus">+/−</button></span></label></div>
      <p class="muted small" id="lk-towin">${win != null ? `To win ${money(win)} (profit) if every leg hits.` : "Enter the total wagered and the final price (American odds) shown on the sportsbook slip."}</p>
      ${MEMBERS.map((m) => legForm(m, f.legs[m])).join("")}
      <p class="muted small">One leg per person at most; anyone can sit a parlay out. A parlay needs at least 2 legs (${n} so far). Lines are entered by hand as they appear on the slip.</p>
      ${f.err ? `<p class="lk-err">${esc(f.err)}</p>` : ""}
      <div class="lk-admin"><button type="button" class="lk-btn lk-save" data-act="save" ${LK.saving ? "disabled" : ""}>${LK.saving ? "Saving…" : "Save parlay"}</button><button type="button" class="lk-btn" data-act="cancel">Cancel</button></div></div></div>`;
  }

  // ---------- rendering: access (admin) ----------
  function accessHtml() {
    const A = LK.acc;
    if (A.list == null && !A.busy) accessLoad();
    return `<div class="panel lk-card"><h3>Who can open 🔒 Mortal Locks</h3><div class="body">
      <p class="muted small">Admins always can. Pick anyone with a Stix account to give access. Granted accounts can only view.</p>
      <div class="lk-row"><select class="lk-in" id="lk-acc-email" ${A.users && A.users.length ? "" : "disabled"}><option value="">${A.users == null ? "Loading accounts…" : A.users.length ? "Choose an account…" : "No other accounts to add"}</option>${(A.users || []).map((u) => `<option value="${esc(u.email)}">${esc(u.email)}</option>`).join("")}</select><button type="button" class="lk-btn" data-act="grant" ${A.busy || !(A.users && A.users.length) ? "disabled" : ""}>Add</button></div>
      ${A.err ? `<p class="lk-err">${esc(A.err)}</p>` : A.msg ? `<p class="small">${esc(A.msg)}</p>` : ""}
      ${A.list == null ? `<p class="muted small">Loading…</p>` : A.list.length ? A.list.map((a) => `<div class="lk-acc"><span>${esc(a.email)} <span class="muted small">· added ${new Date(a.added_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></span><button type="button" class="lk-btn" data-act="revoke" data-id="${esc(a.user_id)}">Remove</button></div>`).join("") : `<p class="muted small">No one has been granted access yet.</p>`}
      </div></div>`;
  }
  async function accessLoad(silent) {
    if (silent && LK.acc.busy) return;
    const before = JSON.stringify([LK.acc.list, LK.acc.users]);
    if (!silent) LK.acc.busy = true;
    const [r, u] = await Promise.all([ACC().db("/rest/v1/rpc/admin_lock_access_list", { method: "POST", body: {} }), ACC().db("/rest/v1/rpc/admin_users", { method: "POST", body: {} })]);
    if (!silent) LK.acc.busy = false;
    if (r.ok && Array.isArray(r.data)) { LK.acc.list = r.data; LK.acc.err = ""; } else if (!silent || LK.acc.list == null) { LK.acc.list = []; LK.acc.err = `Couldn't load the list: ${r.error}`; }
    // Registered accounts that can still be added: not already granted, not an admin (they always have access), not the signed-in account.
    const have = new Set(LK.acc.list.map((a) => a.user_id)), me = ACC().user().id;
    LK.acc.users = u.ok && Array.isArray(u.data) ? u.data.filter((x) => x.email && !have.has(x.user_id) && x.user_id !== me).sort((a, b) => a.email.localeCompare(b.email)) : [];
    if (!u.ok && !LK.acc.err) LK.acc.err = `Couldn't load accounts: ${u.error}`;
    if (onPage() && LK.tab === "access" && (!silent || JSON.stringify([LK.acc.list, LK.acc.users]) !== before)) {
      // quiet refresh: only redraw when the accounts changed, and keep the account already picked in the dropdown
      const sel = document.getElementById("lk-acc-email"), keep = silent && sel ? sel.value : "";
      rerender();
      const n = document.getElementById("lk-acc-email"); if (keep && n && [...n.options].some((o) => o.value === keep)) n.value = keep;
    }
  }

  // ---------- page ----------
  function bodyHtml() {
    if (LK.err && !LK.loaded) return `<p class="pad lk-err">${esc(LK.err)} <button type="button" class="lk-btn" data-act="retry">Try again</button></p>`;
    if (!LK.loaded) return `<p class="muted pad">Loading…</p>`;
    if (LK.tab === "new" && LK.admin) return formHtml();
    if (LK.tab === "access" && LK.admin) return accessHtml();
    return LK.tab === "settled" ? settledHtml() : liveHtml();
  }
  function view() {
    if (!ACC() || !ACC().signedIn()) return `<div class="panel"><h3>🔒 Mortal Locks</h3><div class="body"><p>This page is private. <a href="#/account">Sign in</a> with an account that has been given access.</p></div></div>`;
    if (LK.access === null) { check(); return `<p class="pad muted">Checking access…</p>`; }
    if (!LK.access) return `<div class="panel"><h3>🔒 Mortal Locks</h3><div class="body"><p>This page is private. Ask Michael to give your account access.</p></div></div>`;
    if (!LK.loaded && !LK.err && !LK.loading) load(false);
    const S = LK.parlays.map(parlayState), nl = S.filter((s) => !s.done).length, ns = S.length - nl;
    const tabs = [["live", `Live${LK.loaded ? ` (${nl})` : ""}`], ["settled", `Settled${LK.loaded ? ` (${ns})` : ""}`]];
    if (LK.admin) tabs.push(["new", "＋ New parlay"], ["access", "Access"]);
    return `<div id="lk-root"><div class="lk-head"><h2 class="lk-title">🔒 Mortal Locks</h2></div>
      <div class="gamebar lk-tabs" role="group" aria-label="Mortal Locks">${tabs.map(([k, t]) => `<button type="button" class="gchip ${LK.tab === k ? "on" : ""}" data-act="tab" data-v="${k}">${t}</button>`).join("")}</div>
      <div id="lk-body">${bodyHtml()}</div></div>`;
  }

  // ---------- polling ----------
  function watchList() {
    const out = [];
    for (const p of LK.parlays) for (const l of p.legs) {
      if (l.ruling) continue;
      if (l.kind === "prop") { const pl = propPlay(l); if (!(pl.gr && pl.gr.st)) out.push(pl); }
      else { const g = D.games[l.game_id]; if (!(g && g.final && g.hs != null)) out.push({ gid: l.game_id }); }
    }
    return out;
  }
  const busyInput = () => { const a = document.activeElement; return !!(a && a.closest && a.closest("#lk-body") && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)); };
  function redrawBody() {
    const el = document.getElementById("lk-body");
    if (!el || !onPage() || !(LK.tab === "live" || LK.tab === "settled") || busyInput()) return;
    el.innerHTML = bodyHtml();
  }
  async function refresh() {
    if (onPage() && LK.tab === "access" && LK.acc.list != null) accessLoad(true);
    if (!onPage() || !LK.loaded || !LIVE() || !LIVE().watch) return;
    try { await LIVE().watch(watchList()); } catch (e) { console.error("locks watch failed", e); }
    redrawBody();
  }

  // ---------- actions ----------
  async function rpc(name, body) { return ACC().db(`/rest/v1/rpc/${name}`, { method: "POST", body }); }
  function legPayload(m, L) {
    const line = parseFloat(clean(L.line).replace(/[^\d.+-]/g, ""));
    if (L.mode === "out") return null;
    if (!isFinite(line) || clean(L.line).trim() === "") throw new Error(`${m}: enter the line.`);
    if (L.mode === "prop") { if (!L.pid || !L.mid || !L.gid) throw new Error(`${m}: choose a player and a stat.`); return { member: m, kind: "prop", game_id: L.gid, player_id: L.pid, player_name: L.pname, pos: L.pos, market: L.mid, side: L.side, line, ruling: L.ruling || "" }; }
    if (!L.gid) throw new Error(`${m}: choose a game.`);
    if (L.mode === "spread") { if (!L.team) throw new Error(`${m}: choose the team.`); return { member: m, kind: "spread", game_id: L.gid, team: L.team, line, ruling: L.ruling || "" }; }
    return { member: m, kind: "total", game_id: L.gid, side: L.side, line, ruling: L.ruling || "" };
  }
  async function save() {
    const f = LK.form; if (LK.saving) return;
    try {
      const wagered = parseFloat(String(f.wagered).replace(/[$,\s]/g, "")), price = parseInt(clean(f.price).replace(/[+\s]/g, ""), 10);
      if (!(wagered > 0)) throw new Error("Enter the total wagered.");
      if (!isFinite(price) || Math.abs(price) < 100) throw new Error("Enter the final parlay price as American odds, like +1200 or -150.");
      const legs = MEMBERS.map((m) => legPayload(m, f.legs[m])).filter(Boolean);
      if (legs.length < 2) throw new Error("A parlay needs at least 2 legs.");
      LK.saving = true; f.err = ""; rerender();
      const r = await rpc("admin_lock_save_parlay", { p: { id: f.id || "", title: f.title.trim(), wagered, price, legs } });
      LK.saving = false;
      if (!r.ok) { f.err = `Not saved: ${r.error}`; rerender(); return; }
      LK.form = null; LK.tab = "live"; LK.loaded = false; await load(true);
    } catch (e) { LK.saving = false; f.err = e.message; rerender(); }
  }
  function setLeg(m, k, v) { LK.form.legs[m][k] = v; }
  function onClick(e) {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act, m = b.dataset.m;
    if (a === "tab") { LK.tab = b.dataset.v; if (LK.tab === "new" && !LK.form) LK.form = blankForm(); LK.confirmDel = null; rerender(); if (LK.tab === "live" || LK.tab === "settled" || LK.tab === "access") refresh(); }
    else if (a === "mode") { const L = LK.form.legs[m]; L.mode = b.dataset.v; if (L.mode !== "prop") { L.pid = ""; } rerender(); }
    else if (a === "pick-player") {
      const p = playerById[b.dataset.pid], row = upcomingRow(b.dataset.pid), L = LK.form.legs[m];
      if (!p) return;
      Object.assign(L, { pid: p.id, pname: p.name, pos: p.pos, q: p.name, gid: row ? row.gid : "", side: "o" });
      const mk = (D.markets || []).filter((x) => x.pos.includes(p.pos)), lead = mk.find((x) => row && PK() && PK().lineNow(row.m[x.id])) || mk[0];
      L.mid = lead ? lead.id : ""; const ln = row && lead && PK() ? PK().lineNow(row.m[lead.id]) : null; L.line = ln ? String(ln.line) : "";
      rerender();
    }
    else if (a === "flip") {
      const m2 = b.dataset.m, fld = b.dataset.fld, cur = clean(m2 ? LK.form.legs[m2].line : LK.form[fld]).trim();
      const nv = cur.startsWith("-") ? "+" + cur.slice(1) : cur.startsWith("+") ? "-" + cur.slice(1) : "-" + cur;
      if (m2) LK.form.legs[m2].line = nv; else LK.form[fld] = nv;
      const inp = b.parentNode.querySelector("input"); if (inp) { inp.value = nv; inp.dispatchEvent(new Event("input", { bubbles: true })); }
    }
    else if (a === "retry") { LK.err = ""; load(true); rerender(); }
    else if (a === "save") save();
    else if (a === "cancel") { LK.form = null; LK.tab = "live"; rerender(); }
    else if (a === "edit") { const p = LK.parlays.find((x) => x.id === b.dataset.id); if (p) { LK.form = fromParlay(p); LK.tab = "new"; rerender(); window.scrollTo(0, 0); } }
    else if (a === "del") {
      if (LK.confirmDel !== b.dataset.id) { LK.confirmDel = b.dataset.id; redrawBody(); return; }
      rpc("admin_lock_delete_parlay", { p_id: b.dataset.id }).then((r) => { LK.confirmDel = null; if (!r.ok) LK.err = `Not deleted: ${r.error}`; LK.loaded = false; load(true); });
    }
    else if (a === "grant") {
      const el = document.getElementById("lk-acc-email"), em = el ? el.value.trim() : ""; if (!em) return;
      LK.acc.busy = true; LK.acc.err = ""; LK.acc.msg = "";
      rpc("admin_lock_grant", { p_email: em }).then((r) => { LK.acc.busy = false; if (r.ok) { LK.acc.msg = `Access given to ${em}.`; LK.acc.list = null; } else LK.acc.err = r.error; rerender(); });
    }
    else if (a === "revoke") {
      LK.acc.busy = true; LK.acc.err = ""; LK.acc.msg = "";
      rpc("admin_lock_revoke", { p_user: b.dataset.id }).then((r) => { LK.acc.busy = false; if (r.ok) { LK.acc.msg = "Access removed."; LK.acc.list = null; } else LK.acc.err = r.error; rerender(); });
    }
  }
  function onInput(e) {
    const t = e.target, f = t.dataset && t.dataset.f; if (!f) return;
    if (t.dataset.m && LK.form) {
      const m = t.dataset.m, L = LK.form.legs[m];
      if (f === "q") { if (e.type === "change") return; L.q = t.value; L.pid = ""; const h = document.getElementById("lk-hits-" + m); if (h) h.innerHTML = hitsHtml(m, t.value); return; }
      if (f === "line") { L.line = t.value; return; }
      if (e.type !== "change") return;
      L[f] = t.value;
      if (f === "gid") { if (L.mode === "spread") L.team = ""; rerender(); }
      else if (f === "mid") { const row = (D.rows[L.pid] || []).find((r) => r.gid === L.gid), ln = row && PK() ? PK().lineNow(row.m[L.mid]) : null; L.line = ln ? String(ln.line) : ""; rerender(); }
      return;
    }
    if (LK.form && ["title", "wagered", "price"].includes(f)) {
      LK.form[f] = t.value;
      if (f !== "title") { const wg = parseFloat(String(LK.form.wagered).replace(/[$,\s]/g, "")), pr = parseInt(clean(LK.form.price).replace(/[+\s]/g, ""), 10), el = document.getElementById("lk-towin");
        if (el) el.textContent = wg > 0 && isFinite(pr) && Math.abs(pr) >= 100 ? `To win ${money(wg * (pr > 0 ? pr / 100 : 100 / -pr))} (profit) if every leg hits.` : "Enter the total wagered and the final price (American odds) shown on the sportsbook slip."; }
      return;
    }
    if (f === "rule" && e.type === "change") {
      const id = t.dataset.leg, v = t.value || null;
      rpc("admin_lock_rule_leg", { p_leg: id, p_ruling: v }).then((r) => {
        if (!r.ok) { LK.err = `Not saved: ${r.error}`; } else for (const p of LK.parlays) for (const l of p.legs) if (l.id === id) l.ruling = v;
        rerender();
      });
    }
  }
  function bind() {
    const root = document.getElementById("lk-root"); if (!root) return;
    root.addEventListener("click", onClick); root.addEventListener("input", onInput); root.addEventListener("change", onInput);
    root.addEventListener("toggle", (e) => { const d = e.target; if (d && d.dataset && d.dataset.key) LK.open[d.dataset.key] = d.open; }, true);
    if (!timer) {
      timer = setInterval(() => { if (document.visibilityState === "visible" && onPage()) refresh(); }, 30000);
      setInterval(() => { if (document.visibilityState === "visible" && onPage() && LK.tab === "access" && LK.acc.list != null) accessLoad(true); }, 10000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && onPage()) refresh(); });
    }
    refresh();
  }

  if (ACC()) { ACC().onChange(() => { check(); }); check(); }
  window.STIX_LOCKS = { view, bind, _t: { evalLeg, parlayState, MEMBERS, LK } };
})();
