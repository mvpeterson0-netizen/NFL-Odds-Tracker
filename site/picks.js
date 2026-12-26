"use strict";
// My picks: Over/Under picks on player props.
// Two ways to save them:
//  • Account (default going forward): signed in with email (account.js). Picks are stored in the Stix database;
//    the database itself refuses changes after kickoff, so the phone's clock doesn't matter.
//  • GitHub (the original way, kept until old picks are imported): a private repo + key saved in this browser.
// Picks are graded against the line saved when the pick was made. Every pick is 1 unit, except an anytime-TD pick whose units the user changed; dollars = units × the unit size in effect the day it was placed.
(function () {
  // false = the Picks tab stays hidden for visitors who aren't signed in (open it with the 3-tap logo or #/picks).
  // Flip to true when sign-up is open to everyone.
  const OPEN_SIGNUP = true; // Picks tab for everyone (Michael, 2026-10-27); visitors see the sign-in screen until signed in
  const LS_CFG = "stix_picks_cfg", LS_CACHE = "stix_picks_cache", FILE = "picks.json";
  const ST = { picks: [], dirty: false, syncing: false, synced: null, err: "", sha: null };          // GitHub mode
  const AC = { picks: [], loaded: false, loading: false, err: "", saving: 0, uid: null, at: 0, rulings: {}, admin: null };          // account mode
  const ACC = () => window.STIX_ACCOUNT;

  // ---------- browser storage (always wrapped: it can be blocked or empty) ----------
  const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
  const cfg = () => { const c = lsGet(LS_CFG); return c && c.token && c.repo ? c : null; };
  (function loadCache() { const c = lsGet(LS_CACHE); if (c && Array.isArray(c.picks)) { ST.picks = c.picks; ST.dirty = !!c.dirty; ST.synced = c.synced || null; } })();
  const saveCache = () => lsSet(LS_CACHE, { picks: ST.picks, dirty: ST.dirty, synced: ST.synced });

  // Which storage is in use right now: "acct", "gh", or null (picking not available on this device).
  const mode = () => (ACC() && ACC().signedIn() ? (ACC().ready() ? "acct" : null) : cfg() ? "gh" : null);
  const enabled = () => mode() !== null;
  const unit = () => (mode() === "acct" ? ACC().unitSize() : 10);
  const unitFor = (p) => (mode() === "acct" && ACC().unitOn ? ACC().unitOn(p && p.picked_utc) : unit());
  const logged = () => mode() === "acct" && !!ACC().hasLog && ACC().hasLog();
  // Visitors who can't save picks yet (not signed in, or signed in but the 21+ step isn't done) still see Over/Under.
  // A tap remembers that pick and asks them to sign in; once signed in + 21+, it's saved automatically (Michael, 2026-10-27).
  const offer = () => OPEN_SIGNUP && !enabled() && !!ACC();
  const LS_WANT = "stix_pending_pick", WANT_MAX_MS = 30 * 60000;

  // ---------- helpers ----------
  const now = () => Date.now();
  const started = (ko) => !ko || new Date(ko).getTime() <= now();
  // Picks tab "Today" filter: only picks whose game kicks off today (device time). Not remembered between visits.
  // Sundays (Michael 2026-12-06): the Today button becomes one button per kickoff window (same windows as the Signals tab, Central kickoff hour):
  // before 11:00 = 8:30a (early international game), 11:00-13:59 = 12p, 14:00-17:59 = 3p, 18:00 on = SNF. Windows with no picks today are not shown.
  const TD = { on: false, slot: null };
  const SLOTS = [["am", "8:30a"], ["12p", "12p"], ["3p", "3p"], ["snf", "SNF"]];
  const isSun = () => new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" }) === "Sun";
  const slotOf = (ko) => { const h = +new Date(ko).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", hour12: false }) % 24; return h < 11 ? "am" : h < 14 ? "12p" : h < 18 ? "3p" : "snf"; };
  const isDay = (ko) => { if (!ko) return false; const d = new Date(ko), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); };
  const isToday = (ko) => isDay(ko) && (!(TD.on && TD.slot && isSun()) || slotOf(ko) === TD.slot);
  const live = () => (mode() === "acct" ? AC.picks : ST.picks.filter((p) => !p.deleted));
  const sideWord = (s) => (s === "o" ? "Over" : "Under");
  const lineNum = (v) => (v == null ? "" : Number.isInteger(v) ? String(v) : v.toFixed(1));
  const oddsTxt = (v) => (v == null ? "" : v > 0 ? `+${v}` : String(v));
  // Units on the pick: 1, except anytime-TD picks, where the user can change it (hold the price).
  const stake = (p) => (p && p.mid === "td" && Number(p.units) > 0 ? Number(p.units) : 1);
  const stakeTxt = (p) => (stake(p) === 1 ? "" : `${stake(p)} u`);
  // What the pick is, in words. An anytime-TD pick is stored as Over 0.5 touchdowns and reads "Yes".
  const betTxt = (p) => (p.mid === "td" ? "Yes" : `${sideWord(p.side)} ${lineNum(p.line)}`);
  function lineNow(m) {
    if (!m) return null;
    if (m.lstat === "ok" && m.line != null) return { line: m.line, op: m.op, up: m.up, book: m.book, src: "Pre-game", cap: m.cap };
    if (m.lstat === "pending") { const sn = latestSnap(m); if (sn && sn.line != null) return { line: sn.line, op: sn.op, up: sn.up, book: sn.book, src: sn.label, cap: sn.cap }; }
    return null;
  }
  // The line the player page's Over/Under buttons offer. Normally lineNow() (the DraftKings / pre-game line). When FanDuel is
  // showing a different line for the same player and stat in its latest pull, FanDuel's line, odds and capture time are offered
  // (and saved) instead, so the pick matches what he'd bet there (Michael, 2026-11-05). Needs both FanDuel prices; otherwise
  // the usual line. Only the player page uses this; the Review queue still saves lineNow().
  function offerNow(pid, mid, r) {
    const own = window.STIX_MYBOOKS ? window.STIX_MYBOOKS.offer(pid, mid, r) : undefined;
    if (own !== undefined) return own; // My books is on: that book's line, or none
    const ln = lineNow(r.m[mid]);
    if (!ln) return ln;
    const e = ((((D.links || {})[pid] || {})[mid]) || {}).fanduel;
    const ok = (v) => typeof v === "number" && isFinite(v);
    if (!e || e.gid !== r.gid || !ok(e.point) || e.point === ln.line || !e.o || !e.u || !ok(e.o.price) || !ok(e.u.price)) return ln;
    return { line: e.point, op: e.o.price, up: e.u.price, book: "FanDuel", src: "Latest line", cap: e.cap };
  }
  function nextRow(pid) {
    const rows = (D.rows[pid] || []).filter((r) => r.ko && !started(r.ko)).sort((a, b) => a.ko.localeCompare(b.ko));
    return rows[0] || null;
  }
  // This week's picks stay out of Graded until Tuesday (device time) after their game; the Live panel shows them as Settled meanwhile.
  // Only in account mode, where the Live panel exists to show them.
  const releaseAt = (ko) => { const d = new Date(ko), add = ((2 - d.getDay() + 7) % 7) || 7; return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime(); };
  const held = (p) => mode() === "acct" && !!window.STIX_LIVE && !!p.ko && started(p.ko) && releaseAt(p.ko) > now();
  function grade(p) {
    if (!started(p.ko)) return { st: "open" };
    const r = (D.rows[p.pid] || []).find((x) => x.gid === p.gid);
    const m = r ? r.m[p.mid] : null;
    const act = p.mid === "td" ? (window.STIX_TD ? window.STIX_TD.official(p.pid, r) : null) : m ? m.act : null;
    if (act != null) {
      if (act === p.line) return { st: "push", act };
      const over = act > p.line;
      return { st: (p.side === "o") === over ? "hit" : "miss", act };
    }
    if (r && r.final && r.played === false) return ruled(p, dflt(p, { st: "void", why: "did not play" }));
    if (r && r.final) return ruled(p, { st: "locked", why: "waiting for stats" });
    return { st: "locked", why: "in progress" };
  }
  function rerender() {
    const hp = (location.hash || "").split("/"), t = hp[1];
    // the main Signals page (no sub-page) also refreshes, so a pick just saved leaves its list (NFL Signals hide picked players)
    if ((t === "picks" || t === "player" || t === "guide" || t === "slots" || t === "log" || t === "account" || (t === "search" && !hp[2])) && typeof render === "function" && D) {
      const y = window.scrollY; render(); window.scrollTo(0, y);
    }
    showTab();
  }
  function showTab() {
    const a = document.getElementById("tab-picks");
    if (a) a.hidden = !(OPEN_SIGNUP || cfg() || (ACC() && ACC().signedIn()));
  }

  // ---------- account storage ----------
  // Database row <-> the pick shape the screens use.
  function fromRow(r) {
    const g = D && D.games[r.game_id];
    return { id: r.pick_key, pid: r.player_id, name: r.player_name, pos: r.pos, gid: r.game_id, wk: r.week, mid: r.market, side: r.side,
      line: r.line == null ? null : Number(r.line), odds: r.odds, book: r.book || "", src: r.line_label || (r.source === "Bet on DK" ? "Bet on DK" : r.source),
      cap: r.line_captured_at, units: r.units == null ? 1 : Number(r.units), ko: g ? g.ko : null, picked_utc: r.picked_at, updated_utc: r.updated_at };
  }
  function toRow(p, source) {
    // units is only sent for anytime-TD picks that carry one; otherwise the database keeps its own value (default 1).
    return { ...(p.mid === "td" && p.units != null ? { units: p.units } : {}), pick_key: p.id, game_id: p.gid, week: p.wk, player_id: p.pid, player_name: p.name, pos: p.pos || null, market: p.mid,
      side: p.side, line: p.line, odds: p.odds == null ? null : Math.round(p.odds), book: p.book || null, source,
      line_label: p.src || null, line_captured_at: p.cap || null };
  }
  // Admin rulings (supabase/021_prop_rulings.sql): when a finished game has no stat result for a prop, an admin can rule it Over or Under.
  // The ruling is about the prop, so it decides every user's pick on it; it is used only where there is no stat-based result.
  const ruleKey = (gid, pid, mid) => `${gid}|${pid}|${mid}`;
  async function loadRulings() {
    try {
      const r = await ACC().db("/rest/v1/prop_rulings?select=game_id,player_id,market,outcome&sport=eq.nfl&limit=5000");
      if (r.ok && Array.isArray(r.data)) { const m = {}; for (const x of r.data) m[ruleKey(x.game_id, x.player_id, x.market)] = x.outcome; AC.rulings = m; }
      if (AC.admin === null) { const a = await ACC().db("/rest/v1/rpc/is_admin", { method: "POST", body: {} }); if (a.ok) AC.admin = a.data === true; }
    } catch { /* rulings are optional; picks grade as before */ }
  }
  // Michael 2026-12-06: a player who did not play counts as 0, so an Under wins and an Over loses (instead of void). An admin ruling still wins.
  const dflt = (p, base) => (p.line > 0 ? { st: p.side === "u" ? "hit" : "miss", act: null, dflt: true, why: base.why } : base);
  const ruled = (p, base) => {
    const ru = AC.rulings[ruleKey(p.gid, p.pid, p.mid)];
    return ru === "over" || ru === "under" ? { st: (p.side === "o") === (ru === "over") ? "hit" : "miss", act: null, ruled: true } : base;
  };
  async function acLoad() {
    if (mode() !== "acct" || AC.loading) return;
    AC.loading = true;
    const uid = ACC().user().id;
    const r = await ACC().db("/rest/v1/picks?select=*&order=picked_at.asc");
    AC.loading = false;
    if (r.ok && Array.isArray(r.data)) { AC.picks = r.data.map(fromRow); AC.loaded = true; AC.err = ""; AC.uid = uid; AC.at = Date.now(); await loadRulings(); }
    else if (r.status !== 401) AC.err = `Couldn't load your picks: ${r.error}`;
    rerender();
    applyWanted();
  }

  // ---------- pick tapped before signing in ----------
  function wantedPick() {
    const w = lsGet(LS_WANT);
    return w && w.pid && w.mid && (w.side === "o" || w.side === "u") && Date.now() - (w.at || 0) < WANT_MAX_MS ? w : null;
  }
  const clearWanted = () => lsSet(LS_WANT, null);
  function wantedLabel() {
    const w = wantedPick();
    if (!w) return "";
    const p = playerById[w.pid], mk = mkt[w.mid];
    return `${p ? p.name : ""} ${w.mid === "td" ? "" : `${sideWord(w.side)} ${lineNum(w.line)}`} ${mk ? mk.label : ""}`.replace(/\s+/g, " ").trim();
  }
  function askSignIn(pid, mid, side, bet) { // bet: an anytime-TD tap, which carries its own price
    const r = nextRow(pid);
    const ln = !r ? null : mid === "td" ? bet : offerNow(pid, mid, r);
    if (!r || !ln || started(r.ko)) return;
    lsSet(LS_WANT, { pid, mid, side, gid: r.gid, line: ln.line, bet: mid === "td" ? bet : undefined, back: location.hash || "#/board", at: Date.now() });
    if (ACC().signedIn()) { location.hash = "#/picks"; return; } // signed in: the 21+ step comes next on the Picks tab
    if (window.STIX_WHATSNEW && window.STIX_WHATSNEW.open) window.STIX_WHATSNEW.open({ pick: wantedLabel() });
    else location.hash = "#/picks";
  }
  // Once the account is ready and its picks are loaded: save the remembered pick (never removes or flips an existing
  // same-side pick), then go back to the page the pick was tapped on.
  function applyWanted() {
    if (mode() !== "acct" || !AC.loaded || !D) return; // after a redirect sign-in the data file may not be loaded yet
    const w = wantedPick();
    if (!lsGet(LS_WANT)) return;
    clearWanted();
    if (!w) return;
    const r = nextRow(w.pid);
    const ln = r && r.gid === w.gid ? (w.mid === "td" ? w.bet : lineNow(r.m[w.mid])) : null;
    if (!ln || started(r.ko)) { AC.err = "Your pick wasn't saved: the game has started or the line is no longer posted."; rerender(); }
    else {
      const id = `${r.wk}|${w.pid}|${w.mid}`;
      const old = AC.picks.find((x) => x.id === id);
      if (w.mid === "td") { const pk = betPick(w.pid, "td", "o", w.bet); if (!old && pk) acSave(pk, pk.src); }
      else if (!old || old.side !== w.side) setPick(w.pid, w.mid, w.side, true);
    }
    if ((location.hash || "").startsWith("#/picks") && w.back && !w.back.startsWith("#/picks")) location.hash = w.back;
  }
  // Save (add or change) one pick. The screen updates right away; if the server refuses, it changes back and says why.
  async function acSave(pick, source) {
    const before = AC.picks;
    AC.picks = AC.picks.filter((p) => p.id !== pick.id).concat(Object.assign({}, pick, { saving: true }));
    AC.saving++; AC.err = ""; rerender();
    const r = await ACC().db("/rest/v1/picks?on_conflict=user_id,pick_key", { method: "POST", body: toRow(pick, source), prefer: "resolution=merge-duplicates,return=representation" });
    AC.saving--;
    if (r.ok && Array.isArray(r.data) && r.data[0]) AC.picks = AC.picks.filter((p) => p.id !== pick.id).concat(fromRow(r.data[0]));
    else { AC.picks = before; AC.err = `Pick not saved: ${r.error}`; }
    rerender();
    if (!AC.err) cheer(1);
  }
  async function acDelete(id) {
    const before = AC.picks;
    AC.picks = AC.picks.filter((p) => p.id !== id);
    AC.saving++; AC.err = ""; rerender();
    const r = await ACC().db(`/rest/v1/picks?pick_key=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=representation" });
    AC.saving--;
    if (!r.ok) { AC.picks = before; AC.err = `Pick not removed: ${r.error}`; }
    else if (Array.isArray(r.data) && r.data.length === 0) { AC.picks = before; AC.err = "Pick not removed (it may already be locked)."; }
    rerender();
  }

  // ---------- GitHub storage (original) ----------
  const b64e = (s) => btoa(unescape(encodeURIComponent(s)));
  const b64d = (s) => decodeURIComponent(escape(atob(s.replace(/\s/g, ""))));
  async function gh(method, body) {
    const c = cfg();
    return fetch(`https://api.github.com/repos/${c.repo}/contents/${FILE}`, {
      method, cache: "no-store",
      headers: Object.assign({ Authorization: `Bearer ${c.token}`, Accept: "application/vnd.github+json" }, body ? { "Content-Type": "application/json" } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  // Merge two lists: newest edit wins, but an edit made after kickoff never replaces one made before it.
  function merge(a, b) {
    const out = {};
    for (const p of [...a, ...b]) {
      const q = out[p.id];
      if (!q) { out[p.id] = p; continue; }
      const late = (x) => x.ko && x.updated_utc > x.ko;
      if (late(p) !== late(q)) { out[p.id] = late(p) ? q : p; continue; }
      if ((p.updated_utc || "") > (q.updated_utc || "")) out[p.id] = p;
    }
    return Object.values(out);
  }
  const same = (a, b) => JSON.stringify([...a].sort((x, y) => x.id.localeCompare(y.id))) === JSON.stringify([...b].sort((x, y) => x.id.localeCompare(y.id)));
  async function pull() {
    const r = await gh("GET");
    if (r.status === 404) { ST.sha = null; return []; }
    if (r.status === 401 || r.status === 403) throw new Error("GitHub rejected the key (expired, wrong repo, or missing Contents permission)");
    if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
    const j = await r.json();
    ST.sha = j.sha;
    const o = JSON.parse(b64d(j.content || "") || "{}");
    return Array.isArray(o.picks) ? o.picks : [];
  }
  async function push(list) {
    const body = { message: "Update picks", content: b64e(JSON.stringify({ version: 1, picks: list }, null, 1)) };
    if (ST.sha) body.sha = ST.sha;
    const r = await gh("PUT", body);
    if (r.status === 409 || r.status === 422) return false; // changed elsewhere since we read it
    if (r.status === 401 || r.status === 403) throw new Error("GitHub rejected the key (expired, or missing Contents write permission)");
    if (!r.ok) throw new Error(`GitHub returned ${r.status} while saving`);
    ST.sha = (await r.json()).content.sha;
    return true;
  }
  async function ghSync() {
    if (!cfg() || ST.syncing) return;
    ST.syncing = true; ST.err = ""; rerender();
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await pull();
        const merged = merge(remote, ST.picks);
        ST.picks = merged;
        if (same(merged, remote)) { ST.dirty = false; break; }
        if (await push(merged)) { ST.dirty = false; break; }
      }
      ST.synced = new Date().toISOString();
    } catch (e) { ST.err = e.message || String(e); }
    ST.syncing = false; saveCache(); rerender();
  }
  // Refresh whichever storage is in use (and keep the GitHub copy current while it exists on this device).
  function sync() { if (mode() === "acct") acLoad(); if (cfg()) ghSync(); }

  // Tells motion.js a pick was saved, so it can play its burst. Nothing about saving depends on it.
  const cheer = (n) => { try { window.dispatchEvent(new CustomEvent("stix:pick-added", { detail: { n } })); } catch (e) { /* effect only */ } };

  // ---------- making a pick ----------
  function setPick(pid, mid, side, fd) { // fd = a player-page pick: use FanDuel's line when it differs (offerNow)
    const r = nextRow(pid);
    if (!r) return;
    const ln = fd ? offerNow(pid, mid, r) : lineNow(r.m[mid]);
    if (!ln || started(r.ko)) return;
    const id = `${r.wk}|${pid}|${mid}`;
    const t = new Date().toISOString();
    const p = playerById[pid];
    const fresh = { id, pid, name: p.name, pos: p.pos, gid: r.gid, wk: r.wk, mid, side, line: ln.line, odds: side === "o" ? ln.op : ln.up,
      book: ln.book, src: ln.src, cap: ln.cap, ko: r.ko, picked_utc: t, updated_utc: t };
    if (mode() === "acct") {
      const old = AC.picks.find((x) => x.id === id);
      if (old && old.side === side) acDelete(id); // tap again = remove
      else acSave(fresh, "manual");
      return;
    }
    const old = ST.picks.find((x) => x.id === id);
    const pick = old && !old.deleted && old.side === side ? Object.assign({}, old, { deleted: true, updated_utc: t }) : fresh;
    ST.picks = ST.picks.filter((x) => x.id !== id).concat(pick);
    ST.dirty = true; saveCache(); rerender(); ghSync();
    if (!pick.deleted) cheer(1);
  }
  // A tap on a sportsbook bet button ("Bet on FanDuel") also saves the pick (only on devices where My picks is set up), at
  // the line and odds from the link. Never removes or flips silently: it always records the side that was tapped.
  function betPick(pid, mid, side, bet) {
    if (!bet || bet.line == null) return null;
    const r = nextRow(pid);
    if (!r || started(r.ko) || (bet.gid && bet.gid !== r.gid)) return null;
    const id = `${r.wk}|${pid}|${mid}`;
    const t = new Date().toISOString();
    const p = playerById[pid];
    const old = mid === "td" ? live().find((x) => x.id === id) : null; // tapping the price again keeps the units already set
    return { ...(old && old.units != null ? { units: old.units } : {}), id, pid, name: p.name, pos: p.pos, gid: r.gid, wk: r.wk, mid, side, line: bet.line, odds: bet.odds,
      book: bet.book || "DraftKings", src: bet.src || "Bet on DK", cap: bet.cap, ko: r.ko, picked_utc: t, updated_utc: t };
  }
  function recordBet(pid, mid, side, bet) {
    if (!enabled()) { if (offer()) askSignIn(pid, mid, side, bet); return; }
    const pick = betPick(pid, mid, side, bet);
    if (!pick) return;
    if (mode() === "acct") { acSave(pick, pick.src); return; }
    ST.picks = ST.picks.filter((x) => x.id !== pick.id).concat(pick);
    ST.dirty = true; saveCache(); ghSync(); cheer(1);
  }
  // Research "Add all to FanDuel slip": record every pick from one tap in a single save (one request for an account,
  // one GitHub sync), so they all go through before the phone switches to FanDuel. Same rules as recordBet per pick.
  function recordBets(list) {
    if (!enabled()) return 0;
    const picks = list.map((x) => betPick(x.pid, x.mid, x.side, x.bet)).filter(Boolean);
    if (!picks.length) return 0;
    const ids = new Set(picks.map((p) => p.id));
    if (mode() === "acct") { acSaveMany(picks, ids); return picks.length; }
    ST.picks = ST.picks.filter((x) => !ids.has(x.id)).concat(picks);
    ST.dirty = true; saveCache(); ghSync(); cheer(picks.length);
    return picks.length;
  }
  async function acSaveMany(picks, ids) {
    const before = AC.picks;
    AC.picks = AC.picks.filter((p) => !ids.has(p.id)).concat(picks.map((p) => Object.assign({}, p, { saving: true })));
    AC.saving++; AC.err = ""; rerender();
    const r = await ACC().db("/rest/v1/picks?on_conflict=user_id,pick_key", { method: "POST", body: picks.map((p) => toRow(p, p.src)), prefer: "resolution=merge-duplicates,return=representation" });
    AC.saving--;
    if (r.ok && Array.isArray(r.data)) {
      const got = r.data.map(fromRow), gotIds = new Set(got.map((p) => p.id));
      AC.picks = AC.picks.filter((p) => !gotIds.has(p.id)).concat(got);
    } else { AC.picks = before; AC.err = `Picks not saved: ${r.error}`; }
    rerender();
    if (!AC.err) cheer(picks.length);
  }
  // Long-press edit (pickedit.js): change the line and price of an open pick, e.g. after getting a better number at another book.
  // The pick keeps its side, game and pick time; its label becomes "Edited" and the old capture time is dropped, since the new number
  // did not come from a captured line. The database refuses the change once the game has started.
  function editPickInfo(id) {
    const acct = mode() === "acct";
    const old = acct ? AC.picks.find((x) => x.id === id) : ST.picks.find((x) => x.id === id && !x.deleted);
    if (!old || old.saving || started(old.ko)) return null;
    const mk = mkt[old.mid];
    const td = old.mid === "td";
    return { title: `${old.name} · ${mk ? mk.label : old.mid}`, priceOnly: td, units: td ? stake(old) : null, sub: (td ? `Currently ${oddsTxt(old.odds)} · ${stake(old)} u` : `${sideWord(old.side)} · currently ${lineNum(old.line)} ${oddsTxt(old.odds)}`).trim(), line: old.line, odds: old.odds,
      save(line, odds, u) {
        const cur = acct ? AC.picks.find((x) => x.id === id) : ST.picks.find((x) => x.id === id && !x.deleted);
        if (!cur || started(cur.ko)) return;
        const t = new Date().toISOString(), repriced = line !== Number(cur.line) || odds !== (cur.odds == null ? null : Number(cur.odds));
        // A units-only change keeps the pick's label, capture time and source.
        const next = Object.assign({}, cur, { line, odds, updated_utc: t }, repriced ? { src: "Edited", cap: null } : {}, u != null ? { units: u } : {});
        if (acct) { acSave(next, !repriced && (cur.src === "Bet on DK" || cur.src === "Bet on FD") ? cur.src : "manual"); return; }
        ST.picks = ST.picks.filter((x) => x.id !== id).concat(next);
        ST.dirty = true; saveCache(); rerender(); ghSync();
      } };
  }
  if (window.STIX_PICKEDIT) window.STIX_PICKEDIT.register("nfl", editPickInfo);
  function removePick(id) {
    if (mode() === "acct") { const old = AC.picks.find((p) => p.id === id); if (old && !started(old.ko)) acDelete(id); return; }
    const old = ST.picks.find((p) => p.id === id);
    if (!old || old.deleted || started(old.ko)) return;
    ST.picks = ST.picks.filter((p) => p.id !== id).concat(Object.assign({}, old, { deleted: true, updated_utc: new Date().toISOString() }));
    ST.dirty = true; saveCache(); rerender(); ghSync();
  }

  // ---------- player page box ----------
  function box(pid, mid) {
    if (!enabled() && !offer()) return "";
    if (offer()) {
      const r = nextRow(pid);
      if (!r) return "";
      const ln = offerNow(pid, mid, r);
      const mk = mkt[mid];
      if (!ln) return "";
      const b = (s) => `<button class="pk-btn" data-pick="${s}" data-pid="${esc(pid)}" data-pmid="${esc(mid)}">${sideWord(s)} ${lineNum(ln.line)}</button>`;
      return `<div class="pickbox"><div class="pk-h"><div><b>Week ${r.wk} · ${esc(rowGame(r))} · ${esc(mk.label)}</b><div class="muted small">${fmtTime(r.ko)} · ${esc(ln.book)}</div></div>
        <div class="pk-line"><b>${lineNum(ln.line)}</b></div></div><div class="pk-btns">${b("o")}${b("u")}</div><span class="muted small">Tap to save a pick to My picks (free account).</span></div>`;
    }
    const r = nextRow(pid);
    const mk = mkt[mid];
    if (!r) {
      // No game left to pick: show this market's most recent pick (locked or graded) if there is one.
      const last = live().filter((p) => p.pid === pid && p.mid === mid).sort((a, b) => (b.ko || "").localeCompare(a.ko || ""))[0];
      if (!last) return `<div class="pickbox"><span class="muted small">No upcoming game to pick.</span></div>`;
      const g = grade(last);
      const res = { hit: "Hit", miss: "Miss", push: "Push", void: "Void" }[g.st] || (g.why ? g.why : "");
      return `<div class="pickbox"><span class="small">Your week ${last.wk} pick: <b>${sideWord(last.side)} ${lineNum(last.line)}</b> ${oddsTxt(last.odds)} (${esc(last.src)}, ${esc(last.book)}) · 🔒 locked${res ? ` · ${esc(res)}` : ""}${g.act != null ? ` · actual ${lineNum(g.act)}` : ""}</span></div>`;
    }
    const id = `${r.wk}|${pid}|${mid}`;
    const mine = live().find((p) => p.id === id);
    const ln = offerNow(pid, mid, r);
    const head = `<div class="pk-h"><div><b>Week ${r.wk} · ${esc(rowGame(r))} · ${esc(mk.label)}</b><div class="muted small">${fmtTime(r.ko)}${ln ? ` · ${esc(ln.book)}` : ""}</div></div>
      ${ln ? `<div class="pk-line"><b>${lineNum(ln.line)}</b></div>` : ""}</div>`;
    if (!ln) return `<div class="pickbox">${head}<p class="muted small">No line posted yet for this market. Pick buttons appear once one is captured.</p></div>`;
    const btn = (s) => {
      const on = mine && mine.side === s;
      return `<button class="pk-btn ${on ? "on" : ""}" data-pick="${s}" data-pid="${esc(pid)}" data-pmid="${esc(mid)}" ${mine && mine.saving ? "disabled" : ""}>${on ? "✓ " : ""}${sideWord(s)} ${lineNum(on ? mine.line : ln.line)}</button>`;
    };
    let note = "";
    if (mine) {
      note = `<span class="small">Saved: <b>${sideWord(mine.side)} ${lineNum(mine.line)}</b> ${oddsTxt(mine.odds)} (${esc(mine.src)}, ${esc(mine.book)})${mine.line !== ln.line ? ` · line now ${lineNum(ln.line)}; tap the other side, or remove and re-add, to take the new line` : ""}</span>`;
    }
    return `<div class="pickbox">${head}<div class="pk-btns">${btn("o")}${btn("u")}</div>${note} ${saveBadge()}</div>`;
  }
  // Inside the "Bet on FanDuel" box (app.js betBox): checkbox "Save to My picks" (on by default, remembered per browser) and
  // the pick saved for this player/market, with a Remove link. Empty on devices without My picks.
  function fdOptions(pid, mid) {
    // Free visitors (offer mode, not signed in / 21+ not done) get the same checkbox, so the Bet box is the one section for them
    // too; a tap with it ticked remembers the pick and asks them to sign in (recordBet). No saved-pick note until they can save.
    if (!enabled()) {
      if (!offer()) return { label: "", note: "" };
      let on0 = true; try { on0 = localStorage.getItem("stix_fd_save") !== "0"; } catch (e) { /* default on */ }
      return { label: `<label class="betsave"><input type="checkbox" id="fd-save" ${on0 ? "checked" : ""}> Save to My picks</label>`, note: "" };
    }
    const r = nextRow(pid);
    const id = r ? `${r.wk}|${pid}|${mid}` : null;
    const mine = id ? live().find((p) => p.id === id) : null;
    let on = true; try { on = localStorage.getItem("stix_fd_save") !== "0"; } catch (e) { /* default on */ }
    const note = mine ? `<div class="betnote small">Saved: <b>${betTxt(mine)}</b> ${oddsTxt(mine.odds)} (${esc(mine.src)}, ${esc(mine.book)}) <button class="betrm" data-del="${esc(id)}" ${mine.saving ? "disabled" : ""}>Remove</button> ${saveBadge()}</div>` : "";
    return { label: `<label class="betsave"><input type="checkbox" id="fd-save" ${on ? "checked" : ""}> Save to My picks</label>`, note };
  }
  function saveBadge() {
    if (mode() === "acct") {
      if (AC.saving) return `<span class="muted small">· saving…</span>`;
      if (AC.err) return `<span class="small pk-err">· ${esc(AC.err)}</span>`;
      return "";
    }
    if (ST.syncing) return `<span class="muted small">· saving…</span>`;
    if (ST.err) return `<span class="small pk-err">· not saved to GitHub yet (${esc(ST.err)}) <a href="#/picks">details</a></span>`;
    if (ST.dirty) return `<span class="muted small">· waiting to save</span>`;
    return "";
  }

  // ---------- Picks tab ----------
  function setupView() {
    const owner = (D.repo || "").split("/")[0];
    return `<div class="panel"><h3>Set up My picks on this device</h3><div class="body">
      <p class="small">Picks are saved to a private GitHub repo that only you can open. Enter the repo and your key once on each device you use.
      The key stays in this browser only. Other people using the app don't see the Picks tab or the pick buttons.</p>
      <form id="pk-setup" class="pk-form">
        <label>Picks repo <input id="pk-repo" placeholder="${esc(owner || "your-name")}/stix-picks" value="${esc(owner ? owner + "/stix-picks" : "")}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label>Key (fine-grained token) <input id="pk-token" type="password" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <button type="submit">Save and connect</button> <span id="pk-msg" class="small pk-err"></span>
      </form></div></div>`;
  }
  // Result of one pick in units (each pick = 1 unit) at the odds saved with it.
  // Win pays at those American odds, loss = −1 u, push / void = 0. Missing odds → not counted (labeled, never guessed).
  function profit(p, g) {
    if (g.st === "push" || g.st === "void") return 0;
    if (g.st !== "hit" && g.st !== "miss") return null;
    if (g.st === "miss") return -stake(p);
    const o = Number(p.odds);
    if (!p.odds || !isFinite(o) || o === 0) return null;
    return stake(p) * (o > 0 ? o / 100 : 100 / -o);
  }
  const units = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} u`);
  const dollarTxt = (d) => `${d > 0 ? "+" : d < 0 ? "−" : ""}$${Math.abs(d).toFixed(2)}`;
  const both = (v, u) => (v == null ? "—" : `${units(v)} (${dollarTxt(v * u)})`);
  // Admin only: when a game is over and a pick has no Hit or Miss, rule it (the same buttons as the CFB side). Hit/Miss is for THIS pick's side.
  function ruleBtns(p, g) {
    if (mode() !== "acct" || AC.admin !== true || !g) return "";
    const d = `data-pkrule-gid="${esc(p.gid)}" data-pkrule-pid="${esc(p.pid)}" data-pkrule-name="${esc(p.name)}" data-pkrule-mid="${esc(p.mid)}" data-pkrule-side="${esc(p.side)}"`;
    if (g.ruled) return `<div class="small pk-rule"><button class="gchip" data-pkrule="clear" ${d}>Clear ruling</button></div>`;
    if (g.st === "void" || g.dflt || (g.st === "locked" && g.why === "waiting for stats")) return `<div class="small pk-rule"><span class="muted">Admin:</span> <button class="gchip" data-pkrule="hit" ${d}>Rule Hit</button> <button class="gchip" data-pkrule="miss" ${d}>Rule Miss</button></div>`;
    return "";
  }
  async function ruleClick(b) {
    const gid = b.dataset.pkruleGid, pid = b.dataset.pkrulePid, name = b.dataset.pkruleName, mid = b.dataset.pkruleMid, side = b.dataset.pkruleSide, what = b.dataset.pkrule;
    if (b.disabled) return;
    const lbl = mkt[mid] ? mkt[mid].label.toLowerCase() : mid;
    let outcome = null;
    if (what !== "clear") {
      outcome = (what === "hit") === (side === "o") ? "over" : "under"; // Hit on an Over = the Over hit; Miss on an Over = the Under hit; and so on
      if (!window.confirm(`Rule ${name}'s ${lbl} prop: the ${outcome === "over" ? "Over" : "Under"} hit? This decides every user's pick on it (${outcome === "over" ? "Overs hit, Unders miss" : "Unders hit, Overs miss"}). You can clear it later.`)) return;
    } else if (!window.confirm(`Clear the ruling on ${name}? Their picks go back to Void / waiting for stats.`)) return;
    b.disabled = true;
    const r = await ACC().db(`/rest/v1/rpc/${what === "clear" ? "admin_clear_ruling" : "admin_rule_prop"}`, { method: "POST",
      body: what === "clear" ? { p_sport: "nfl", p_game: gid, p_player: pid, p_market: mid } : { p_sport: "nfl", p_game: gid, p_player: pid, p_market: mid, p_outcome: outcome } });
    if (r.ok) { const m = { ...AC.rulings }; if (outcome) m[ruleKey(gid, pid, mid)] = outcome; else delete m[ruleKey(gid, pid, mid)]; AC.rulings = m; }
    else window.alert(`Couldn't save the ruling: ${r.error || "try again"}`);
    rerender();
  }
  document.addEventListener("click", (e) => { const b = e.target && e.target.closest ? e.target.closest("[data-pkrule]") : null; if (b) ruleClick(b); });
  function row(p, g, readOnly) {
    const mk = mkt[p.mid];
    const gm = D.games[p.gid];
    const vs = gm ? `${gm.away} @ ${gm.home}` : p.gid;
    const chip = { hit: `<span class="pk-res hit">Hit</span>`, miss: `<span class="pk-res miss">Miss</span>`, push: `<span class="pk-res">Push</span>`, void: `<span class="pk-res">Void</span>` }[g.st] || "";
    const right = g.st === "open" && !readOnly ? `<button class="pk-del" data-del="${esc(p.id)}" aria-label="Remove pick" title="Remove" ${p.saving ? "disabled" : ""}>✕</button>` : chip || `<span class="muted small">${esc(g.why || (g.st === "open" ? "open" : ""))}</span>`;
    const pl = profit(p, g);
    return `<div class="pk-row"><div><a class="pname" href="#/player/${esc(p.pid)}">${esc(p.name)}</a> · ${esc(mk ? mk.label : p.mid)} <span class="muted small">W${p.wk} ${esc(vs)} · ${fmtTime(p.ko)}</span>
      <div class="small">${g.st === "open" && !readOnly && !p.saving ? `<span class="pk-edit" data-pkedit="${esc(p.id)}" data-pkedit-side="nfl" role="button" tabindex="0" aria-label="Hold to edit ${p.mid === "td" ? "price and units" : "line and price"}" title="Hold to edit ${p.mid === "td" ? "price and units" : "line and price"}">` : "<span>"}<b>${betTxt(p)}</b> ${oddsTxt(p.odds)}${stakeTxt(p) ? ` · <b>${stakeTxt(p)}</b>` : ""} <span class="muted">(${esc(p.src)}, ${esc(p.book)})</span></span>${g.act != null ? ` · ${p.mid === "td" ? "TDs" : "actual"} <b>${lineNum(g.act)}</b>` : ""}${g.st === "void" ? ` <span class="muted">· ${esc(g.why)}</span>` : ""}${g.ruled ? ` <span class="muted">· ruled by admin</span>` : ""}${g.dflt ? ` <span class="muted">· did not play, counted as 0</span>` : ""}${["hit", "miss", "push", "void"].includes(g.st) ? ` · <span class="${pl > 0 ? "pk-up" : pl < 0 ? "pk-down" : "muted"}">${pl == null ? "P/L n/a (no odds saved)" : both(pl, unitFor(p))}</span>` : ""}${logged() ? ` <span class="muted">· $${unitFor(p).toFixed(2)} unit</span>` : ""}${p.saving ? ` <span class="muted">· saving…</span>` : ""}</div>${ruleBtns(p, g)}</div>${right}</div>`;
  }
  function rec(list) {
    const c = { hit: 0, miss: 0, push: 0 };
    for (const x of list) if (c[x.g.st] != null) c[x.g.st]++;
    const n = c.hit + c.miss;
    let pl = 0, noOdds = 0, usd = 0, stk = 0;
    for (const x of list) { const v = profit(x.p, x.g); if (v == null) { if (x.g.st === "hit") noOdds++; } else { pl += v; usd += v * unitFor(x.p); if (x.g.st === "hit" || x.g.st === "miss") stk += stake(x.p); } }
    return { txt: `${c.hit}–${c.miss}–${c.push}`, pct: n ? `${Math.round((c.hit / n) * 100)}%` : "—", n: c.hit + c.miss + c.push, pl, usd, noOdds, bets: list.length, stk };
  }
  function picksView(list, statusTxt, lockNote) {
    const full = list.map((p) => ({ p, g: grade(p) })).sort((a, b) => (a.p.ko || "").localeCompare(b.p.ko || "") || a.p.name.localeCompare(b.p.name));
    const sunMode = isSun(), dayRows = full.filter((x) => isDay(x.p.ko)), nToday = dayRows.length;
    const slotBtns = sunMode ? SLOTS.map(([k, l]) => [k, l, dayRows.filter((x) => slotOf(x.p.ko) === k).length]).filter((x) => x[2] > 0) : [];
    if (sunMode && TD.on && !TD.slot) TD.on = false; // a leftover plain Today from a non-Sunday visit
    const dash = mode() === "acct" && !!window.STIX_DASH && window.STIX_DASH.on();
    if (dash && !sunMode) TD.on = false;
    const all = TD.on ? full.filter((x) => isToday(x.p.ko)) : full;
    const open = all.filter((x) => x.g.st === "open");
    const inLive = window.STIX_LIVE ? window.STIX_LIVE.pickIds() : new Set(); // in-progress picks are shown in the Live panel instead
    const lockedOf = (a) => a.filter((x) => x.g.st === "locked" && !inLive.has(x.p.id) && !held(x.p));
    const locked = lockedOf(all);
    const nHeld = all.filter((x) => held(x.p) && x.g.st !== "open").length; // this week's picks: shown in the Live panel until Tuesday
    const graded = all.filter((x) => ["hit", "miss", "push", "void"].includes(x.g.st) && !held(x.p)).reverse();
    let R = rec(graded);
    // Today: the cards count today's decided picks, including ones still held out of Graded (same as the Live panel's Settled line)
    if (TD.on && mode() === "acct" && window.STIX_LIVE && window.STIX_LIVE.settled) { try { const L = window.STIX_LIVE.settled(); L.usd = L.each.reduce((s, x) => s + x.units * unitFor(AC.picks.find((p) => p.id === x.id)), 0); R = L; } catch (e) { console.error("today totals failed", e); } }
    let h = `<div class="pk-filter" role="group" aria-label="Filter picks"><button type="button" class="pk-fbtn${TD.on ? "" : " on"}" data-pkf="all" aria-pressed="${!TD.on}">All</button>${sunMode ? slotBtns.map(([k, l, n]) => `<button type="button" class="pk-fbtn${TD.on && TD.slot === k ? " on" : ""}" data-pkf="${k}" aria-pressed="${TD.on && TD.slot === k}">${l} (${n})</button>`).join("") : `<button type="button" class="pk-fbtn${TD.on ? " on" : ""}" data-pkf="today" aria-pressed="${TD.on}">Today (${nToday})</button>`}</div>`;
    // Locked-in arbs (arbs.js) add their units to Profit / loss; record and hit rate stay picks only.
    let AR = null; if (mode() === "acct" && window.STIX_ARBS) { try { AR = window.STIX_ARBS.summary(TD.on, TD.on ? isToday : null); } catch (e) { console.error("arb totals failed", e); } }
    const arbIn = !!(AR && AR.counted);
    const plU = (R.bets ? R.pl : 0) + (arbIn ? AR.units : 0), any = !!R.bets || arbIn;
    // ROI = profit / units staked (the pick's units per won or lost pick with saved odds, plus the stake on arbs that have a result).
    const stkU = (R.stk || 0) + (arbIn ? AR.stakeU : 0), roi = stkU > 0 ? (plU / stkU) * 100 : null;
    const pctTxt = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`, upDn = (v) => (v > 0 ? "pk-up" : v < 0 ? "pk-down" : "");
    const plSub = arbIn ? dollarTxt((R.bets ? R.usd : 0) + AR.dollars) : R.bets ? `${dollarTxt(R.usd)} ${logged() ? "at each pick's unit size" : `at $${unit().toFixed(2)}/unit`}` : "";
    const arbSub = AR && AR.n ? `<a href="#/arb/mine">Arbs ›</a> ${AR.n}${arbIn ? ` · ${units(AR.units).replace(" u", "u")}` : ""}${AR.pending ? ` · ${AR.pending} pending` : ""}` : "";
    h += `<div class="pk-stats pk-slim"><div class="pk-stat"><span>Record</span><b>${R.txt}</b></div><div class="pk-stat"><span>Hit rate</span><b>${R.pct}</b></div>
      <div class="pk-stat"><span>P/L</span><b class="${any ? upDn(plU) : ""}">${any ? units(plU).replace(" u", "u") : "—"}</b></div><div class="pk-stat"><span>ROI</span><b class="${roi != null ? upDn(roi) : ""}">${roi != null ? pctTxt(roi) : "—"}</b></div></div>`;
    if (plSub || arbSub) h += `<p class="small muted pk-sub">${plSub}${plSub && arbSub ? " · " : ""}${arbSub}</p>`;
    if (AR && AR.err) h += `<p class="small pk-err">${esc(AR.err)} The profit above is picks only.</p>`;
    if (TD.on && !all.length) h += `<p class="muted small">No picks for games today.</p>`;
    const history = `<details class="panel pk-graded" ${ST.gradedOpen ? "open" : ""}><summary><b>Graded (${graded.length})</b> <span class="muted small">· tap to show${nHeld ? ` · ${nHeld} from this week move here Tuesday` : ""}</span></summary><div class="body">${graded.length ? graded.map((x) => row(x.p, x.g)).join("") : `<p class="muted small">Graded picks appear here once the game's stats are published.</p>`}</div></details>`;
    // Phones: the dashboard replaces the filter, cards and Open / Locked lists; graded history stays underneath.
    if (dash) { try { return window.STIX_DASH.html() + history; } catch (e) { console.error("dashboard failed; showing the list view", e); } }
    const sec = (title, l, empty, note) => `<div class="panel"><h3>${title} (${l.length})</h3><div class="body">${l.length && note ? note : ""}${l.length ? l.map((x) => row(x.p, x.g)).join("") : `<p class="muted small">${empty}</p>`}</div></div>`;
    if (mode() === "acct" && window.STIX_LIVE) { try { h += window.STIX_LIVE.panel(); } catch (e) { console.error("live panel failed", e); } }
    const nShare = full.filter((x) => x.g.st === "open").length + lockedOf(full).length + inLive.size; // sharing is not affected by the Today filter
    if (nShare && window.STIX_SHARE && window.STIX_SHARE.openPicks) h += `<p class="pk-sharerow"><button id="pk-share" class="sh-main" type="button">Share this week's picks (${nShare})</button></p>`;
    const editHint = `<p class="muted small pk-edit-hint">Got a better number at another book? Hold a pick's line to edit the line and price. On anytime TD bets you can change the units too.</p>`;
    h += sec("Open · you can change these until kickoff", open, "No open picks. Open a player page and tap Over or Under.", editHint);
    h += sec("Locked · game started", locked, "Picks move here at kickoff. They can't be changed or removed after that.");
    h += history;
    h += `<p class="muted small">Picks are graded against the line saved when you made the pick (a Mon / Thu / Sun AM snapshot, a line check, or the pre-game line), not the app's graded line.
      Over hits when the actual stat is above that line; equal = push; a player who doesn't play = void. ${lockNote}</p>`;
    return h;
  }
  // Open + locked picks (not yet graded), in kickoff order, as an image to share.
  function sharePicks() {
    const list = live().map((p) => ({ p, g: grade(p) })).filter((x) => x.g.st === "open" || x.g.st === "locked")
      .sort((a, b) => (a.p.ko || "").localeCompare(b.p.ko || "") || a.p.name.localeCompare(b.p.name))
      .map((x) => Object.assign({}, x.p, { locked: x.g.st === "locked" }));
    try { window.STIX_SHARE.openPicks(list); } catch (err) { console.error("picks share failed", err); }
  }
  // What the phone dashboard (picksdash.js) needs from here: the all-time record, arbs, and picks not in the live rows.
  function dashData() {
    const full = live().map((p) => ({ p, g: grade(p) })).sort((a, b) => (a.p.ko || "").localeCompare(b.p.ko || "") || a.p.name.localeCompare(b.p.name));
    const graded = full.filter((x) => ["hit", "miss", "push", "void"].includes(x.g.st) && !held(x.p));
    const R = rec(graded);
    let AR = null, AT = null;
    if (mode() === "acct" && window.STIX_ARBS) { try { AR = window.STIX_ARBS.summary(false, null); AT = window.STIX_ARBS.summary(true, TD.on ? isToday : isDay); } catch (e) { console.error("arb totals failed", e); } }
    const arbIn = !!(AR && AR.counted);
    const plSub = arbIn ? dollarTxt((R.bets ? R.usd : 0) + AR.dollars) : R.bets ? `${dollarTxt(R.usd)} ${logged() ? "at each pick's unit size" : `at $${unit().toFixed(2)}/unit`}` : "";
    const arbSub = AR && AR.n ? `<a href="#/arb/mine">Arbs ›</a> ${AR.n}${arbIn ? ` · ${units(AR.units).replace(" u", "u")}` : ""}${AR.pending ? ` · ${AR.pending} pending` : ""}` : "";
    const inLive = window.STIX_LIVE.pickIds();
    return {
      overall: { txt: R.txt, pct: R.pct, pl: (R.bets ? R.pl : 0) + (arbIn ? AR.units : 0), stk: (R.stk || 0) + (arbIn ? AR.stakeU : 0) },
      sub: `${plSub}${plSub && arbSub ? " · " : ""}${arbSub}${AR && AR.err ? ` <span class="pk-err">${esc(AR.err)}</span>` : ""}`,
      arbToday: AT && AT.counted ? AT : null,
      open: full.filter((x) => x.g.st === "open"),
      locked: full.filter((x) => x.g.st === "locked" && !inLive.has(x.p.id) && !held(x.p)),
      nShare: window.STIX_SHARE && window.STIX_SHARE.openPicks ? full.filter((x) => x.g.st === "open").length + full.filter((x) => x.g.st === "locked" && !inLive.has(x.p.id) && !held(x.p)).length + inLive.size : 0,
      filter: isSun() ? sundayFilter(full) : "",
    };
  }
  function sundayFilter(full) {
    const dayRows = full.filter((x) => isDay(x.p.ko));
    const btns = SLOTS.map(([k, l]) => [k, l, dayRows.filter((x) => slotOf(x.p.ko) === k).length]).filter((x) => x[2] > 0);
    if (!btns.length) return "";
    return `<div class="pk-filter" role="group" aria-label="Filter picks"><button type="button" class="pk-fbtn${TD.on ? "" : " on"}" data-dxf="all" aria-pressed="${!TD.on}">All</button>${btns.map(([k, l, n]) => `<button type="button" class="pk-fbtn${TD.on && TD.slot === k ? " on" : ""}" data-dxf="${k}" aria-pressed="${TD.on && TD.slot === k}">${l} (${n})</button>`).join("")}</div>`;
  }
  // Delegated: the dashboard is redrawn by live.js every 30 s, so buttons are not bound one by one.
  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest ? e.target.closest("[data-dxf]") : null; if (!b) return;
    const k = b.dataset.dxf; TD.on = k !== "all"; TD.slot = TD.on ? k : null; rerender();
  });
  function ghView() {
    const st = ST.syncing ? "Saving…" : ST.err ? `<span class="pk-err">Not synced: ${esc(ST.err)}</span> <button id="pk-retry">Retry</button>` :
      ST.dirty ? "Waiting to save" : ST.synced ? `Synced with GitHub ${ago(ST.synced)}` : "Not synced yet";
    return picksView(ST.picks.filter((p) => !p.deleted), st, "Locking uses this device's clock and the scheduled kickoff.") +
      `<p class="small"><button id="pk-off">Turn off My picks on this device</button> <span class="muted">Removes the key and local copy from this browser. Your picks stay in your GitHub repo.</span></p>`;
  }
  // Earlier picks still saved in GitHub on this device, shown read-only while signed in (until they're imported).
  function ghLegacy() {
    const old = ST.picks.filter((p) => !p.deleted);
    if (!cfg() || !old.length) return "";
    const rows = old.map((p) => ({ p, g: grade(p) })).sort((a, b) => (b.p.ko || "").localeCompare(a.p.ko || "")).map((x) => row(x.p, x.g, true)).join("");
    return `<details class="panel ac-legacy"><summary><b>Earlier picks saved to GitHub (${old.length})</b> <span class="muted small">· not in your account yet; importing them is the next update</span></summary><div class="body">${rows}</div></details>`;
  }
  // Picks tab for visitors who aren't signed in (Michael, 2026-11-28): an empty record, a short "what is this tab" pop-up (shown once per
  // browser, and from the "What is this tab?" link), then the sign-in screen. No one's real picks are shown here.
  const INTRO_KEY = "stix_picks_intro";
  const introSeen = () => { try { return localStorage.getItem(INTRO_KEY) === "1"; } catch (e) { return !!window.__stixPkIntro; } };
  function closeIntro() {
    const ov = document.getElementById("pk-intro-ov"); if (ov) ov.remove();
    document.body.classList.remove("wn-lock"); window.__stixPkIntro = true;
    try { localStorage.setItem(INTRO_KEY, "1"); } catch (e) { /* once per page load */ }
  }
  function openIntro() {
    if (document.getElementById("pk-intro-ov")) return;
    const ov = document.createElement("div");
    ov.id = "pk-intro-ov"; ov.className = "share-ov";
    ov.innerHTML = `<div class="share-box wn-box su-box" role="dialog" aria-modal="true" aria-labelledby="pk-intro-t">
      <div class="wn-h"><b id="pk-intro-t">What's the Picks tab?</b><button type="button" class="nw-x wn-x" aria-label="Close">✕</button></div>
      <p class="small pk-intro-p"><b>Test a signal before you put real money on it.</b> Tap <b>Over</b> or <b>Under</b> on any player page to save a pick, then see how it does with no money at risk.</p>
      <ul class="su-list pk-intro-l"><li><b>Live tracking:</b> once the games start, each pick shows its stat as it happens and whether it's on pace to hit.</li>
        <li>Picks lock at kickoff and are graded for you; your record and profit (in units) build up here.</li>
        <li>Only you can see your picks.</li></ul>
      <div class="pk-intro-shot"><img src="welcome/picks-inprogress.jpg" alt="Example Picks tab on game day: record, hit rate, profit, and settled picks marked Hit" loading="lazy"></div>
      <p class="small muted pk-intro-cap">Example: the Picks tab on game day, with live and settled picks and the running record.</p>
      <button type="button" class="wn-ok pk-intro-go">Got it</button>
    </div>`;
    document.body.appendChild(ov); document.body.classList.add("wn-lock");
    ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest(".wn-x") || e.target.closest(".pk-intro-go")) closeIntro(); });
  }
  function signedOutView(acc) {
    // Waits while another pop-up (What's new, sign-in) is open, so two never stack; gives up if they leave the Picks tab.
    if (!introSeen() && !window.__stixPkIntroWait) {
      let tries = 0;
      window.__stixPkIntroWait = setInterval(() => {
        const gone = ++tries > 120 || introSeen() || ACC().signedIn() || !document.querySelector("#pk-whatis");
        if (gone) { clearInterval(window.__stixPkIntroWait); window.__stixPkIntroWait = null; return; }
        if (document.querySelector(".share-ov, #wn-ov, #su-ov")) return;
        clearInterval(window.__stixPkIntroWait); window.__stixPkIntroWait = null; openIntro();
      }, 700);
    }
    return `<div class="pk-stats pk-slim"><div class="pk-stat"><span>Record</span><b>0–0–0</b></div><div class="pk-stat"><span>Hit rate</span><b>—</b></div>
      <div class="pk-stat"><span>P/L</span><b>—</b></div><div class="pk-stat"><span>ROI</span><b>—</b></div></div>
      <p class="small"><a href="#/picks" id="pk-whatis">What is this tab?</a></p>` + (acc.gate() || "");
  }
  function view() {
    const acc = ACC();
    if (acc && acc.signedIn()) {
      const g = acc.gate();
      if (g) return g;
      if (!AC.loaded) { if (!AC.loading) setTimeout(acLoad, 0); return `<p class="muted pad">Loading your picks…</p>`; }
      const st = AC.saving ? "Saving…" : AC.err ? `<span class="pk-err">${esc(AC.err)}</span> <button id="pk-retry">Retry</button>` : "Saved to your account";
      // the Picks tab only shows a save message when something went wrong (an edit or remove the server refused), so the pick doesn't just snap back silently
      return (AC.err ? `<p class="small">${st}</p>` : "") + picksView(AC.picks, st, "Locks are enforced by the Stix server at the scheduled kickoff, so a device's clock can't change them.") + ghLegacy();
    }
    if (acc && !acc.signedIn()) return signedOutView(acc);
    if (cfg()) return (acc ? `<div class="panel ac"><div class="body"><p class="small"><b>New:</b> sign in with your email to keep your picks in a Stix account, on every device. <a href="#/picks" id="pk-goacct">Sign in</a></p></div></div>` : "") + ghView();
    return acc ? acc.gate() || "" : setupView();
  }

  function bind(tab) {
    showTab();
    // Opening the Picks tab refreshes from the account (at most every 15 s), so picks made on another device show up.
    if (tab === "picks" && mode() === "acct" && AC.loaded && !AC.saving && Date.now() - AC.at > 15000) acLoad();
    if (ACC()) ACC().bind();
    if (window.STIX_LIVE) { try { window.STIX_LIVE.bind(tab); } catch (e) { console.error("live bind failed", e); } }
    document.querySelectorAll(".pk-graded").forEach((d) => d.addEventListener("toggle", () => { ST.gradedOpen = d.open; }));
    document.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
      const a = [b.dataset.pid, b.dataset.pmid, b.dataset.pick];
      if (enabled()) setPick(a[0], a[1], a[2], true); else if (offer()) askSignIn(...a);
    }));
    const fs = document.getElementById("fd-save");
    if (fs) fs.addEventListener("change", () => { try { localStorage.setItem("stix_fd_save", fs.checked ? "1" : "0"); } catch (e) { /* not remembered */ } });
    document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => removePick(b.dataset.del)));
    document.querySelectorAll("[data-pkf]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.pkf, on = k !== "all", slot = k === "today" || k === "all" ? null : k; if (on !== TD.on || slot !== TD.slot) { TD.on = on; TD.slot = slot; rerender(); } }));
    const rt = document.getElementById("pk-retry"); if (rt) rt.addEventListener("click", sync);
    const sh = document.getElementById("pk-share");
    if (sh) sh.addEventListener("click", sharePicks);
    const wi = document.getElementById("pk-whatis");
    if (wi) wi.addEventListener("click", (e) => { e.preventDefault(); openIntro(); });
    const ga = document.getElementById("pk-goacct");
    if (ga) ga.addEventListener("click", (e) => { e.preventDefault(); signInWanted = true; rerender(); });
    const off = document.getElementById("pk-off");
    if (off) off.addEventListener("click", () => { if (confirm("Turn off My picks on this device? Your picks stay saved in your GitHub repo.")) { lsSet(LS_CFG, null); lsSet(LS_CACHE, null); ST.picks = []; ST.dirty = false; ST.synced = null; ST.err = ""; rerender(); } });
    const f = document.getElementById("pk-setup");
    if (f) f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const repo = document.getElementById("pk-repo").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/+$/, "");
      const token = document.getElementById("pk-token").value.trim();
      const msg = document.getElementById("pk-msg");
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { msg.textContent = "Enter the repo as owner/name, e.g. your-name/stix-picks."; return; }
      if (!token) { msg.textContent = "Enter your key."; return; }
      msg.textContent = "Checking…";
      lsSet(LS_CFG, { repo, token });
      try { await pull(); } catch (err) { lsSet(LS_CFG, null); msg.textContent = `Couldn't connect: ${err.message}`; return; }
      msg.textContent = "";
      await ghSync();
      rerender();
    });
  }
  // A device with the GitHub key sees its GitHub picks first; "Sign in" switches the tab to the sign-in screen.
  let signInWanted = false;
  const viewOuter = () => (signInWanted && cfg() && ACC() && !ACC().signedIn() ? ACC().gate() + `<p class="small"><a href="#/picks" id="pk-back">Back to my GitHub picks</a></p>` : view());
  const bindOuter = (tab) => {
    bind(tab);
    const bk = document.getElementById("pk-back");
    if (bk) bk.addEventListener("click", (e) => { e.preventDefault(); signInWanted = false; rerender(); });
  };

  // Review queue (review.js): save a pick without the "tap again = remove" toggle, and look up an existing pick.
  function savePick(pid, mid, side) {
    if (mode() !== "acct") return false;
    const r = nextRow(pid); if (!r) return false;
    const old = AC.picks.find((x) => x.id === `${r.wk}|${pid}|${mid}`);
    if (old && old.side === side) return true; // already saved on that side
    setPick(pid, mid, side);
    return true;
  }
  const pickFor = (key) => (mode() === "acct" ? AC.picks.find((p) => p.id === key) || null : null);
  const acctReady = () => mode() === "acct" && AC.loaded;
  window.addEventListener("stix:td-loaded", () => { if (live().some((p) => p.mid === "td")) rerender(); }); // grades saved TD picks
  window.STIX_PICKS = { dashData, removePick, sharePicks, stake, _t: { AC, ruleKey }, ruleBtns, list: live, held, grade, todayOnly: () => TD.on, isToday, enabled, box, view: viewOuter, bind: bindOuter, sync, recordBet, recordBets, fdOptions, offer, wantedLabel, clearWanted, savePick, pickFor, acctReady, lineNow, nextRow };
  // Account changes (signed in / out, 21+ confirmed, unit size): reload picks and redraw.
  if (ACC()) ACC().onChange(() => {
    if (!ACC().signedIn()) { AC.picks = []; AC.loaded = false; AC.uid = null; }
    else { signInWanted = false; if (ACC().ready() && (!AC.loaded || AC.uid !== ACC().user().id)) { AC.loaded = false; acLoad(); } }
    rerender();
    applyWanted();
  });
  // Hidden way in: tap the Stix logo 3 times within ~1.5 s to open the admin page (site traffic + users) and reveal the Stacks tab (this session; admins only;
  // data only for admin accounts). Was My picks until the Picks tab opened to everyone (Michael, 2026-10-27).
  // Needed for the home-screen app, which has its own storage and no address bar.
  (function logoTaps() {
    const brand = document.querySelector("header .brand");
    if (!brand) return;
    let taps = [];
    brand.addEventListener("click", () => {
      const t = Date.now();
      taps = taps.filter((x) => t - x < 1500).concat(t);
      if (taps.length >= 3) { taps = []; try { if (window.STIX_STACKS && window.STIX_STACKS.unlock) window.STIX_STACKS.unlock(); } catch (e) {} location.hash = "#/admin"; }
    });
  })();
  // Keep devices in step: refresh when the app comes back into view and every 5 minutes while open.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && D) sync(); });
  setInterval(() => { if (document.visibilityState === "visible" && D) sync(); }, 5 * 60000);
  const first = setInterval(() => { if (D) { clearInterval(first); showTab(); sync(); applyWanted(); } }, 300);
})();
