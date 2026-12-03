"use strict";
// My arbs (Michael, 2026-12-03): the two bets a signed-in user says they placed on an Arbitrage opportunity, stored per user
// in the Stix database (supabase/022_arbs.sql, which refuses adding or removing one after kickoff). Kept separate from picks.
// What counts toward units (profit $ / the unit size saved when it was locked in):
//  • before a result: if every possible stat result makes money, the smallest of those profits counts right away; otherwise nothing yet
//  • after a result: the actual profit from the stat (pushes returned; a player who doesn't play = both bets returned = 0)
(function () {
  const AB = { list: [], rulings: {}, loaded: false, loading: false, err: "", uid: null, at: 0, delErr: "" };
  const ACC = () => window.STIX_ACCOUNT;
  const on = () => !!(ACC() && ACC().signedIn() && ACC().ready());
  const started = (gid) => { const g = D.games[gid]; return !g || new Date(g.ko) <= new Date(); };
  const dec = (o) => (o > 0 ? 1 + o / 100 : 1 + 100 / -o);
  const r2 = (v) => Math.round(v * 100) / 100;
  const dollars = (v) => `$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const sign = (v) => (r2(v) > 0 ? "+" : r2(v) < 0 ? "−" : "");
  const money = (v) => `${sign(v)}${dollars(v)}`;
  const units = (v) => `${sign(v)}${Math.abs(v).toFixed(2)} u`;
  const cls = (v) => (r2(v) > 0 ? "pk-up" : r2(v) < 0 ? "pk-down" : "muted");
  const odds = (v) => (v > 0 ? `+${v}` : String(v));
  const mkLabel = (id) => (D.markets.find((m) => m.id === id) || {}).label || id;
  const game = (gid) => { const g = D.games[gid]; return g ? `${g.away} @ ${g.home}` : gid; };

  // ---------- math (a = {ol, oo, os, ul, uo, us}: over line/odds/stake, under line/odds/stake) ----------
  const legPay = (won, push, price, stake) => (push ? 0 : won ? stake * (dec(price) - 1) : -stake);
  const profitAt = (a, act) => r2(legPay(act > a.ol, act === a.ol, a.oo, a.os) + legPay(act < a.ul, act === a.ul, a.uo, a.us));
  // Smallest and largest profit over every whole-number result around the two lines (stats are whole numbers).
  function range(a) {
    let min = Infinity, max = -Infinity;
    for (let v = Math.floor(Math.min(a.ol, a.ul)) - 1; v <= Math.ceil(Math.max(a.ol, a.ul)) + 1; v++) { const p = profitAt(a, v); if (p < min) min = p; if (p > max) max = p; }
    return { min, max };
  }
  const statRow = (gid, pid) => (D.rows[pid] || []).find((x) => x.gid === gid) || null;
  const gradable = (gid, pid, mid) => { const r = statRow(gid, pid); return !!(r && r.m && r.m[mid]); };
  function status(a) {
    const r = statRow(a.gid, a.pid), m = r && r.m ? r.m[a.mid] : null, { min, max } = range(a);
    if (started(a.gid)) {
      if (m && m.act != null) return { st: "final", pl: profitAt(a, m.act), act: m.act };
      if (r && r.final) {
        const ru = AB.rulings[`${a.gid}|${a.pid}|${a.mid}`]; // admin ruling on the prop: only decides it when both bets are on the same line
        if ((ru === "over" || ru === "under") && a.ol === a.ul) return { st: "final", pl: profitAt(a, ru === "over" ? a.ol + 1 : a.ol - 1), ruled: true };
        if (r.played === false) return { st: "void", pl: 0 };
      }
    }
    return min > 0 ? { st: "sure", pl: min, min, max } : { st: "pending", pl: null, min, max };
  }
  const fromRow = (r) => ({ id: r.id, gid: r.game_id, wk: r.week, pid: r.player_id, name: r.player_name, pos: r.pos, mid: r.market,
    ob: r.over_book, ol: Number(r.over_line), oo: Number(r.over_odds), os: Number(r.over_stake),
    ub: r.under_book, ul: Number(r.under_line), uo: Number(r.under_odds), us: Number(r.under_stake), unit: Number(r.unit_size), at: r.placed_at });
  function totals(list) {
    const t = { n: list.length, staked: 0, dollars: 0, units: 0, counted: 0, pending: 0 };
    for (const a of list) {
      const s = status(a); t.staked += a.os + a.us;
      if (s.pl == null) { t.pending++; continue; }
      t.counted++; t.dollars += s.pl; t.units += s.pl / a.unit;
    }
    return t;
  }

  // ---------- account storage ----------
  function redraw() {
    const t = (location.hash || "").split("/")[1];
    if ((t === "arb" || t === "picks") && D && typeof render === "function") { const y = window.scrollY; render(); window.scrollTo(0, y); }
  }
  async function load() {
    if (!on() || AB.loading) return;
    AB.loading = true;
    const uid = ACC().user().id;
    const r = await ACC().db("/rest/v1/arbs?select=*&order=placed_at.asc");
    if (r.ok && Array.isArray(r.data)) {
      const ru = await ACC().db("/rest/v1/prop_rulings?select=game_id,player_id,market,outcome&sport=eq.nfl&limit=5000");
      if (ru.ok && Array.isArray(ru.data)) AB.rulings = Object.fromEntries(ru.data.map((x) => [`${x.game_id}|${x.player_id}|${x.market}`, x.outcome]));
      AB.list = r.data.map(fromRow); AB.loaded = true; AB.err = "";
    } else AB.err = `Couldn't load your arbs: ${r.error}`;
    AB.uid = uid; AB.at = Date.now(); AB.loading = false;
    redraw();
  }
  // Starts a load if this account's arbs aren't here yet; false until they are.
  function ensure() {
    if (!on()) return false;
    if (AB.uid && AB.uid !== ACC().user().id) { Object.assign(AB, { list: [], loaded: false, err: "", uid: null }); }
    if (!AB.loaded && !AB.loading && !AB.err) setTimeout(load, 0);
    return AB.loaded;
  }
  async function remove(id, btn) {
    const a = AB.list.find((x) => x.id === id);
    if (!a || !window.confirm(`Remove this ${a.name} arb (${dollars(a.os + a.us)} staked) from My arbs?`)) return;
    btn.disabled = true; AB.delErr = "";
    const r = await ACC().db(`/rest/v1/arbs?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=representation" });
    if (r.ok && Array.isArray(r.data) && r.data.length) AB.list = AB.list.filter((x) => x.id !== id);
    else AB.delErr = r.ok ? "Not removed (it may already be locked)." : `Not removed: ${r.error}`;
    redraw();
  }

  // ---------- "lock in what I placed" (inside the Arbitrage calculator) ----------
  // x = the opportunity {gid, pid, mid, o:[book,line,over,under], u:[...]}; calc() = the calculator's current odds and bets.
  function mountLock(el, x, books, calc) {
    const p = (D.players || []).find((q) => q.id === x.pid), name = p ? p.name : x.pid;
    function closed() {
      if (started(x.gid)) { el.innerHTML = `<p class="muted small">The game has started, so this can't be added to My arbs.</p>`; return; }
      el.innerHTML = `<button type="button" class="sh-main calc-lockbtn">I placed this: lock it in</button>`;
      el.querySelector("button").addEventListener("click", form);
    }
    function form() {
      if (!on()) { el.innerHTML = `<p class="small">To track arbs, <a href="#/picks">sign in on the Picks tab</a> (free account), then come back.</p>`; return; }
      ensure();
      const c = calc();
      const opts = (sel) => Object.keys(books).concat(books[sel] ? [] : [sel]).map((b) => `<option value="${esc(b)}" ${b === sel ? "selected" : ""}>${esc(books[b] || b)}</option>`).join("");
      const leg = (k, side, r, price, stake) => `<div class="calc-leg"><div class="calc-lh"><b class="legtag ${side}">${side.toUpperCase()}</b> <span class="small">what you placed</span></div>
        <div class="calc-in2"><label>Book<select data-f="${k}b">${opts(r[0])}</select></label><label>Line<input data-f="${k}l" type="text" inputmode="decimal" autocomplete="off" value="${r[1]}"></label>
        <label>Odds<input data-f="${k}o" type="text" autocomplete="off" value="${esc(price)}"></label><label>Amount ($)<input data-f="${k}s" type="text" inputmode="decimal" autocomplete="off" value="${esc(stake)}"></label></div></div>`;
      el.innerHTML = `<h4 class="calc-h">Lock in what you placed</h4>${leg("o", "over", x.o, c.oo, c.so)}${leg("u", "under", x.u, c.uo, c.su)}
        <div class="small calc-prev" aria-live="polite"></div>
        <div class="calc-actions"><button type="button" class="sh-main calc-save">Lock in</button><button type="button" class="calc-cancel">Cancel</button></div>
        <p class="muted small">Saved to My arbs. You can remove it until kickoff; after that it's locked.</p>`;
      const f = (k) => el.querySelector(`[data-f="${k}"]`);
      const prev = el.querySelector(".calc-prev"), save = el.querySelector(".calc-save");
      const num_ = (v) => { const t = String(v).replace(/[$,\s]/g, "").replace("−", "-"); return t !== "" && Number.isFinite(Number(t)) ? Number(t) : null; };
      function read() {
        const a = {};
        for (const k of ["o", "u"]) {
          const line = num_(f(`${k}l`).value), price = num_(f(`${k}o`).value), stake = num_(f(`${k}s`).value), side = k === "o" ? "Over" : "Under";
          if (line == null || Math.abs(line) > 9999 || Math.abs(line * 10 - Math.round(line * 10)) > 1e-9) return { bad: `Enter the ${side} line, e.g. 54.5.` };
          if (price == null || !Number.isInteger(price) || Math.abs(price) < 100) return { bad: `Enter the ${side} odds, e.g. -110 or +125.` };
          if (stake == null || !(r2(stake) > 0) || stake > 1000000) return { bad: `Enter the amount you placed on the ${side}.` };
          Object.assign(a, { [`${k}b`]: f(`${k}b`).value, [`${k}l`]: line, [`${k}o`]: price, [`${k}s`]: r2(stake) });
        }
        return { a };
      }
      function preview() {
        const { a, bad } = read(); save.disabled = !!bad;
        if (bad) { prev.innerHTML = `<p>${bad}</p>`; return; }
        const { min, max } = range(a), unit = ACC().unitSize(), same = AB.list.filter((z) => z.gid === x.gid && z.pid === x.pid && z.mid === x.mid).length;
        prev.innerHTML = `<p>Total placed <b>${dollars(a.os + a.us)}</b> · worst result <b class="${cls(min)}">${money(min)}</b> · best <b class="${cls(max)}">${money(max)}</b></p>
          <p>${min > 0 ? `Counts now: <b class="pk-up">${units(min / unit)}</b> at your ${dollars(unit)} unit. Updated after the game.` : `Not a guaranteed profit with these bets, so nothing counts until the game is graded.`}</p>
          ${!gradable(x.gid, x.pid, x.mid) ? `<p class="pk-err">Stix has no result stat for this player and market, so it can't grade it after the game${min > 0 ? "; it will stay at the worst-result amount" : " and it would never count"}.</p>` : ""}
          ${same ? `<p class="pk-err">You already have ${same} arb${same === 1 ? "" : "s"} locked on this prop. Locking in adds another.</p>` : ""}`;
      }
      el.querySelectorAll("[data-f]").forEach((i) => i.addEventListener("input", preview));
      el.querySelector(".calc-cancel").addEventListener("click", closed);
      save.addEventListener("click", async () => {
        const { a, bad } = read(); if (bad || save.disabled) return;
        save.disabled = true; save.textContent = "Saving…";
        const g = D.games[x.gid];
        const r = await ACC().db("/rest/v1/arbs", { method: "POST", prefer: "return=representation", body: { game_id: x.gid, week: g.wk, player_id: x.pid, player_name: name, pos: p ? p.pos : null, market: x.mid,
          over_book: a.ob, over_line: a.ol, over_odds: a.oo, over_stake: a.os, under_book: a.ub, under_line: a.ul, under_odds: a.uo, under_stake: a.us, unit_size: ACC().unitSize() } });
        if (r.ok && Array.isArray(r.data) && r.data[0]) {
          const saved = fromRow(r.data[0]), s = status(saved);
          if (AB.loaded) AB.list = AB.list.concat(saved);
          el.innerHTML = `<p class="small"><b class="pk-up">Locked in.</b> ${dollars(saved.os + saved.us)} placed${s.pl != null ? `; ${units(s.pl / saved.unit)} counted in My picks` : "; counts after the game"}. <a href="#/arb/mine">See My arbs ›</a></p>
            <button type="button" class="calc-again">Lock in another</button>`;
          el.querySelector(".calc-again").addEventListener("click", closed);
          redraw();
        } else { save.disabled = false; save.textContent = "Lock in"; prev.insertAdjacentHTML("beforeend", `<p class="pk-err" role="alert">Not saved: ${esc(r.error || "nothing was saved")}</p>`); }
      });
      preview();
    }
    closed();
  }

  // ---------- My arbs (#/arb/mine) ----------
  function row(a, books) {
    const s = status(a), bn = (b) => books[b] || b;
    const leg = (side, b, l, o, st) => `<span><b class="legtag ${side}">${side.toUpperCase()}</b> <b>${num(l)}</b> ${esc(bn(b))} ${odds(o)} · <b>${dollars(st)}</b></span>`;
    const res = s.pl == null
      ? `${started(a.gid) ? "Waiting for the result" : "Waiting for the game"}: ${money(s.min)} to ${money(s.max)} · not counted yet${started(a.gid) && !gradable(a.gid, a.pid, a.mid) ? " (Stix has no stat for this market)" : ""}`
      : `${s.st === "sure" ? "Guaranteed minimum, counted" : s.st === "void" ? "Void (did not play)" : s.ruled ? "Final (ruled by admin)" : `Final, actual ${num(s.act)}`}: <b class="${cls(s.pl)}">${money(s.pl)} (${units(s.pl / a.unit)})</b>`;
    return `<div class="pk-row"><div><a class="pname" href="#/player/${esc(a.pid)}">${esc(a.name)}</a> · ${esc(mkLabel(a.mid))} <span class="muted small">${esc(game(a.gid))} · ${fmtTime((D.games[a.gid] || {}).ko)}</span>
      <div class="arb-legs small">${leg("over", a.ob, a.ol, a.oo, a.os)}${leg("under", a.ub, a.ul, a.uo, a.us)}</div>
      <div class="small">${res} <span class="muted">· unit ${dollars(a.unit)}</span></div></div>
      ${started(a.gid) ? `<span class="muted small" title="Locked at kickoff">🔒</span>` : `<button type="button" class="pk-del" data-arbdel="${esc(a.id)}" aria-label="Remove arb" title="Remove">✕</button>`}</div>`;
  }
  function view(books) {
    if (!on()) return `<p class="small">My arbs is your own record of the arbs you've placed. <a href="#/picks">Sign in on the Picks tab</a> to use it.</p>`;
    if (!ensure()) return AB.err ? `<p class="pk-err small">${esc(AB.err)} <button type="button" id="arb-retry">Retry</button></p>` : `<p class="muted">Loading your arbs…</p>`;
    const t = totals(AB.list);
    const card = (label, v, c = "") => `<div class="pk-stat"><span>${label}</span><b class="${c}">${v}</b></div>`;
    let h = `<div class="pk-stats arb-stats">${card("Arbs placed", t.n)}${card("Total staked", dollars(t.staked))}${card("Profit counted", t.counted ? money(t.dollars) : "—", t.counted ? cls(t.dollars) : "")}${card("Units counted", t.counted ? units(t.units) : "—", t.counted ? cls(t.units) : "")}</div>`;
    if (AB.delErr) h += `<p class="pk-err small">${esc(AB.delErr)}</p>`;
    if (!AB.list.length) return h + `<p class="muted small">Nothing yet. Open an opportunity, tap the player, then "I placed this: lock it in".</p>`;
    const weeks = [...new Set(AB.list.map((a) => a.wk))].sort((a, b) => a - b);
    let run = 0;
    const lines = weeks.map((w) => { const x = totals(AB.list.filter((a) => a.wk === w)); run += x.units;
      return `<tr><td>${w}</td><td>${x.n}${x.pending ? ` <span class="muted">(${x.pending} waiting)</span>` : ""}</td><td>${dollars(x.staked)}</td><td class="${cls(x.dollars)}">${x.counted ? money(x.dollars) : "—"}</td><td class="${cls(x.units)}">${x.counted ? units(x.units) : "—"}</td><td class="${cls(run)}">${units(run)}</td></tr>`; });
    h += `<div class="panel"><h3>By week</h3><div class="body arb-weeks"><table class="small"><thead><tr><th>Wk</th><th>Arbs</th><th>Staked</th><th>Profit</th><th>Units</th><th>Running</th></tr></thead><tbody>${lines.join("")}</tbody></table></div></div>`;
    for (const w of [...weeks].reverse()) h += `<div class="panel"><h3>Week ${w}</h3><div class="body">${AB.list.filter((a) => a.wk === w).reverse().map((a) => row(a, books)).join("")}</div></div>`;
    return h + `<p class="muted small">Only you can see these. Amounts and odds are what you typed. A bet that can't lose counts its smallest profit right away; after the game it changes to the actual result (a push returns that bet; a player who doesn't play returns both, so 0). Your sportsbooks' own settlement is final. Units = profit ÷ your unit size when you locked it in.</p>`;
  }
  function bind() {
    document.querySelectorAll("[data-arbdel]").forEach((b) => b.addEventListener("click", () => remove(b.dataset.arbdel, b)));
    const rt = document.getElementById("arb-retry"); if (rt) rt.addEventListener("click", () => { AB.err = ""; load(); redraw(); });
    if (on() && AB.loaded && Date.now() - AB.at > 15000) load(); // picks up arbs locked in on another device
  }
  // For the Picks tab totals. todayOnly = only games that kick off today (device time). null when there is no account.
  function summary(todayOnly) {
    if (!on()) return null;
    if (!ensure()) return AB.err ? { err: AB.err } : { loading: true };
    const today = (a) => { const g = D.games[a.gid]; return !!g && new Date(g.ko).toDateString() === new Date().toDateString(); };
    return totals(todayOnly ? AB.list.filter(today) : AB.list);
  }
  const count = () => (ensure() ? AB.list.length : null);
  window.STIX_ARBS = { mountLock, view, bind, summary, count, profitAt, range };
  if (ACC()) ACC().onChange(() => { if (!ACC().signedIn()) Object.assign(AB, { list: [], loaded: false, err: "", uid: null }); redraw(); });
})();
