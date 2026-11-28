"use strict";
// Stix CFB picks (CFB side only; Michael, 2026-11-28): Over/Under picks on college player props, kept apart from the NFL picks.
//  • Storage: the cfb_picks table (supabase/011_cfb.sql), NOT the NFL picks table. The database refuses adding, changing or
//    removing a CFB pick once its game has kicked off (the phone's clock is never used). Only the signed-in 21+ owner can read them.
//  • Picking: every upcoming pick has a checkbox (CFB Signals rows, player cards). Select all / Clear and ONE "Bet on FanDuel" button at
//    the top act on everything checked: it opens FanDuel with all of them on the slip (links from cfb_links, supabase/018_cfb_links.sql;
//    up to 25 per link) and saves each to My picks at the link's line and odds. "Save to My picks only" saves without opening a book.
//  • Live: while the CFB Picks page is open and visible, the browser asks ESPN's public college-football game summary every 30 s for
//    games that hold a pick that has kicked off. Unofficial endpoint: no SLA, may change. Numbers are provisional; grading only
//    uses the final box score the pipeline saves in cfb_results.
//  • Record: W–L–P, hit rate and units at the saved odds (1 unit per pick; no odds saved = counted in the record, not in units).
(function () {
  const ACC = () => window.STIX_ACCOUNT;
  const CFB = () => window.STIX_CFB;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MK = {
    player_pass_yds: { label: "Passing yards", short: "Pass yds", stat: "pass_yds", espn: "passing_yards" },
    player_rush_yds: { label: "Rushing yards", short: "Rush yds", stat: "rush_yds", espn: "rushing_yards" },
    player_reception_yds: { label: "Receiving yards", short: "Rec yds", stat: "rec_yds", espn: "receiving_yards" },
  };
  const BOOKS = { fanduel: "FanDuel", draftkings: "DraftKings" };
  const SUM = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=";
  const POLL_MS = 30000, FETCH_MS = 12000, LINKS_TTL = 3 * 60000, GAMES_TTL = 2 * 60000;
  const P = { picks: [], loaded: false, loading: false, err: "", saving: 0, at: 0, games: {}, gamesAt: 0, results: {}, resultsFor: new Set(),
    links: {}, linksAt: {}, live: { ev: {}, box: {}, at: 0, err: "", busy: false }, timer: null, gradedOpen: false };

  // ---------- helpers ----------
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "")
    .replace(/[^a-z ]+/g, " ").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, " ").replace(/\s+/g, " ").trim();
  const num = (v) => (v == null ? "" : Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(1));
  const oddsTxt = (v) => (v == null ? "" : v > 0 ? `+${v}` : String(v).replace("-", "−"));
  const sideWord = (s) => (s === "o" ? "Over" : "Under");
  const koMs = (g) => (g && g.kickoff ? Date.parse(g.kickoff) : NaN);
  const started = (g) => !g || !isFinite(koMs(g)) || koMs(g) <= Date.now();
  const fmtKo = (iso) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  const payout = (o) => (o > 0 ? o / 100 : 100 / Math.abs(o));
  const unitsTxt = (u) => `${u >= 0 ? "+" : "−"}${Math.abs(u).toFixed(2)} u`;
  const unit = () => (ACC() && ACC().unitSize ? ACC().unitSize() : 10);
  const money = (u) => `${u >= 0 ? "+" : "−"}$${Math.abs(u * unit()).toFixed(2)}`;
  const inList = (a) => "(" + a.map((x) => encodeURIComponent(x)).join(",") + ")";
  const ready = () => !!(ACC() && ACC().signedIn() && ACC().ready());
  const pickKey = (gid, name, mk) => `${gid}|${norm(name).replace(/ /g, "_")}|${mk}`;
  const abbr = (g, side) => g[side + "_abbr"] || g[side + "_short"] || g[side + "_team"];
  const matchupOf = (g) => (g ? `${abbr(g, "away")} @ ${abbr(g, "home")}` : "");

  // ---------- database rows <-> pick shape ----------
  const fromRow = (r) => ({ id: r.pick_key, gid: r.game_id, wk: r.week, aid: r.athlete_id, name: r.player_name, team: r.team_name, pos: r.pos,
    mk: r.market, side: r.side, line: Number(r.line), odds: r.odds == null ? null : Number(r.odds), book: r.book || "", cap: r.line_captured_at,
    picked: r.picked_at });
  const toRow = (p) => ({ pick_key: p.id, game_id: p.gid, week: p.wk == null ? null : p.wk, athlete_id: p.aid || null, player_name: p.name, team_name: p.team || null,
    pos: p.pos || null, market: p.mk, side: p.side, line: p.line, odds: p.odds == null ? null : Math.round(p.odds), book: p.book || null,
    source: "manual", line_captured_at: p.cap || null });

  async function getAll(path) {
    let out = [], off = 0;
    for (;;) {
      const r = await ACC().db(`${path}${path.includes("?") ? "&" : "?"}limit=1000&offset=${off}`);
      if (!r.ok) throw new Error(r.error || "request failed");
      const d = Array.isArray(r.data) ? r.data : [];
      out = out.concat(d);
      if (d.length < 1000) return out;
      off += 1000;
    }
  }
  function rerender() {
    if (typeof render !== "function" || !(location.hash || "").startsWith("#/cfb")) return;
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }

  // ---------- load: picks, then the games and final results those picks need ----------
  async function loadGamesAndResults() {
    const gids = [...new Set(P.picks.map((p) => p.gid))];
    if (!gids.length) { P.games = {}; P.gamesAt = Date.now(); return; }
    const gs = await getAll(`/rest/v1/cfb_games?select=*&game_id=in.${inList(gids)}&order=kickoff.asc`);
    P.games = {}; for (const g of gs) P.games[g.game_id] = g;
    P.gamesAt = Date.now();
    const finals = gids.filter((g) => P.games[g] && P.games[g].status === "final" && !P.resultsFor.has(g + "|done"));
    if (finals.length) {
      const rs = await getAll(`/rest/v1/cfb_results?select=game_id,athlete_id,player_name,team_name,pass_yds,rush_yds,rec_yds&game_id=in.${inList(finals)}&order=game_id.asc,athlete_id.asc`);
      const got = {};
      for (const r of rs) { const o = got[r.game_id] || (got[r.game_id] = { byId: {}, byName: {}, n: 0 }); o.byId[r.athlete_id] = r; o.byName[norm(r.player_name)] = r; o.n++; }
      for (const g of Object.keys(got)) { P.results[g] = got[g]; P.resultsFor.add(g + "|done"); } // a final game with no box score saved yet is asked for again next time
    }
  }
  async function load(force) {
    if (!ready() || P.loading) return;
    if (P.loaded && !force && Date.now() - P.at < 15000) return;
    P.loading = true;
    try {
      const r = await ACC().db("/rest/v1/cfb_picks?select=*&order=picked_at.asc");
      if (!r.ok || !Array.isArray(r.data)) { if (r.status !== 401) P.err = `Couldn't load your picks: ${r.error}`; }
      else { P.picks = r.data.map(fromRow); P.err = ""; await loadGamesAndResults(); P.loaded = true; P.at = Date.now(); }
    } catch (e) { P.err = `Couldn't load your picks: ${e.message}`; }
    P.loading = false;
    rerender();
  }
  // refresh game status/scores and any newly final results (the pipeline updates them every run)
  async function refreshGames() {
    if (!P.loaded || Date.now() - P.gamesAt < GAMES_TTL) return;
    try { await loadGamesAndResults(); } catch (e) { /* keep what is shown */ }
  }
  // links for the games on screen (they only work for the line the book showed when they were captured, so they are re-read often)
  async function ensureLinks(gids) {
    if (!ready()) return;
    const need = [...new Set(gids)].filter((g) => !P.linksAt[g] || Date.now() - P.linksAt[g] > LINKS_TTL);
    if (!need.length) return;
    need.forEach((g) => (P.linksAt[g] = Date.now())); // marks them as asked, so one screen never asks twice in a row
    try {
      const rows = await getAll(`/rest/v1/cfb_links?select=game_id,book,market,player_name,side,line,price,link,captured_utc&game_id=in.${inList(need)}&order=game_id.asc`);
      for (const g of need) P.links[g] = {};
      for (const l of rows) {
        const k = `${l.market}|${norm(l.player_name)}|${l.side}`, o = P.links[l.game_id] || (P.links[l.game_id] = {});
        (o[k] || (o[k] = {}))[l.book] = l;
      }
      rerender();
    } catch (e) { need.forEach((g) => delete P.linksAt[g]); }
  }
  // the slip link to offer: FanDuel first, then DraftKings; only https links to a known book, only before kickoff
  function linkFor(gid, mk, name, side, only) {
    const e = ((P.links[gid] || {})[`${mk}|${norm(name)}|${side === "o" ? "over" : "under"}`]) || null;
    if (!e) return null;
    for (const b of only ? [only] : ["fanduel", "draftkings"]) {
      const l = e[b];
      if (l && /^https:\/\//i.test(l.link || "") && l.line != null) return { book: b, line: Number(l.line), odds: l.price == null ? null : Number(l.price), url: l.link, cap: l.captured_utc };
    }
    return null;
  }

  // ---------- save / remove ----------
  async function remove(id) {
    const before = P.picks;
    P.picks = P.picks.filter((p) => p.id !== id);
    P.saving++; P.err = ""; rerender();
    const r = await ACC().db(`/rest/v1/cfb_picks?pick_key=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=representation" });
    P.saving--;
    if (!r.ok) { P.picks = before; P.err = `Pick not removed: ${r.error}`; }
    else if (Array.isArray(r.data) && r.data.length === 0) { P.picks = before; P.err = "Pick not removed (it may already be locked)."; }
    rerender();
  }
  // build the pick for a row the buttons were drawn for (r = a Board row from cfb.js) at the given line / odds / book
  function buildPick(r, side, line, odds, book, cap) {
    const g = r.g, aid = (CFB().api && CFB().api.athleteId ? CFB().api.athleteId(r) : null);
    return { id: pickKey(g.game_id, r.name, r.mk.id), gid: g.game_id, wk: r.wk, aid, name: r.name, team: r.team || null, pos: r.pos || null, mk: r.mk.id,
      side, line, odds, book, cap: cap || r.main.captured_utc, g };
  }

  // ---------- checkboxes + one FanDuel slip at the top (like the NFL Signals page) ----------
  // Every upcoming pick has a checkbox. "Select all" / "Clear" and one "Bet on FanDuel" button at the top act on everything checked:
  // the button opens FanDuel with all checked bets on one slip (up to FD_MAX per link; more are split into several links) and, when
  // the save switch is on, saves each of them to My picks at FanDuel's line and odds from its link. Nothing is drawn once a game started.
  const FD_SLIP = /^https:\/\/sportsbook\.fanduel\.com\/addToBetslip\?/, FD_MAX = 25, LS_SAVE = "stix_cfb_fdsave";
  const SEL = new Set();               // "game|market|player|side" of every checked pick (one side per player and market)
  const SLIP = { chunks: [], pool: [], msg: "" };
  const fdSave = () => { try { return localStorage.getItem(LS_SAVE) !== "0"; } catch (e) { return true; } };
  const setFdSave = (v) => { try { localStorage.setItem(LS_SAVE, v ? "1" : "0"); } catch (e) { /* stays on for this page */ } };
  const keyOf = (r, side) => `${r.g.game_id}|${r.mk.id}|${r.key}|${side}`;
  const open = (r) => ready() && !started(r.g) && r.g.status === "scheduled";
  // r = a Board row; side = "o" | "u". Empty once the game has started.
  function check(r, side) {
    if (!open(r)) return "";
    const k = keyOf(r, side), mine = P.picks.find((p) => p.id === pickKey(r.g.game_id, r.name, r.mk.id));
    return `<input type="checkbox" class="rl-ck" data-cpkck="${esc(k)}" aria-label="Add ${esc(r.name)} ${sideWord(side)} to the FanDuel slip" ${SEL.has(k) ? "checked" : ""}>` +
      (mine && mine.side === side ? `<span class="chip" title="Already in My picks">Picked</span>` : "");
  }
  // true when this bet (side "o" | "u") is already saved in My picks; the CFB Signals page hides it until the game is final
  const picked = (r, side) => ready() && P.picks.some((p) => p.id === pickKey(r.g.game_id, r.name, r.mk.id) && p.side === side);
  function resolve(k) {
    const [gid, mk, key, side] = k.split("|"), api = CFB() && CFB().api, r = api && api.findRow ? api.findRow(gid, mk, key) : null;
    return r && open(r) ? { k, r, side } : null;
  }
  // the pick as FanDuel's link offers it (line and odds the slip will carry); null when this bet has no usable FanDuel slip link
  function fdLeg(x) {
    const lk = linkFor(x.r.g.game_id, x.r.mk.id, x.r.name, x.side, "fanduel");
    if (!lk || !FD_SLIP.test(lk.url)) return null;
    let m = null, sel = null;
    try { const u = new URL(lk.url); m = u.searchParams.get("marketId"); sel = u.searchParams.get("selectionId"); } catch (e) { return null; }
    if (!/^[\d.]+$/.test(m || "") || !/^\d+$/.test(sel || "")) return null;
    return { x, m, sel, lk };
  }
  const slipUrl = (legs) => "https://sportsbook.fanduel.com/addToBetslip?" + legs.map((l, j) => `marketId[${j}]=${l.m}&selectionId[${j}]=${l.sel}`).join("&");
  const pickFrom = (x, lk) => (lk ? buildPick(x.r, x.side, lk.line, lk.odds, "FanDuel", lk.cap)
    : buildPick(x.r, x.side, Number(x.r.main.line), x.side === "o" ? x.r.main.over_price : x.r.main.under_price, BOOKS[x.r.main.book] || x.r.main.book, x.r.main.captured_utc));
  function slipState() {
    const items = [...SEL].map(resolve).filter(Boolean), legs = [], missing = [];
    for (const x of items) { const l = fdLeg(x); if (l) legs.push(l); else missing.push(x); }
    SLIP.chunks = [];
    for (let i = 0; i < legs.length; i += FD_MAX) { const part = legs.slice(i, i + FD_MAX); SLIP.chunks.push({ legs: part, url: slipUrl(part) }); }
    return { items, legs, missing };
  }
  function slipHtml() {
    if (!ready()) return "";
    const { items, legs, missing } = slipState(), many = SLIP.chunks.length > 1;
    const picker = `<span class="small rl-pick"><button type="button" class="linkbtn" data-cpkall="1">Select all</button> · <button type="button" class="linkbtn" data-cpkall="0">Clear</button> <span class="muted">${items.length} selected</span></span>`;
    const sw = `<label class="rl-fdsave small"><input type="checkbox" data-cpkfdsave ${fdSave() ? "checked" : ""}> Also save these to My picks when I tap <span class="muted">(${fdSave() ? "on" : "off: the slip opens, nothing is saved"})</span></label>`;
    let body;
    if (!items.length) body = `<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">Check picks to add them to the FanDuel slip</span>`;
    else if (!legs.length) body = `<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">None of the checked picks have a FanDuel link</span>`;
    else body = SLIP.chunks.map((c, k) => `<a class="betbtn${many ? " rl-slip" : ""}" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer" data-cpkgo="${k}" title="Opens FanDuel with ${c.legs.length} bet${c.legs.length === 1 ? "" : "s"} on the slip">${many ? `Slip ${k + 1}: ` : ""}Bet on FanDuel (${c.legs.length}) ↗</a>`).join("");
    const note = (many ? `<span class="muted small rl-fdnote">FanDuel takes up to ${FD_MAX} bets per link, so these ${legs.length} bets are split into ${SLIP.chunks.length} slips. Open each one.</span>` : "") +
      (missing.length && legs.length ? `<span class="muted small">No FanDuel link for: ${esc(missing.map((m) => m.r.name).join(", "))} (not on the slip).</span>` : "") +
      (items.length ? `<button type="button" class="linkbtn small" data-cpksave="1">${missing.length || !legs.length ? `Save ${items.length} to My picks only` : `Save to My picks only (no bet)`}</button>` : "") +
      (SLIP.msg ? `<span class="small ${SLIP.msg.startsWith("Couldn't") ? "pk-err" : ""}">${esc(SLIP.msg)}</span>` : "");
    return `<div class="betbox rl-fd cpk-slip">${picker}${sw}${body}${note}</div>`;
  }
  function refreshSlip() {
    const el = document.querySelector("#cpk-slot"); if (el) el.innerHTML = slipHtml();
  }
  // where the box goes on a screen; bind() fills it in. pool = the keys "Select all" should check.
  const slot = (pool) => { SLIP.pool = pool || []; return ready() ? `<div id="cpk-slot"></div>` : ""; };
  // the player card's box: every upcoming game with a line on the selected market (Over and Under checkboxes)
  function playerBox(rs) {
    const up = rs.filter((r) => open(r));
    if (!ready() || !up.length) return "";
    ensureLinks(up.map((r) => r.g.game_id));
    if (!P.loaded && !P.loading && !P.err) setTimeout(load, 0);
    const lab = (r, side) => { const lk = linkFor(r.g.game_id, r.mk.id, r.name, side, "fanduel"), ln = lk ? lk.line : Number(r.main.line), od = lk ? lk.odds : (side === "o" ? r.main.over_price : r.main.under_price);
      return `<label class="cpk-opt">${check(r, side)} <b>${sideWord(side)} ${num(ln)}</b> ${oddsTxt(od)}</label>`; };
    return `<div class="panel"><h3>Pick ${esc(up[0].mk.label.toLowerCase())}</h3><div class="body">${slot(up.flatMap((r) => [keyOf(r, "o"), keyOf(r, "u")]))}` + up.map((r) => `<div class="cpk-game"><div class="small"><b>${esc(matchupOf(r.g))}</b> <span class="muted">· ${esc(fmtKo(r.g.kickoff))}${r.kind === "first" ? " · first-posted line" : ""}</span></div><div class="cpk-row">${lab(r, "o")}${lab(r, "u")}</div></div>`).join("") +
      `<p class="muted small">Check the bets you want, then use the FanDuel button at the top: it opens FanDuel with them on the slip and saves them to <a href="#/cfb/picks">My picks</a> at the line and odds from the link. Picks lock at kickoff.</p></div></div>`;
  }
  async function saveMany(picks) {
    picks = picks.filter((p) => p.line != null && isFinite(p.line) && !started(p.g));
    if (!picks.length || !ready()) return;
    const before = P.picks, ids = new Set(picks.map((p) => p.id));
    P.picks = P.picks.filter((p) => !ids.has(p.id)).concat(picks.map((p) => Object.assign({}, p, { saving: true })));
    P.saving++; P.err = ""; SLIP.msg = ""; refreshSlip();
    const r = await ACC().db("/rest/v1/cfb_picks?on_conflict=user_id,pick_key", { method: "POST", body: picks.map(toRow), prefer: "resolution=merge-duplicates,return=representation" });
    P.saving--;
    if (r.ok && Array.isArray(r.data) && r.data.length) {
      P.picks = P.picks.filter((p) => !ids.has(p.id)).concat(r.data.map(fromRow));
      for (const p of picks) if (!P.games[p.gid] && p.g) P.games[p.gid] = p.g;
      SLIP.msg = `Saved ${r.data.length} pick${r.data.length === 1 ? "" : "s"} to My picks.`;
    } else { P.picks = before; P.err = `Pick not saved: ${r.error}`; SLIP.msg = `Couldn't save: ${r.error}`; }
    refreshSlip();
  }
  document.addEventListener("click", (e) => {
    const t = e.target, q = (sel) => (t && t.closest ? t.closest(sel) : null);
    const all = q("[data-cpkall]");
    if (all) {
      SEL.clear();
      if (all.dataset.cpkall === "1") {
        const seen = new Set();
        for (const k of SLIP.pool) { const x = resolve(k); const g = x && k.slice(0, k.lastIndexOf("|")); if (x && !seen.has(g)) { seen.add(g); SEL.add(k); } } // one side per player and market
      }
      document.querySelectorAll("[data-cpkck]").forEach((el) => { el.checked = SEL.has(el.dataset.cpkck); });
      SLIP.msg = ""; refreshSlip(); return;
    }
    const go = q("[data-cpkgo]");
    if (go) { // the link opens as usual; with the save switch on, every bet on that slip is saved
      const c = SLIP.chunks[+go.dataset.cpkgo || 0];
      if (c && fdSave() && ready()) saveMany(c.legs.map((l) => pickFrom(l.x, l.lk)));
      return;
    }
    const sv = q("[data-cpksave]");
    if (sv) saveMany(slipState().items.map((x) => pickFrom(x, fdLeg(x) ? fdLeg(x).lk : null)));
  });
  document.addEventListener("change", (e) => {
    const t = e.target, ck = t && t.matches && t.matches("[data-cpkck]") ? t : null;
    if (ck) {
      const k = ck.dataset.cpkck, base = k.slice(0, k.lastIndexOf("|")), other = `${base}|${k.endsWith("|o") ? "u" : "o"}`;
      if (ck.checked) { SEL.add(k); SEL.delete(other); document.querySelectorAll("[data-cpkck]").forEach((el) => { if (el.dataset.cpkck === other) el.checked = false; }); }
      else SEL.delete(k);
      SLIP.msg = ""; refreshSlip(); return;
    }
    if (t && t.matches && t.matches("[data-cpkfdsave]")) { setFdSave(t.checked); refreshSlip(); }
  });

  // ---------- grading ----------
  function grade(p) {
    const g = P.games[p.gid];
    if (!g) return { st: "locked", why: "game not found" };
    if (!started(g) && g.status === "scheduled") return { st: "open" };
    if (g.status === "final") {
      const rs = P.results[p.gid];
      if (!rs || !rs.n) return { st: "locked", why: "waiting for stats" };
      const x = (p.aid && rs.byId[p.aid]) || rs.byName[norm(p.name)];
      if (!x) return { st: "void", why: "did not play" };
      const v = x[MK[p.mk].stat], act = v == null ? 0 : Number(v); // in the box score with no entry for this stat = 0
      if (act === p.line) return { st: "push", act };
      return { st: (p.side === "o") === act > p.line ? "hit" : "miss", act };
    }
    return { st: "locked", why: "in progress" };
  }
  const profit = (p, g) => (g.st === "hit" ? (p.odds == null ? null : payout(p.odds)) : g.st === "miss" ? -1 : g.st === "push" || g.st === "void" ? 0 : null);
  function rec(list) {
    const c = { hit: 0, miss: 0, push: 0 };
    for (const x of list) if (c[x.g.st] != null) c[x.g.st]++;
    const n = c.hit + c.miss;
    let pl = 0, noOdds = 0;
    for (const x of list) { const v = profit(x.p, x.g); if (v == null) { if (x.g.st === "hit") noOdds++; } else pl += v; }
    return { txt: `${c.hit}–${c.miss}–${c.push}`, pct: n ? `${Math.round((c.hit / n) * 100)}%` : "—", pl, noOdds, bets: list.filter((x) => ["hit", "miss", "push"].includes(x.g.st)).length };
  }

  // ---------- live numbers (ESPN) ----------
  const numOf = (x) => { const f = parseFloat(String(x).replace(/,/g, "")); return isFinite(f) ? f : null; };
  function parseStatus(doc) {
    const comp = (((doc.header || {}).competitions) || [{}])[0] || {}, st = comp.status || {}, sc = {};
    for (const c of comp.competitors || []) sc[c.homeAway] = numOf(c.score);
    return { state: (st.type || {}).state || "", period: st.period || 0, clock: st.displayClock || "", detail: (st.type || {}).shortDetail || "", hs: sc.home, as: sc.away };
  }
  // same keys the pipeline reads for the final box score (pipeline/cfb.py parse_summary)
  function parseBox(doc) {
    const players = {};
    for (const t of ((doc.boxscore || {}).players) || []) {
      for (const cat of t.statistics || []) {
        if (!["passing", "rushing", "receiving"].includes(cat.name)) continue;
        const keys = cat.keys || [];
        for (const a of cat.athletes || []) {
          const ath = a.athlete || {}, nm = String(ath.displayName || "").trim();
          if (!ath.id || !nm || nm.toLowerCase() === "team") continue;
          const v = {}; keys.forEach((k, i) => { v[k] = (a.stats || [])[i]; });
          const p = players[ath.id] || (players[ath.id] = { name: nm, s: {} });
          if (cat.name === "passing") p.s.passing_yards = numOf(v.passingYards);
          else if (cat.name === "rushing") p.s.rushing_yards = numOf(v.rushingYards);
          else p.s.receiving_yards = numOf(v.receivingYards);
        }
      }
    }
    const byName = {};
    for (const [id, p] of Object.entries(players)) { const k = norm(p.name); byName[k] = byName[k] ? null : id; } // a name that matches two players is never guessed
    return { players, byName };
  }
  async function getJson(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), FETCH_MS);
    try { const r = await fetch(url, { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  const liveGames = () => [...new Set(P.picks.map((p) => p.gid))].filter((g) => { const x = P.games[g]; return x && started(x) && !(x.status === "final" && P.results[g]); });
  async function poll() {
    const L = P.live;
    if (L.busy || !ready() || document.hidden) return;
    L.busy = true;
    try {
      await refreshGames();
      const gids = liveGames(); let bad = 0;
      await Promise.all(gids.map(async (g) => {
        try { const d = await getJson(SUM + encodeURIComponent(g)); L.ev[g] = parseStatus(d); L.box[g] = parseBox(d); }
        catch (e) { bad++; }
      }));
      L.err = gids.length && bad === gids.length ? "Live numbers are unavailable right now (ESPN didn't answer). Final results still come from the saved box score." : "";
      L.at = Date.now();
    } finally { L.busy = false; }
    if ((location.hash || "").startsWith("#/cfb/picks")) rerender();
  }
  function startPolling() {
    if (P.timer) return;
    P.timer = setInterval(() => {
      if (!(location.hash || "").startsWith("#/cfb/picks") || !ready()) { clearInterval(P.timer); P.timer = null; return; }
      poll();
    }, POLL_MS);
    poll();
  }
  // current stat for a pick from the live box score (null = player not in the box score yet)
  function liveStat(p) {
    const b = P.live.box[p.gid];
    if (!b) return null;
    const id = p.aid && b.players[p.aid] ? p.aid : b.byName[norm(p.name)];
    const pl = id ? b.players[id] : null;
    if (!pl) return { v: 0, inBox: false };
    const v = pl.s[MK[p.mk].espn];
    return { v: v == null ? 0 : v, inBox: true };
  }
  const clockTxt = (ev) => (!ev ? "" : ev.state === "post" ? "Final" : ev.state === "pre" ? "Not started" : ev.detail || `Q${ev.period} ${ev.clock}`);

  // ---------- screens ----------
  function liveRow(x) {
    const p = x.p, g = P.games[p.gid], ev = P.live.ev[p.gid], ls = liveStat(p), mk = MK[p.mk];
    let status = `<span class="muted small">waiting for live numbers</span>`, big = "–";
    if (ls) {
      big = num(ls.v);
      const left = p.line - ls.v, over = p.side === "o";
      if (ev && ev.state === "post") status = `<span class="muted small">game over · grading when the box score is saved</span>`;
      else if (over) status = ls.v > p.line ? `<span class="pk-res hit">Over hit so far</span>` : `<span class="small">needs <b>${num(Math.floor(left) + 1)}</b> more</span>`;
      else status = ls.v > p.line ? `<span class="pk-res miss">Over the line · Under lost</span>` : `<span class="small"><b>${num(left)}</b> yds of room</span>`;
    }
    return `<div class="pk-row"><div><a class="pname" href="#/cfb/player-${esc(norm(p.name).replace(/ /g, "_"))}">${esc(p.name)}</a> · ${esc(mk.label)}
      <span class="muted small">${esc(matchupOf(g))}${ev ? ` · ${esc(ev.as)}–${esc(ev.hs)} ${esc(clockTxt(ev))}` : ""}</span>
      <div class="small"><b>${sideWord(p.side)} ${num(p.line)}</b> ${oddsTxt(p.odds)} <span class="muted">(${esc(p.book)})</span> · now <b>${big}</b></div></div><div>${status}</div></div>`;
  }
  function row(p, g) {
    const gm = P.games[p.gid], mk = MK[p.mk];
    const chip = { hit: `<span class="pk-res hit">Hit</span>`, miss: `<span class="pk-res miss">Miss</span>`, push: `<span class="pk-res">Push</span>`, void: `<span class="pk-res">Void</span>` }[g.st] || "";
    const right = g.st === "open" ? `<button class="pk-del" data-cpk-del="${esc(p.id)}" aria-label="Remove pick" title="Remove" ${p.saving ? "disabled" : ""}>✕</button>` : chip || `<span class="muted small">${esc(g.why || "")}</span>`;
    const pl = profit(p, g);
    return `<div class="pk-row"><div><a class="pname" href="#/cfb/player-${esc(norm(p.name).replace(/ /g, "_"))}">${esc(p.name)}</a> · ${esc(mk.label)}
      <span class="muted small">${gm ? `Wk ${esc(gm.week)} ${esc(matchupOf(gm))} · ${esc(fmtKo(gm.kickoff))}` : esc(p.gid)}</span>
      <div class="small"><b>${sideWord(p.side)} ${num(p.line)}</b> ${oddsTxt(p.odds)} <span class="muted">(${esc(p.book || "no book")})</span>${g.act != null ? ` · actual <b>${num(g.act)}</b>` : ""}${g.st === "void" ? ` · <span class="muted">${esc(g.why)}</span>` : ""}${pl != null && ["hit", "miss"].includes(g.st) ? ` · <span class="${pl > 0 ? "pk-up" : "pk-down"}">${unitsTxt(pl)}</span>` : ""}</div></div><div>${p.saving ? `<span class="muted small">Saving…</span>` : right}</div></div>`;
  }
  function view() {
    if (!ready()) return `<p class="muted pad">Sign in to see your college picks.</p>`;
    if (!P.loaded) { if (!P.loading && !P.err) setTimeout(() => load(true), 0); return P.err ? `<p class="pad pk-err">${esc(P.err)} <button id="cpk-retry">Retry</button></p>` : `<p class="muted pad">Loading your college picks…</p>`; }
    setTimeout(startPolling, 0);
    const all = P.picks.map((p) => ({ p, g: grade(p) })).sort((a, b) => (P.games[a.p.gid] ? P.games[a.p.gid].kickoff : "").localeCompare(P.games[b.p.gid] ? P.games[b.p.gid].kickoff : "") || a.p.name.localeCompare(b.p.name));
    const open = all.filter((x) => x.g.st === "open"), locked = all.filter((x) => x.g.st === "locked"), graded = all.filter((x) => ["hit", "miss", "push", "void"].includes(x.g.st)).reverse();
    const liveNow = locked.filter((x) => { const g = P.games[x.p.gid]; return g && g.status !== "final" && liveStat(x.p) !== null; });
    const liveIds = new Set(liveNow.map((x) => x.p.id));
    const R = rec(graded);
    const status = P.saving ? "Saving…" : P.err ? `<span class="pk-err">${esc(P.err)}</span> <button id="cpk-retry">Retry</button>` : "Saved to your account";
    let h = `<div class="pk-stats"><div class="pk-stat"><span>Record (W–L–P)</span><b>${R.txt}</b></div><div class="pk-stat"><span>Hit rate</span><b>${R.pct}</b></div>
      <div class="pk-stat"><span>Profit / loss</span><b class="${R.bets && R.pl > 0 ? "pk-up" : R.bets && R.pl < 0 ? "pk-down" : ""}">${R.bets ? unitsTxt(R.pl) : "—"}</b>${R.bets ? `<span>${money(R.pl)} at $${unit().toFixed(2)}/unit${R.noOdds ? ` · ${R.noOdds} win${R.noOdds === 1 ? "" : "s"} with no odds saved aren't counted` : ""}</span>` : ""}</div></div>
      <p class="muted small">${status}</p>`;
    const sec = (title, l, empty, fn) => `<div class="panel"><h3>${title} (${l.length})</h3><div class="body">${l.length ? l.map(fn || ((x) => row(x.p, x.g))).join("") : `<p class="muted small">${empty}</p>`}</div></div>`;
    if (liveNow.length || locked.some((x) => P.games[x.p.gid] && P.games[x.p.gid].status !== "final")) {
      h += `<div class="panel"><h3>Live (${liveNow.length}) <span class="muted small" style="font-weight:400">· updates every 30 s while this page is open${P.live.at ? `, last ${new Date(P.live.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : ""}</span></h3><div class="body">` +
        (liveNow.length ? liveNow.map(liveRow).join("") : `<p class="muted small">${P.live.busy ? "Checking live numbers…" : "No live numbers yet for your started games."}</p>`) +
        (P.live.err ? `<p class="small pk-err">${esc(P.live.err)}</p>` : "") +
        `<p class="muted small">Live numbers come from ESPN and are provisional. A pick only counts toward your record after the final box score is saved.</p></div></div>`;
    }
    h += sec("Open · you can change these until kickoff", open, "No open picks. Open a player's card or the Signals page and tap Over or Under.");
    h += sec("Locked · game started", locked.filter((x) => !liveIds.has(x.p.id)), "Picks move here at kickoff. They can't be changed or removed after that.");
    h += `<details class="panel pk-graded" ${P.gradedOpen ? "open" : ""}><summary><b>Graded (${graded.length})</b> <span class="muted small">· tap to show</span></summary><div class="body">${graded.length ? graded.map((x) => row(x.p, x.g)).join("") : `<p class="muted small">Graded picks appear here after the final box score is saved.</p>`}</div></details>`;
    return h + `<p class="muted small">College picks are separate from your NFL picks. Graded against the line and odds saved when you picked (the book's line, not the Board's graded line). Over hits when the actual is above that line; equal = push; a player not in the box score = void. 1 unit per pick. Locks are enforced by the Stix server at kickoff. Research tool only.</p>`;
  }
  function bind() {
    const $ = (id) => document.getElementById(id);
    const rt = $("cpk-retry"); if (rt) rt.addEventListener("click", () => { P.err = ""; load(true); rerender(); });
    document.querySelectorAll("[data-cpk-del]").forEach((b) => b.addEventListener("click", () => remove(b.dataset.cpkDel)));
    document.querySelectorAll(".pk-graded").forEach((d) => d.addEventListener("toggle", () => { P.gradedOpen = d.open; }));
  }
  // whatever the CFB screens ask for when they open: load picks, links for the games on screen
  function prepare(gids) { if (ready()) { if (!P.loaded && !P.loading && !P.err) setTimeout(load, 0); if (gids && gids.length) ensureLinks(gids); } }

  if (ACC()) ACC().onChange(() => { if (!ACC().signedIn()) { P.picks = []; P.loaded = false; P.err = ""; P.games = {}; P.results = {}; P.resultsFor = new Set(); P.links = {}; P.linksAt = {}; P.live = { ev: {}, box: {}, at: 0, err: "", busy: false }; } });
  window.STIX_CFB_PICKS = { view, bind: () => { bind(); refreshSlip(); }, check, picked, slot, playerBox, prepare, ready, _t: { slipHtml, slipState, SEL, SLIP, saveMany, grade, rec, parseBox, parseStatus, pickKey, linkFor, profit, state: P, setGames: (g) => { P.games = g; } } };
})();
