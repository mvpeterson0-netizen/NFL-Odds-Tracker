"use strict";
// Grid (Board page switch, NFL side, #/grid). UI only: it reads data the Board already loads (slots, rows, games, defrank)
// and changes nothing in the pipeline or the stored data. One market at a time; each team is one row of cells (QB1, RB1,
// RB2, WR1, WR2, WR3, TE1) with the player's last name, this week's line and the change from his previous game's line.
// Cells are tinted by the opponent's defense strength against that position in the picked market (same top-quarter /
// bottom-quarter rule as the Board's Opp D rank), with the rank in the cell's top corner.
(function () {
  const MINUS = "\u2212";
  const GV = { tab: "yds" };
  const GI_CACHE = {}, GI_LOADING = {}, GI_ERR = {};
  let NGS = null, NGS_LOADING = false, NGS_ERR = '', NGS_INDEX = null;
  // Tabs pair the passing and receiving versions of a stat: QBs show the passing market, everyone else the receiving one.
  const dayTime = (iso) => { const d = new Date(iso); if (!iso || isNaN(d)) return ""; return new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d); };
  const TABS = [
    { id: "yds", label: "Rec yds", qb: "pass_yds", other: "rec_yds" },
    { id: "cnt", label: "Rec / Comp", qb: "pass_cmp", other: "rec" },
    { id: "rush_yds", label: "Rush yds", qb: "rush_yds", other: "rush_yds" },
    { id: "rush_att", label: "Rush att", qb: "rush_att", other: "rush_att" },
    { id: "pass_att", label: "Pass att", qb: "pass_att", other: null },
  ];
  const tabDef = () => TABS.find((t) => t.id === GV.tab) || TABS[0];
  const COLS = ["QB1", "RB1", "RB2", "WR1", "WR2", "WR3", "TE1"];
  const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
  const mdef = (id) => D.markets.find((m) => m.id === id);
  const sg = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "") + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0);

  function lastName(n) {
    const p = String(n || "").trim().split(/\s+/);
    while (p.length > 1 && SUFFIX.test(p[p.length - 1])) p.pop();
    return p.length > 1 ? p.slice(1).join(" ") : p[0] || "";
  }
  // Same rule as the Board's Opp D rank: top quarter = toughest (red), bottom quarter = most allowed (green); under 3 games = none.
  const rankCls = (m) => (!m || m.drk == null || m.dn < 3 ? "" : m.drk <= Math.round(m.dof / 4) ? "tough" : m.drk > m.dof - Math.round(m.dof / 4) ? "easy" : "");

  // The line shown for a row: the graded pre-game line, or the latest snapshot (marked pending) until it arrives.
  function lineOf(m) {
    if (!m) return null;
    if (m.lstat === "ok" && m.line != null) return { v: m.line, pend: false };
    const sn = m.lstat === "pending" ? latestSnap(m) : null;
    return sn && sn.line != null ? { v: sn.line, pend: true } : null;
  }
  // The line of his previous game in this market (graded lines only), for the change number.
  function prevLine(pid, wk, id) {
    const rows = (D.rows[pid] || []).filter((x) => x.wk < wk && x.final && x.played === true && x.m && x.m[id] && x.m[id].lstat === "ok" && x.m[id].line != null)
      .sort((a, b) => a.wk - b.wk);
    return rows.length ? rows[rows.length - 1].m[id].line : null;
  }

  function cell(slot, s, pos) {
    const id = pos === "QB" ? tabDef().qb : tabDef().other;
    if (!s) return `<div class="gd-c none"><span class="gd-s">${slot}</span><span class="gd-l">${MINUS}</span></div>`;
    const md = id ? mdef(id) : null, applies = md && md.pos.includes(pos);
    const href = `#/player/${esc(s.pid)}`;
    if (!applies) return `<a class="gd-c dim" href="${href}" data-gdp="${esc(s.pid)}" title="${esc(s.name)}: no ${esc(md ? md.label : "")} line for this position"><span class="gd-s">${slot}</span><span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l">${MINUS}</span></a>`;
    const r = rowFor(s.pid, S.wk), m = r && r.m ? r.m[id] : null, L = lineOf(m);
    if (!L) return `<a class="gd-c" href="${href}" data-gdp="${esc(s.pid)}" data-gdm="${id}" title="${esc(s.name)}: no line posted yet"><span class="gd-s">${slot}</span><span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l gd-na">${MINUS}</span></a>`;
    const pv = prevLine(s.pid, S.wk, id), chg = pv == null ? null : L.v - pv;
    const tint = rankCls(m) ? ` ${rankCls(m)}` : "";
    const rk = m && m.drk != null && m.dn >= 1 ? ordinal(m.drk) : "";
    const tip = `${s.name}: ${L.pend ? "latest snapshot " : ""}line ${num(L.v)}${pv != null ? `, last game's line ${num(pv)}` : ""}${m && m.drk != null ? `, opponent defense rank ${m.drk} of ${m.dof}` : ""}`;
    return `<a class="gd-c${tint}${L.pend ? " pend" : ""}" href="${href}" data-gdp="${esc(s.pid)}" data-gdm="${id}" title="${esc(tip)}"><span class="gd-s">${slot}${rk ? `<b class="gd-r">${rk}</b>` : ""}</span>` +
      `<span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l${String(num(L.v)).length > 4 ? " w" : ""}">${esc(num(L.v))}</span><span class="gd-d">${chg == null ? "" : chg === 0 ? "0" : sg(chg)}</span></a>`;
  }

  function teamBlock(team, key) {
    const slots = slotsFor(S.wk).filter((s) => s.team === team);
    const by = (n) => slots.find((s) => s.slot === n);
    return `<div class="gd-team"><div class="gd-th"><b>${esc(team)}</b>${key || ""}</div><div class="gd-row">${COLS.map((c) => cell(c, by(c), c.slice(0, 2))).join("")}</div></div>`;
  }

  // Short weather for the game header: roof, or the app's label plus temperature and wind at kickoff.
  function wxSnap(g) {
    const w = g.wx || {};
    if (w.roof === "dome") return `<span class="wxb dome">Dome</span>`;
    const s = wxSummary(w), v = wxValues(w); if (!s || !v) return "";
    return `<span class="wxb ${s.nice ? "nice" : "bad"}">${esc(s.label)}</span> <span class="muted">${v.t}°F · ${v.wind} mph</span>`;
  }

  function tabs() {
    return `<div class="tv-tabs" role="group" aria-label="Market">` + TABS.map((t) => `<button type="button" class="tv-tab${t.id === GV.tab ? " on" : ""}" data-gdmk="${t.id}" aria-pressed="${t.id === GV.tab}">${esc(t.label)}</button>`).join("") + `</div>`;
  }

  // Matchup preview (shown when one game is picked). Reads the existing board data plus the lazy-loaded PBP efficiency archive.
  const rcls = (c) => (!c || c[2] < 3 ? "" : c[0] <= Math.round(c[3] / 4) ? "tough" : c[0] > c[3] - Math.round(c[3] / 4) ? "easy" : "");
  function defLine(team) {
    const parts = [["Run", "RB", "rush_yds"], ["Pass", "QB", "pass_yds"], ["Rec", "WR", "rec_yds"]].map(([l, pos, mk]) => {
      const c = (((D.defrank || {})[pos] || {})[mk] || {})[team];
      return `<span class="${rcls(c)}">${l} <b>${c ? ordinal(c[0]) : MINUS}</b></span>`;
    });
    return `<div class="gd-pr"><b>${esc(team)} D</b>${parts.join("")}</div>`;
  }
  const intelTeamCode = (team) => team === "LAR" ? "LA" : team;
  // Team efficiency cells: rates are stored as fractions (0.45 = 45.0%); everything else shows two decimals.
  const rateText = (v) => `${(v * 100).toFixed(1)}%`;
  const numText = (v) => `${v < 0 ? MINUS : ""}${Math.abs(v).toFixed(2)}`;
  function intelCell(metric, field, countField, minN, percent) {
    if (!metric) return `<span class="muted" title="No source data">—</span>`;
    const n = Number(metric[countField] || 0), value = metric[field];
    if (n < minN || value == null) return `<span class="muted" title="Insufficient sample: ${n} plays">—</span>`;
    return `<span>${percent ? rateText(value) : numText(value)}<small>${n}</small></span>`;
  }
  function decodeIntelMetric(v, side) {
    if (!Array.isArray(v) || v.length < 23) return null;
    const div = (a, b) => b ? a / b : null;
    const m = {
      plays: v[0], drives: v[21], success_rate: div(v[2], v[3]), explosive_rate: div(v[6], v[5]),
      yards_per_play: div(v[4], v[5]), pass_rate: div(v[7], v[0]), rush_rate: div(v[14], v[0]),
      pass: { dropbacks: v[7], epa_per_dropback: div(v[8], v[7]), success_rate: div(v[9], v[10]), explosive_rate: div(v[13], v[12]), yards_per_dropback: div(v[11], v[12]) },
      rush: { attempts: v[14], epa_per_rush: div(v[15], v[14]), success_rate: div(v[16], v[17]), explosive_rate: div(v[20], v[19]), yards_per_rush: div(v[18], v[19]) },
    };
    if (side === "defense") {
      m.points_allowed_per_drive = div(v[22], v[21]);
      m.epa_allowed_per_play = div(v[1], v[0]);
      m.success_rate_allowed = m.success_rate; delete m.success_rate;
      m.explosive_rate_allowed = m.explosive_rate; delete m.explosive_rate;
      m.yards_allowed_per_play = m.yards_per_play; delete m.yards_per_play;
      m.pass.epa_allowed_per_dropback = m.pass.epa_per_dropback; delete m.pass.epa_per_dropback;
      m.rush.epa_allowed_per_rush = m.rush.epa_per_rush; delete m.rush.epa_per_rush;
    } else {
      m.points_per_drive = div(v[22], v[21]);
      m.epa_per_play = div(v[1], v[0]);
    }
    return m;
  }
  function gameIntelPanel(g) {
    const season = String(g.season || 2026), week = String(g.wk || S.wk), key = `${season}_${week}`;
    const data = GI_CACHE[key];
    if (!data) return `<div class="gd-ph">Team efficiency · ${season}</div><p class="muted small">${GI_LOADING[key] ? "Loading this week's team efficiency…" : GI_ERR[key] ? "Team efficiency is temporarily unavailable. Other matchup information is still available." : "Loading team efficiency for this matchup…"}</p>`;
    const teams = data.teams || {};
    if (!teams[intelTeamCode(g.away)] && !teams[intelTeamCode(g.home)]) return `<div class="gd-ph">Team efficiency · ${season}</div><p class="muted small">No prior-week efficiency sample is available for this matchup (typically Week 1 or incomplete historical data).</p>`;
    const main = [
      ["EPA / play", "overall", "epa_per_play", "plays", 100, false],
      ["Success rate", "overall", "success_rate", "plays", 100, true],
      ["Pass rate", "overall", "pass_rate", "plays", 100, true],
      ["Rush rate", "overall", "rush_rate", "plays", 100, true],
      ["Explosive rate", "overall", "explosive_rate", "plays", 100, true],
      ["Yards / play", "overall", "yards_per_play", "plays", 100, false],
      ["Points / drive", "drive_summary", "points_per_drive", "drives", 10, false],
      ["Pass EPA / dropback", "overall", "epa_per_dropback", "dropbacks", 50, false, "pass"],
      ["Rush EPA / attempt", "overall", "epa_per_rush", "attempts", 30, false, "rush"],
    ];
    const situational = [
      ["First down", "down_1", "epa_per_play", "plays", 25, false],
      ["Second down", "down_2", "epa_per_play", "plays", 25, false],
      ["Third down", "down_3", "epa_per_play", "plays", 20, false],
      ["Fourth down", "down_4", "epa_per_play", "plays", 10, false],
      ["Early downs", "early_down", "epa_per_play", "plays", 25, false],
      ["Third-and-long", "third_and_long", "epa_per_play", "plays", 15, false],
      ["Short yardage", "short_yardage", "epa_per_play", "plays", 15, false],
      ["Long yardage", "distance_long", "epa_per_play", "plays", 25, false],
      ["Red zone", "red_zone", "epa_per_play", "plays", 15, false],
      ["Goal-to-go", "goal_to_go", "epa_per_play", "plays", 10, false],
      ["Inside own 10", "inside_own_10", "epa_per_play", "plays", 10, false],
      ["Neutral script", "script_neutral", "epa_per_play", "plays", 25, false],
      ["Leading", "script_leading", "epa_per_play", "plays", 25, false],
      ["Trailing", "script_trailing", "epa_per_play", "plays", 25, false],
      ["Large lead", "script_large_lead", "epa_per_play", "plays", 15, false],
      ["Large deficit", "script_large_deficit", "epa_per_play", "plays", 15, false],
      ["Shotgun", "shotgun", "epa_per_play", "plays", 25, false],
      ["Non-shotgun", "non_shotgun", "epa_per_play", "plays", 25, false],
      ["No huddle", "no_huddle", "epa_per_play", "plays", 15, false],
      ["Huddle", "huddle", "epa_per_play", "plays", 25, false],
    ];
    const fmt = (rows) => rows.map((r) => {
      const [label, group, field, count, minN, percent, nested] = r;
      const make = (team, side) => {
        const code = intelTeamCode(team), rawTeam = teams[code], sideKey = side === "offense" ? "o" : "d";
        const raw = rawTeam && rawTeam[sideKey] && rawTeam[sideKey][group];
        const m = decodeIntelMetric(raw, side);
        const obj = nested && m ? m[nested] : m;
        const actualField = side === "defense" ? (field === "epa_per_play" ? "epa_allowed_per_play" : field === "success_rate" ? "success_rate_allowed" : field === "explosive_rate" ? "explosive_rate_allowed" : field === "yards_per_play" ? "yards_allowed_per_play" : field === "points_per_drive" ? "points_allowed_per_drive" : field === "epa_per_dropback" ? "epa_allowed_per_dropback" : field === "epa_per_rush" ? "epa_allowed_per_rush" : field) : field;
        return intelCell(obj, actualField, count, minN, percent);
      };
      return `<tr><th>${label}</th><td>${make(g.away, "offense")}</td><td>${make(g.home, "defense")}</td><td>${make(g.home, "offense")}</td><td>${make(g.away, "defense")}</td></tr>`;
    }).join("");
    const table = (rows) => `<div class="gd-intel-scroll"><table class="gd-intel-table"><thead><tr><th>Metric</th><th>${esc(g.away)} O</th><th>${esc(g.home)} D</th><th>${esc(g.home)} O</th><th>${esc(g.away)} D</th></tr></thead><tbody>${fmt(rows)}</tbody></table></div>`;
    return `<div class="gd-ph">Team efficiency · ${season} through prior weeks</div>${table(main)}<details class="gd-details"><summary>Situational efficiency</summary>${table(situational)}</details><p class="muted small">n = eligible plays/dropbacks/attempts. Season-to-date excludes the selected week. Rates with fewer than the minimum sample are suppressed. Source: nflverse play-by-play · CC-BY 4.0.</p>`;
  }

  function ngsIndex() {
    if (NGS_INDEX || !NGS || !NGS.stats) return NGS_INDEX;
    NGS_INDEX = { passing: {}, receiving: {}, rushing: {} };
    for (const kind of Object.keys(NGS_INDEX)) {
      (NGS.stats[kind] || []).filter((r) => Number(r.week) === 0).forEach((r) => {
        if (r.player_gsis_id) NGS_INDEX[kind][String(r.player_gsis_id)] = r;
      });
    }
    return NGS_INDEX;
  }
  function ngsValue(row, field, type) {
    if (!row || row[field] == null || row[field] === "") return "—";
    const v = Number(row[field]);
    if (!Number.isFinite(v)) return "—";
    if (type === "pct") return `${v.toFixed(1)}%`;
    if (type === "sec") return `${v.toFixed(2)}s`;
    if (type === "yards") return `${v.toFixed(1)} yd`;
    if (type === "signed") return `${v > 0 ? "+" : ""}${v.toFixed(2)} yd`;
    return String(Math.round(v));
  }
  function ngsPlayerPanel(g) {
    if (!NGS) return `<div class="gd-ph">Player tracking · NFL Next Gen Stats</div><p class="muted small">${NGS_LOADING ? "Loading weekly NGS player metrics…" : NGS_ERR ? "NGS player metrics are temporarily unavailable." : "Loading NGS metrics for this matchup…"}</p>`;
    const index = ngsIndex() || {}, slots = slotsFor(S.wk).filter((x) => x.team === g.away || x.team === g.home);
    const chosen = slots.filter((x) => ["QB1", "RB1", "RB2", "WR1", "WR2", "TE1"].includes(x.slot) && x.pid);
    const rows = chosen.map((slot) => {
      const pid = String(slot.pid), pos = slot.slot.slice(0, 2);
      const kind = pos === "QB" ? "passing" : pos === "RB" ? "rushing" : "receiving";
      const r = index[kind] && index[kind][pid];
      if (!r) return `<tr><th>${esc(slot.team)} ${esc(slot.slot)} · ${esc(lastName(slot.name))}</th><td colspan="3" class="muted">Below NGS publication threshold / unavailable</td></tr>`;
      const vals = pos === "QB"
        ? [["Time to throw", ngsValue(r, "avg_time_to_throw", "sec")], ["Intended air yards", ngsValue(r, "avg_intended_air_yards", "yards")], ["CPOE", ngsValue(r, "completion_percentage_above_expectation", "pct")]]
        : pos === "RB"
          ? [["Rush YOE / attempt", ngsValue(r, "rush_yards_over_expected_per_att", "signed")], ["Runs vs 8+ in box", ngsValue(r, "percent_attempts_gte_eight_defenders", "pct")], ["Time to LOS", ngsValue(r, "avg_time_to_los", "sec")]]
          : [["Separation", ngsValue(r, "avg_separation", "yards")], ["YAC over expected", ngsValue(r, "avg_yac_above_expectation", "signed")], ["Share of air yards", ngsValue(r, "percent_share_of_intended_air_yards", "pct")]];
      const sample = pos === "QB" ? r.attempts : pos === "RB" ? r.rush_attempts : r.targets;
      return `<tr><th>${esc(slot.team)} ${esc(slot.slot)} · ${esc(lastName(slot.name))}<small>n=${sample == null ? "—" : sample}</small></th>${vals.map(([label, value]) => `<td>${value}<small>${label}</small></td>`).join("")}</tr>`;
    });
    if (!rows.length) return `<div class="gd-ph">Player tracking · NFL Next Gen Stats</div><p class="muted small">No slotted player IDs are available for this matchup.</p>`;
    return `<details class="gd-details"><summary>Player tracking · NGS season-to-date</summary><div class="gd-intel-scroll"><table class="gd-intel-table"><thead><tr><th>Player</th><th>NGS metric</th><th>NGS metric</th><th>NGS metric</th></tr></thead><tbody>${rows.join("")}</tbody></table></div><p class="muted small">Season summary (week 0), last updated ${esc(NGS.source_updated || "unknown")}. NGS publishes only players above minimum volume thresholds; missing rows are not zeroes. Source: NFL Next Gen Stats via nflverse · CC-BY 4.0.</p></details>`;
  }

  function preview(g) {
    const sp = g.spread, spTxt = sp == null ? null : sp === 0 ? "Pick'em" : `${esc(sp > 0 ? g.home : g.away)} ${MINUS}${Math.abs(sp)}`;
    const w = g.wx || {}, v = wxValues(w), roof = w.roof === "dome" ? "Dome" : w.roof === "retractable" ? "Retractable roof" : "";
    let wx = "";
    if (w.roof === "dome") wx = "Dome, weather does not apply";
    else if (v) wx = `${v.t}°F · wind ${v.wind} mph${v.gust != null ? `, gusts ${v.gust}` : ""}${v.pp != null ? ` · ${v.pp}% chance of precip` : v.pr != null ? ` · ${v.pr} in precip` : ""}`;
    const inj = slotsFor(S.wk).filter((s) => s.team === g.away || s.team === g.home).map((s) => ({ s, r: rowFor(s.pid, S.wk) }))
      .filter((x) => x.r && x.r.inj && !x.r.final).sort((a, b) => a.s.team.localeCompare(b.s.team) || slotRank(a.s.slot) - slotRank(b.s.slot));
    const facts = [spTxt ? ["Spread", spTxt] : null, g.stadium ? ["Stadium", `${esc(g.stadium)}${roof ? ` · ${roof}` : ""}`] : null, wx ? ["Kickoff weather", esc(wx)] : null].filter(Boolean);
    return `<section class="gd-pv"><h3>Matchup preview</h3>` +
      `<div class="gd-pf">${facts.map(([k, x]) => `<div><span class="muted">${k}</span><span>${x}</span></div>`).join("")}</div>` +
      `<div class="gd-ph">Defense, current season (1 = fewest allowed)</div>${defLine(g.away)}${defLine(g.home)}` +
      gameIntelPanel(g) +
      ngsPlayerPanel(g) +
      (inj.length ? `<div class="gd-ph">Injury report, slotted players</div>${inj.map((x) => `<div class="gd-pi"><b>${esc(x.s.team)} ${x.s.slot}</b> ${esc(lastName(x.s.name))} <span class="muted">${esc(x.r.inj.replace(/ on week \d+ injury report/, ""))}</span></div>`).join("")}` : "") +
      `</section>`;
  }

  function view() {
    const wk = S.wk;
    if (S.game && !(D.games[S.game] && D.games[S.game].wk === wk)) S.game = "";
    const head = `${boardSwitch("grid")}${gameBar(wk)}${weekSlider(wk)}${tabs()}`;
    let gs = gamesFor(wk).sort((a, b) => (a[1].final ? 1 : 0) - (b[1].final ? 1 : 0));
    if (S.game) gs = gs.filter(([id]) => id === S.game);
    if (!gs.length) return `<div class="tv gd" id="gd">${head}<p class="muted pad">No games found for week ${wk}.</p></div>`;
    const key = `<span class="gd-key muted">Opp D <span class="gd-sw"><i class="tough"></i><i></i><i class="easy"></i></span></span>`;
    let h = S.game ? `<div class="gd-selected-tools"><button type="button" class="gd-back" data-gd-clear>← All matchups</button><span class="muted">Game intelligence</span></div>` : "", first = true;
    for (const [gid, g] of gs) {
      h += `<section class="gd-game"><div class="gd-gh"><button type="button" class="gd-matchup" data-gd-game="${esc(gid)}" aria-pressed="${S.game === gid}" aria-label="Open game preview: ${esc(g.away)} at ${esc(g.home)}"><b>${esc(g.away)} @ ${esc(g.home)}</b> <span class="muted">${g.final ? "Final" : esc(dayTime(g.ko))}</span></button><span class="gd-wx">${wxSnap(g)}</span></div>` +
        teamBlock(g.away, first ? key : "") + teamBlock(g.home, "") + `</section>`;
      first = false;
    }
    return `<div class="tv gd" id="gd">${head}${h}${S.game && gs.length === 1 ? preview(gs[0][1]) : ""}</div>`;
  }

  function bind() {
    const root = document.getElementById("gd"); if (!root) return;
    if (S.game) {
      const selected = D.games[S.game], season = String((selected && selected.season) || 2026);
      const week = String((selected && selected.wk) || S.wk), key = `${season}_${week}`;
      let pending = false;
      if (!GI_CACHE[key] && !GI_LOADING[key] && !GI_ERR[key]) {
        GI_LOADING[key] = true; pending = true;
        fetch(`data/game_intelligence_${key}.json`).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
          .then((data) => { GI_CACHE[key] = data; GI_LOADING[key] = false; render(); })
          .catch((e) => { GI_ERR[key] = e && e.message ? e.message : "load failed"; GI_LOADING[key] = false; render(); });
      }
      if (!NGS && !NGS_LOADING && !NGS_ERR) {
        NGS_LOADING = true; pending = true;
        fetch("data/ngs_current.json").then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
          .then((data) => { NGS = data; NGS_LOADING = false; NGS_INDEX = null; render(); })
          .catch((e) => { NGS_ERR = e && e.message ? e.message : "load failed"; NGS_LOADING = false; render(); });
      }
      if (pending) { render(); return; }
    }
    root.querySelectorAll("[data-gd-game]").forEach((b) => b.addEventListener("click", () => { S.game = b.dataset.gdGame; render(); }));
    const clear = root.querySelector("[data-gd-clear]");
    if (clear) clear.addEventListener("click", () => { S.game = ""; render(); });
    root.querySelectorAll("[data-gdmk]").forEach((b) => b.addEventListener("click", () => { if (GV.tab !== b.dataset.gdmk) { GV.tab = b.dataset.gdmk; render(); } }));
    // Tapping a player opens his page on the market this cell shows.
    root.querySelectorAll("[data-gdm]").forEach((a) => a.addEventListener("click", () => { S.market[a.dataset.gdp] = a.dataset.gdm; }));
    const strip = root.querySelector(".tv-tabs"), on = strip && strip.querySelector(".tv-tab.on");
    if (on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
  }

  window.STIX_GRID = { view, bind };
})();
