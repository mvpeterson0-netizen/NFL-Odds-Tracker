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
    links: {}, linksAt: {}, admin: null, live: { ev: {}, box: {}, at: 0, err: "", busy: false }, timer: null, gradedOpen: false, howOpen: false };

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
  const unitFor = (p) => (ACC() && ACC().unitOn ? ACC().unitOn(p.picked) : unit());
  const logged = () => !!(ACC() && ACC().hasLog && ACC().hasLog());
  const dollarTxt = (d) => `${d >= 0 ? "+" : "−"}$${Math.abs(d).toFixed(2)}`;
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
    P.games = {}; for (const g of (CFB() ? CFB().tagPost(gs) : gs)) P.games[g.game_id] = g;
    P.gamesAt = Date.now();
    try { if (CFB() && CFB().rulings) await CFB().rulings.load(true); } catch { /* rulings are optional */ }
    if (P.admin === null) { try { const a = await ACC().db("/rest/v1/rpc/is_admin", { method: "POST", body: {} }); if (a.ok) P.admin = a.data === true; } catch { /* not an admin view */ } }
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
  // Long-press edit (pickedit.js): change the line and price of an open pick, e.g. after getting a better number at another book.
  // Keeps side, game and pick time; the old capture time is dropped. The database refuses the change once the game has started.
  async function editSave(id, line, odds) {
    const cur = P.picks.find((p) => p.id === id), gm = cur && P.games[cur.gid];
    if (!cur || !gm || started(gm) || !ready()) return;
    const next = Object.assign({}, cur, { line, odds, cap: null }), before = P.picks;
    P.picks = P.picks.filter((p) => p.id !== id).concat(Object.assign({}, next, { saving: true }));
    P.saving++; P.err = ""; rerender();
    const r = await ACC().db("/rest/v1/cfb_picks?on_conflict=user_id,pick_key", { method: "POST", body: toRow(next), prefer: "resolution=merge-duplicates,return=representation" });
    P.saving--;
    if (r.ok && Array.isArray(r.data) && r.data[0]) P.picks = P.picks.filter((p) => p.id !== id).concat(fromRow(r.data[0]));
    else { P.picks = before; P.err = `Pick not saved: ${r.error}`; }
    rerender();
  }
  function editInfo(id) {
    const old = P.picks.find((p) => p.id === id), gm = old && P.games[old.gid], mk = old && MK[old.mk];
    if (!old || !gm || !mk || old.saving || started(gm) || !ready()) return null;
    return { title: `${old.name} · ${mk.label}`, sub: `${sideWord(old.side)} · currently ${num(old.line)} ${oddsTxt(old.odds)}`.trim(), line: old.line, odds: old.odds, save: (line, odds) => editSave(id, line, odds) };
  }
  if (window.STIX_PICKEDIT) window.STIX_PICKEDIT.register("cfb", editInfo);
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
    return { id: pickKey(g.game_id, r.name, r.mk.id), gid: g.game_id, wk: g.dbWeek ?? r.wk, aid, name: r.name, team: r.team || null, pos: r.pos || null, mk: r.mk.id,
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
  // Admin ruling (supabase/021): applies to the prop, so a Hit for an Under is a Miss for an Over. Used only when the box score gives no result.
  // Michael 2026-12-06: a player who did not play counts as 0, so an Under wins and an Over loses (instead of void). An admin ruling still wins.
  const dflt = (p, base) => (p.line > 0 ? { st: p.side === "u" ? "hit" : "miss", act: null, dflt: true, why: base.why } : base);
  function ruled(p, base) {
    const ru = CFB() && CFB().rulings ? CFB().rulings.get(p.gid, norm(p.name), p.mk) : null;
    if (!ru) return base;
    return { st: (p.side === "o") === (ru === "over") ? "hit" : "miss", act: null, ruled: true };
  }
  function grade(p) {
    const g = P.games[p.gid];
    if (!g) return { st: "locked", why: "game not found" };
    if (!started(g) && g.status === "scheduled") return { st: "open" };
    if (g.status === "final") {
      const rs = P.results[p.gid];
      if (!rs || !rs.n) return ruled(p, { st: "locked", why: "waiting for stats" });
      const x = (p.aid && rs.byId[p.aid]) || rs.byName[norm(p.name)];
      if (!x && !playedInPlays(p, P.live.box[p.gid])) return ruled(p, dflt(p, { st: "void", why: "did not play" })); // not in the box score and never named in a play (an admin ruling can still decide it)
      const v = x ? x[MK[p.mk].stat] : null, act = v == null ? 0 : Number(v); // in the box score with no entry for this stat = 0; named in a play with no stat = 0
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
    let pl = 0, noOdds = 0, usd = 0;
    for (const x of list) { const v = profit(x.p, x.g); if (v == null) { if (x.g.st === "hit") noOdds++; } else { pl += v; usd += v * unitFor(x.p); } }
    return { txt: `${c.hit}–${c.miss}–${c.push}`, pct: n ? `${Math.round((c.hit / n) * 100)}%` : "—", pl, usd, noOdds, bets: list.filter((x) => ["hit", "miss", "push"].includes(x.g.st)).length, stk: c.hit + c.miss - noOdds };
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
    // Who was on the field for a play (Michael, 2026-11-29): the box score only lists players with a stat, so a player who got snaps but no
    // stat is not in `players`. ESPN's play-by-play names the players involved in each play; anyone named there played.
    const plays = [].concat(doc.plays || [], ...((((doc.drives || {}).previous) || []).map((d) => d.plays || [])), ((doc.drives || {}).current || {}).plays || []);
    const playedIds = new Set(), playTxt = [];
    for (const pl of plays) {
      for (const pt of pl.participants || []) { const id = (pt.athlete && pt.athlete.id) || ((JSON.stringify(pt).match(/athletes\/(\d+)/) || [])[1]); if (id) playedIds.add(String(id)); }
      const t = norm(`${pl.text || ""} ${pl.shortText || ""}`); if (t) playTxt.push(` ${t} `);
    }
    return { players, byName, playedIds, playTxt };
  }
  // true when the play-by-play shows the pick's player in at least one play (by ESPN id, else full name)
  function playedInPlays(p, b) {
    if (!b || !b.playTxt) return false;
    if (p.aid && b.playedIds && b.playedIds.has(String(p.aid))) return true;
    const n = ` ${norm(p.name)} `;
    return n.trim().includes(" ") && b.playTxt.some((t) => t.includes(n));
  }
  async function getJson(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), FETCH_MS);
    try { const r = await fetch(url, { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  // a finished game whose saved box score is missing one of our players is read once from ESPN so the play-by-play can show he played
  const missingFromBox = (g) => { const rs = P.results[g]; return !!rs && P.picks.some((p) => p.gid === g && !((p.aid && rs.byId[p.aid]) || rs.byName[norm(p.name)])); };
  const liveGames = () => [...new Set(P.picks.map((p) => p.gid))].filter((g) => { const x = P.games[g]; return x && started(x) && (!(x.status === "final" && P.results[g]) || (!P.live.box[g] && missingFromBox(g))); });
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
  // coming back to a hidden tab refreshes right away instead of waiting for the next 30 s tick (same as the NFL side)
  document.addEventListener("visibilitychange", () => { if (!document.hidden && (location.hash || "").startsWith("#/cfb/picks") && ready()) poll(); });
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
    if (!pl) return playedInPlays(p, b) ? { v: 0, inBox: true, noStat: true } : { v: 0, inBox: false }; // played but no stat yet = 0
    const v = pl.s[MK[p.mk].espn];
    return { v: v == null ? 0 : v, inBox: true };
  }
  const clockTxt = (ev) => (!ev ? "" : ev.state === "post" ? "Final" : ev.state === "pre" ? "Not started" : ev.detail || `Q${ev.period} ${ev.clock}`);

  // ---------- live tracker panel (same look and rules as the NFL panel in live.js; CFB side only) ----------
  // Bar = stat so far against the line (white mark at the line); grey tick = where an even pace would be. Units are a rough estimate,
  // NOT validated: chance of winning from the stat so far and time left, at the odds saved with the pick. Decided picks show the real result.
  const erf = (x) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; };
  const cdf = (z) => 0.5 * (1 + erf(z / Math.SQRT2));
  // share of the game played (0–1) from ESPN's period and clock: four 15-minute quarters; overtime counts as nearly done
  function frac(ev) {
    if (!ev) return null;
    if (ev.state === "post") return 1;
    if (ev.state === "pre" || !ev.state) return 0;
    const per = ev.period || 1, m = String(ev.clock || "0:00").split(":");
    const left = (parseFloat(m[0]) || 0) + (m.length > 1 ? (parseFloat(m[1]) || 0) / 60 : 0);
    if (per >= 5) return 0.97;
    return Math.max(0, Math.min(((per - 1) * 15 + (15 - left)) / 60, 0.99));
  }
  const uTxt = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}u`;
  // This week's picks stay out of Graded until Tuesday (device time) after their game; the Live panel shows them as Settled meanwhile (same as the NFL side).
  const releaseAt = (ko) => { const d = new Date(ko), add = ((2 - d.getDay() + 7) % 7) || 7; return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime(); };
  const held = (p) => { const g = P.games[p.gid]; return !!g && !!g.kickoff && started(g) && releaseAt(g.kickoff) > Date.now(); };
  // One pick → what to show. status: ok / risk / dead / hit / push / void / wait
  function evalPlay(x) {
    const p = x.p, gr = x.g, ev = P.live.ev[p.gid], ls = liveStat(p), f = frac(ev), over = p.side === "o", line = p.line;
    const base = { gr, p, ev, clock: clockTxt(ev), cur: null, status: "wait", chip: "No stats yet", room: "", units: null, unitsTxt: "", locked: false, pct: 0, pace: null };
    if (gr && ["hit", "miss", "push", "void"].includes(gr.st)) { // the official grade (final box score saved by the pipeline) wins once it exists
      const win_ = gr.st === "hit", st = gr.st === "miss" ? "dead" : gr.st === "hit" ? "hit" : gr.st, cur = gr.act != null ? gr.act : gr.dflt ? 0 : null;
      const units = st === "push" || st === "void" ? 0 : p.odds != null && isFinite(p.odds) && p.odds !== 0 ? (win_ ? payout(p.odds) : -1) : null;
      const room = gr.ruled ? "Ruled by admin" : gr.dflt ? "Did not play: counted as 0" : st === "void" ? "Did not play" : st === "push" ? "Exactly on the line" : over ? (win_ ? `Cleared by ${num(cur - line)}` : `Short by ${num(line - cur)}`) : (win_ ? `Under by ${num(line - cur)}` : `Over by ${num(cur - line)}`);
      return { ...base, cur, status: st, chip: { hit: "Hit", dead: over ? "Miss" : "Dead", push: "Push", void: "Void" }[st], room, units, locked: true, clock: "Final",
        pct: cur == null ? 0 : Math.max(Math.min((cur / line) * 0.8, 1), 0) * 100, unitsTxt: units == null ? "no odds saved" : uTxt(units) + " locked" };
    }
    // Game is live but this player has no stats yet: treat him as having 0 so far, run the normal estimate, and show On track
    const noStats = (!ls || !ls.inBox) && !!ev && ev.state === "in";
    if ((!ls || !ls.inBox) && !noStats) return base;
    const cur = noStats ? 0 : ls.v, out = { ...base, cur, pct: Math.max(Math.min((cur / line) * 0.8, 1), 0) * 100, pace: f == null ? null : f * 0.8 * 100 };
    const final = ev && ev.state === "post";
    let pr, status, locked = false;
    if (over && cur > line) { status = "hit"; pr = 1; locked = true; }
    else if (!over && cur > line) { status = "dead"; pr = 0; locked = true; }
    else if (final) {
      if (cur === line) { status = "push"; pr = null; locked = true; }
      else if (over) { status = "dead"; pr = 0; locked = true; } // Over finished short
      else { status = "hit"; pr = 1; locked = true; } // Under finished below
    } else {
      const fr = Math.max(f || 0, 0.02), w = Math.min(fr / 0.5, 1) * 0.5;
      const rate = (1 - w) * line + w * (cur / fr);
      const exp = cur + (1 - fr) * rate, sd = Math.max(0.45 * line * Math.sqrt(1 - fr), 1);
      const pu = cdf((line - exp) / sd);
      pr = over ? 1 - pu : pu;
      status = pr >= 0.5 || (noStats && fr < 0.1) ? "ok" : "risk"; // no stats yet is On track only in the first ~6 min; after that the normal estimate decides
    }
    let units = null;
    if (status === "push") units = 0;
    else if (p.odds != null && isFinite(p.odds) && p.odds !== 0) units = pr * payout(p.odds) - (1 - pr);
    const room = status === "dead" && !final ? `Over by ${num(cur - line)}` : status === "dead" ? (over ? `Short by ${num(line - cur)}` : `Over by ${num(cur - line)}`)
      : status === "hit" ? (over ? `Cleared by ${num(cur - line)}` : `Under by ${num(line - cur)}`) : status === "push" ? "Exactly on the line"
      : over ? `${num(line - cur)} yds to go` : `${num(line - cur)} yds of room`;
    return { ...out, status, chip: { ok: "On track", risk: "At risk", dead: over && final ? "Miss" : "Dead", hit: "Hit", push: "Push" }[status], room, units, locked,
      unitsTxt: units == null ? "no odds saved" : uTxt(units) + (locked ? " locked" : " est.") };
  }
  function liveRowHtml(r) {
    const p = r.p, g = P.games[p.gid], mk = MK[p.mk];
    const bar = r.cur == null ? `<div class="lv-bar"></div>` : `<div class="lv-bar"><div class="lv-fill lv-f-${r.status}" style="width:${r.pct.toFixed(1)}%"></div>${r.pace != null && r.status !== "hit" && r.status !== "dead" ? `<div class="lv-pace" style="left:${r.pace.toFixed(1)}%" title="Even pace"></div>` : ""}<div class="lv-line" title="Prop line"></div></div>`;
    const now = r.cur == null ? `<span class="muted">Waiting for live stats</span>` : `<b>${num(r.cur)}</b> now`;
    return `<div class="lv-row"><div class="lv-top"><div class="lv-who"><span class="lv-tag pick">Pick</span><a class="pname" href="#/cfb/player-${esc(norm(p.name).replace(/ /g, "_"))}">${esc(p.name)}</a> <span class="muted small">${esc(p.pos || "")}${p.pos && p.team ? " · " : ""}${esc(p.team || "")}</span></div><span class="lv-chip lv-${r.status}">${esc(r.chip)}</span></div>
      <div class="lv-l2 small muted"><span>${sideWord(p.side)} ${num(p.line)} ${esc(mk.short.toLowerCase())}</span><span class="lv-room lv-t-${r.status}">${esc(r.room)}</span></div>${bar}
      <div class="lv-l2 small muted"><span>${now} · ${esc(matchupOf(g))} ${esc(r.clock)}</span><span class="lv-units ${r.units != null && r.units >= 0 ? "lv-pos" : r.units != null ? "lv-neg" : ""}">${esc(r.unitsTxt)}</span></div>${ruleBtns(p, r.gr)}</div>`;
  }
  function livePanel(tracked) {
    const rows = tracked.map(evalPlay);
    if (!rows.length) return "";
    const room = (r) => (r.cur == null ? 1e9 : r.p.line - r.cur);
    const alive = rows.filter((r) => r.status === "ok" || r.status === "risk"), done = rows.filter((r) => r.locked || r.status === "void"), wait = rows.filter((r) => r.status === "wait");
    const game = (r) => `${(P.games[r.p.gid] || {}).kickoff || "9999"} ${r.p.gid}`; // kickoff order; the id keeps same-time games apart
    const by = (a, b) => game(a).localeCompare(game(b)) || room(a) - room(b) || a.p.name.localeCompare(b.p.name);
    const secs = [["Needs attention", alive.filter((r) => r.status === "risk").sort(by)], ["On track", alive.filter((r) => r.status === "ok").sort(by)],
      ["Settled", done.sort((a, b) => (a.status === "dead") - (b.status === "dead") || by(a, b))], ["No live stats yet", wait.sort(by)]];
    const sum = rows.reduce((s, r) => s + (r.units || 0), 0);
    // W/L: settled = decided picks (pushes counted apart); on pace = settled + live picks counted by current lean (On track = W, At risk = L)
    const wl = (pace) => { let w = 0, l = 0, ps = 0; rows.forEach((r) => { if (r.status === "hit" || (pace && r.status === "ok")) w++; else if (r.status === "dead" || (pace && r.status === "risk")) l++; else if (r.status === "push") ps++; }); const n = w + l;
      return { txt: n ? `${w}–${l}${ps ? `–${ps}` : ""} (${Math.round((100 * w) / n)}%)` : "—" }; };
    const noOdds = rows.filter((r) => r.units == null && r.status !== "wait").length;
    const age = P.live.at ? Math.max(0, Math.round((Date.now() - P.live.at) / 1000)) : null;
    const stale = !!P.live.err || (age != null && age > 120);
    const h = secs.filter((s) => s[1].length).map(([t, l]) => `<h4 class="lv-h">${t} <span class="muted small">(${l.length})</span></h4>${l.map(liveRowHtml).join("")}`).join("");
    return `<div class="panel lv" id="cpk-lv"><h3><span class="lv-dot${stale ? " stale" : ""}"></span>${alive.length || wait.length ? "Live" : "Current week"} <span class="muted small">(${rows.length}) · ${P.live.err ? esc(P.live.err) : age == null ? (!alive.length && !wait.length ? "No games in-progress" : "loading…") : `<span id="cpk-lv-age">updated ${age}s ago</span>`}</span></h3><div class="body">
      <div class="lv-sum"><span>Est. net <b>${uTxt(sum)}</b></span></div>
      <div class="lv-sum lv-wl"><span>Settled <b>${wl(false).txt}</b></span><span>On pace <b>${wl(true).txt}</b></span></div>${h}
      <details class="lv-how small muted" ${P.howOpen ? "open" : ""}><summary>How to read this</summary><p>Bar = stat so far against the line (white mark); grey tick = where an even pace would be. Live numbers come from ESPN and are provisional until the game is final. Units are a rough estimate (not validated): chance of winning from the stat so far and time left, at the odds saved with the pick. Decided picks show the real result. Est. net, Settled and On pace count every college pick you saved whose game has started this week. Settled = picks already won or lost (a push is listed last); On pace also counts live picks by their current lean (On track as a win, At risk as a loss).${noOdds ? ` ${noOdds} pick${noOdds === 1 ? "" : "s"} without saved odds show no units.` : ""}</p></details></div></div>`;
  }
  setInterval(() => { const a = document.getElementById("cpk-lv-age"); if (a && P.live.at && !P.live.err) a.textContent = `updated ${Math.max(0, Math.round((Date.now() - P.live.at) / 1000))}s ago`; }, 5000);

  // ---------- screens ----------
  function row(p, g) {
    const gm = P.games[p.gid], mk = MK[p.mk];
    const chip = { hit: `<span class="pk-res hit">Hit</span>`, miss: `<span class="pk-res miss">Miss</span>`, push: `<span class="pk-res">Push</span>`, void: `<span class="pk-res">Void</span>` }[g.st] || "";
    const right = g.st === "open" ? `<button class="pk-del" data-cpk-del="${esc(p.id)}" aria-label="Remove pick" title="Remove" ${p.saving ? "disabled" : ""}>✕</button>` : chip || `<span class="muted small">${esc(g.why || "")}</span>`;
    const pl = profit(p, g);
    return `<div class="pk-row"><div><a class="pname" href="#/cfb/player-${esc(norm(p.name).replace(/ /g, "_"))}">${esc(p.name)}</a> · ${esc(mk.label)}
      <span class="muted small">${gm ? `${gm.week === 99 ? "Postseason" : `Wk ${esc(gm.week)}`} ${esc(matchupOf(gm))} · ${esc(fmtKo(gm.kickoff))}` : esc(p.gid)}</span>
      <div class="small">${g.st === "open" && !p.saving ? `<span class="pk-edit" data-pkedit="${esc(p.id)}" data-pkedit-side="cfb" role="button" tabindex="0" aria-label="Hold to edit line and price" title="Hold to edit line and price">` : "<span>"}<b>${sideWord(p.side)} ${num(p.line)}</b> ${oddsTxt(p.odds)} <span class="muted">(${esc(p.book || "no book")})</span></span>${g.act != null ? ` · actual <b>${num(g.act)}</b>` : ""}${g.st === "void" ? ` · <span class="muted">${esc(g.why)}</span>` : ""}${g.dflt ? ` · <span class="muted">did not play, counted as 0</span>` : ""}${g.ruled ? ` · <span class="muted">ruled by admin</span>` : ""}${pl != null && ["hit", "miss"].includes(g.st) ? ` · <span class="${pl > 0 ? "pk-up" : "pk-down"}">${unitsTxt(pl)}${logged() ? ` (${dollarTxt(pl * unitFor(p))})` : ""}</span>` : ""}${logged() ? ` <span class="muted">· $${unitFor(p).toFixed(2)} unit</span>` : ""}</div>${ruleBtns(p, g)}</div><div>${p.saving ? `<span class="muted small">Saving…</span>` : right}</div></div>`;
  }
  function view() {
    if (!ready()) return `<p class="muted pad">Sign in to see your college picks.</p>`;
    if (!P.loaded) { if (!P.loading && !P.err) setTimeout(() => load(true), 0); return P.err ? `<p class="pad pk-err">${esc(P.err)} <button id="cpk-retry">Retry</button></p>` : `<p class="muted pad">Loading your college picks…</p>`; }
    setTimeout(startPolling, 0);
    const all = P.picks.map((p) => ({ p, g: grade(p) })).sort((a, b) => (P.games[a.p.gid] ? P.games[a.p.gid].kickoff : "").localeCompare(P.games[b.p.gid] ? P.games[b.p.gid].kickoff : "") || a.p.name.localeCompare(b.p.name));
    // the live panel holds every pick whose game has started and is still going, or ended this week (held out of Graded until Tuesday)
    const tracked = all.filter((x) => { const g = P.games[x.p.gid]; return x.g.st !== "open" && g && (g.status !== "final" || held(x.p)); });
    const liveIds = new Set(tracked.map((x) => x.p.id));
    const open = all.filter((x) => x.g.st === "open"), locked = all.filter((x) => x.g.st === "locked" && !liveIds.has(x.p.id)), graded = all.filter((x) => ["hit", "miss", "push", "void"].includes(x.g.st) && !liveIds.has(x.p.id)).reverse();
    const nHeld = tracked.filter((x) => ["hit", "miss", "push", "void"].includes(x.g.st)).length;
    const R = rec(graded);
    const status = P.saving ? "Saving…" : P.err ? `<span class="pk-err">${esc(P.err)}</span> <button id="cpk-retry">Retry</button>` : "Saved to your account";
    // ROI = profit / units staked (1 u per won or lost pick with saved odds; pushes stake nothing).
    const roi = R.stk > 0 ? (R.pl / R.stk) * 100 : null, upDn = (v) => (v > 0 ? "pk-up" : v < 0 ? "pk-down" : "");
    const pctTxt = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
    let h = `<div class="pk-stats pk-slim"><div class="pk-stat"><span>Record</span><b>${R.txt}</b></div><div class="pk-stat"><span>Hit rate</span><b>${R.pct}</b></div>
      <div class="pk-stat"><span>P/L</span><b class="${R.bets ? upDn(R.pl) : ""}">${R.bets ? unitsTxt(R.pl).replace(" u", "u") : "—"}</b></div><div class="pk-stat"><span>ROI</span><b class="${roi != null ? upDn(roi) : ""}">${roi != null ? pctTxt(roi) : "—"}</b></div></div>
      ${R.bets ? `<p class="small muted pk-sub">${dollarTxt(R.usd)} ${logged() ? "at each pick's unit size" : `at $${unit().toFixed(2)}/unit`}${R.noOdds ? ` · ${R.noOdds} win${R.noOdds === 1 ? "" : "s"} with no odds saved aren't counted` : ""}</p>` : ""}
      <p class="muted small">${status}</p>`;
    const sec = (title, l, empty, fn, note) => `<div class="panel"><h3>${title} (${l.length})</h3><div class="body">${l.length && note ? note : ""}${l.length ? l.map(fn || ((x) => row(x.p, x.g))).join("") : `<p class="muted small">${empty}</p>`}</div></div>`;
    h += livePanel(tracked);
    const editHint = `<p class="muted small pk-edit-hint">Got a better number at another book? Hold a pick's line to edit the line and price.</p>`;
    h += sec("Open · you can change these until kickoff", open, "No open picks. Open a player's card or the Signals page and tap Over or Under.", undefined, editHint);
    h += sec("Locked · game started", locked, "Picks move here at kickoff. They can't be changed or removed after that.");
    h += `<details class="panel pk-graded" ${P.gradedOpen ? "open" : ""}><summary><b>Graded (${graded.length})</b> <span class="muted small">· tap to show${nHeld ? ` · ${nHeld} from this week move here Tuesday` : ""}</span></summary><div class="body">${graded.length ? graded.map((x) => row(x.p, x.g)).join("") : `<p class="muted small">Graded picks appear here after the final box score is saved.</p>`}</div></details>`;
    return h + `<p class="muted small">College picks are separate from your NFL picks. Graded against the line and odds saved when you picked (the book's line, not the Board's graded line). Over hits when the actual is above that line; equal = push; a player not in the box score is void unless ESPN's play-by-play names him in a play (then he played with 0 and the pick grades as usual). 1 unit per pick. Locks are enforced by the Stix server at kickoff. Research tool only.</p>`;
  }
  // Admin only: when a game is over and a pick has no Hit or Miss, rule it. The ruling is about the prop (supabase/021_prop_rulings.sql), so it
  // decides every user's pick on it. Hit/Miss here is for THIS pick's side; "Under hit" means Overs miss.
  function ruleBtns(p, g) {
    const gm = P.games[p.gid];
    if (P.admin !== true || !g || !gm || gm.status !== "final") return "";
    const d = `data-cpkrule-gid="${esc(p.gid)}" data-cpkrule-name="${esc(p.name)}" data-cpkrule-mk="${esc(p.mk)}" data-cpkrule-side="${esc(p.side)}"`;
    if (g.ruled) return `<div class="small pk-rule"><button class="gchip" data-cpkrule="clear" ${d}>Clear ruling</button></div>`;
    if (g.st === "void" || g.dflt || (g.st === "locked" && g.why === "waiting for stats")) return `<div class="small pk-rule"><span class="muted">Admin:</span> <button class="gchip" data-cpkrule="hit" ${d}>Rule Hit</button> <button class="gchip" data-cpkrule="miss" ${d}>Rule Miss</button></div>`;
    return "";
  }
  async function ruleClick(b) {
    const gid = b.dataset.cpkruleGid, name = b.dataset.cpkruleName, mk = b.dataset.cpkruleMk, side = b.dataset.cpkruleSide, what = b.dataset.cpkrule;
    const key = norm(name), R = CFB() && CFB().rulings;
    if (!R || b.disabled) return;
    let outcome = null;
    if (what !== "clear") {
      outcome = (what === "hit") === (side === "o") ? "over" : "under"; // Hit on an Over = the Over hit; Miss on an Over = the Under hit; and so on
      if (!window.confirm(`Rule ${name}'s ${MK[mk] ? MK[mk].short.toLowerCase() : mk} prop: the ${outcome === "over" ? "Over" : "Under"} hit? This decides every user's pick on it (${outcome === "over" ? "Overs hit, Unders miss" : "Unders hit, Overs miss"}). You can clear it later.`)) return;
    } else if (!window.confirm(`Clear the ruling on ${name}? Their picks go back to Void / waiting for stats.`)) return;
    b.disabled = true;
    const r = await ACC().db(`/rest/v1/rpc/${what === "clear" ? "admin_clear_ruling" : "admin_rule_prop"}`, { method: "POST",
      body: what === "clear" ? { p_sport: "cfb", p_game: gid, p_player: key, p_market: mk } : { p_sport: "cfb", p_game: gid, p_player: key, p_market: mk, p_outcome: outcome } });
    if (r.ok) R.set(gid, key, mk, outcome); else window.alert(`Couldn't save the ruling: ${r.error || "try again"}`);
    rerender();
  }
  function bind() {
    const $ = (id) => document.getElementById(id);
    document.querySelectorAll("[data-cpkrule]").forEach((b) => b.addEventListener("click", () => ruleClick(b)));
    const rt = $("cpk-retry"); if (rt) rt.addEventListener("click", () => { P.err = ""; load(true); rerender(); });
    document.querySelectorAll("[data-cpk-del]").forEach((b) => b.addEventListener("click", () => remove(b.dataset.cpkDel)));
    document.querySelectorAll(".lv-how").forEach((d) => d.addEventListener("toggle", () => { P.howOpen = d.open; }));
    document.querySelectorAll(".pk-graded").forEach((d) => d.addEventListener("toggle", () => { P.gradedOpen = d.open; }));
  }
  // whatever the CFB screens ask for when they open: load picks, links for the games on screen
  function prepare(gids) { if (ready()) { if (!P.loaded && !P.loading && !P.err) setTimeout(load, 0); if (gids && gids.length) ensureLinks(gids); } }

  if (ACC()) ACC().onChange(() => { if (!ACC().signedIn()) { P.picks = []; P.loaded = false; P.err = ""; P.games = {}; P.results = {}; P.resultsFor = new Set(); P.links = {}; P.linksAt = {}; P.live = { ev: {}, box: {}, at: 0, err: "", busy: false }; } });
  window.STIX_CFB_PICKS = { view, bind: () => { bind(); refreshSlip(); }, check, picked, slot, playerBox, prepare, ready, _t: { ruleBtns, ruled, slipHtml, slipState, SEL, SLIP, saveMany, grade, rec, parseBox, parseStatus, pickKey, linkFor, profit, state: P, setGames: (g) => { P.games = g; } } };
})();
