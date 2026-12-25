"use strict";
// Stix college football (CFB side; Power 4 games only): Board, Results and player cards.
// The data lives in the Stix database (not in this public repo) and is readable only by signed-in users who confirmed 21+;
// the database enforces that, this file just asks. Reads the tables made by supabase/011_cfb.sql and 012_cfb_team_names.sql, and 019 / 020 (pre-built board rows, results with positions).
(function () {
  const ACC = () => window.STIX_ACCOUNT;
  const PK = () => window.STIX_CFB_PICKS || null; // cfb-picks.js: My picks, bet buttons (CFB side only)
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MK = [
    { id: "player_pass_yds", label: "Passing yards", short: "Passing", stat: "pass_yds" },
    { id: "player_rush_yds", label: "Rushing yards", short: "Rushing", stat: "rush_yds" },
    { id: "player_reception_yds", label: "Receiving yards", short: "Receiving", stat: "rec_yds" },
  ];
  const BOOK = { draftkings: "DraftKings", fanduel: "FanDuel", betmgm: "BetMGM", williamhill_us: "Caesars", fanatics: "Fanatics", betrivers: "BetRivers", espnbet: "ESPN BET", hardrockbet: "Hard Rock", ballybet: "Bally Bet", fliff: "Fliff" };
  const BOOK_RANK = ["draftkings", "fanduel"];
  const C = { rulings: {}, rulingsAt: 0, games: null, wk: null, weekData: {}, loading: false, err: "", mk: "player_pass_yds", q: "", game: "", note: "",
    rWk: "", rMk: "", rPos: "", rBy: "week", rGame: "", post: "up", open: {}, pMk: "", pos: {}, gen: 0, marks: null };

  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "")
    .replace(/[^a-z ]+/g, " ").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, " ").replace(/\s+/g, " ").trim();
  const odds = (v) => (v == null ? "" : v > 0 ? `+${v}` : String(v));
  const num = (v) => (v == null ? "" : Number.isInteger(Number(v)) ? String(Number(v)) : Number(v).toFixed(1));
  const fmtKo = (iso) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  const rerender = () => { if ((location.hash || "").startsWith("#/cfb") && typeof render === "function") render(); };
  const pct = (a, n) => (n ? `${Math.round((100 * a) / n)}%` : "–");
  const sgn = (v) => (v > 0 ? "+" : "") + (Math.round(v * 10) / 10);

  // ---------- team names: abbreviation (CIN) for tight spots, school name without the mascot (Baylor) elsewhere ----------
  const abbr = (g, side) => g[side + "_abbr"] || g[side + "_short"] || g[side + "_team"];
  const school = (g, side) => g[side + "_short"] || g[side + "_team"];
  const sideOf = (g, teamName) => (teamName === g.home_team ? "home" : teamName === g.away_team ? "away" : null);
  const matchup = (g, fn = abbr) => `${fn(g, "away")} @ ${fn(g, "home")}`;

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
  const inList = (a) => "(" + a.map((x) => encodeURIComponent(x)).join(",") + ")";
  // Postseason (Michael 2026-12-24): every game after Army-Navy (Dec 12, 2026). ESPN numbers these "postseason week 1", and only the
  // week number is stored, so here they are moved to their own slot after the last regular week. Display only; nothing stored changes.
  const POST_FROM = Date.parse("2026-12-13T08:00:00Z"), POST_WK = 99; // ESPN's 2026 postseason start
  const tagPost = (gs) => { for (const g of gs) if (Date.parse(g.kickoff) >= POST_FROM) { if (g.dbWeek === undefined) g.dbWeek = g.week; g.week = POST_WK; } return gs; };
  const wkName = (w) => (w === POST_WK ? "Postseason" : `Week ${w}`);
  const wkShort = (w) => (w === POST_WK ? "Bowl" : w);
  const fmtDay = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  const weeksList = () => [...new Set(C.games.map((g) => g.week).filter((w) => w != null))].sort((a, b) => a - b);

  async function loadGames() { C.games = tagPost(await getAll("/rest/v1/cfb_games?select=*&order=kickoff.asc,game_id.asc")); }
  // Admin rulings (supabase/021_prop_rulings.sql): when a finished game has no box-score result for a prop, an admin can rule it Over or Under.
  // Used only where the box score gives no result; a real stat always wins. Key: game id | normalized player name | market.
  const ruleKey = (gid, key, mk) => `${gid}|${key}|${mk}`;
  async function loadRulings(force) {
    if (C.rulingsAt && !force) return;
    try {
      const r = await ACC().db("/rest/v1/prop_rulings?select=game_id,player_id,market,outcome&sport=eq.cfb&limit=5000");
      if (r.ok && Array.isArray(r.data)) { const m = {}; for (const x of r.data) m[ruleKey(x.game_id, x.player_id, x.market)] = x.outcome; C.rulings = m; C.rulingsAt = Date.now(); }
    } catch { /* no rulings shown; results are unchanged */ }
  }
  function setRuling(gid, key, mk, outcome) { const m = { ...C.rulings }; if (outcome) m[ruleKey(gid, key, mk)] = outcome; else delete m[ruleKey(gid, key, mk)]; C.rulings = m; }

  // ---------- this device's copy of each week (signed-in users only) ----------
  // A week's board rows and results are kept on the device with a "signature": for each of its games, when the pipeline last
  // rebuilt its board rows (cfb_board_state.built_utc) and last saved its box score (cfb_pull_state.results_fetched_utc).
  // Next visit, a week whose signature is unchanged (and that was saved less than a day ago, so player positions stay fresh)
  // is drawn from the copy instead of downloaded. The copy belongs to the signed-in user and is deleted on sign-out.
  // Any storage problem (private browsing, blocked) just means the week is downloaded as before.
  const WC = (() => {
    const NAME = "stix", STORE = "files", PREFIX = "cfb-wk-", MAX_AGE = 24 * 3600e3, WAIT_MS = 1500, VER = 2;
    const open = () => new Promise((ok, bad) => {
      const rq = indexedDB.open(NAME, 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
      rq.onsuccess = () => ok(rq.result); rq.onerror = () => bad(rq.error); rq.onblocked = () => bad(new Error("blocked"));
    });
    const uid = () => { try { return (ACC().user() || {}).id || ""; } catch { return ""; } };
    async function get(wk, sig) {
      const me = uid(); if (!me || !sig) return null;
      try {
        const v = await Promise.race([open().then((db) => new Promise((ok) => {
          const rq = db.transaction(STORE, "readonly").objectStore(STORE).get(PREFIX + wk);
          rq.onsuccess = () => ok(rq.result || null); rq.onerror = () => ok(null);
        })), new Promise((ok) => setTimeout(() => ok(null), WAIT_MS))]);
        return v && v.ver === VER && v.user === me && v.sig === sig && Date.now() - v.saved < MAX_AGE ? v.data : null;
      } catch { return null; }
    }
    async function put(wk, sig, data) {
      const me = uid(); if (!me || !sig) return;
      try { const db = await open(); db.transaction(STORE, "readwrite").objectStore(STORE).put({ ver: VER, user: me, sig, saved: Date.now(), data }, PREFIX + wk); } catch { /* not kept */ }
    }
    async function wipe() { // every week's copy (sign-out)
      try {
        const db = await open(), st = db.transaction(STORE, "readwrite").objectStore(STORE), rq = st.getAllKeys();
        rq.onsuccess = () => { for (const k of rq.result || []) if (String(k).startsWith(PREFIX)) st.delete(k); };
      } catch { /* nothing kept */ }
    }
    return { get, put, wipe };
  })();
  // per game: [board rebuilt, box score saved] (null = not loaded; then nothing is reused or kept)
  async function loadMarks() {
    try {
      const [b, r] = await Promise.all([getAll("/rest/v1/cfb_board_state?select=game_id,built_utc&order=game_id.asc"),
        getAll("/rest/v1/cfb_pull_state?select=game_id,results_fetched_utc,first_ok_utc&order=game_id.asc")]);
      const m = {};
      for (const x of b) (m[x.game_id] = m[x.game_id] || ["", ""])[0] = x.built_utc || "";
      for (const x of r) (m[x.game_id] = m[x.game_id] || ["", ""])[1] = x.results_fetched_utc || "";
      C.marks = m; C.built = b; C.posted = r.filter((x) => x.first_ok_utc); C.marksAt = Date.now();
    } catch { C.marks = null; }
  }
  const weekSig = (wk) => (C.marks ? JSON.stringify(C.games.filter((g) => g.week === wk).map((g) => [g.game_id, ...(C.marks[g.game_id] || ["", ""])])) : "");
  // Loading is done in parallel: up to 3 weeks at a time. Each week is one round of requests: the pre-built board rows
  // (cfb_board, made by the pipeline from cfb_lines; supabase/019), which games have them, which games have lines at all, and
  // the box-score results with each player's position (cfb_results_pos; supabase/020). A game that has lines but no board rows
  // yet (e.g. the pipeline's rebuild hasn't run) falls back to its raw lines, boiled down here as before.
  // Calls queue behind each other so two screens asking for the same weeks never download them twice.
  async function pool(tasks, n) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, async () => { while (i < tasks.length) await tasks[i++](); }));
  }
  let loadChain = Promise.resolve();
  function loadWeeks(list) {
    const p = loadChain.catch(() => {}).then(() => doLoad(list));
    loadChain = p;
    return p;
  }
  async function doLoad(list) {
    const need = list.filter((w) => !C.weekData[w]), gen = C.gen, raw = {};
    if (!need.length) return;
    await pool(need.map((wk) => async () => {
      const sig = weekSig(wk), kept = await WC.get(wk, sig);
      if (kept) { raw[wk] = kept; return; } // unchanged since this device saved it
      const ids = C.games.filter((g) => g.week === wk).map((g) => g.game_id), d = { board: [], lines: [], results: [], players: [] };
      if (ids.length) {
        const inIds = inList(ids);
        const fresh = C.marks && Date.now() - C.marksAt < 60e3; // the two status tables were just read by loadMarks: don't ask again per week
        // rosters of the teams still to play: their players have no box score yet, so this is where team search gets their team
        const tids = [...new Set(C.games.filter((g) => g.week === wk && g.status !== "final").flatMap((g) => [g.home_id, g.away_id]).filter(Boolean))];
        const [board, built, posted, results, players] = await Promise.all([
          getAll(`/rest/v1/cfb_board?select=game_id,market,player_key,player_name,kind,books&game_id=in.${inIds}&order=game_id.asc,market.asc,player_key.asc`),
          fresh ? C.built.filter((x) => ids.includes(x.game_id)) : getAll(`/rest/v1/cfb_board_state?select=game_id&game_id=in.${inIds}&order=game_id.asc`),
          fresh ? C.posted.filter((x) => ids.includes(x.game_id)) : getAll(`/rest/v1/cfb_pull_state?select=game_id&first_ok_utc=not.is.null&game_id=in.${inIds}&order=game_id.asc`),
          getAll(`/rest/v1/cfb_results_pos?select=game_id,athlete_id,player_name,team_name,pass_att,pass_yds,rush_att,rush_yds,rec,rec_yds,pos&game_id=in.${inIds}&order=game_id.asc,athlete_id.asc`),
          tids.length ? Promise.all(Array.from({ length: Math.ceil(tids.length / 9) }, (_, i) => getAll(`/rest/v1/cfb_players?select=name,team_name&team_id=in.${inList(tids.slice(i * 9, i * 9 + 9))}&order=athlete_id.asc`))).then((a) => a.flat()).catch(() => null) : []]);
        d.players = players || [];
        d.noRoster = !players; // not kept on the device, so the next visit asks again
        const have = new Set(built.map((b) => b.game_id)), missing = posted.map((p) => p.game_id).filter((g) => !have.has(g));
        d.board = board.filter((b) => have.has(b.game_id));
        d.results = results;
        if (missing.length) d.lines = await getAll(`/rest/v1/cfb_lines?select=game_id,pull_type,captured_utc,book,market,player_name,line,over_price,under_price&game_id=in.${inList(missing)}&order=id.asc`);
        // ESPN's roster stops at 100 players a team: anyone it misses gets the team from his earlier box scores
        const listed = new Set(d.players.concat(results.map((r) => ({ name: r.player_name }))).map((p) => norm(p.name)));
        const openIds = new Set(C.games.filter((g) => g.week === wk && g.status !== "final").map((g) => g.game_id));
        const names = [...new Set(d.board.concat(d.lines).filter((x) => openIds.has(x.game_id) && !listed.has(norm(x.player_name))).map((x) => x.player_name))];
        if (names.length) {
          const quoted = inList(names.map((n) => `"${n.replace(/["\\]/g, "")}"`));
          const past = await getAll(`/rest/v1/cfb_results_pos?select=name:player_name,team_name&player_name=in.${quoted}&order=game_id.asc,athlete_id.asc`).catch(() => null);
          if (past) d.players = d.players.concat(past); else d.noRoster = true;
        }
      }
      raw[wk] = d;
      if (gen === C.gen && !d.noRoster) WC.put(wk, sig, d);
    }), 3);
    if (gen !== C.gen) return; // signed out while loading: drop it
    for (const wk of need) {
      for (const r of raw[wk].results) { r.pos = r.pos || ""; C.pos[r.athlete_id] = r.pos; }
      C.weekData[wk] = raw[wk];
    }
  }
  const loadWeek = async (wk) => { await loadWeeks([wk]); return C.weekData[wk]; };
  const loadAllWeeks = () => loadWeeks(weeksList());
  const allLoaded = () => !!C.games && weeksList().every((w) => C.weekData[w]);

  // One row per game + market + player: the graded (~1 h before kickoff) line if captured, else the latest line showing.
  // Built once per week and reused (rebuilt only if that week's data or the games list is replaced). Callers must not change the rows.
  const RC = new Map();
  function rowsFor(wk) {
    const d = C.weekData[wk]; if (!d) return [];
    const hit = RC.get(wk);
    if (hit && hit.d === d && hit.g === C.games && hit.ru === C.rulings) return hit.rows;
    const rows = buildRows(wk, d);
    RC.set(wk, { d, g: C.games, ru: C.rulings, rows });
    return rows;
  }
  function buildRows(wk, d) {
    const games = new Map(C.games.filter((g) => g.week === wk).map((g) => [g.game_id, g]));
    const resBy = new Map();
    for (const r of d.results) (resBy.get(r.game_id) || resBy.set(r.game_id, new Map()).get(r.game_id)).set(norm(r.player_name), r);
    // one entry per game + market + player: { gid, kind, books (main line first) }
    const entries = d.board.map((b) => ({ gid: b.game_id, kind: b.kind,
      books: b.books.map((x) => Object.assign({ game_id: b.game_id, market: b.market, player_name: b.player_name, pull_type: b.kind }, x)) }));
    const groups = new Map();
    for (const l of d.lines) { // raw lines (games without board rows yet): boiled down here, same rules as pipeline/cfb_board.py
      const k = `${l.game_id}|${l.market}|${norm(l.player_name)}`;
      (groups.get(k) || groups.set(k, []).get(k)).push(l);
    }
    for (const ls of groups.values()) {
      const kind = ls.some((l) => l.pull_type === "pregame") ? "pregame" : "first";
      const byBook = new Map();
      for (const l of ls.filter((x) => x.pull_type === kind)) { // latest capture per book
        const o = byBook.get(l.book); if (!o || l.captured_utc > o.captured_utc) byBook.set(l.book, l);
      }
      const books = [...byBook.values()].sort((a, b) => {
        const ra = BOOK_RANK.indexOf(a.book), rb = BOOK_RANK.indexOf(b.book);
        return (ra < 0 ? 9 : ra) - (rb < 0 ? 9 : rb) || a.book.localeCompare(b.book);
      });
      entries.push({ gid: ls[0].game_id, kind, books });
    }
    const roster = new Map(); // name -> teams with a player of that name
    for (const p of d.players || []) { const k = norm(p.name); (roster.get(k) || roster.set(k, new Set()).get(k)).add(p.team_name); }
    const rows = [];
    for (const { gid, kind, books } of entries) {
      const g = games.get(gid); if (!g || !books.length) continue;
      const main = books[0], mk = MK.find((m) => m.id === main.market);
      const res = (resBy.get(g.game_id) || new Map()).get(norm(main.player_name)) || null;
      let act = null, outcome = "";
      if (g.status === "final") {
        if (res) {
          act = res[mk.stat] == null ? 0 : Number(res[mk.stat]); // listed in the box score but no entry for this stat = 0
          const line = Number(main.line);
          outcome = act > line ? "over" : act < line ? "under" : "push";
        } else outcome = "nomatch";
      }
      let dnp = false;
      if (outcome === "nomatch" && Number(main.line) > 0 && !C.rulings[ruleKey(g.game_id, norm(main.player_name), main.market)]) { outcome = "under"; dnp = true; } // did not play counts as 0: Under wins, Over loses (Michael 2026-12-06)
      let ruled = false;
      if (outcome === "nomatch") { const ru = C.rulings[ruleKey(g.game_id, norm(main.player_name), main.market)]; if (ru === "over" || ru === "under") { outcome = ru; ruled = true; } } // admin ruling: only where the box score has no result
      const side = res ? sideOf(g, res.team_name) : null;
      // No box score yet: the roster's team, only when exactly one of the game's two teams lists the name. Used for search and the
      // team label only; grading, signals and ranks still go by the box score.
      const on = res ? [] : [...(roster.get(norm(main.player_name)) || [])].filter((t) => sideOf(g, t));
      const rside = on.length === 1 ? sideOf(g, on[0]) : null;
      rows.push({ g, wk, mk, rside, name: main.player_name, key: norm(main.player_name), team: res ? res.team_name : "", side, pos: res ? res.pos : "",
        main, books, kind, act, outcome, ruled, dnp });
    }
    rows.sort((a, b) => a.g.kickoff.localeCompare(b.g.kickoff) || a.g.game_id.localeCompare(b.g.game_id) || (a.side || "").localeCompare(b.side || "") || a.name.localeCompare(b.name) || MK.indexOf(a.mk) - MK.indexOf(b.mk)); // same player, same game: Passing, Rushing, Receiving
    return rows;
  }
  const teamAbbr = (r) => (r.side || r.rside ? abbr(r.g, r.side || r.rside) : "");
  const teamSchool = (r) => (r.side || r.rside ? school(r.g, r.side || r.rside) : "");
  const graded = (r) => r.g.status === "final" && r.outcome !== "nomatch" && r.outcome !== "";

  async function start() {
    if (C.loading) return;
    C.loading = true; C.err = "";
    try {
      if (!C.games) await Promise.all([loadGames(), loadMarks(), loadRulings()]);
      else await loadRulings();
      if (/^#\/cfb\/(results|signals|player-)/.test(location.hash || "")) await loadAllWeeks();
      if (C.wk == null && C.games.length) {
        const weeks = weeksList();
        const up = weeks.find((w) => C.games.some((g) => g.week === w && g.status !== "final"));
        let pick = up != null ? up : weeks[weeks.length - 1];
        await loadWeek(pick);
        if (!C.weekData[pick].board.length && !C.weekData[pick].lines.length && weeks.indexOf(pick) > 0) { // next week's lines aren't posted yet: show last week
          C.note = `${wkName(pick)} lines aren't posted yet. Showing ${wkName(weeks[weeks.indexOf(pick) - 1]).toLowerCase()}.`;
          pick = weeks[weeks.indexOf(pick) - 1];
          await loadWeek(pick);
        }
        C.wk = pick; C.auto = pick;
      } else if (C.wk != null) await loadWeek(C.wk);
      if (/^#\/cfb\/(results|signals|player-)/.test(location.hash || "")) await loadAllWeeks();
    } catch (e) { C.err = `Couldn't load college football data: ${e.message}`; }
    C.loading = false;
    rerender();
  }

  // ---------- shared bits ----------
  const resCell = (r) => (r.outcome === "nomatch" ? `<span class="muted small" title="No player with this name in the box score (did not play, or the name is written differently)">no match</span>`
    : r.outcome ? `<span class="res ${r.outcome}">${r.outcome}</span>${r.ruled ? ` <span class="muted small" title="Ruled by an admin: the box score had no result">ruled</span>` : ""}${r.dnp ? ` <span class="muted small" title="Not in the box score: counted as 0, so the Under wins">dnp</span>` : ""}` : "");
  const pLink = (r) => `<a class="pname" href="#/cfb/player-${esc(r.key.replace(/ /g, "_"))}"><b>${esc(r.name)}</b></a>`;
  const mkTabs = (cur, attr, withAll) => `<span class="mtabs">${withAll ? `<button class="gchip ${cur === "" ? "on" : ""}" ${attr}=""><b>All</b></button>` : ""}${MK.map((m) => `<button class="gchip ${cur === m.id ? "on" : ""}" ${attr}="${m.id}"><b>${m.short}</b></button>`).join("")}</span>`;
  const foot = `<p class="muted small">Power 4 games (ACC, Big Ten, Big 12, SEC, Notre Dame). Lines: The Odds API, graded on the line captured about 1 hour before kickoff (DraftKings first, then FanDuel; every book is on the player's card). Results: ESPN box scores; a player in the box score with no entry for a stat counts as 0. Research tool only.</p>`;
  const searchBox = () => `<input id="c-q" type="search" placeholder="Search player or team" value="${esc(C.q)}" autocomplete="off">`;

  // ---------- Board ----------
  // The postseason spans a month, so its board shows either the games still to be played (soonest first) or the finished ones
  // (newest first), with a heading for each day.
  const postView = () => (C.wk !== POST_WK ? "" : !C.games.some((g) => g.week === POST_WK && g.status !== "final") ? "done"
    : !C.games.some((g) => g.week === POST_WK && g.status === "final") ? "up" : C.post);
  function boardGames() {
    const v = postView(), gs = C.games.filter((g) => g.week === C.wk && (!v || (g.status === "final") === (v === "done")));
    return v === "done" ? gs.reverse() : gs;
  }
  function boardRows() {
    const q = norm(C.q), at = new Map(boardGames().map((g, i) => [g.game_id, i]));
    return rowsFor(C.wk).filter((r) => at.has(r.g.game_id) && r.mk.id === C.mk && (!C.game || r.g.game_id === C.game) &&
      (!q || r.key.includes(q) || norm(teamSchool(r)).includes(q) || norm(teamAbbr(r)).includes(q))).sort((a, b) => at.get(a.g.game_id) - at.get(b.g.game_id)); // stable: keeps each game's own order
  }
  // Phone Board (Michael 2026-12-24: same look as the NFL side): a header per game and a card per player line, week pills, short search.
  // Wider screens keep the table below.
  const PHONE = window.matchMedia("(max-width: 760px)");
  if (PHONE.addEventListener) PHONE.addEventListener("change", rerender);
  function phoneCard(r) {
    const sub = [teamAbbr(r), r.pos].filter(Boolean).join(" · ");
    const right = r.g.status === "final" ? `<span class="small">${r.act == null ? "" : `Act <b>${num(r.act)}</b> `}${resCell(r)}</span>`
      : r.kind === "first" ? `<span class="chip snapchip" title="First-posted line. The graded line is captured about 1 hour before kickoff.">1st</span>` : "";
    return `<a class="mcard ccard" href="#/cfb/player-${esc(r.key.replace(/ /g, "_"))}"><div class="mcard-h"><div><div class="mname">${esc(r.name)}</div>${sub ? `<div class="muted small">${esc(sub)}</div>` : ""}</div>
      <div class="ccard-r"><div><span class="muted small">${r.mk.short}</span> <b class="ccard-line">${num(r.main.line)}</b></div>${right}</div><span class="mchev">›</span></div></a>`;
  }
  function phoneBoard(gs, v, rows) {
    const count = (done) => C.games.filter((g) => g.week === POST_WK && (g.status === "final") === done).length;
    const state = (g) => (g.status === "final" ? `Final ${g.away_score}–${g.home_score}` : esc(fmtKo(g.kickoff)));
    let h = mkTabs(C.mk, "data-cm") +
      (v ? `<div class="mtabs" role="group" aria-label="Postseason games">${[["up", "Upcoming", false], ["done", "Finished", true]].map(([k, l, d]) => `<button class="gchip ${v === k ? "on" : ""}" data-cpost="${k}" ${count(d) ? "" : "disabled"}><b>${l} (${count(d)})</b></button>`).join("")}</div>` : "") +
      `<div class="gamebar" role="group" aria-label="Choose a game"><button class="gchip ${C.game ? "" : "on"}" data-cg=""><b>All games</b><span class="muted small">${gs.length} games</span></button>` +
      gs.map((g) => `<button class="gchip ${C.game === g.game_id ? "on" : ""}" data-cg="${esc(g.game_id)}"><b>${esc(matchup(g))}</b><span class="muted small">${state(g)}</span></button>`).join("") + `</div>` +
      `<div class="filters mfilters"><div class="flab">Week <div class="wkslider" role="tablist" aria-label="Week">${weeksList().map((w) => `<button type="button" class="wkchip ${w === C.wk ? "on" : ""}" data-cwk-pick="${w}">${w === POST_WK ? "Bowl" : `W${w}`}</button>`).join("")}</div></div>
      <label>Player <span class="qw">${searchBox().replace("Search player or team", "Name or team")}<button type="button" class="qx" id="c-qx" aria-label="Clear search"${C.q ? "" : " hidden"}>×</button></span></label></div>`;
    if (!rows.length) return h + `<p class="muted pad">No lines for this filter yet. Lines are collected starting midweek and again about 1 hour before kickoff.</p>` + foot;
    let last = "";
    for (const r of rows) {
      if (r.g.game_id !== last) {
        if (last) h += `</section>`;
        last = r.g.game_id;
        h += `<section class="mgame${C.game ? " one" : ""}"><div class="mgame-h"><div><b>${esc(matchup(r.g))}</b> <span class="muted">${state(r.g)}</span></div></div>`;
      }
      h += phoneCard(r);
    }
    return h + `</section>` + foot;
  }
  function board() {
    const gs = boardGames(), v = postView();
    const count = (done) => C.games.filter((g) => g.week === POST_WK && (g.status === "final") === done).length;
    const rows = boardRows();
    if (PHONE.matches) return phoneBoard(gs, v, rows);
    const anyFinal = rows.some((r) => r.g.status === "final");
    let h = `<div class="c-bar"><label class="small">Week <select id="c-wk">${weeksList().map((w) => `<option value="${w}" ${w === C.wk ? "selected" : ""}>${w === POST_WK ? "Postseason" : w}</option>`).join("")}</select></label>${mkTabs(C.mk, "data-cm")}${searchBox()}</div>
      ${v ? `<div class="mtabs" role="group" aria-label="Postseason games">${[["up", "Upcoming", false], ["done", "Finished", true]].map(([k, l, d]) => `<button class="gchip ${v === k ? "on" : ""}" data-cpost="${k}" ${count(d) ? "" : "disabled"}><b>${l} (${count(d)})</b></button>`).join("")}</div>` : ""}
      <div class="gamebar" role="group" aria-label="Choose a game"><button class="gchip ${C.game ? "" : "on"}" data-cg=""><b>All</b><span class="muted small">${gs.length}</span></button>` +
      gs.map((g) => `<button class="gchip ${C.game === g.game_id ? "on" : ""}" data-cg="${esc(g.game_id)}"><b>${esc(matchup(g))}</b><span class="muted small">${g.status === "final" ? `Final ${g.away_score}–${g.home_score}` : esc(fmtKo(g.kickoff))}</span></button>`).join("") + `</div>`;
    if (!rows.length) return h + `<p class="muted pad">No lines for this filter yet. Lines are collected starting midweek and again about 1 hour before kickoff.</p>` + foot;
    h += `<div class="panel"><table class="ctable"><thead><tr><th>Player</th><th>Team</th><th class="num">Line</th>${anyFinal ? `<th class="num">Act</th><th>Result</th>` : ""}</tr></thead><tbody>`;
    let last = "", day = "";
    for (const r of rows) {
      if (v && fmtDay(r.g.kickoff) !== day) {
        day = fmtDay(r.g.kickoff);
        h += `<tr class="ghead"><td colspan="${anyFinal ? 5 : 3}"><b>${esc(day.toUpperCase())}</b></td></tr>`;
      }
      if (r.g.game_id !== last) {
        last = r.g.game_id;
        h += `<tr class="ghead"><td colspan="${anyFinal ? 5 : 3}"><b>${esc(matchup(r.g))}</b> <span class="muted">· ${r.g.status === "final" ? `Final ${r.g.away_score}–${r.g.home_score}` : esc(fmtKo(r.g.kickoff))}</span></td></tr>`;
      }
      h += `<tr><td>${pLink(r)}${r.pos ? ` <span class="muted small">${esc(r.pos)}</span>` : ""}</td><td>${esc(teamAbbr(r)) || '<span class="muted">–</span>'}</td>
        <td class="num"><b>${num(r.main.line)}</b>${r.kind === "first" ? ` <span class="chip snapchip" title="First-posted line. The graded line is captured about 1 hour before kickoff.">1st</span>` : ""}</td>
        ${anyFinal ? `<td class="num">${r.act == null ? '<span class="muted">–</span>' : `<b>${num(r.act)}</b>`}</td><td>${resCell(r)}</td>` : ""}</tr>`;
    }
    return h + `</tbody></table></div><p class="muted small">Tap a player for his card: every game, every book's line and odds.</p>` + foot;
  }

  // ---------- Game board (Michael 2026-12-24: the NFL side's board, gameboard.js, for college) ----------
  // Every player with a line, game by game. Row 1: name, line move since first posted. Row 2: line and actual for the last 5 weeks
  // plus this game, and catch share (QB: pass attempts; Rush tab: carries). College data has no snaps, targets, aDOT,
  // reception lines, spread or weather, so those parts of the NFL board are not here. The old list is at #/cfb/list.
  const GB = { tab: "yds", keepY: null, open: {}, busy: {}, shown: new Map(), pop: null };
  const GTABS = [{ id: "yds", label: "Yards" }, { id: "rush", label: "Rush yds" }];
  const C1 = 216, C2 = 160, H = 50, MINUS = "\u2212";
  const f1 = (v) => v.toFixed(1);
  const whole = (v) => (v < 0 ? MINUS : "") + Math.abs(Math.round(v));
  const lastName = (n) => {
    const p = String(n || "").trim().split(/\s+/);
    while (p.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(p[p.length - 1])) p.pop();
    return p.length > 1 ? p.slice(1).join(" ") : p[0] || "";
  };
  // the board's week (set by start) and the five weeks before it
  const boardWk = () => (C.auto != null ? C.auto : C.wk);
  const pastWeeks = () => weeksList().filter((w) => w < boardWk()).slice(-5);

  // first-posted lines of this week's games that already have their pre-game line (otherwise the line shown is the first one)
  async function loadOpen(wk) {
    if (GB.busy[wk] || !C.weekData[wk]) return;
    const ids = [...new Set(rowsFor(wk).filter((r) => r.kind === "pregame").map((r) => r.g.game_id))];
    const sig = ids.join(",");
    if (GB.open[wk] && GB.open[wk].sig === sig) return;
    GB.busy[wk] = true;
    const map = new Map();
    try {
      const ls = ids.length ? await getAll(`/rest/v1/cfb_lines?select=game_id,market,player_name,book,line,captured_utc&pull_type=eq.first&book=in.(draftkings,fanduel)&game_id=in.${inList(ids)}&order=id.asc`) : [];
      for (const l of ls) { const k = `${l.game_id}|${l.market}|${norm(l.player_name)}|${l.book}`; if (!map.has(k)) map.set(k, Number(l.line)); }
    } catch { /* no move shown */ }
    GB.open[wk] = { sig, map }; GB.busy[wk] = false;
    if (ids.length) rerender();
  }

  // box scores of the loaded weeks: team|name -> week -> line, and team receptions per game (for catch share)
  function boxIndex(weeks) {
    const by = new Map(), rec = new Map();
    for (const w of weeks) {
      const d = C.weekData[w]; if (!d) continue;
      for (const x of d.results) {
        const k = `${x.team_name}|${norm(x.player_name)}`;
        (by.get(k) || by.set(k, new Map()).get(k)).set(w, x);
        const t = `${x.game_id}|${x.team_name}`; rec.set(t, (rec.get(t) || 0) + Number(x.rec || 0));
      }
    }
    return { by, rec };
  }

  function info(r, box, lines, weeks) {
    const side = r.side || r.rside, team = side ? r.g[side + "_team"] : "";
    const games = box.by.get(`${team}|${r.key}`) || new Map();
    const past = weeks.map((w) => {
      const x = games.get(w), mm = lines.get(`${w}|${r.key}|${r.mk.id}`);
      const tot = x ? box.rec.get(`${x.game_id}|${x.team_name}`) : 0;
      return { line: mm != null ? mm : null, act: x ? Number(x[r.mk.stat] || 0) : null,
        share: x && tot ? Number(x.rec || 0) / tot : null, att: x ? x.pass_att : null, car: x ? x.rush_att : null };
    });
    const latest = [...games.keys()].sort((a, b) => b - a).map((w) => games.get(w))[0];
    const now = Number(r.main.line), first = GB.open[r.wk] && GB.open[r.wk].map.get(`${r.g.game_id}|${r.mk.id}|${r.key}|${r.main.book}`);
    const prior = past.filter((w) => w.line != null);
    return { r, key: r.key, name: r.name, team, side, pos: r.pos || (latest && latest.pos) || "", mk: r.mk, qb: r.mk.id === "player_pass_yds",
      now, open: first != null && r.kind === "pregame" ? first : null, // null: only one capture so far, so no move to show
      act: r.g.status === "final" ? r.act : null, weeks: past,
      lastLine: prior.length ? prior[prior.length - 1].line : null };
  }
  const movedOpen = (o) => o.open != null && Math.abs(o.now - o.open) >= 3 && o.open > 0 && Math.abs(o.now - o.open) / o.open >= 0.1;
  const movedWeek = (o) => o.lastLine > 0 && Math.abs(o.now - o.lastLine) >= 10 && Math.abs(o.now - o.lastLine) / o.lastLine >= 0.1;

  function spark(o) {
    if (o.open == null) return "";
    const w = 40, h = 13, lo = Math.min(o.open, o.now), hi = Math.max(o.open, o.now), span = Math.max(hi - lo, o.open < 12 ? 1 : 4), mid = (hi + lo) / 2;
    const Y = (v) => h / 2 - ((v - mid) / span) * (h - 5);
    const c = o.now > o.open ? "var(--over)" : o.now < o.open ? "var(--under)" : "var(--muted)";
    return `<svg width="${w}" height="${h}" aria-hidden="true"><path d="M2 ${f1(Y(o.open))}H${w / 2}V${f1(Y(o.now))}H${w - 2}" fill="none" stroke="${c}" stroke-width="1.6"/><circle cx="${w - 2}" cy="${f1(Y(o.now))}" r="2" fill="${c}"/></svg>`;
  }
  // same drawing as the NFL board's two charts
  function weekChart(o) {
    const step = C1 / 6, vals = o.weeks.map((w) => w.line).filter((v) => v != null).concat(o.now);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const ly = (v) => H - (21 + (hi > lo ? (v - lo) / (hi - lo) : 0.5) * 7);
    let s = `<svg viewBox="0 0 ${C1} ${H}" role="img" aria-label="Line and actual by week">`;
    if (movedWeek(o)) s += `<rect class="gmb-box" data-gbo="week" x="${5 * step + 1}" y="1" width="${step - 2}" height="${H - 3}" rx="6"/>`;
    const cols = o.weeks.concat([{ line: o.now, act: o.act }]), off = 6 - cols.length;
    cols.forEach((c, i) => {
      const cx = step * (i + off) + step / 2;
      if (c.act == null) { if (i < cols.length - 1) s += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="10" fill="var(--muted)" opacity=".6">${MINUS}</text>`; return; }
      let top = H - 15, col = "var(--muted)";
      if (c.line > 0 && c.act !== c.line) {
        const t = ly(c.line), over = c.act > c.line, h = H - (H - t) * (c.act / c.line);
        top = over ? Math.max(14, Math.min(t - 4, h)) : Math.min(H - 14, Math.max(t + 4, h));
        col = over ? "var(--over)" : "var(--under)";
      }
      s += `<rect x="${cx - 13}" y="${f1(top)}" width="26" height="${f1(H - top)}" rx="3" fill="${col}" opacity=".2"/><text x="${cx}" y="${H - 3.5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${col}">${whole(c.act)}</text>`;
    });
    const seq = cols.map((c, i) => ({ i: i + off, v: c.line, now: i === cols.length - 1 })).filter((c) => c.v != null);
    if (seq.length > 1) s += `<polyline fill="none" stroke="var(--ink)" stroke-width="1" opacity=".5" points="${seq.map((c) => `${f1(step * c.i + step / 2)},${f1(ly(c.v))}`).join(" ")}"/>`;
    for (const c of seq) {
      const cx = step * c.i + step / 2, col = c.now ? "var(--accent)" : "var(--ink)";
      s += `<circle cx="${cx}" cy="${f1(ly(c.v))}" r="${c.now ? 2.8 : 1.8}" fill="${col}"/><text x="${cx}" y="${f1(ly(c.v) - 5)}" text-anchor="middle" font-size="${c.now ? 11.5 : 9.5}" font-weight="${c.now ? 750 : 500}" fill="${c.now ? "var(--accent)" : "var(--muted)"}">${num(c.v)}</text>`;
    }
    return s + "</svg>";
  }
  function volume(o) {
    const rush = GB.tab === "rush", key = rush ? "car" : o.qb ? "att" : "share", isPct = key === "share";
    const label = rush ? "Carries" : o.qb ? "Pass att" : "Catch %", step = C2 / 5, off = 5 - o.weeks.length;
    const pts = o.weeks.map((w, i) => ({ i: i + off, v: w[key] == null ? null : Number(w[key]) })).filter((p) => p.v != null);
    let s = `<svg viewBox="0 0 ${C2} ${H}" role="img" aria-label="${label} by week"><text class="gmb-lab" x="${C2 - 2}" y="7.5" text-anchor="end">${label}</text>`;
    if (pts.length) {
      const vals = pts.map((p) => p.v), lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, isPct ? 0.12 : 10), mid = (hi + lo) / 2;
      const Y = (v) => 23 + (H - 29) * (0.5 - (v - mid) / span);
      if (pts.length > 1) s += `<polyline fill="none" stroke="var(--push)" stroke-width="1.2" opacity=".55" points="${pts.map((p) => `${f1(step * p.i + step / 2)},${f1(Y(p.v))}`).join(" ")}"/>`;
      for (const p of pts) {
        const cx = step * p.i + step / 2;
        s += `<circle cx="${cx}" cy="${f1(Y(p.v))}" r="2.2" fill="var(--push)"/><text x="${cx}" y="${f1(Y(p.v) - 5.5)}" text-anchor="middle" font-size="10" fill="var(--ink)">${isPct ? Math.round(p.v * 100) + "%" : whole(p.v)}</text>`;
      }
    }
    return s + "</svg>";
  }
  const gbKey = (o) => `${o.r.g.game_id}|${o.mk.id}|${o.key}`;
  function gbRow(o) {
    GB.shown.set(gbKey(o), o);
    const d = o.open == null ? null : o.now - o.open, id = api.athleteId({ key: o.key, team: o.team });
    return `<a class="gmb-r${o.qb ? " qb" : ""}" data-q="${esc(norm(`${o.name} ${teamSchool(o.r)} ${teamAbbr(o.r)}`))}" href="#/cfb/player-${esc(o.key.replace(/ /g, "_"))}" data-gbm="${o.mk.id}" data-gbk="${esc(gbKey(o))}"><div class="gmb-t">${face(id, o.name)}<span class="gmb-n">${esc(lastName(o.name))}</span><span class="gmb-pos">${esc(o.pos)}</span>` +
      (d == null ? `<span class="gmb-mv"></span></div>` :
      `<span class="gmb-mv${movedOpen(o) ? " gmb-hi" : ""}"${movedOpen(o) ? ' data-gbo="open"' : ""} title="Line since first posted">${spark(o)}<b class="${d > 0 ? "up" : d < 0 ? "dn" : "flat"}">${d === 0 ? "0" : (d > 0 ? "+" : MINUS) + num(Math.round(Math.abs(d) * 10) / 10)}</b></span></div>`) +
      `<div class="gmb-g">${weekChart(o)}${volume(o)}</div></a>`;
  }
  // The defense this team faces, ranked by position (1 = fewest allowed), using games before this one.
  function gbTeamHead(g, side, ranks) {
    const opp = side === "home" ? "away" : "home", dfn = g[opp + "_team"], table = ranks ? defTable(Date.parse(g.kickoff)) : {};
    const chip = (pg, stat) => {
      const v = (table[`${pg}|${stat}`] || {})[dfn]; if (!v) return "";
      const cls = v.n < 3 ? "" : v.rk <= Math.round(v.of / 4) ? "tough" : v.rk > v.of - Math.round(v.of / 4) ? "easy" : "";
      return `<span class="gmb-dp ${cls}"><i>${pg}</i> <b>${ordinal(v.rk)}</b></span>`;
    };
    const chips = GB.tab === "rush" ? chip("QB", "rush_yds") + chip("RB", "rush_yds") : chip("QB", "pass_yds") + ["WR", "TE", "RB"].map((p) => chip(p, "rec_yds")).join("");
    return `<div class="gmb-th"><b>${esc(school(g, side))}</b><span class="gmb-def" title="${esc(school(g, opp))} defense rank against each position">${chips ? `<i>vs ${esc(abbr(g, opp))} D</i>` : ""}${chips}</span></div>`;
  }
  const inTab = (r) => (GB.tab === "rush" ? r.mk.id === "player_rush_yds" : r.mk.id !== "player_rush_yds");
  function gameBoard() {
    const wk = boardWk(), past = pastWeeks();
    // draw at once; earlier weeks (the charts) and first-posted lines fill in as they arrive
    const allIn = weeksList().every((w) => C.weekData[w]); // defense ranks need every week, so they wait for all of them
    if (!allIn && !GB.season) { GB.season = true; loadWeeks(weeksList()).then(() => { GB.season = false; rerender(); }, () => { GB.season = false; }); }
    loadOpen(wk);
    const box = boxIndex(past), lines = new Map();
    for (const w of past) for (const r of rowsFor(w)) lines.set(`${w}|${r.key}|${r.mk.id}`, Number(r.main.line));
    const lined = new Set(rowsFor(wk).map((r) => r.g.game_id));
    const games = C.games.filter((g) => g.week === wk && lined.has(g.game_id)).sort((a, b) => (a.status === "final" ? 1 : 0) - (b.status === "final" ? 1 : 0) || a.kickoff.localeCompare(b.kickoff));
    if (C.game && !games.some((g) => g.game_id === C.game)) C.game = "";
    const rows = rowsFor(wk).filter(inTab);
    const short = (g) => new Date(g.kickoff).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    const chip = (gid, label, sub) => `<button class="gchip ${C.game === gid ? "on" : ""}" data-cg="${esc(gid)}">${label}<span class="muted small">${sub}</span></button>`;
    const bar = `<div class="gamebar" role="group" aria-label="Filter by game">${chip("", "All games", `${games.length} games`)}${games.map((g) => chip(g.game_id, `<b>${esc(matchup(g))}</b>`, g.status === "final" ? "Final" : esc(short(g)))).join("")}</div>`;
    const tabs = `<div class="gmb-tabs" role="group" aria-label="Market">${GTABS.map((t) => `<button type="button" class="${t.id === GB.tab ? "on" : ""}" data-gbt="${t.id}" aria-pressed="${t.id === GB.tab}">${t.label}</button>`).join("")}</div>`;
    const search = `<input type="search" id="cgmb-q" placeholder="Search player or team" aria-label="Search player or team" autocomplete="off" value="${esc(C.q)}">`;
    GB.shown = new Map();
    let h = "";
    for (const g of games) {
      if (C.game && g.game_id !== C.game) continue;
      const list = rows.filter((r) => r.g.game_id === g.game_id).map((r) => info(r, box, lines, past))
        .sort((a, b) => (a.qb ? 0 : 1) - (b.qb ? 0 : 1) || b.now - a.now);
      if (!list.length && !C.game) continue; // with all games shown, only those with lines
      const teams = ["away", "home", ""].map((side) => {
        const mine = list.filter((o) => (o.side || "") === side);
        if (!mine.length) return "";
        return `<div class="gmb-team">${side ? gbTeamHead(g, side, allIn) : `<div class="gmb-th"><b>Team not listed</b></div>`}${mine.map(gbRow).join("")}</div>`;
      }).join("");
      const sub = g.status === "final" ? `Final ${g.away_score}–${g.home_score}` : short(g);
      h += `<section class="gmb-game"><div class="gmb-gh"><b>${esc(matchup(g))}</b><span>${esc(sub)}</span></div>${teams || `<p class="muted small gmb-none">No ${GB.tab === "rush" ? "rushing" : "passing or receiving"} lines posted yet.</p>`}</section>`;
    }
    return `<div class="gmb" id="cgmb">${bar}<div class="gmb-bar">${tabs}${search}</div>${h ? `<div class="gmb-games">${h}</div>` : `<p class="muted pad">No lines posted for ${wkName(wk).toLowerCase()} yet.</p>`}<p class="muted pad" id="cgmb-nomatch" hidden>No player or team with a line matches.</p></div>` + foot;
  }
  // Search hides the other players in place (no redraw, so the keyboard stays up).
  function gbFilter(root) {
    const q = norm(C.q);
    root.querySelectorAll(".gmb-r").forEach((a) => { a.hidden = !!q && !a.dataset.q.includes(q); });
    for (const sel of [".gmb-team", ".gmb-game"]) root.querySelectorAll(sel).forEach((el) => { el.hidden = !!q && !el.querySelector(".gmb-r:not([hidden])"); });
    root.querySelector("#cgmb-nomatch").hidden = !q || !!root.querySelector(".gmb-r:not([hidden])");
  }
  function gbBind() {
    const root = document.getElementById("cgmb"); if (!root) return;
    root.querySelectorAll("[data-gbt]").forEach((b) => b.addEventListener("click", () => { if (GB.tab !== b.dataset.gbt) { GB.tab = b.dataset.gbt; rerender(); } }));
    root.querySelector("#cgmb-q").addEventListener("input", (e) => { C.q = e.target.value; gbFilter(root); });
    gbFilter(root);
    // a tap opens the player on the market shown; coming back returns to the same spot
    root.querySelectorAll("[data-gbm]").forEach((a) => a.addEventListener("click", (e) => {
      const box = e.target.closest("[data-gbo]"), o = box && GB.shown.get(a.dataset.gbk);
      if (o) { e.preventDefault(); popOpen(o, box.dataset.gbo); return; }
      C.pMk = a.dataset.gbm; GB.keepY = window.scrollY;
    }));
    popRefresh();
    if (GB.keepY != null) { const y = GB.keepY; GB.keepY = null; setTimeout(() => window.scrollTo(0, y), 0); }
  }

  // ---------- amber-box pop-up (the NFL side's outlier.js, with the facts college data has; no verdict) ----------
  const popMoveUnit = (from, d) => `${d > 0 ? "+" : d < 0 ? MINUS : ""}${num(Math.round(Math.abs(d) * 10) / 10)} yds${from > 0 ? ` (${d > 0 ? "+" : MINUS}${Math.abs(Math.round((100 * d) / from))}%)` : ""}`;
  // Each fact: "fit" (points the same way as the move), "vs" (the other way) or "no" (does not explain it).
  function popFacts(o, up) {
    const out = [], g = o.r.g, add = (push, title, sub) => out.push({ tag: push == null ? "no" : push === up ? "fit" : "vs", title, sub });
    const rush = o.mk.id === "player_rush_yds", pg = PGRP[o.pos];
    const opp = o.side ? (o.side === "home" ? "away" : "home") : null;
    const rk = opp && pg ? (defTable(Date.parse(g.kickoff))[`${pg}|${o.mk.stat}`] || {})[g[opp + "_team"]] : null;
    if (rk && rk.n >= 3) {
      const tough = rk.rk <= Math.round(rk.of / 4), easy = rk.rk > rk.of - Math.round(rk.of / 4);
      add(tough ? false : easy ? true : null, `${school(g, opp)} ${tough ? "allows little" : easy ? "allows a lot" : "is mid-pack"} to ${pg}s`,
        `${num(rk.avg)} ${o.mk.label.toLowerCase()} a game, ${ordinal(rk.rk)} of ${rk.of} (1st = fewest).`);
    }
    const key = rush ? "car" : o.qb ? "att" : "share", vals = o.weeks.map((w) => w[key]).filter((v) => v != null).map(Number);
    if (vals.length >= 3) {
      const last = vals[vals.length - 1], avg = vals.slice(0, -1).reduce((a, b) => a + b, 0) / (vals.length - 1), pct = key === "share";
      const big = Math.abs(last - avg) >= (pct ? 0.05 : key === "att" ? 5 : 3), show = (v) => (pct ? `${Math.round(v * 100)}%` : num(Math.round(v * 10) / 10));
      add(big ? last > avg : null, { car: "Carries", att: "Pass attempts", share: "Catch share" }[key] + (big ? (last > avg ? " up last game" : " down last game") : " steady"),
        `${show(last)} last game, ${show(avg)} average in the ${vals.length - 1} before.`);
    }
    const played = o.weeks.filter((w) => w.act != null && w.line != null), lp = played[played.length - 1];
    if (lp && lp.act !== lp.line) add(lp.act > lp.line, `${lp.act > lp.line ? "Went over" : "Stayed under"} last time`, `${num(lp.act)} on a line of ${num(lp.line)}.`);
    const acts = o.weeks.filter((w) => w.act != null).map((w) => w.act);
    if (acts.length >= 3) {
      const avg = acts.reduce((a, b) => a + b, 0) / acts.length;
      add(Math.abs(avg - o.now) < 8 ? null : avg > o.now, `Averaged ${num(Math.round(avg * 10) / 10)} lately`, `Last ${acts.length} games played, against this line of ${num(o.now)}.`);
    }
    const order = { fit: 0, vs: 1, no: 2 };
    return out.sort((a, b) => order[a.tag] - order[b.tag]).slice(0, 4);
  }
  // weekly bars (actual) with the line on the same scale; "Now" is this game
  function popChart(o) {
    const wks = pastWeeks(), cols = o.weeks.map((w, i) => ({ ...w, lbl: wkShort(wks[i]) })).concat([{ lbl: "Now", line: o.now, act: o.act }]);
    const W = 358, cw = W / cols.length, base = 150, H = base + 18;
    const max = Math.max(...cols.flatMap((c) => [c.line, c.act]).filter((v) => v != null), 1), Y = (v) => base - ((base - 20) * Math.max(v, 0)) / max;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Line and actual by week"><line x1="6" x2="${W - 6}" y1="${base}" y2="${base}" class="ol-grid"/>`;
    cols.forEach((c, i) => {
      const cx = i * cw + cw / 2, bw = Math.min(cw * 0.66, 40);
      if (c.act != null) {
        const col = c.line == null || c.act === c.line ? "var(--muted)" : c.act > c.line ? "var(--over)" : "var(--under)", h = Math.max(2, base - Y(c.act));
        s += `<rect x="${cx - bw / 2}" y="${base - h}" width="${bw}" height="${h}" rx="${Math.min(5, h / 2)}" fill="${col}" opacity=".26"/><text x="${cx}" y="${base - 5}" class="ol-act" fill="${col}">${num(c.act)}</text>`;
      } else if (c.lbl !== "Now") s += `<text x="${cx}" y="${base - 5}" class="ol-ax">${MINUS}</text>`;
      s += `<text x="${cx}" y="${base + 13}" class="ol-ax">${esc(c.lbl)}</text>`;
    });
    const pts = cols.map((c, i) => ({ i, x: i * cw + cw / 2, v: c.line, now: i === cols.length - 1 })).filter((p) => p.v != null);
    pts.slice(1).forEach((p, k) => { const a = pts[k]; s += `<line x1="${a.x}" y1="${Y(a.v)}" x2="${p.x}" y2="${Y(p.v)}" class="ol-link"${p.i - a.i > 1 ? ' stroke-dasharray="3 4"' : ""}/>`; });
    for (const p of pts) {
      const col = p.now ? "var(--accent)" : "var(--ink)";
      s += `<circle cx="${p.x}" cy="${Y(p.v)}" r="3.2" fill="${col}"/><text x="${p.x}" y="${Y(p.v) - 7}" class="ol-ln" fill="${col}">${num(p.v)}</text>`;
    }
    return s + "</svg>";
  }
  function popClose() {
    if (!GB.pop) return;
    GB.pop.el.remove(); GB.pop = null; document.body.classList.remove("ol-open");
    removeEventListener("keydown", popKey); removeEventListener("hashchange", popClose);
  }
  const popKey = (e) => { if (e.key === "Escape") popClose(); };
  // the Over / Under boxes and FanDuel button are the player page's own (cfb-picks.js), so saving works the same way
  function popRefresh() {
    const at = GB.pop && GB.pop.el.querySelector(".ol-pick");
    if (!at || !PK()) return;
    at.innerHTML = PK().playerBox([GB.pop.o.r]);
    PK().bind();
  }
  // kind: "open" (moved since first posted) or "week" (vs the last game with a line)
  function popOpen(o, kind) {
    popClose();
    const from = kind === "open" ? o.open : o.lastLine, up = o.now > from, chip = kind === "open" ? "Since open" : "Vs last game";
    const list = popFacts(o, up), TAG = { fit: "Fits", vs: "Against", no: "Doesn\u2019t explain" };
    const tid = o.side ? o.r.g[o.side + "_id"] : "", glow = glowOf(tid);
    const el = document.createElement("div");
    el.className = "ol-back";
    el.innerHTML = `<div class="ol-sheet" role="dialog" aria-modal="true" aria-label="${esc(o.name)}: ${chip}"${glow ? ` style="--team:${glow}"` : ""}>` +
      `<div class="ol-head">${face(api.athleteId({ key: o.key, team: o.team }), o.name)}<div><div class="ol-name">${esc(o.name)}</div><div class="ol-sub">${[o.pos, matchup(o.r.g), o.r.g.status === "final" ? "Final" : fmtKo(o.r.g.kickoff)].filter(Boolean).map(esc).join(" · ")}</div></div><button type="button" class="ol-x" aria-label="Close">×</button></div>` +
      `<div class="ol-chart"><div class="ol-ct">${esc(o.mk.label)} · <em>${chip}</em> <span class="ol-d">${popMoveUnit(from, o.now - from)}</span></div>` +
      `<div class="ol-hero"><span class="ol-from">${num(from)}</span><svg class="ol-arrow ${up ? "up" : "dn"}" viewBox="0 0 26 26" aria-label="${up ? "up to" : "down to"}"><path d="M3 13H22M15 6l7 7-7 7"/></svg><span class="ol-to ${up ? "up" : "dn"}">${num(o.now)}</span></div>` +
      `${popChart(o)}</div><div class="ol-pick"></div>` +
      `<div class="ol-sec">What could explain it</div>` +
      (list.some((f) => f.tag === "fit") ? "" : `<p class="ol-none">Nothing in the app\u2019s data points the same way as this move.</p>`) +
      list.map((f) => `<div class="ol-f"><span class="ol-tag ${f.tag}">${TAG[f.tag]}</span><div><b>${esc(f.title)}</b><small>${esc(f.sub)}</small></div></div>`).join("") +
      `<p class="small"><a href="#/cfb/player-${esc(o.key.replace(/ /g, "_"))}">Player page ›</a></p></div>`;
    el.addEventListener("click", (e) => {
      if (e.target === el || e.target.closest(".ol-x")) popClose();
      else if (e.target.closest('a[href^="#/cfb/player-"]')) { C.pMk = o.mk.id; GB.keepY = window.scrollY; }
    });
    document.body.appendChild(el);
    document.body.classList.add("ol-open");
    GB.pop = { el, o };
    popRefresh();
    addEventListener("keydown", popKey); addEventListener("hashchange", popClose);
  }

  // ---------- Results: modeled on the NFL side's Leads Analysis (record, hit rate, units, ROI) ----------
  // The "bet" is 1 unit on every graded line, all Over or all Under, at the saved odds. Lines without both saved prices are left out.
  const payout = (o) => (o > 0 ? o / 100 : 100 / Math.abs(o));
  const unitsTxt = (u) => `${u >= 0 ? "+" : "−"}${Math.abs(u).toFixed(2)} u`;
  const roiTxt = (v) => (v == null ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(1) + "%");
  const recTxt = (s) => `${s.W}–${s.L}${s.P ? `–${s.P}` : ""}`;
  function bets(rows, side) {
    const out = [];
    for (const r of rows) {
      const odds = side === "over" ? r.main.over_price : r.main.under_price;
      if (odds == null || r.main.over_price == null || r.main.under_price == null) continue;
      const o = r.outcome === "push" ? "push" : r.outcome === side ? "hit" : "miss";
      out.push({ r, side, odds, out: o, u: o === "hit" ? payout(odds) : o === "miss" ? -1 : 0 });
    }
    return out;
  }
  function tally(list) {
    const W = list.filter((x) => x.out === "hit").length, L = list.filter((x) => x.out === "miss").length, P = list.filter((x) => x.out === "push").length;
    const U = list.reduce((a, x) => a + x.u, 0), n = W + L;
    return { W, L, P, U, n, hit: n ? (100 * W) / n : null, roi: n ? (100 * U) / n : null };
  }
  function resultRows(skipGame) {
    const out = [];
    for (const w of weeksList()) {
      if (C.rWk !== "" && w !== +C.rWk) continue;
      for (const r of rowsFor(w)) {
        if (!graded(r) || (C.rMk && r.mk.id !== C.rMk) || (C.rPos && r.pos !== C.rPos)) continue;
        if (!skipGame && C.rGame && r.g.game_id !== C.rGame) continue;
        out.push(r);
      }
    }
    return out;
  }
  // Each graded line, with what 1 unit on the Over and 1 unit on the Under would have returned at the saved odds.
  function lineRows(rows) {
    return rows.map((r) => {
      const ob = bets([r], "over")[0], ub = bets([r], "under")[0];
      return { r, ou: ob ? ob.u : null, uu: ub ? ub.u : null };
    });
  }
  function resRow(x) {
    const r = x.r, cls = r.outcome === "over" ? "la-hit" : r.outcome === "under" ? "la-miss" : "la-push";
    return `<div class="rlrow ${cls}"><div class="rlhead">${pLink(r)}<span class="rlstat">${esc(r.mk.short)}</span><span class="rlsize ${r.outcome === "over" ? "over" : r.outcome === "under" ? "under" : ""}">${r.outcome === "push" ? "push" : r.outcome === "over" ? "Over" : "Under"}</span></div>
      <div class="muted small">${r.pos ? esc(r.pos) + " · " : ""}${teamAbbr(r) ? esc(teamAbbr(r)) + " · " : ""}${esc(matchup(r.g))} · ${r.wk === POST_WK ? "postseason" : `wk ${r.wk}`}</div>
      <div class="rlcells"><span><span class="muted small">Line</span> <b>${num(r.main.line)}</b> <span class="muted small">${odds(r.main.over_price)} / ${odds(r.main.under_price)}</span></span><span><span class="muted small">Actual</span> <b>${num(r.act)}</b></span></div></div>`;
  }
  const sectionRows = (xs, k, title) => {
    const g = xs.filter((x) => x.r.outcome === k).sort((a, b) => a.r.g.kickoff.localeCompare(b.r.g.kickoff) || a.r.name.localeCompare(b.r.name));
    return g.length ? `<h3 class="la-h ${k === "over" ? "hit" : k === "under" ? "miss" : ""}">${title} (${g.length})</h3><div class="panel rlist">${g.map(resRow).join("")}</div>` : "";
  };
  const sideTxt = (t) => (t.n ? `${unitsTxt(t.U)} · ROI ${roiTxt(t.roi)}` : "—");
  function results() {
    const weeks = weeksList();
    const base = resultRows(true);
    const pos = [...new Set(weeks.flatMap((w) => rowsFor(w)).filter(graded).map((r) => r.pos).filter(Boolean))].sort();
    const opt = (v, cur, l) => `<option value="${esc(v)}" ${String(v) === String(cur) ? "selected" : ""}>${esc(l)}</option>`;
    const chips = (key, cur, items) => items.map(([v, l]) => `<button class="gchip ${String(v) === String(cur) ? "on" : ""}" data-rf="${key}" data-v="${esc(v)}"><b>${esc(l)}</b></button>`).join("");
    const row = (label, key, cur, items) => `<div class="crow"><span class="small muted">${label}</span><div class="crow-s">${chips(key, cur, [["", "All"]].concat(items))}</div></div>`;
    let h = `<h2 class="gsec">Results</h2>` + row("Position", "pos", C.rPos, pos.map((p) => [p, p])) + row("Market", "mk", C.rMk, MK.map((m) => [m.id, m.short]));
    if (!base.length) return h + `<p class="muted pad">No graded lines for these filters yet.</p>` + foot;
    const n = base.length, o = base.filter((r) => r.outcome === "over").length, u = base.filter((r) => r.outcome === "under").length, p = n - o - u;
    const to = tally(bets(base, "over")), tu = tally(bets(base, "under"));
    const cls = (t) => (t.U > 0 ? "la-pos" : t.U < 0 ? "la-neg" : "");
    h += `<div class="la-sum c3"><div><span class="muted small">Graded lines</span><b>${n}</b><span class="muted small">${p ? `${p} push${p === 1 ? "" : "es"}` : "no pushes"}</span></div>
      <div><span class="muted small">Over finished</span><b>${o} · ${pct(o, n)}</b><span class="small ${cls(to)}">${sideTxt(to)}</span></div>
      <div><span class="muted small">Under finished</span><b>${u} · ${pct(u, n)}</b><span class="small ${cls(tu)}">${sideTxt(tu)}</span></div></div>`;
    const by = "week", keyOf = (x) => wkName(x.r.wk);
    const groups = new Map(), xsAll = lineRows(base);
    for (const x of xsAll) (groups.get(keyOf(x)) || groups.set(keyOf(x), []).get(keyOf(x))).push(x);
    const arr = [...groups].map(([k, xs]) => ({ k, xs, n: xs.length, o: xs.filter((x) => x.r.outcome === "over").length, u: xs.filter((x) => x.r.outcome === "under").length }));
    arr.sort((a, b) => b.xs[0].r.wk - a.xs[0].r.wk);
    h += arr.map(({ k, xs, n: gn, o: go, u: gu }) => {
      const id = `${by}|${k}`, wo = tally(bets(xs.map((x) => x.r), "over")), wu = tally(bets(xs.map((x) => x.r), "under"));
      return `<details class="la-wk cw" data-cwk="${esc(id)}" ${C.open[id] ? "open" : ""}><summary><span class="la-wk-t">${esc(k)}</span><span class="muted small cw-c">${go > gu ? `<b>${go} O</b>` : `${go} O`} · ${gu > go ? `<b>${gu} U</b>` : `${gu} U`}${gn - go - gu ? ` · ${gn - go - gu} P` : ""}</span><span class="small cw-u"><span class="${wo.U > 0 ? "la-pos" : wo.U < 0 ? "la-neg" : ""}">O ${wo.n ? unitsTxt(wo.U) : "—"}</span> · <span class="${wu.U > 0 ? "la-pos" : wu.U < 0 ? "la-neg" : ""}">U ${wu.n ? unitsTxt(wu.U) : "—"}</span></span></summary>
        ${sectionRows(xs, "over", "Over")}${sectionRows(xs, "under", "Under")}${sectionRows(xs, "push", "Pushes")}</details>`;
    }).join("");
    return h + `<p class="muted small">Graded on the line captured about 1 hour before kickoff (DraftKings first, then FanDuel). Units and ROI are what 1 unit on every line's Over (or Under) would have returned at the saved odds; lines without both prices saved are left out of those two figures only. A player in the box score with no entry for a stat counts as 0 for it. Research tool only.</p>`;
  }

  // ---------- Opponent defense rank (same idea as the NFL Defense tab) ----------
  // For a defense and a position group (QB / RB / WR / TE), "allowed" = the sum of a stat (pass, rush or receiving yards) by that
  // position group's players against that defense in one game. Defenses are ranked by average allowed per game: 1 = fewest allowed.
  // "As of a game" uses only final games that kicked off before it, so the rank is what was known pre-game. Computed in the browser
  // from cfb_results + cfb_players; nothing is stored. A defense is ranked only if it is a Power 4 team: the data holds Power 4 games
  // only, so a team with 5+ games in it is Power 4 and one with fewer is a non-Power-4 opponent (shown with no rank).
  const PGRP = { QB: "QB", RB: "RB", FB: "RB", WR: "WR", TE: "TE" };
  const DSTATS = ["pass_yds", "rush_yds", "rec_yds"];
  const ordinal = (n) => { const v = n % 100; return n + (["th", "st", "nd", "rd"][(v - 20) % 10] || ["th", "st", "nd", "rd"][v] || "th"); };
  const DEF = { key: "", games: [], ranked: null, cache: new Map() };
  function defIndex() {
    const key = `${C.games.length}|${C.games.filter((g) => g.status === "final").length}|${weeksList().filter((w) => C.weekData[w]).length}`;
    if (DEF.key === key) return DEF;
    DEF.key = key; DEF.cache = new Map(); DEF.games = [];
    const cnt = new Map();
    for (const g of C.games) for (const t of [g.home_team, g.away_team]) cnt.set(t, (cnt.get(t) || 0) + 1);
    DEF.ranked = new Set([...cnt].filter(([, n]) => n >= 5).map(([t]) => t));
    if (DEF.ranked.size < 20) DEF.ranked = new Set(cnt.keys()); // early season: too few games to tell them apart, rank everyone
    for (const g of C.games) {
      if (g.status !== "final" || !C.weekData[g.week]) continue;
      const rs = C.weekData[g.week].results.filter((r) => r.game_id === g.game_id);
      if (!rs.length) continue;
      const tot = { [g.home_team]: {}, [g.away_team]: {} };
      for (const r of rs) {
        const pg = PGRP[r.pos], side = sideOf(g, r.team_name);
        if (!pg || !side) continue;
        const t = tot[side === "home" ? g.away_team : g.home_team];
        for (const s of DSTATS) if (r[s] != null) t[`${pg}|${s}`] = (t[`${pg}|${s}`] || 0) + Number(r[s]);
      }
      const ko = Date.parse(g.kickoff);
      DEF.games.push({ ko, def: g.home_team, tot: tot[g.home_team] }, { ko, def: g.away_team, tot: tot[g.away_team] });
    }
    DEF.games.sort((a, b) => a.ko - b.ko);
    return DEF;
  }
  // { "QB|pass_yds": { team: {rk, avg, n, of} } } using final games that kicked off before beforeMs (all games when null)
  function defTable(beforeMs) {
    const D = defIndex(), ck = beforeMs == null ? "ALL" : String(beforeMs);
    if (D.cache.has(ck)) return D.cache.get(ck);
    const tot = new Map(), n = new Map();
    for (const g of D.games) {
      if (beforeMs != null && g.ko >= beforeMs) break;
      if (!D.ranked.has(g.def)) continue;
      n.set(g.def, (n.get(g.def) || 0) + 1);
      const t = tot.get(g.def) || tot.set(g.def, {}).get(g.def);
      for (const k in g.tot) t[k] = (t[k] || 0) + g.tot[k];
    }
    const out = {};
    for (const pg of ["QB", "RB", "WR", "TE"]) for (const s of DSTATS) {
      const k = `${pg}|${s}`, avgs = new Map();
      for (const [team, c] of n) avgs.set(team, (tot.get(team)[k] || 0) / c);
      const vals = [...avgs.values()];
      out[k] = {};
      for (const [team, a] of avgs) out[k][team] = { rk: 1 + vals.filter((v) => v < a).length, avg: a, n: n.get(team), of: vals.length };
    }
    D.cache.set(ck, out);
    return out;
  }
  // The rank of the defense `r`'s player faced, as of that game; null when there's none to show.
  function oppRank(r, pg) {
    const g = r.g, dfn = r.side ? (r.side === "home" ? g.away_team : g.home_team) : null;
    if (!dfn || !pg) return null;
    const k = `${pg}|${r.mk.stat}`, v = (defTable(Date.parse(g.kickoff))[k] || {})[dfn];
    return v ? { ...v, team: dfn, cur: (defTable(null)[k] || {})[dfn] } : null;
  }
  function rankCell(rk, pg, mk) {
    if (!rk) return "";
    const tip = `${rk.team} allowed ${num(rk.avg)} ${pg} ${mk.label.toLowerCase()} per game in its ${rk.n} game${rk.n === 1 ? "" : "s"} before this one. ` +
      `Rank ${rk.rk} of ${rk.of} (1 = fewest allowed, toughest).` + (rk.cur ? ` Season so far: ${ordinal(rk.cur.rk)} (${num(rk.cur.avg)}/g, ${rk.cur.n} gm).` : "");
    const cls = rk.n < 3 ? "" : rk.rk <= Math.round(rk.of / 4) ? "tough" : rk.rk > rk.of - Math.round(rk.of / 4) ? "easy" : "";
    return ` <span class="drk ${cls}" title="${esc(tip)}">${ordinal(rk.rk)}</span>`;
  }
  const scoreCell = (r) => {
    const g = r.g;
    if (g.status !== "final" || g.home_score == null || g.away_score == null) return '<span class="muted">–</span>';
    if (!r.side) return `${esc(abbr(g, "away"))} ${g.away_score}–${g.home_score} ${esc(abbr(g, "home"))}`;
    const mine = r.side === "home" ? g.home_score : g.away_score, theirs = r.side === "home" ? g.away_score : g.home_score;
    return `${mine > theirs ? "W" : mine < theirs ? "L" : "T"} ${mine}–${theirs}`;
  };

  // ---------- team color and player photo (player page; Michael 2026-12-24) ----------
  // ESPN team id : main, alternate. Copied once from ESPN's team list on 2026-12-24; school colors, not checked against brand guides.
  const TC = "333:9e1b32,ffffff;12:cc0033,003366;9:ffc627,8c1d40;8:a32136,ffffff;2:002b5c,f26522;239:154734,ffb81c;103:8c2232,dbcca6;252:0047ba,002e5d;25:041e42,ffc72c;2132:000000,e00122;228:f56600,ffffff;38:cfb87c,000000;150:00539b,ffffff;57:0021a5,fa4616;52:782f40,ceb888;61:ba0c2f,2c2a29;59:b3a369,ffffff;248:c8102e,ffffff;356:ff5f05,13294b;84:970310,ffffff;2294:231f20,fcd116;66:ae192d,ffc72a;2305:0051ba,e8000d;2306:330a57,e2e3e4;96:0033a0,ffffff;97:c9001f,ffffff;99:461d76,fdd023;120:ce1126,ffffff;2390:f47423,035131;130:00274c,ffcb05;127:173f35,ffffff;135:5e0a2f,fab41c;344:5d1725,c1c6c8;142:f1b82d,000000;152:cc0000,ffffff;158:e31937,ffffff;153:7bafd4,13294b;77:492f92,ffffff;87:062340,c99700;194:ba0c2f,a8adb4;201:990000,ffffff;197:fe5c00,000000;145:13294b,cf142b;2483:00934b,fff41b;213:061440,ffffff;221:003594,ffb81c;2509:ceb888,000000;164:ce0e2d,ffffff;2567:a80000,0033a1;2579:73000a,000000;24:8c1515,ffffff;183:000e54,ff431b;2628:4d1979,ffffff;2633:ff8200,ffffff;251:af5c37,ffffff;245:500000,ffffff;2641:da291c,000000;2116:000000,b4a169;26:2774ae,f2a900;30:9d2235,ffc72c;254:be0000,ffffff;238:000000,cfae70;258:232d4b,f84c1e;259:6a2c3e,cf4520;154:ceb888,2c2a29;264:33006f,e8d3a2;277:eaaa00,002855;275:a00000,ffffff";
  const TEAMC = new Map(TC.split(";").map((x) => { const [id, c] = x.split(":"); return [id, c.split(",")]; }));
  function hsl(hex) {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
    const h = !d ? 0 : hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [Math.round(h * 60), d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
  }
  // the glow is one color: the main one, or the alternate when the main is too dark or gray to show, or else the main lightened
  function glowOf(id) {
    const c = TEAMC.get(String(id)); if (!c) return "";
    const shows = (x) => { const [, s, l] = hsl(x); return s >= 0.3 && l >= 0.23 && l <= 0.75; };
    const pick = c.find(shows); if (pick) return "#" + pick;
    const [h, s] = hsl(c[0]); return s ? `hsl(${h}, ${Math.round(s * 100)}%, 36%)` : "";
  }
  // ESPN's photo by athlete id, loaded from ESPN; initials when there's no id or no photo
  function face(id, name) {
    const ini = esc(name.split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|iv|v)\.?$/i.test(w)).map((w) => w[0]).filter((c, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase());
    const blank = `<span class="hs none ini" aria-hidden="true">${ini}</span>`;
    if (!/^\d+$/.test(id || "")) return blank;
    return `<span class="cp-face">${blank}<img class="hs" src="https://a.espncdn.com/combiner/i?img=/i/headshots/college-football/players/full/${id}.png&amp;w=216&amp;h=157" alt="" width="72" height="72" referrerpolicy="no-referrer" onload="this.previousElementSibling.hidden=true" onerror="this.remove()"></span>`;
  }

  // ---------- Player card ----------
  function playerCard(key) {
    const back = `<div class="mp-top"><a class="mback" href="#/cfb/board">‹ Board</a><a class="small" href="#/cfb/results">Results</a></div>`;
    const all = weeksList().flatMap((w) => rowsFor(w)).filter((r) => r.key === key);
    if (!all.length) return `<div class="cplayer">${back}</div>` + `<p class="muted pad">No lines found for this player.</p>`;
    const mks = MK.filter((m) => all.some((r) => r.mk.id === m.id));
    const mid = mks.some((m) => m.id === C.pMk) ? C.pMk : mks[0].id;
    const rs = all.filter((r) => r.mk.id === mid).map((r) => ({ ...r })).sort((a, b) => a.g.kickoff.localeCompare(b.g.kickoff));
    const latest = all.slice().sort((a, b) => b.g.kickoff.localeCompare(a.g.kickoff))[0];
    const ptTeam = (all.slice().sort((a, b) => b.g.kickoff.localeCompare(a.g.kickoff)).find((r) => r.team) || {}).team;
    if (ptTeam) rs.forEach((r) => { if (!r.side) r.side = sideOf(r.g, ptTeam); }); // games he has no box-score line in: take his side from his team
    const pg = PGRP[(all.find((r) => r.pos) || {}).pos || ""] || null; // QB / RB / WR / TE
    const gr = rs.filter(graded), t = tally(gr);
    const mkObj = MK.find((m) => m.id === mid);
    const grA = gr.filter((r) => r.act != null), avgAct = grA.length ? grA.reduce((s, r) => s + r.act, 0) / grA.length : null, avgLine = rs.reduce((s, r) => s + Number(r.main.line), 0) / rs.length;
    // header like the NFL side's: photo, name, team, the next game (or the latest one), and two tiles for that game
    const cur = rs.find((r) => r.g.status !== "final") || rs[rs.length - 1] || latest, done = cur.g.status === "final";
    const tid = latest.side ? latest.g[latest.side + "_id"] : ptTeam ? latest.g[sideOf(latest.g, ptTeam) + "_id"] : "";
    const glow = glowOf(tid), aid = api.athleteId({ key, team: ptTeam || "" });
    const opp = cur.side ? (cur.side === "home" ? "vs " : "@ ") + esc(abbr(cur.g, cur.side === "home" ? "away" : "home")) : "–";
    let h = `<div class="mplayer cplayer">${back}<div class="mp-h"${glow ? ` data-glow="${glow}"` : ""}>${face(aid, latest.name)}<div class="mp-info"><h2>${esc(latest.name)}</h2>
        <div class="muted">${esc(teamSchool(latest) || ptTeam || "–")}${latest.pos ? ` · ${esc(latest.pos)}` : ""}</div>
        <div class="small">${wkName(cur.wk)} · ${esc(matchup(cur.g))}</div><div class="small muted">${done ? `Final ${cur.g.away_score}–${cur.g.home_score}` : esc(fmtKo(cur.g.kickoff))}</div></div>
      <div class="mtiles"><div><span>OPP</span><b>${opp}</b>${rankCell(oppRank(cur, pg), pg, cur.mk)}</div><div><span>LINE</span><b>${num(cur.main.line)}</b><small>${done ? resCell(cur) : cur.kind === "first" ? "first posted" : "pre-game"}</small></div></div></div>
      <div class="mtabs">${mks.map((m) => `<button data-pm="${m.id}" class="${m.id === mid ? "on" : ""}">${esc(m.label)}</button>`).join("")}</div>
      <div class="c-sum cp-sum"><div><b>${rs.length}</b><span>games</span></div><div><b>${num(avgLine)}</b><span>avg line</span></div><div><b>${grA.length ? num(avgAct) : "–"}</b><span>avg actual</span></div><div><b><i class="o">${gr.filter((r) => r.outcome === "over").length}</i>–<i class="u">${gr.filter((r) => r.outcome === "under").length}</i></b><span>Over–Under</span></div></div>`;
    const hasFirst = rs.some((r) => r.kind === "first" && r.g.status !== "final");
    if (PK()) h += PK().playerBox(rs);
    h += `<div class="panel"><h3>${esc(mkObj.label)} by week</h3><div class="chart">${chart(rs)}</div><div class="legend"><span><i style="border-color:var(--accent)"></i>Actual</span><span><i style="border-color:var(--ink);border-top-width:3px"></i>Line (green = over hit, red = under)</span>${hasFirst ? `<span><i style="border-color:var(--warn-ink);border-top-width:3px;border-top-style:dashed"></i>First-posted line (not graded yet)</span>` : ""}</div></div>`;
    h += `<div class="panel"><table class="ctable"><thead><tr><th>Wk</th><th>Opp</th><th class="num">Line</th><th class="num">Act</th><th>Result</th><th class="num">Score</th></tr></thead><tbody>` +
      rs.map((r) => `<tr><td>${wkShort(r.wk)}</td><td>${r.side ? (r.side === "home" ? "vs " : "@ ") + esc(abbr(r.g, r.side === "home" ? "away" : "home")) + rankCell(oppRank(r, pg), pg, r.mk) : esc(matchup(r.g))}</td>
        <td class="num"><b>${num(r.main.line)}</b>${r.kind === "first" ? ` <span class="chip snapchip" title="First-posted line; graded line not captured yet">1st</span>` : ""}</td>
        <td class="num">${r.act == null ? '<span class="muted">–</span>' : `<b>${num(r.act)}</b>`}</td><td>${resCell(r)}</td><td class="num">${scoreCell(r)}</td></tr>`).join("") + `</tbody></table></div>
      <p class="muted small">${pg ? `Rank next to the opponent: where that defense stood against ${pg} ${esc(mkObj.label.toLowerCase())} before the game (1 = fewest allowed per game), among Power 4 defenses. Hover for the numbers. Positions come from ESPN rosters.` : `No position on file for this player, so there's no opponent rank.`} Score is from this player's team's side (W/L).</p>`;
    // Every book's line for each game (the "other books" box, like the NFL side)
    h += `<div class="panel"><h3>${esc(mkObj.label)}: lines by book</h3><div class="body">` + rs.slice().reverse().map((r, i) =>
      `<details ${i === 0 ? "open" : ""}><summary class="small"><b>${wkName(r.wk)}</b> ${esc(matchup(r.g))} <span class="muted">· ${r.kind === "first" ? "first-posted lines" : "~1 h before kickoff"}</span></summary>
      <table class="ctable inner"><thead><tr><th>Book</th><th class="num">Line</th><th class="num">Over</th><th class="num">Under</th></tr></thead><tbody>` +
      r.books.map((b) => `<tr><td>${esc(BOOK[b.book] || b.book)}</td><td class="num"><b>${num(b.line)}</b></td><td class="num">${odds(b.over_price)}</td><td class="num">${odds(b.under_price)}</td></tr>`).join("") + `</tbody></table></details>`).join("") + `</div></div>`;
    return h + foot + `</div>`;
  }
  // The NFL side's chart (chartSVG in app.js): actual line + dots with their numbers, the line as a bar colored by the result
  // with its number, and the first-posted line as a dashed bar until the graded line exists. Rows are reshaped to what it reads.
  function chart(rs) {
    if (typeof chartSVG !== "function") return `<p class="muted pad">Chart didn't load. Try refreshing.</p>`;
    const rows = rs.map((r) => {
      const ok = r.kind === "pregame" || r.g.status === "final", line = Number(r.main.line), bk = BOOK[r.main.book] || r.main.book;
      return { wk: r.wk, m: { x: { act: r.act, line: ok ? line : null, lstat: ok ? "ok" : "pending", res: r.outcome, book: bk,
        snaps: ok ? [] : [{ label: "1st", line, book: bk, cap: r.main.captured_utc, op: r.main.over_price, up: r.main.under_price }] } } };
    });
    const phone = window.STIX_MOBILE && window.STIX_MOBILE.active && window.STIX_MOBILE.active();
    return chartSVG(rows, "x", phone ? { W: 400, H: 230, L: 30, R: 26, T: 26, B: 24, fs: 12, edgeAbove: true, thinWeeks: true } : {}).replace(new RegExp(`>W${POST_WK}<`, "g"), ">Bowl<");
  }

  // ---------- Signals (CFB side, Michael 2026-11-27): the "big game, line raised, now Under" variants and the QB passing line-move
  // fade from the 2026-11-27 CFB study (claude/cfb-signal-port-2026-11-27.md). Frozen 2026-11-27: definitions never change; records
  // through week 12 are discovery (the rules were picked after seeing them), week 13 on is forward ("Since freeze").
  // Computed in the browser from the same rows as the Board and Results. Records count only lines captured ~1 h before kickoff
  // (as the study did); a first-posted line can show a player in "this week" but never counts in a record.
  // Only players on Power 4 teams (teams with 5+ stored games) qualify: every game of theirs is stored, so "previous game" is exact.
  const SG_FREEZE_WK = 13;
  const SGT = [
    { id: "bigbeat", tile: "Big Beat", opts: [
      { v: "bl50", tg: "50%+", lbl: "Beat by 50%+", side: "under", mk: "player_reception_yds", def: "Receiving yards Under (WR/TE/RB) when last game he went Over his receiving-yards line by 50% or more with 40+ yards, and this week's line is higher.", disc: { rec: "65–40", roi: 17.1, lo: 0.3, hi: 34.4 } },
      { v: "resid", tg: "1.5–2×", lbl: "1.5–2× last line", side: "under", mk: "player_reception_yds", def: "WR receiving yards Under when last game he finished at 1.5 to 2 times his receiving-yards line (no line-raise needed).", disc: { rec: "28–12", roi: 32.1, lo: 7.2, hi: 58.0 } },
      { v: "bg", tg: "Big", lbl: "Big game", side: "under", mk: "player_reception_yds", def: "WR/TE receiving yards Under when last game he finished 50%+ over his receiving-yards line with 40+ yards (no line-raise needed).", disc: { rec: "70–46", roi: 14.2, lo: -1.4, hi: 29.4 } } ] },
    { id: "jump", tile: "Line Jump", opts: [
      { v: "up25", tg: "+25%", lbl: "Line up 25%+", side: "under", mk: "player_reception_yds", def: "WR receiving yards Under when this week's line is 25%+ higher than his line in his team's previous game.", disc: { rec: "34–13", roi: 36.5, lo: 15.1, hi: 58.3 } },
      { v: "rise3", tg: "Rise 3", lbl: "Rising 3 + raised", side: "under", mk: "player_reception_yds", def: "WR receiving yards Under when his receiving yards rose in each of his last 3 games played and this week's line is higher than last game's (NFL combo C2).", disc: { rec: "26–14", roi: 22.8, lo: -3.0, hi: 48.2 } } ] },
    { id: "qbfade", tile: "QB Fade", opts: [
      { v: "both", tg: "Both", lbl: "Both directions", side: "both", mk: "player_pass_yds", def: "QB passing yards: Under when this week's line is 10%+ higher than his line in his team's previous game; Over when it is 10%+ lower. Found after looking at the data (the NFL version lost), so treat it as a lead.", disc: { rec: "129–79", roi: 17.4, lo: 5.0, hi: 29.7 } },
      { v: "up", tg: "Up", lbl: "Line up 10%+ → Under", side: "under", mk: "player_pass_yds", def: "QB passing yards Under when this week's line is 10%+ higher than his line in his team's previous game.", disc: { rec: "69–43", roi: 16.6, lo: -1.2, hi: 34.3 } },
      { v: "down", tg: "Down", lbl: "Line down 10%+ → Over", side: "over", mk: "player_pass_yds", def: "QB passing yards Over when this week's line is 10%+ lower than his line in his team's previous game.", disc: { rec: "60–36", roi: 18.2, lo: -0.3, hi: 35.9 } } ] },
  ];
  const SG = { sel: "", opt: { bigbeat: "bl50", jump: "up25", qbfade: "both" }, fwd: false, key: "", idx: null };
  // index: every row with its player's team, previous team game and that game's row / result, built once per data load
  function sgIndex() {
    const weeks = weeksList(), key = `${C.games.length}|${C.games.filter((g) => g.status === "final").length}|${weeks.filter((w) => C.weekData[w]).length}`;
    if (SG.key === key && SG.idx) return SG.idx;
    const cnt = new Map();
    for (const g of C.games) for (const t of [g.home_team, g.away_team]) cnt.set(t, (cnt.get(t) || 0) + 1);
    const p4 = new Set([...cnt].filter(([, n]) => n >= 5).map(([t]) => t));
    const tgames = new Map();
    for (const g of C.games.slice().sort((a, b) => a.kickoff.localeCompare(b.kickoff))) for (const t of [g.home_team, g.away_team]) (tgames.get(t) || tgames.set(t, []).get(t)).push(g);
    const all = weeks.flatMap((w) => rowsFor(w)), byGame = new Map(), resBy = new Map(), team = new Map(), aid = new Map();
    for (const r of all) byGame.set(`${r.g.game_id}|${r.mk.id}|${r.key}`, r);
    for (const w of weeks) for (const x of (C.weekData[w] || { results: [] }).results) {
      const k = norm(x.player_name); resBy.set(`${x.game_id}|${k}`, x); team.set(k, x.team_name); aid.set(k, x.athlete_id); // latest week wins
    }
    SG.idx = { p4, tgames, all, byGame, resBy, team, aid };
    SG.key = key;
    return SG.idx;
  }
  // context for one row: team, previous team game, his row and result there, recent receiving yards in games played
  function sgCtx(r) {
    const I = sgIndex(), team = r.team || I.team.get(r.key) || "";
    if (!team || !I.p4.has(team) || !sideOf(r.g, team)) return null;
    const gl = I.tgames.get(team) || [], i = gl.findIndex((g) => g.game_id === r.g.game_id);
    const prior = gl.slice(0, Math.max(i, 0)).filter((g) => g.status === "final");
    if (i < 1 || !prior.length) return null;
    const pg = prior[prior.length - 1], pr = I.byGame.get(`${pg.game_id}|${r.mk.id}|${r.key}`) || null;
    const pres = I.resBy.get(`${pg.game_id}|${r.key}`) || null;
    const played = prior.map((g) => I.resBy.get(`${g.game_id}|${r.key}`)).filter(Boolean);
    const pos = r.pos || C.pos[I.aid.get(r.key)] || "";
    const pl = pr && pr.kind === "pregame" ? Number(pr.main.line) : null; // as in the study: the previous ~1 h line only
    const pact = pl != null && pres && graded(pr) ? pr.act : null;
    return { team, side: sideOf(r.g, team), pos, pg, pr, pl, pact, recy: played.map((x) => (x.rec_yds == null ? 0 : Number(x.rec_yds))) };
  }
  // which side a row bets for a tile + toggle (null = no bet). Frozen 2026-11-27.
  function sgSide(tid, v, r, c) {
    if (!c) return null;
    const L = Number(r.main.line), pl = c.pl, pact = c.pact;
    if (r.mk.id === "player_reception_yds") {
      if (tid === "bigbeat" && v === "bl50") return ["WR", "TE", "RB"].includes(c.pos) && pact != null && pact > pl && pact >= 40 && pact / pl - 1 >= 0.5 && L > pl ? "under" : null;
      if (tid === "bigbeat" && v === "resid") return c.pos === "WR" && pact != null && pact / pl >= 1.5 && pact / pl < 2 ? "under" : null;
      if (tid === "bigbeat" && v === "bg") return ["WR", "TE"].includes(c.pos) && pact != null && pact >= 1.5 * pl && pact >= 40 ? "under" : null;
      if (tid === "jump" && v === "up25") return c.pos === "WR" && pl != null && L / pl - 1 >= 0.25 ? "under" : null;
      if (tid === "jump" && v === "rise3") { const a = c.recy, n = a.length; return c.pos === "WR" && n >= 3 && a[n - 3] < a[n - 2] && a[n - 2] < a[n - 1] && pl != null && L > pl ? "under" : null; }
    }
    if (r.mk.id === "player_pass_yds" && tid === "qbfade" && pl != null) {
      const mv = L / pl - 1;
      if (mv >= 0.10 && v !== "down") return "under";
      if (mv <= -0.10 && v !== "up") return "over";
    }
    return null;
  }
  const sgOpt = (t, v) => t.opts.find((o) => o.v === (v || SG.opt[t.id])) || t.opts[0];
  // every bet for a tile + toggle: { r, c, side, u, out } ; u = units at the saved price (null when the row isn't graded or not ~1 h)
  function sgBets(t, v) {
    const I = sgIndex(), o = sgOpt(t, v), out = [];
    for (const r of I.all) {
      if (r.mk.id !== o.mk) continue;
      const c = sgCtx(r), side = sgSide(t.id, o.v, r, c);
      if (!side) continue;
      const price = side === "over" ? r.main.over_price : r.main.under_price;
      const counts = r.kind === "pregame" && graded(r) && r.main.over_price != null && r.main.under_price != null;
      const res = counts ? (r.outcome === "push" ? "push" : r.outcome === side ? "hit" : "miss") : null;
      out.push({ r, c, side, price, counts, out: res, u: res === "hit" ? payout(price) : res === "miss" ? -1 : res === "push" ? 0 : null });
    }
    return out;
  }
  const sgCurWk = () => { const w = weeksList(); return w.find((x) => C.games.some((g) => g.week === x && g.status !== "final")) ?? w[w.length - 1]; };
  function sgRec(t, v) {
    const bs = sgBets(t, v).filter((b) => b.counts && (!SG.fwd || b.r.wk >= SG_FREEZE_WK));
    const s = tally(bs.map((b) => ({ out: b.out, u: b.u })));
    const first = bs.length ? Math.min(...bs.map((b) => b.r.wk)) : sgCurWk();
    const by = weeksList().filter((w) => w >= (SG.fwd ? SG_FREEZE_WK : first) && w <= sgCurWk()).map((w) => ({ w, list: bs.filter((b) => b.r.wk === w) }));
    return { s, by, bets: bs };
  }
  const sgThisWk = (t, v) => sgBets(t, v).filter((b) => b.r.wk === sgCurWk());
  // already in My picks and the game isn't final yet: kept off the Signals lists (it lives on the Picks tab); once final it shows under Completed
  const sgHidden = (b) => b.r.g.status !== "final" && !!(PK() && PK().picked(b.r, b.side === "over" ? "o" : "u"));
  function sgSpark(by, band) {
    const pts = []; let W = 0, U = 0;
    for (const { w, list } of by) { const s = tally(list); U += s.U; W += s.n; pts.push({ w, n: s.n, roi: s.n ? s.roi : null, cum: W ? (100 * U) / W : null }); }
    if (!pts.some((q) => q.n)) return `<div class="sg-nospark muted small">no graded bets${SG.fwd ? " since the freeze yet" : ""}</div>`;
    const w = 170, h = 70, l = 30, r = 11, tp = 6, bt = 13, n = pts.length, base = h - bt;
    const vals = pts.flatMap((q) => [q.roi, q.cum]).filter((v) => v != null).concat(0, band ? [band.lo, band.hi] : []);
    let mn = Math.min(...vals), mx = Math.max(...vals); if (mx - mn < 20) { mx += 10; mn -= 10; }
    const rg = mx - mn, X = (i) => (n < 2 ? (l + w - r) / 2 : l + (i * (w - l - r)) / (n - 1)), Y = (v) => tp + ((mx - v) / rg) * (base - tp);
    const fmt = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}%`;
    const ticks = []; let prevY = -99;
    for (const v of [...new Set([mx, 0, mn])].sort((a, b) => b - a)) { if (Y(v) - prevY >= 11) { ticks.push(v); prevY = Y(v); } }
    const every = n > 9 ? 2 : 1, cp = pts.map((q, i) => [i, q]).filter(([, q]) => q.cum != null), last = cp.length ? cp[cp.length - 1][1].cum : 0;
    return `<svg class="sg-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Weekly ROI and running ROI by week, now ${fmt(last)}${band ? `. Shaded band: 95% interval from the study, ${fmt(band.lo)} to ${fmt(band.hi)}` : ""}">
      <g class="sg-ax"><line x1="${l}" x2="${l}" y1="${tp}" y2="${base}"/><line x1="${l}" x2="${w - r}" y1="${base}" y2="${base}"/>
      ${ticks.map((v) => `<line class="sg-gl" x1="${l}" x2="${w - r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${l - 3}" y="${(Y(v) + 2.8).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`).join("")}
      ${pts.map((q, i) => ((n - 1 - i) % every ? "" : `<text x="${X(i).toFixed(1)}" y="${h - 3}" text-anchor="middle">W${q.w}</text>`)).join("")}</g>
      ${band ? `<rect class="sg-band" x="${l}" y="${Y(band.hi).toFixed(1)}" width="${w - r - l}" height="${Math.max(1, Y(band.lo) - Y(band.hi)).toFixed(1)}"><title>95% interval from the study ${fmt(band.lo)} to ${fmt(band.hi)}</title></rect>${(() => { const yh = Y(band.hi), yl = Y(band.lo), tall = yl - yh >= 17; return `<g class="sg-bl"><text x="${l + 2}" y="${Math.max(tp + 6, tall ? yh + 6.5 : yh - 1.5).toFixed(1)}">${fmt(band.hi)}</text><text x="${l + 2}" y="${Math.min(base - 1.5, tall ? yl - 1.5 : yl + 6.5).toFixed(1)}">${fmt(band.lo)}</text></g>`; })()}` : ""}
      <line x1="${l}" x2="${w - r}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" style="stroke:var(--line)" stroke-dasharray="3 3"/>
      <path d="${cp.map(([i, q], k) => `${k ? "L" : "M"}${X(i).toFixed(1)},${Y(q.cum).toFixed(1)}`).join(" ")}" fill="none" style="stroke:var(${last >= 0 ? "--over" : "--under"})" stroke-width="1.6" stroke-linejoin="round"/>
      ${pts.filter((q) => q.n).map((q) => `<circle cx="${X(pts.indexOf(q)).toFixed(1)}" cy="${Y(q.roi).toFixed(1)}" r="2.3" style="fill:var(${q.roi >= 0 ? "--over" : "--under"})"><title>${wkName(q.w)}: ${fmt(q.roi)} ROI (${q.n} bets) · running ${fmt(q.cum)}</title></circle>`).join("")}</svg>`;
  }
  function sgTile(t) {
    const o = sgOpt(t), st = sgRec(t), s = st.s, on = SG.sel === t.id, cls = s.n ? (s.U > 0 ? "la-pos" : s.U < 0 ? "la-neg" : "") : "";
    const roi = `<span class="sg-roi ${cls}">${s.n ? `${s.roi > 0 ? "+" : s.roi < 0 ? "−" : ""}${Math.abs(s.roi).toFixed(1)}%` : "—"}</span>`;
    const tg = `<span class="sg-tg" role="group" aria-label="${esc(t.tile)} version">${t.opts.map((x) => `<button type="button" class="${x.v === o.v ? "on" : ""}" data-csgopt="${t.id}:${x.v}">${esc(x.tg)} <span class="sg-n">${sgThisWk(t, x.v).length}</span></button>`).join("")}</span>`;
    return `<div class="sg-cell sg-cell3"><button type="button" class="sg-tile ${on ? "on" : ""}" data-csig="${t.id}" aria-pressed="${on}">
      <div class="sg-hd"><b class="sg-ttl2">${esc(t.tile)}</b>${roi}</div>
      <div class="sg-r2"><span class="small sg-st">${s.n ? recTxt(s) : `<span class="muted">no bets</span>`}<br><span class="sg-wk"><b>${sgThisWk(t).length}</b> this wk</span></span></div>
      ${sgSpark(st.by, SG.fwd ? null : { lo: o.disc.lo, hi: o.disc.hi })}</button>${tg}</div>`;
  }
  // one player row, same markup as the NFL Signals page: name, market, the bet, result when final, why it fired, game
  function sgRow(b, chips) {
    const r = b.r, c = b.c, L = Number(r.main.line);
    const why = r.mk.id === "player_pass_yds" ? `Line ${num(L)} vs ${num(c.pl)} last game (${sgn(100 * (L / c.pl - 1))}%)`
      : c.pact != null ? `Last game: ${num(c.pact)} yds vs ${num(c.pl)} line` : c.pl != null ? `Line ${num(L)} vs ${num(c.pl)} last game` : "";
    const res = b.counts ? `<span class="pk-res ${b.out}">${b.out === "hit" ? "Hit" : b.out === "miss" ? "Miss" : "Push"} · ${r.act == null ? "ruled" : num(r.act)}</span>`
      : r.g.status === "final" && r.act != null ? `<span class="pk-res" title="Graded on the first-posted line, so it is not counted in the record">Act ${num(r.act)} · uncounted</span>` : "";
    const first = r.kind === "first" ? ` · <span title="First-posted line: the line about 1 hour before kickoff wasn't captured, so this bet doesn't count in the record">1st line</span>` : "";
    const meta = `<span class="muted small">${c.pos ? esc(c.pos) + " · " : ""}${esc(matchup(r.g))} · ${r.g.status === "final" ? `Final ${esc(abbr(r.g, "away"))} ${r.g.away_score}–${r.g.home_score} ${esc(abbr(r.g, "home"))}` : esc(fmtKo(r.g.kickoff))}${first}</span>`;
    const ch = chips ? `<span class="sg-chips">${chips}</span>` : "";
    return `<div class="rlrow sg-pr"><div class="rlhead">${PK() ? PK().check(r, b.side === "over" ? "o" : "u") : ""}${pLink(r)}<span class="muted small sg-tm">${esc(abbr(r.g, c.side))}</span><span class="rlstat">${{ player_pass_yds: "Pass yds", player_rush_yds: "Rush yds", player_reception_yds: "Rec yds" }[r.mk.id]}</span><span class="chip rl-side ${b.side}">${b.side === "over" ? "Over" : "Under"} ${num(L)}</span>${res}</div>
      ${why ? `<div class="sg-m"><span class="small sg-gap">${esc(why)}</span>${ch}</div><div class="sg-m">${meta}</div>` : `<div class="sg-m">${meta}${ch}</div>`}</div>`;
  }
  // keys "Select all" checks: every upcoming player on screen (the open tile's version, else every tile and version), by game|market|player|side
  function sgPool() {
    const keys = [];
    for (const t of SGT) { if (SG.sel && t.id !== SG.sel) continue; for (const o of SG.sel ? [sgOpt(t)] : t.opts) for (const b of sgThisWk(t, o.v)) if (b.r.g.status !== "final" && !sgHidden(b)) keys.push(`${b.r.g.game_id}|${b.r.mk.id}|${b.r.key}|${b.side === "over" ? "o" : "u"}`); }
    return keys;
  }
  const SG_SHORT = { bigbeat: "Beat", jump: "Jump", qbfade: "QB Fade" };
  const sgChip = (t, o) => `<span class="chip" role="button" tabindex="0" data-csgopt="${t.id}:${o.v}">${esc(SG_SHORT[t.id])} · ${esc(o.tg)}</span>`;
  function sgPanel(t) {
    const o = sgOpt(t), st = sgRec(t), now = sgThisWk(t), up = now.filter((b) => b.r.g.status !== "final" && !sgHidden(b)), done = now.filter((b) => b.r.g.status === "final");
    const d = o.disc, ds = `${d.rec}, ${d.roi > 0 ? "+" : ""}${d.roi}% ROI, 95% interval ${d.lo > 0 ? "+" : ""}${d.lo}% to +${d.hi}%`;
    let h = `<div class="panel sg-pan"><div class="body"><p><b>${esc(t.tile)} · ${esc(o.lbl)}</b> <a href="#" data-csig-clear class="small" style="float:right">Clear</a></p>
      <p class="small">${esc(o.def)}</p>
      <p class="muted small">Frozen 2026-11-27. Study record (weeks 1–12, found on these same games, so it overstates the edge): ${esc(ds)}. Only games from week ${SG_FREEZE_WK} on are a fair test.</p>
      <details><summary><b>Week by week</b> (${st.by.filter((x) => x.list.length).length} weeks)</summary><table class="ctable inner"><thead><tr><th>Wk</th><th class="num">Record</th><th class="num">Units</th></tr></thead><tbody>` +
      st.by.filter((x) => x.list.length).slice().reverse().map((x) => { const s = tally(x.list); return `<tr><td>${wkShort(x.w)}${x.w >= SG_FREEZE_WK ? ` <span class="muted small">fwd</span>` : ""}</td><td class="num">${recTxt(s)}</td><td class="num ${s.U > 0 ? "la-pos" : s.U < 0 ? "la-neg" : ""}">${unitsTxt(s.U)}</td></tr>`; }).join("") + `</tbody></table></details></div></div>`;
    h += `<h3 class="sg-sec">Players who fit this signal (${up.length})</h3>` + (up.length ? `<div class="panel rlist">${up.map((b) => sgRow(b)).join("")}</div>` : `<p class="muted small">None for ${wkName(sgCurWk()).toLowerCase()} yet.</p>`);
    if (done.length) h += `<h3 class="sg-sec">Completed this week (${done.length})</h3><p class="muted small">${(() => { const c = done.filter((b) => b.counts), t = tally(c); return c.length ? `${t.W} hit · ${t.L} missed. ` : ""; })()}Graded against the line the signal used; first-posted lines are shown but not counted.</p><div class="panel rlist">${done.map((b) => sgRow(b)).join("")}</div>`;
    return h;
  }
  function signals() {
    const cw = sgCurWk();
    if (PK()) PK().prepare(C.games.filter((g) => g.week === cw && g.status === "scheduled").map((g) => g.game_id));
    let h = `<div class="sg-ttl"><h2 class="gsec">Signals${SG.fwd ? ` <span class="muted small" style="font-weight:600">· since freeze</span>` : ""}</h2></div>
      <div class="mtabs"><button class="gchip ${SG.fwd ? "" : "on"}" data-csgfwd="0"><b>Season</b></button><button class="gchip ${SG.fwd ? "on" : ""}" data-csgfwd="1"><b>Since freeze</b></button></div>
      <p class="muted small">From the 2026-11-27 CFB study: "big game, line raised, now Under" and the QB line-move fade. Tap a tile for its players; the small buttons pick the version. ${wkName(cw)} is current.</p>`;
    const rows = [SGT.slice(0, 2), SGT.slice(2)];
    for (const row of rows) h += `<div class="sg-grid">${row.map(sgTile).join("")}</div>`;
    h += PK() ? PK().slot(sgPool()) : ""; // Select all / the one FanDuel button sit under the tiles, above the player lists
    const hid = new Set(); for (const t of SGT) for (const o of t.opts) for (const b of sgThisWk(t, o.v)) if (sgHidden(b)) hid.add(`${b.r.g.game_id}|${b.r.mk.id}|${b.r.key}|${b.side}`);
    if (hid.size) h += `<p class="muted small">${hid.size} pick${hid.size === 1 ? "" : "s"} already in My picks ${hid.size === 1 ? "is" : "are"} hidden here until the game is final.</p>`;
    const sel = SGT.find((t) => t.id === SG.sel);
    if (sel) h += sgPanel(sel);
    if (!SG.sel) { // every player who fits any version this week, most signals first; completed games listed after
      const m = new Map();
      for (const t of SGT) for (const o of t.opts) for (const b of sgThisWk(t, o.v)) {
        const k = `${b.r.g.game_id}|${b.r.mk.id}|${b.r.key}|${b.side}`;
        const e = m.get(k) || m.set(k, { b, tags: [] }).get(k); e.tags.push(sgChip(t, o));
      }
      const all = [...m.values()].sort((a, b) => b.tags.length - a.tags.length || a.b.r.g.kickoff.localeCompare(b.b.r.g.kickoff) || a.b.r.name.localeCompare(b.b.r.name));
      const up = all.filter((e) => e.b.r.g.status !== "final" && !sgHidden(e.b)), done = all.filter((e) => e.b.r.g.status === "final");
      const PAGE = 25, pages = Math.max(1, Math.ceil(up.length / PAGE)), pg = Math.min(Math.max(SG.pg || 0, 0), pages - 1); SG.pg = pg;
      h += `<h3 class="sg-sec">Players hitting the most signals (${up.length})</h3>` + (up.length ? `<div class="panel rlist">${up.slice(pg * PAGE, pg * PAGE + PAGE).map((e) => sgRow(e.b, e.tags.join(""))).join("")}</div>` +
        (pages > 1 ? `<div class="rl-pager small"><button type="button" class="linkbtn" data-csgpg="-1" ${pg === 0 ? "disabled" : ""}>‹ Prev</button><span class="muted">Page ${pg + 1} of ${pages} · ${pg * PAGE + 1}–${Math.min(up.length, pg * PAGE + PAGE)} of ${up.length}</span><button type="button" class="linkbtn" data-csgpg="1" ${pg === pages - 1 ? "disabled" : ""}>Next ›</button></div>` : "")
        : `<p class="muted small">No upcoming players for ${wkName(cw).toLowerCase()} yet. Players show up once their lines are posted.</p>`);
      if (done.length) h += `<h3 class="sg-sec">Completed this week (${done.length})</h3><div class="panel rlist">${done.map((e) => sgRow(e.b, e.tags.join(""))).join("")}</div>`;
    }
    return h + `<p class="muted small">Records: 1 unit per bet at the saved price, graded only on lines captured about 1 hour before kickoff (FanDuel first, then other books; there are no DraftKings CFB lines). "1st" = first-posted line: the player is shown, but the bet never counts in a record. Players on Power 4 teams only. Study details: weeks 9–12 for receiving signals, 1–12 for QB Fade; nothing in the study cleared a multiple-testing check. Research tool only.</p>`;
  }

  function view(arg) {
    arg = arg || "board";
    const acc = ACC();
    const head = `<h2 class="c-h">College football · Power 4</h2>`;
    if (!acc) return `<p class="pad">Sign-in didn't load. Try refreshing.</p>`;
    if (!acc.ready()) {
      const g = acc.gate();
      return head + `<p class="callout">College football is for signed-in users 21 and over.</p>` + (g || "");
    }
    if (!C.games && !C.loading && !C.err) setTimeout(start, 0);
    if (C.err) return `<p class="pad pk-err">${esc(C.err)} <button id="c-retry">Retry</button></p>`;
    if (!C.games || C.wk == null) return (C.games && !C.games.length ? `<p class="muted pad">No college football games collected yet.</p>` : `<p class="muted pad">Loading college football…</p>`);
    if (arg === "picks") return (PK() ? PK().view() : `<p class="pad">College picks didn't load. Try refreshing.</p>`);
    const needAll = arg === "results" || arg === "signals" || arg.startsWith("player-");
    if (!C.weekData[C.wk] || (needAll && !allLoaded())) { setTimeout(start, 0); return `<p class="muted pad">Loading…</p>`; }
    if (arg.startsWith("player-")) return playerCard(arg.slice(7).replace(/_/g, " "));
    return (C.note && arg === "board" ? `<p class="callout">${esc(C.note)}</p>` : "") + (arg === "results" ? results() : arg === "signals" ? signals() : arg === "list" ? board() : gameBoard());
  }
  function bind() {
    gbBind();
    const $ = (id) => document.getElementById(id);
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on("c-retry", "click", () => { C.err = ""; start(); rerender(); });
    on("c-wk", "change", (e) => { C.wk = +e.target.value; C.game = ""; C.note = ""; start(); rerender(); });
    document.querySelectorAll("[data-cwk-pick]").forEach((b) => b.addEventListener("click", () => { C.wk = +b.dataset.cwkPick; C.game = ""; C.note = ""; start(); rerender(); }));
    on("c-qx", "click", () => { C.q = ""; rerender(); });
    document.querySelectorAll("[data-rf]").forEach((b) => b.addEventListener("click", () => { C[{ pos: "rPos", mk: "rMk", wk: "rWk" }[b.dataset.rf]] = b.dataset.v; rerender(); }));
    document.querySelectorAll("[data-cg]").forEach((b) => b.addEventListener("click", () => { C.game = b.dataset.cg; rerender(); }));
    document.querySelectorAll("[data-cpost]").forEach((b) => b.addEventListener("click", () => { C.post = b.dataset.cpost; C.game = ""; rerender(); }));
    document.querySelectorAll("[data-cm]").forEach((b) => b.addEventListener("click", () => { C.mk = b.dataset.cm; rerender(); }));
    document.querySelectorAll("[data-rb]").forEach((b) => b.addEventListener("click", () => { C.rBy = b.dataset.rb; rerender(); }));
    document.querySelectorAll("[data-pm]").forEach((b) => b.addEventListener("click", () => { C.pMk = b.dataset.pm; rerender(); }));
    document.querySelectorAll("[data-csig]").forEach((b) => b.addEventListener("click", () => { SG.sel = SG.sel === b.dataset.csig ? "" : b.dataset.csig; rerender(); }));
    document.querySelectorAll("[data-csgopt]").forEach((b) => b.addEventListener("click", () => { const [t, v] = b.dataset.csgopt.split(":"); SG.opt[t] = v; SG.sel = t; rerender(); }));
    document.querySelectorAll("[data-csgpg]").forEach((b) => b.addEventListener("click", () => { SG.pg = (SG.pg || 0) + Number(b.dataset.csgpg); rerender(); }));
    document.querySelectorAll("[data-csgfwd]").forEach((b) => b.addEventListener("click", () => { SG.fwd = b.dataset.csgfwd === "1"; rerender(); }));
    document.querySelectorAll("[data-csig-clear]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); SG.sel = ""; rerender(); }));
    on("c-q", "input", (e) => {
      C.q = e.target.value; clearTimeout(bind.t);
      bind.t = setTimeout(() => { rerender(); const el = $("c-q"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200);
    });
    if (PK()) PK().bind();
    if (ACC()) ACC().bind();
  }
  // remember which groups are open across redraws (toggle doesn't bubble, so listen in the capture phase)
  document.addEventListener("toggle", (e) => { const d = e.target; if (d && d.classList && d.classList.contains("la-wk") && d.dataset.cwk) { if (d.open) C.open[d.dataset.cwk] = true; else delete C.open[d.dataset.cwk]; } }, true);
  if (ACC()) ACC().onChange(() => {
    if (!ACC().signedIn()) { WC.wipe(); C.marks = null; C.rulings = {}; C.rulingsAt = 0; C.games = null; C.wk = null; C.weekData = {}; C.pos = {}; C.gen++; RC.clear(); DEF.key = ""; SG.key = ""; SG.idx = null; C.err = ""; C.note = ""; }
    rerender();
  });
  try { if (ACC() && !ACC().signedIn()) WC.wipe(); } catch { /* ignore */ } // opened signed out: no CFB copy stays on this device
  // what cfb-picks.js needs to turn a tapped bet button back into its Board row (never changes any data here)
  const AID = { ds: [], map: null };
  const api = {
    findRow: (gid, mk, key) => { const g = C.games && C.games.find((x) => x.game_id === gid); return g ? rowsFor(g.week).find((r) => r.g.game_id === gid && r.mk.id === mk && r.key === key) || null : null; },
    athleteId: (r) => { // ESPN athlete id from the saved box scores, matched on name and team (latest week wins); null when not known. Indexed once per data load.
      const ws = weeksList(), ds = ws.map((w) => C.weekData[w]);
      if (!AID.map || ds.length !== AID.ds.length || ds.some((d, i) => d !== AID.ds[i])) {
        AID.ds = ds; AID.map = new Map();
        for (const d of ds.slice().reverse()) if (d) for (const q of d.results) {
          const n = norm(q.player_name), k = `${n}|${q.team_name}`;
          if (!AID.map.has(k)) AID.map.set(k, q.athlete_id);
          if (!AID.map.has(n)) AID.map.set(n, q.athlete_id);
        }
      }
      const v = AID.map.get(r.team ? `${r.key}|${r.team}` : r.key); return v === undefined ? null : v;
    },
  };
  window.STIX_CFB = { view, bind, norm, rowsFor, tagPost, wkName, api, _state: C, rulings: { key: ruleKey, get: (gid, key, mk) => C.rulings[ruleKey(gid, key, mk)] || null, load: loadRulings, set: setRuling } };
})();
