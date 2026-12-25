"use strict";
// NFL Prop Tracker front end. Reads data/data.json (built by the GitHub Action). No external libraries.

let D = null;
let D_ERR = ""; // why data.json failed to load, shown on NFL pages (college football pages don't need it)
const S = { tab: "board", defMk: "WR:rec_yds", defAsc: true, wk: null, game: "", team: "", pos: "", q: "", slotWk: null, slotTeam: "", market: {}, showAn: false };
const SLOT_ORDER = ["QB1", "RB1", "RB2", "WR1", "WR2", "WR3", "TE1", "TE2"];
const app = document.getElementById("app");

// ---------- formatting ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const NA = (t = "no data") => `<span class="na">${esc(t)}</span>`;
// Same text as d.toLocaleString(undefined, {...}), but the formatter is made once (making one is slow: the Board called
// this thousands of times per draw) and each timestamp's text is remembered.
const FMT_TIME = {}, FMT_MEMO = new Map();
function fmtTime(iso, withDay = true) {
  if (!iso) return "";
  const k = (withDay ? "d" : "n") + iso, hit = FMT_MEMO.get(k);
  if (hit !== undefined) return hit;
  const d = new Date(iso);
  if (isNaN(d)) return esc(iso);
  const f = FMT_TIME[k[0]] || (FMT_TIME[k[0]] = new Intl.DateTimeFormat(undefined, {
    weekday: withDay ? "short" : undefined, month: "numeric", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }));
  const out = f.format(d);
  if (FMT_MEMO.size > 20000) FMT_MEMO.clear();
  FMT_MEMO.set(k, out);
  return out;
}
function ago(iso) {
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  if (m < 1) return "just now";
  if (m < 60) return `${Math.round(m)} min ago`;
  if (m < 48 * 60) return `${(m / 60).toFixed(m < 600 ? 1 : 0)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
const num = (v, d = 1) => (v == null ? null : Number.isInteger(v) ? String(v) : v.toFixed(d));
const odds = (v) => (v == null ? NA() : v > 0 ? `+${v}` : String(v));
const pct = (v) => (v == null ? NA() : `${Math.round(v)}%`);
function impl(o) { if (o == null) return null; return o > 0 ? 100 / (o + 100) : -o / (-o + 100); }

// ---------- data helpers ----------
const playerById = {};
const mkt = {};
function slotsFor(wk) { return D.slots.filter((s) => s.wk === wk); }
// "All players" switch (header): also show extra players, i.e. QB/RB/WR/TE who had a DraftKings/FanDuel line
// but aren't in our 8 slots. Saved per device. Off by default.
// The header switch was removed 2026-11-01 (replaced by the NFL / CFB toggle): extras are never shown now.
S.all = false;
const EXTRA_BASIS = "Not in our 8 slots. Shown because DraftKings/FanDuel posted a prop line for him this season (All players is on).";
function isExtra(pid) { const p = playerById[pid]; return !!(p && p.extra); }
// Slots for a week, plus extra players with a game that week when the switch is on (slot = their position, e.g. "WR").
function slotsShown(wk) {
  const out = slotsFor(wk);
  if (!S.all) return out;
  for (const p of D.players) {
    if (!p.extra) continue;
    const r = rowFor(p.id, wk);
    if (r) out.push({ wk, pid: p.id, name: p.name, team: r.team || p.team, slot: p.pos, basis: EXTRA_BASIS, change: "", extra: true });
  }
  return out;
}
// Sort order: QB1, RB1 ... TE2, then extras by position.
function slotRank(slot) { const i = SLOT_ORDER.indexOf(slot); return i >= 0 ? i : 100 + ["QB", "RB", "WR", "TE"].indexOf(slot); }
function rowFor(pid, wk) { return (D.rows[pid] || []).find((r) => r.wk === wk); }
function marketsFor(pos) { return D.markets.filter((m) => m.pos.includes(pos)); }
function gameLabel(gid) {
  const g = D.games[gid]; if (!g) return gid;
  return `${g.away} @ ${g.home}`;
}
// A game is always written "Away @ Home" (Michael 2026-12-03). rowGame builds it from a player's row.
function rowGame(r) { return r.ha === "home" ? `${r.opp} @ ${r.team}` : `${r.team} @ ${r.opp}`; }
function lineCell(m) {
  if (!m) return NA();
  switch (m.lstat) {
    case "ok": return `<b>${num(m.line)}</b>`;
    case "not_collected": return NA("not collected");
    case "pending": {
      const sn = latestSnap(m);
      if (sn) return `<b class="snap" title="${esc(snapTip(m))}">${num(sn.line)}</b> <span class="chip snapchip" title="${esc(snapTip(m))}">${esc(sn.label)}</span>`;
      return `<span class="na" title="Pull scheduled ${esc(fmtTime(m.pull_open))}">pending</span>`;
    }
    case "no_pregame": return `<span class="na" title="${esc(m.lnote)}">no pre-game line</span>`;
    case "not_offered": return `<span class="na" title="${esc(m.lnote)}">not offered</span>`;
    case "not_requested": return `<span class="na" title="${esc(m.lnote)}">not requested</span>`;
    default: return NA();
  }
}
function latestSnap(m) { return m && m.snaps && m.snaps.length ? m.snaps[m.snaps.length - 1] : null; }
// A player "has a line" for the week when any of his stats shows one now: the pre-game line, or (before it) the latest
// Mon / Thu / Sun AM snapshot. Same rule as the Guide's "Week N lines" panel. Used to put those players first on the Board.
function hasLineNow(r) { return Object.values((r && r.m) || {}).some((m) => m && (m.lstat === "ok" || (m.lstat === "pending" && latestSnap(m)))); }
function snapTip(m) {
  const lines = (m.snaps || []).map((x) => `${x.label} (${fmtTime(x.cap)}, ${x.book}): ${num(x.line)}  ${odds(x.op).replace(/<[^>]+>/g, "")}/${odds(x.up).replace(/<[^>]+>/g, "")}`);
  return "Line-movement snapshots (not graded):\n" + lines.join("\n") +
    (m.lstat === "pending" ? "\nThe last line before kickoff is the one graded." : "");
}
function ouCell(m, side) {
  const k = side === "o" ? "op" : "up";
  if (m && m.lstat === "ok") return odds(m[k]);
  const sn = m && m.lstat === "pending" ? latestSnap(m) : null;
  return sn ? `<span class="snap">${odds(sn[k])}</span>` : "";
}
// Which line this is: "Now" = still updating until kickoff, "Close" = the last one before kickoff (Week 16 on), "Pre" = ~3 h before (Weeks 1-15).
function lineWord(m) { return m.live ? "Now" : m.g3 ? "Close" : "Pre"; }
function moveNote(m) {
  if (!m || !m.snaps || !m.snaps.length || m.lstat !== "ok") return "";
  const path = m.snaps.map((x) => `${esc(x.label)} ${num(x.line)}`).join(" → ") + ` → ${lineWord(m)} ${num(m.line)}`;
  const d = m.line - m.snaps[0].line;
  return `<div class="muted" title="${esc(snapTip(m))}">${path} (${d > 0 ? "+" : ""}${num(d)})</div>`;
}
function actualCell(r, m) {
  if (m && m.act != null) return `<b>${num(m.act)}</b>`;
  if (r.played === false) return NA("DNP");
  if (!r.final) return NA("not played");
  return NA("stats pending");
}
// Result used by the signal records: a game with no stat result (void / pending) can have an admin ruling in m.rr (pipeline/build.py).
function recRes(m) {
  if ((m.res === "void" || m.res === "pending") && (m.rr === "over" || m.rr === "under")) return m.rr; // admin ruling
  if (m.res === "void" && m.line != null) return m.line > 0 ? "under" : m.line === 0 ? "push" : "over"; // did not play counts as 0 (Michael 2026-12-06)
  return m.res;
}
function resultCell(m) {
  if (!m || !m.res) return "";
  return `<span class="res ${m.res}">${m.res === "pending" ? "pending" : m.res}</span>`;
}
function capCell(m) {
  const sn = m && m.lstat === "pending" ? latestSnap(m) : null;
  if (sn) return `${esc(sn.book)} · <span title="${esc(sn.cap)}">${fmtTime(sn.cap)}</span> <span class="muted">(${esc(sn.label)} snapshot)</span>` +
    (m.snaps.length > 1 ? `<div class="muted">${m.snaps.map((x) => `${esc(x.label)} ${num(x.line)}`).join(" → ")}</div>` : "");
  if (!m || m.lstat !== "ok") return "";
  const late = m.inwin === "no" ? ` <span class="chip" title="Captured outside the 2.5–3.5 h window">${esc(m.mins)} min pre</span>` : "";
  return `${esc(m.book)} · <span title="${esc(m.cap)}">${fmtTime(m.cap)}</span>${late}${moveNote(m)}`;
}
function ordinal(n) { const v = n % 100; return n + (["th", "st", "nd", "rd"][(v - 20) % 10] || ["th", "st", "nd", "rd"][v] || "th"); }
function drankCell(m, pos, mk, opp) {
  if (!m || m.drk == null) return `<span class="na" title="No games by ${esc(opp)} before this game yet">no data</span>`;
  const cur = ((D.defrank || {})[pos] || {})[mk.id] || {};
  const c = cur[opp];
  const tip = `${opp} allowed ${num(m.dav)} ${pos} ${mk.label.toLowerCase()} per game in its ${m.dn} game${m.dn === 1 ? "" : "s"} before this one. ` +
    `Rank ${m.drk} of ${m.dof} (1 = fewest allowed, toughest).` + (c ? ` Current season: ${ordinal(c[0])} (${num(c[1])}/g, ${c[2]} gm).` : "");
  const cls = m.dn < 3 ? "" : m.drk <= Math.round(m.dof / 4) ? "tough" : m.drk > m.dof - Math.round(m.dof / 4) ? "easy" : "";
  return `<span class="drk ${cls}" title="${esc(tip)}">${ordinal(m.drk)}</span> <span class="muted small">${num(m.dav)}/g${m.dn < 3 ? ` · ${m.dn} gm` : ""}</span>`;
}
// Weather summary labels. These thresholds are the single source for both the labels and the Guide tab.
const WX_RULES = {
  rainIn: 0.05,      // precipitation (in) over kickoff hour + next 3 h
  rainProb: 50,      // forecast chance of precipitation (%)
  snowIn: 0.02,      // precipitation (in) that counts as snow when cold
  snowTempF: 34,     // at or below this temperature, precipitation is labeled Snowy
  windMph: 15,       // sustained wind at kickoff (mph)
  gustMph: 25,       // wind gusts at kickoff (mph)
  freezingF: 32,     // at or below: Freezing
  coldF: 40,         // at or below: Cold
  hotF: 85,          // at or above: Hot
};
// Trend + season average rules (used by the phone cards and listed on the Guide tab).
const STARTER_SLOTS = ["QB1", "RB1", "WR1", "WR2", "WR3", "TE1"];
const TREND_RULES = {
  lastN: 3,          // compare the last N started games ...
  pct: 10,           // ... to the season average: >= +10% Rising, <= -10% Falling, otherwise Steady
  minGames: 4,       // fewer started games than this: no trend ("—"); needs more than lastN so the comparison means something
  usagePct: 10,      // usage (target share for WR/TE, snap share for RB) moving >= 10% the same way backs the trend
};
function wxValues(w) {
  const p = w.obs_temp_f != null ? "obs" : w.fc_temp_f != null ? "fc" : null;
  if (!p) return null;
  const n = (k) => (w[`${p}_${k}`] == null ? null : Number(w[`${p}_${k}`]));
  return { kind: p, t: n("temp_f"), wind: n("wind_mph"), gust: n("gust_mph"), pr: n("precip_in"), pp: p === "fc" ? n("precip_prob") : null };
}
function wxSummary(w) {
  const v = wxValues(w); if (!v) return null;
  const R = WX_RULES, out = [], why = [];
  const wetAmt = v.pr != null && v.pr >= R.rainIn, wetProb = v.pp != null && v.pp >= R.rainProb;
  if (v.t != null && v.t <= R.snowTempF && ((v.pr != null && v.pr >= R.snowIn) || wetProb)) { out.push("Snowy"); why.push(`${v.t}°F with ${v.pr ?? 0} in precip${v.pp != null ? ` / ${v.pp}% chance` : ""}`); }
  else if (wetAmt || wetProb) { out.push("Rainy"); why.push(wetAmt ? `${v.pr} in precip` : `${v.pp}% chance of precip`); }
  if ((v.wind != null && v.wind >= R.windMph) || (v.gust != null && v.gust >= R.gustMph)) { out.push("Windy"); why.push(`wind ${v.wind} mph, gusts ${v.gust ?? "?"} mph`); }
  if (v.t != null && v.t <= R.freezingF) { out.push("Freezing"); why.push(`${v.t}°F`); }
  else if (v.t != null && v.t <= R.coldF) { out.push("Cold"); why.push(`${v.t}°F`); }
  else if (v.t != null && v.t >= R.hotF) { out.push("Hot"); why.push(`${v.t}°F`); }
  const EMOJI = { Rainy: "🌧️", Snowy: "❄️", Windy: "💨", Nice: "☀️" };
  const parts = out.length ? out : ["Nice"];
  const label = parts.map((x) => (EMOJI[x] ? `${EMOJI[x]} ${x}` : x)).join(" & ");
  return { label, nice: !out.length, why: out.length ? why.join("; ") : "no trigger met", kind: v.kind };
}
function wxBadge(w, roof) {
  const s = wxSummary(w); if (!s) return "";
  const tip = `${s.label}: ${s.why} (${s.kind === "obs" ? "observed" : "forecast"}). Triggers are on the Guide tab.` + (roof ? " Retractable-roof stadium." : "");
  return `<a href="#/guide" class="wxb ${s.nice ? "nice" : "bad"}" title="${esc(tip)}">${esc(s.label)}</a> `;
}
function wxCell(gid) {
  const g = D.games[gid]; if (!g) return "";
  const w = g.wx || {};
  if (w.roof === "dome") return `<a href="#/guide" class="wxb dome" title="Fixed-roof stadium (${esc(g.stadium)}). Weather does not apply.">Dome</a>`;
  if (!g.wx) return NA("no data");
  if (w.note) return `<span class="na" title="${esc(g.stadium)}">no data (${esc(w.note)})</span>`;
  const roof = w.roof === "retractable" ? "Retractable-roof stadium · " : "";
  const fmt = (p) => {
    const t = w[p + "_temp_f"], wd = w[p + "_wind_mph"], pr = w[p + "_precip_in"], pp = w[p + "_precip_prob"];
    if (t == null) return null;
    let x = `${t}°F · wind ${wd} mph`;
    if (pr != null) x += ` · ${pr} in precip`;
    if (pp != null) x += ` (${pp}% chance)`;
    return x;
  };
  const obs = fmt("obs"), fc = fmt("fc");
  const ko = new Date(g.ko).getTime(), now = Date.now();
  const src = "Open-Meteo, at the stadium: temperature and wind at the kickoff hour, precipitation summed over the kickoff hour + next 3 hours.";
  const badge = wxBadge(w, !!roof);
  if (obs) return badge + `<span class="wx" title="${esc(roof + "Observed. Gusts " + (w.obs_gust_mph ?? "?") + " mph. " + (fc ? "Last pre-game forecast: " + fc + ". " : "") + src)}"><span class="muted">Obs</span> ${esc(obs)}</span>`;
  if (fc) {
    const pre = ko > now ? "Fcst" : "Last fcst";
    const tip = roof + `Forecast fetched ${fmtTime(w.fc_fetched_utc)}. Gusts ${w.fc_gust_mph ?? "?"} mph. ` + (ko > now ? "Refreshed every ~3 h until kickoff. " : "Observed values appear about 6 days after the game. ") + src;
    return badge + `<span class="wx" title="${esc(tip)}"><span class="muted">${pre}</span> ${esc(fc)}</span>`;
  }
  if (ko > now) return `<span class="na" title="Open-Meteo forecasts reach 16 days ahead">forecast not out yet</span>`;
  return `<span class="na" title="Open-Meteo's observed archive has about a 5-day delay">observed weather pending</span>`;
}
function headshot(pid, size) {
  const p = playerById[pid];
  if (!p || !p.img) return `<span class="hs none" style="width:${size}px;height:${size}px"></span>`;
  return `<img class="hs" src="${esc(p.img)}" alt="" width="${size}" height="${size}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'hs none',style:'width:${size}px;height:${size}px'}))">`;
}
// Target share shown in parentheses after any target count, e.g. "7 tgt (24%)". Blank when nflverse has no share.
function tshareTxt(v) { return v == null ? "" : ` (${Math.round(v * 100)}%)`; }
// Average depth of target (air yards ÷ targets) and yards after catch for one game. Blank with no targets or no nflverse figure.
function depthTxt(r) {
  if (!r.tgt) return "";
  return [r.ay == null ? null : `aDOT ${num(r.ay / r.tgt)}`, r.yac == null ? null : `YAC ${num(r.yac, 0)}`].filter(Boolean).join(" · ");
}
function usageCell(r, pos) {
  if (pos === "QB") return "";
  const parts = [];
  if (pos === "RB") {
    parts.push(r.car != null ? `${num(r.car, 0)} car` : null);
    parts.push(r.tgt != null ? `${num(r.tgt, 0)} tgt${tshareTxt(r.tshare)}` : null);
  } else {
    if (r.tgt != null) parts.push(`${num(r.tgt, 0)} tgt${tshareTxt(r.tshare)}`);
  }
  const s = parts.filter(Boolean).join(", ");
  if (s) return s;
  return r.final ? (r.played === false ? "" : NA()) : "";
}
function snapCell(r) {
  if (r.snap != null) return pct(r.snap);
  if (!r.final) return "";
  if (r.played === false) return "";
  return r.snaps_avail ? "0%" : NA();
}
function notes(r, m, slotRow) {
  const out = [];
  if (r.dnp) out.push(r.dnp);
  else if (m && m.lnote && m.lstat !== "pending") out.push(m.lnote);
  if (m && m.lstat === "pending") out.push(`Pre-game pull scheduled ${fmtTime(m.pull_open)} – ${fmtTime(m.pull_close, false)}`);
  if (r.inj && !r.dnp) out.push(r.inj);
  if (r.note) out.push(r.note);
  if (slotRow && slotRow.change) out.push("Slot change: " + slotRow.change);
  return out.map((t) => (t.startsWith("Pre-game pull scheduled") ? t : esc(t))).join(" · ");
}

// ---------- views ----------
// Default week on the Board, player pages and the Research builder: from Monday 8 AM Central through Sunday, the
// coming Sunday's week (upcomingLinesWeek, Guide tab). The Defense tab keeps D.current_week, which turns over only
// once every game of the week (incl. Monday night) is final. S.wkUser = the viewer picked a week themselves.
let _dw = null; // cached for a minute: callers may ask many times per render (it checks every game's date)
function defaultWeek() {
  if (_dw && _dw.d === D && Date.now() - _dw.t < 60000) return _dw.w;
  let w = null;
  try { const u = upcomingLinesWeek(); if (D.weeks.includes(u)) w = u; } catch (e) { console.error(e); }
  if (w == null) w = D.current_week || D.weeks[D.weeks.length - 1];
  _dw = { d: D, t: Date.now(), w };
  return w;
}
// Week slider (Board): a horizontal strip showing 2 weeks at a time, starting on this week and next week;
// swipe (or scroll) on it to reveal earlier / later weeks. Tap a week to pick it.
function weekSlider(val) {
  return `<div class="wkslider" role="tablist" aria-label="Week">${D.weeks.map((w) =>
    `<button type="button" class="wkchip ${w === val ? "on" : ""}" data-wkpick="${w}" ${w === D.current_week ? 'data-wkcur="1"' : ""}>W${w}</button>`).join("")}</div>`;
}
function initWeekSliders() {
  document.querySelectorAll(".wkslider").forEach((el) => {
    const on = el.querySelector(".wkchip.on"), cur = el.querySelector("[data-wkcur]");
    const curW = cur ? +cur.dataset.wkpick : null, onW = on ? +on.dataset.wkpick : null;
    // start on this week + next week; if the picked week is outside that pair, start on the picked week
    const start = on && curW != null && (onW === curW || onW === curW + 1) ? cur : on || cur;
    if (start) el.scrollLeft = start.offsetLeft - el.firstElementChild.offsetLeft;
    if (!el.dataset.wheel) {
      el.dataset.wheel = "1";
      el.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { el.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    }
  });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-wkpick]"); if (!b) return;
  S.wk = +b.dataset.wkpick; S.wkUser = true; S.game = ""; render();
});
// Guide "Week N lines" panel: tapping a game opens the Board filtered to just that game (other Board filters cleared).
function openGameOnBoard(el) {
  S.wk = +el.dataset.wlwk; S.game = el.dataset.wlgame; S.team = ""; S.pos = ""; S.q = "";
  if ((location.hash || "#/board").startsWith("#/board")) render(); else location.hash = "#/board";
}
document.addEventListener("click", (e) => { const el = e.target.closest && e.target.closest("[data-wlgame]"); if (el) openGameOnBoard(el); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target.closest && e.target.closest("[data-wlgame]"); if (el) { e.preventDefault(); openGameOnBoard(el); }
});
function weekSelect(id, val) {
  return `<select id="${id}">${D.weeks.map((w) => `<option value="${w}" ${w === val ? "selected" : ""}>Week ${w}${w === D.current_week ? " (current)" : ""}</option>`).join("")}</select>`;
}
function teamOptions(val) {
  const teams = [...new Set(D.players.map((p) => p.team))].sort();
  return `<option value="">All teams</option>` + teams.map((t) => `<option ${t === val ? "selected" : ""}>${t}</option>`).join("");
}

function gamesFor(wk) {
  return Object.entries(D.games).filter(([, g]) => g.wk === wk)
    .sort((a, b) => a[1].ko.localeCompare(b[1].ko) || a[0].localeCompare(b[0]));
}
function gameBar(wk, opts = {}) { // opts.spread: show each game's spread (the game-by-game Board)
  // Finished games move to the far right of the chip row (still in kickoff order among themselves).
  const gs = gamesFor(wk).sort((a, b) => (a[1].final ? 1 : 0) - (b[1].final ? 1 : 0));
  if (!gs.length) return "";
  const chip = (gid, label, sub, extra = "") =>
    `<button class="gchip ${S.game === gid ? "on" : ""}" data-gid="${esc(gid)}" ${extra}>${label}${sub ? `<span class="muted small">${sub}</span>` : ""}</button>`;
  let h = `<div class="gamebar" role="group" aria-label="Filter by game">` + chip("", "All games", `${gs.length} games`);
  for (const [gid, g] of gs) {
    const when = new Date(g.ko).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    const sp = opts.spread ? g.spread : null; // same wording as the Board's game header
    const line = sp == null ? "" : `<i class="gsp">${esc(sp === 0 ? "Pick'em" : `${sp > 0 ? g.home : g.away} \u2212${Math.abs(sp)}`)}</i> `;
    h += chip(gid, `<b>${esc(g.away)} @ ${esc(g.home)}</b>`, line + (g.final ? "Final" : esc(when)), `title="${esc(fmtTime(g.ko))}"`);
  }
  return h + `</div>`;
}

// One-line "what is Stix" strip for visitors who are not signed in (Michael, 2026-11-16: the home page never says what Stix is).
function introStrip() {
  try { const A = window.STIX_ACCOUNT; if (A && A.signedIn()) return ""; } catch (e) { /* show it */ }
  return `<div class="intro"><b>Free NFL prop research.</b> Every starter's DraftKings and FanDuel line next to what happened.
    <span class="intro-links"><a href="#/welcome">Take the tour</a><a href="https://x.com/StixNFL" target="_blank" rel="noopener">Follow @StixNFL</a></span></div>`;
}

function viewBoard() {
  const wk = S.wk;
  const q = S.q.trim().toLowerCase();
  if (S.game && !(D.games[S.game] && D.games[S.game].wk === wk)) S.game = "";
  let slots = slotsShown(wk);
  if (S.team) slots = slots.filter((s) => s.team === S.team);
  if (S.pos) slots = slots.filter((s) => s.slot.startsWith(S.pos));
  if (q) slots = slots.filter((s) => s.name.toLowerCase().includes(q));
  const items = [];
  for (const s of slots) {
    const r = rowFor(s.pid, wk);
    if (!r) continue;
    if (S.game && r.gid !== S.game) continue;
    items.push({ s, r, ko: r.ko });
  }
  // Players with a line showing come first; then, within each group, finished games' players go to the bottom
  // (same order as the game chip row), then kickoff, game, team, slot.
  items.sort((a, b) => (hasLineNow(a.r) ? 0 : 1) - (hasLineNow(b.r) ? 0 : 1) || (a.r.final ? 1 : 0) - (b.r.final ? 1 : 0) || a.ko.localeCompare(b.ko) || a.r.gid.localeCompare(b.r.gid) || a.s.team.localeCompare(b.s.team) || slotRank(a.s.slot) - slotRank(b.s.slot));
  let html = introStrip() + gameBar(wk) + `<div class="filters">
    <div class="flab">Week ${weekSlider(wk)}</div>
    <label>Player <span class="qw"><input type="search" id="f-q" placeholder="Search name" value="${esc(S.q)}"><button type="button" class="qx" id="f-qx" aria-label="Clear search"${S.q ? "" : " hidden"}>×</button></span></label>
  </div>`;
  if (!items.length) return html + `<p class="muted">No slotted players match these filters for week ${wk}.</p>`;
  html += `<div class="panel scroll board"><table><thead><tr>
    <th>Game</th><th>Team</th><th>Slot</th><th>Player</th><th>Market</th><th title="Opponent defense rank in this stat vs. this position, using only games before this one. 1 = fewest allowed (toughest).">Opp D rank</th><th class="num" title="The newest line, updated until kickoff; the last one before kickoff is graded (Weeks 1–15: the line ~3 h before). Earlier in the week, the latest snapshot is shown with a yellow Mon / Thu / Sun AM / Check chip (not graded).">Line</th>
    <th class="num">Over</th><th class="num">Under</th><th>Book · captured</th><th class="num">Actual</th><th>Result</th>
    <th class="num">Snap %</th><th>Usage</th><th>Notes</th></tr></thead><tbody>`;
  // Rows per run of the same game, so the Game cell can span every row of that run. (A game can appear twice
  // when some of its players have lines and some don't yet.)
  const span = [];
  { let g = null; for (const { s, r } of items) { if (r.gid !== g) { span.push(0); g = r.gid; } span[span.length - 1] += marketsFor(s.slot.slice(0, 2)).length; } }
  let lastGid = null, run = -1;
  for (const { s, r } of items) {
    const pos = s.slot.slice(0, 2);
    const ms = marketsFor(pos);
    ms.forEach((mk, i) => {
      const m = r.m[mk.id];
      const first = i === 0;
      const newGame = first && r.gid !== lastGid;
      const grp = newGame ? "grp" : first ? "plr" : "";
      html += `<tr class="${grp}">
        ${newGame ? `<td class="gamecell" rowspan="${span[++run]}"><div class="gwrap"><b>${esc(gameLabel(r.gid))}</b><div class="muted small">${fmtTime(r.ko)}</div><div class="small wxline">${wxCell(r.gid)}</div></div></td>` : ""}
        <td>${first ? esc(s.team) : ""}</td>
        <td>${first ? `<span class="chip ${s.change ? "chg" : ""} ${s.extra ? "xtra" : ""}" title="${esc(s.change ? "Changed: " + s.change : s.basis)}">${s.slot}${s.change ? " ↺" : ""}</span>` : ""}</td>
        <td>${first ? `<a class="pname" href="#/player/${s.pid}">${headshot(s.pid, 36)}${esc(s.name)}</a> ${window.STIX_NEWS ? window.STIX_NEWS.icon(s.pid) : ""}` : ""}</td>
        <td>${esc(mk.label)}</td>
        <td class="small">${drankCell(m, pos, mk, r.opp)}</td>
        <td class="num">${lineCell(m)}</td>
        <td class="num">${ouCell(m, "o")}</td>
        <td class="num">${ouCell(m, "u")}</td>
        <td class="small">${capCell(m)}</td>
        <td class="num">${actualCell(r, m)}</td>
        <td>${resultCell(m)}</td>
        <td class="num">${first ? snapCell(r) : ""}</td>
        <td class="small">${first ? usageCell(r, pos) : ""}</td>
        <td class="note">${notes(r, m, first ? s : null)}</td></tr>`;
      lastGid = r.gid;
    });
  }
  html += `</tbody></table></div>`;
  return html;
}

function niceStep(range, target = 5) {
  const raw = range / target, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const f of [1, 2, 2.5, 5, 10]) if (raw <= f * mag) return f * mag;
  return 10 * mag;
}
// Actual-stat number goes on the far side of the dot from the pre-game line: below the dot when the actual finished
// under the line, above it otherwise (over, push, or no line). Falls back to above when there's no room at the bottom.
function actBelow(p, ys, H, B, fs) {
  return p.act != null && p.line != null && p.act < p.line && ys(p.act) + 9 + fs <= H - B - 2;
}
// Chooses above / below for each line or snapshot label so it does not overlap the actual-stat number,
// the actual dot, a marker, or another label. Boxes are estimated from the font size.
function placeLabels(labels, pts, { xs, ys, W, H, B, fs }) {
  const cw = fs * 0.62, gap = 4; // approximate width of one character; space between marker and text
  const hit = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const obstacles = [];
  pts.forEach((p, i) => {
    const x = xs(i);
    if (p.act != null) {
      const ya = ys(p.act), w = String(num(p.act)).length * cw;
      obstacles.push(actBelow(p, ys, H, B, fs) ? { l: x - w / 2, r: x + w / 2, t: ya + 9, b: ya + 9 + fs + 3 }
        : { l: x - w / 2, r: x + w / 2, t: ya - 9 - fs, b: ya - 9 + 3 }); // actual number
      obstacles.push({ l: x - 5, r: x + 5, t: ya - 5, b: ya + 5 }); // actual dot
    }
    for (const v of [p.line, p.proj ? p.proj.line : null]) if (v != null) obstacles.push({ l: x - 14, r: x + 14, t: ys(v) - 2, b: ys(v) + 2 });
  });
  // the blue actual line, sampled into small boxes (weighted lower than text: crossing it is less bad)
  const path = [];
  const ap = pts.map((p, i) => (p.act == null ? null : [xs(i), ys(p.act)]));
  for (let i = 1; i < ap.length; i++) {
    if (!ap[i - 1] || !ap[i]) continue;
    const [x1, y1] = ap[i - 1], [x2, y2] = ap[i], n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 3);
    for (let k = 0; k <= n; k++) { const x = x1 + ((x2 - x1) * k) / n, y = y1 + ((y2 - y1) * k) / n; path.push({ l: x - 1.5, r: x + 1.5, t: y - 1.5, b: y + 1.5 }); }
  }
  const bottomLimit = H - B; // keep clear of the week labels
  let out = "";
  for (const lb of labels) {
    const w = lb.text.replace(/&[a-z]+;/g, "x").length * cw;
    const cx = Math.min(Math.max(lb.x, w / 2 + 2), W - w / 2 - 2); // keep the text inside the chart
    // Candidates: just above / just below the marker, then one or two rows further out if both are taken.
    let best = null;
    for (let k = 0; k < 3; k++) {
      for (const dir of lb.side ? [lb.side] : [-1, 1]) {
        const t = dir < 0 ? lb.y - gap - fs - k * (fs + 2) : lb.y + gap + k * (fs + 2);
        const box = { l: cx - w / 2, r: cx + w / 2, t, b: t + fs };
        const score = obstacles.reduce((s, o) => s + hit(box, o), 0) + 0.3 * path.reduce((s, o) => s + hit(box, o), 0) +
          k * 12 + (box.t < 0 || box.b > bottomLimit ? 1e6 : 0);
        if (!best || score < best.score) best = { score, box, base: t + fs - 2 };
      }
    }
    obstacles.push(best.box);
    out += `<text x="${cx}" y="${best.base}" text-anchor="middle" font-size="${fs}" font-weight="600" fill="${lb.fill}">${lb.text}</text>`;
  }
  return out;
}
function chartSVG(rows, mid, o = {}) {
  // act = actual stat; line = graded pre-game line; proj = latest snapshot shown until the pre-game line exists
  const pts = rows.map((r) => {
    const m = r.m[mid] || {};
    const sn = m.lstat === "pending" ? latestSnap(m) : null;
    return { wk: r.wk, r, m, act: m.act ?? null, line: m.lstat === "ok" ? m.line : null,
             proj: sn && sn.line != null ? sn : null };
  });
  const vals = pts.flatMap((p) => [p.act, p.line, p.proj ? p.proj.line : null]).filter((v) => v != null);
  if (!vals.length) return `<p class="muted pad">No data to chart yet.</p>`;
  const { W = 1200, H = 280, L = 48, R = 70, T = 22, B = 30, fs = 12, edgeAbove = false } = o; // phone view passes a smaller canvas
  // Line / snapshot labels sit centered just above or just below their marker. Each one takes the side
  // that does not cover the week's actual-stat number or dot, another week's label, or a marker; if both
  // sides collide it takes the one with the least overlap (placeLabels). edgeAbove is no longer used.
  const top = Math.max(...vals);
  const step = niceStep(top || 1);
  const max = Math.ceil((top * 1.08) / step) * step || step, min = 0;
  const xs = (i) => L + (pts.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (pts.length - 1));
  const ys = (v) => T + (H - T - B) * (1 - (v - min) / (max - min));
  const fmtTick = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(step < 1 ? 1 : 1));
  let g = "";
  for (let v = min; v <= max + 1e-9; v += step) {
    g += `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--line)"/>
      <text x="${L - 8}" y="${ys(v) + 4}" text-anchor="end" font-size="${fs}" fill="var(--muted)">${fmtTick(v)}</text>`;
  }
  // o.thinWeeks (phone player page): once the season reaches W13 the axis is full, so label every other week (all weeks, early ones too),
  // counting back from the upcoming week so it is always labeled
  const next = pts.findIndex((p) => !p.r.final), anchor = next < 0 ? pts.length - 1 : next;
  pts.forEach((p, i) => {
    if (o.thinWeeks && pts[anchor].wk >= 13 && (anchor - i) % 2) return;
    g += `<text x="${xs(i)}" y="${H - 8}" text-anchor="middle" font-size="${fs}" fill="var(--muted)">W${p.wk}</text>`;
  });
  // actual line (breaks at DNP / not played)
  let path = "", pen = false;
  pts.forEach((p, i) => {
    if (p.act == null) { pen = false; return; }
    path += `${pen ? "L" : "M"}${xs(i)},${ys(p.act)} `; pen = true;
  });
  g += `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;
  const labels = []; // line / snapshot labels, placed after the markers (see placeLabels)
  pts.forEach((p, i) => {
    const x = xs(i);
    if (p.line != null) {
      const res = p.m.res;
      const col = res === "over" ? "var(--over)" : res === "under" ? "var(--under)" : "var(--ink)";
      g += `<line x1="${x - 14}" x2="${x + 14}" y1="${ys(p.line)}" y2="${ys(p.line)}" stroke="${col}" stroke-width="3"><title>W${p.wk} pre-game line ${num(p.line)} (${esc(p.m.book || "")})</title></line>
`;
      // pre-game line label on the side away from the actual dot: above the bar when the actual finished under, below when over
      const side = p.act == null || p.act === p.line ? 0 : p.act < p.line ? -1 : 1;
      labels.push({ i, x, y: ys(p.line), text: num(p.line), fill: col, side });
    }
    if (p.proj) {
      const y = ys(p.proj.line);
      g += `<line x1="${x - 14}" x2="${x + 14}" y1="${y}" y2="${y}" stroke="var(--warn-ink)" stroke-width="3" stroke-dasharray="4 3"><title>W${p.wk} ${esc(p.proj.label)} snapshot ${num(p.proj.line)} (${esc(p.proj.book)}, ${esc(fmtTime(p.proj.cap))}). Not graded; replaced by the pre-game line.</title></line>
`;
      // snapshot label: below the dashed bar when it is lower than his most recent earlier pre-game line, above when higher;
      // no earlier line or no change -> whichever side is clear (placeLabels)
      const prev = pts.slice(0, i).reverse().find((q) => q.line != null);
      const side = !prev || p.proj.line === prev.line ? 0 : p.proj.line < prev.line ? 1 : -1;
      labels.push({ i, x, y, text: num(p.proj.line), fill: "var(--warn-ink)", side }); // number only; which pull it came from is in the hover text and the Line movement panel
    }
    if (p.act != null) {
      g += `<circle cx="${x}" cy="${ys(p.act)}" r="4.5" fill="var(--accent)"><title>W${p.wk} actual ${num(p.act)}</title></circle>
        <text x="${x}" y="${actBelow(p, ys, H, B, fs) ? ys(p.act) + 9 + fs - 2 : ys(p.act) - 9}" text-anchor="middle" font-size="${fs}" fill="var(--accent)">${num(p.act)}</text>`;
    }
    if (p.r.played === false) g += `<text x="${x}" y="${ys(min) - 6}" text-anchor="middle" font-size="${fs - 1}" fill="var(--muted)">DNP</text>`;
  });
  g += placeLabels(labels, pts, { xs, ys, W, H, B, fs });
  // Player pages pass o.pace = { pid, gid }: the latest finished game's point gets the "replay this game" marker (site/pace.js)
  if (o.pace && window.STIX_PACE) pts.forEach((p, i) => { if (p.act != null && p.r.gid === o.pace.gid) g += window.STIX_PACE.chartMark(xs(i), ys(p.act), o.pace.pid, mid, o.pace.gid); });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}

function analysisPanel(pid, mid, rows) {
  if (!hasExtra()) return `<div class="panel"><div class="body">${extraWait("the analysis")}</div></div>`;
  const an = (D.analysis[pid] || {})[mid] || {};
  const f = (v, n) => (v == null ? NA() : `${num(v, 1)}${n != null ? ` <span class="muted small">(n=${n})</span>` : ""}`);
  let h = `<div class="grid2">
    <div class="panel"><h3>Hit rate vs stored pre-game lines</h3><div class="body kv">
      <div>Graded games</div><div>${an.n_graded ?? 0}</div>
      <div>Over / Under / Push</div><div>${an.over ?? 0} / ${an.under ?? 0} / ${an.push ?? 0}</div>
      <div>Empirical over rate</div><div>${an.over_rate == null ? NA("no graded lines yet") : `${(an.over_rate * 100).toFixed(0)}% <span class="muted small">(n=${(an.over ?? 0) + (an.under ?? 0)}, pushes excluded)</span>`}</div>
      <div>Avg implied over prob (vig removed)</div><div>${an.implied_over == null ? NA("no graded lines yet") : `${(an.implied_over * 100).toFixed(0)}% <span class="muted small">(n=${an.n_implied})</span>`}</div>
      <div>Games with stats</div><div>${an.n_games ?? 0}</div>
    </div></div>
    <div class="panel"><h3>Week-to-week line change vs production</h3><div class="body">`;
  if (!an.moves || !an.moves.length) h += `<p class="muted">Needs two games with stored lines.</p>`;
  else {
    h += `<table><thead><tr><th>Weeks</th><th class="num">Prev line</th><th class="num">Prev actual</th><th class="num">Actual − line</th><th class="num">New line</th><th class="num">Line change</th></tr></thead><tbody>`;
    for (const mv of an.moves) h += `<tr><td>W${mv.from_wk} → W${mv.to_wk}</td><td class="num">${num(mv.line_prev)}</td><td class="num">${mv.act_prev == null ? NA("DNP") : num(mv.act_prev)}</td><td class="num">${mv.resid_prev == null ? "" : num(mv.resid_prev)}</td><td class="num">${num(mv.line)}</td><td class="num">${mv.dline > 0 ? "+" : ""}${num(mv.dline)}</td></tr>`;
    h += `</tbody></table>`;
  }
  h += `</div></div></div>
  <div class="panel scroll"><h3>Pre-game line vs rolling production (prior games only)</h3><table><thead><tr>
    <th>Wk</th><th class="num">Line</th><th class="num">Actual</th><th class="num">3-gm mean</th><th class="num">3-gm median</th>
    <th class="num">5-gm mean</th><th class="num">5-gm median</th><th class="num">Line − 5-gm mean</th><th class="num">Implied over (no vig)</th></tr></thead><tbody>`;
  for (const r of rows) {
    const m = r.m[mid]; if (!m) continue;
    const io = m.lstat === "ok" && m.op != null && m.up != null ? impl(m.op) / (impl(m.op) + impl(m.up)) : null;
    h += `<tr><td>W${r.wk} ${esc(r.ha === "home" ? "vs" : "@")} ${esc(r.opp)}</td>
      <td class="num">${lineCell(m)}</td><td class="num">${actualCell(r, m)}</td>
      <td class="num">${f(m.mean3, m.n3)}</td><td class="num">${f(m.med3, m.n3)}</td>
      <td class="num">${f(m.mean5, m.n5)}</td><td class="num">${f(m.med5, m.n5)}</td>
      <td class="num">${m.lstat === "ok" && m.mean5 != null ? num(m.line - m.mean5) : ""}</td>
      <td class="num">${io == null ? "" : `${(io * 100).toFixed(0)}%`}</td></tr>`;
  }
  h += `</tbody></table></div>`;
  return h;
}

// ---------- compact cells for the desktop player table ----------
const BOOK_ABBR = { DraftKings: "DK", FanDuel: "FD" };
function wxCompact(gid) {
  const g = D.games[gid]; if (!g) return "";
  const w = g.wx || {};
  if (w.roof === "dome") return `<span class="wxb dome" title="Fixed-roof stadium (${esc(g.stadium)}). Weather does not apply.">Dome</span>`;
  const v = g.wx ? wxValues(w) : null;
  if (!v) {
    const future = new Date(g.ko).getTime() > Date.now();
    return `<span class="na" title="${future ? "Open-Meteo forecasts reach about 16 days ahead" : "Observed weather arrives about 6 days after the game"}">${future ? "forecast not out yet" : "pending"}</span>`;
  }
  const s = wxSummary(w);
  const rain = v.pr == null ? "–" : v.pr === 0 ? "0" : String(v.pr).replace(/^0\./, ".");
  const tip = `${v.kind === "obs" ? "Observed" : `Forecast (fetched ${fmtTime(w.fc_fetched_utc)})`}: ${v.t}°F, wind ${v.wind} mph` +
    (v.gust != null ? ` (gusts ${v.gust} mph)` : "") + `, ${v.pr ?? "?"} in precipitation over the kickoff hour + next 3 h` +
    (v.pp != null ? ` (${v.pp}% chance)` : "") + (w.roof === "retractable" ? ". Retractable-roof stadium" : "") +
    `. ${s.label}: ${s.why}. Label rules are on the Guide tab.`;
  return `<span class="wxc" title="${esc(tip)}"><a href="#/guide" class="wxb ${s.nice ? "nice" : "bad"}">${esc(s.label)}</a> · ${v.t} · ${v.wind}mph · ${rain}in</span>`;
}
function lineCompact(m) {
  if (m && m.lstat === "not_collected") return `<span class="na" title="Game was played before line collection began (10/20/2026)">N/A</span>`;
  return lineCell(m);
}
function oddsCompact(m) {
  if (m && m.lstat === "ok") return `${odds(m.op)} / ${odds(m.up)}`;
  const sn = m && m.lstat === "pending" ? latestSnap(m) : null;
  return sn ? `<span class="snap">${odds(sn.op)} / ${odds(sn.up)}</span>` : "";
}
function bookCompact(m) {
  const strip = (x) => String(x).replace(/<[^>]+>/g, "");
  if (m && m.lstat === "ok") {
    const moves = (m.snaps || []).map((x) => `${x.label} ${num(x.line)} (${x.book}, ${fmtTime(x.cap)})`).join("; ");
    const alts = (m.alt || []).map((a) => `${a.book} ${num(a.line)} (${strip(odds(a.op))}/${strip(odds(a.up))})`).join("; ");
    const tip = `${m.book}, captured ${fmtTime(m.cap)}` + (m.mins ? ` (${m.mins} min before kickoff)` : "") +
      (alts ? `. Also: ${alts}` : "") + (moves ? `. Earlier: ${moves}` : "");
    return `<span title="${esc(tip)}">${esc(BOOK_ABBR[m.book] || m.book)} · ${lineWord(m)}</span>`;
  }
  const sn = m && m.lstat === "pending" ? latestSnap(m) : null;
  if (!sn) return "";
  const tip = (m.snaps || []).map((x) => `${x.label}: ${num(x.line)} (${x.book}, ${fmtTime(x.cap)})`).join("; ") + ". Snapshot, not graded.";
  return `<span title="${esc(tip)}">${esc(BOOK_ABBR[sn.book] || sn.book)} · ${esc(sn.label)}</span>`;
}
// Targets show only for the receiving markets (Receptions, Rec yds).
const TGT_MARKETS = ["rec", "rec_yds"];
function snapUse(r, pos, mid) {
  const parts = [];
  const sc = snapCell(r);
  const tg = TGT_MARKETS.includes(mid) && r.tgt != null;
  if (sc) parts.push(sc);
  if (pos === "RB") {
    if (r.car != null) parts.push(`${num(r.car, 0)} car`);
    if (tg) parts.push(`${num(r.tgt, 0)} tgt${tshareTxt(r.tshare)}`);
  } else if (pos !== "QB" && tg) parts.push(`${num(r.tgt, 0)} tgt${tshareTxt(r.tshare)}`);
  const depth = pos !== "QB" && TGT_MARKETS.includes(mid) ? depthTxt(r) : "";
  return parts.join(" · ") + (depth ? `<br><span class="muted" style="white-space:nowrap">${depth}</span>` : "");
}
function actualCompact(r, m) {
  if (r.played === false) return `<span class="na" title="${esc(r.dnp || "Did not play")}">DNP</span>`;
  return actualCell(r, m);
}

function viewPlayer(pid) {
  const p = playerById[pid];
  if (!p) return `<p>Player not found. <a href="#/board">Back to board</a></p>`;
  const rows = D.rows[pid] || [];
  const ms = marketsFor(p.pos);
  const mid = S.market[pid] && ms.some((m) => m.id === S.market[pid]) ? S.market[pid] : ms[0].id;
  const curSlot = [...D.slots].filter((s) => s.pid === pid).sort((a, b) => b.wk - a.wk)[0];
  const pg = window.STIX_PACE ? window.STIX_PACE.gid(pid, rows, mid) : ""; // game id of his latest finished game when a replay exists for this market
  let h = `<p class="small"><a href="#/board">← Board</a></p>
    <div class="ph">${headshot(pid, 92)}<h2>${esc(p.name)}</h2>${window.STIX_NEWS ? window.STIX_NEWS.icon(pid) : ""}<span class="chip">${esc(p.team)} · ${esc(p.pos)}</span><button class="sharebtn" data-share="${esc(pid)}" title="Share as image" aria-label="Share as image"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></button>
    ${curSlot ? `<span class="muted">Week ${curSlot.wk}: <b>${curSlot.slot}</b> — ${esc(curSlot.basis)}</span>` : ""}</div>
    ${curSlot && curSlot.change ? `<p class="callout">Slot change: ${esc(curSlot.change)}</p>` : ""}
    ${window.STIX_RESEARCH ? window.STIX_RESEARCH.playerSignals(pid) : ""}
    <div class="mtabs">${ms.map((m) => `<button data-mid="${m.id}" class="${m.id === mid ? "on" : ""}">${esc(m.label)}</button>`).join("")}
    <span style="flex:1"></span><button id="an-toggle" class="${S.showAn ? "on" : ""}">${S.showAn ? "Hide analysis" : "Show analysis"}</button></div>
    ${betBox(pid, mid)}
    ${pickBoxSafe(pid, mid)}
    <div class="panel">${pg ? `<div class="pace-bar">${window.STIX_PACE.btn(pid, mid, pg)}</div>` : ""}<div class="chart">${chartSVG(rows, mid, { edgeAbove: true, pace: pg ? { pid, gid: pg } : null })}</div>
    <div class="legend"><span><i style="border-color:var(--accent)"></i>Actual</span><span><i style="border-color:var(--ink);border-top-width:3px"></i>Pre-game line (green = over hit, red = under)</span><span><i style="border-color:var(--warn-ink);border-top-width:3px;border-top-style:dashed"></i>Latest snapshot (Mon / Thu / Sun AM, or a later line check), until the pre-game line arrives</span></div></div>
    <div class="panel scroll"><table class="ptable"><thead><tr><th>Wk</th><th>Opponent</th><th title="Opponent defense rank in this stat vs. this position, using only games before this one. 1 = fewest allowed (toughest).">Opp D rank</th><th title="Label · temperature (°F) · wind · precipitation. Hover for details.">Weather</th><th>Slot</th><th class="num" title="The newest line, updated until kickoff; the last one before kickoff is graded (Weeks 1–15: the line ~3 h before). Earlier in the week, the latest snapshot is shown with a yellow Mon / Thu / Sun AM / Check chip (not graded).">Line</th>
    <th class="num" title="Over / Under odds">Odds</th><th title="Book · which pull (hover for the exact time and line movement)">Book</th><th class="num">Actual</th><th>Result</th>
    <th class="num" title="Offensive snap share · usage (targets; carries for RBs)">Snap · use</th><th></th></tr></thead><tbody>`;
  for (const r of rows) {
    const m = r.m[mid];
    const nt = notes(r, m, null);
    h += `<tr${pg && r.gid === pg ? ` class="pace-row" ${window.STIX_PACE.rowTag(pid, mid, pg)}` : ""}><td>${r.wk}</td><td title="${esc(fmtTime(r.ko))}">${window.STIX_RESEARCH ? window.STIX_RESEARCH.oppLink(r.gid, r.team, p.pos, pid, `${r.ha === "home" ? "vs." : "@"} ${esc(r.opp)}`) : `${r.ha === "home" ? "vs." : "@"} ${esc(r.opp)}`} ${window.STIX_RESEARCH ? window.STIX_RESEARCH.badge(r.gid, r.team, p.pos, pid) : ""}</td>
      <td class="small">${drankCell(m, p.pos, mkt[mid], r.opp)}</td>
      <td class="small">${wxCompact(r.gid)}</td>
      <td>${r.slot ? esc(r.slot) : '<span class="na">N/A</span>'}</td>
      <td class="num">${lineCompact(m)}</td><td class="num">${oddsCompact(m)}</td>
      <td class="small">${bookCompact(m)}</td>
      <td class="num">${actualCompact(r, m)}</td><td>${resultCell(m)}</td>
      <td class="num small">${snapUse(r, p.pos, mid)}</td>
      <td>${pg && r.gid === pg ? window.STIX_PACE.rowBtn(pid, mid, pg) : ""}${nt ? `<button class="info" data-note title="Show notes" aria-label="Show notes">ⓘ</button>` : ""}</td></tr>`;
    if (nt) h += `<tr class="noterow" hidden><td></td><td colspan="11" class="note">${nt}</td></tr>`;
  }
  h += `</tbody></table></div>`;
  if (S.showAn) h += analysisPanel(pid, mid, rows);
  if (window.STIX_BOOKS) h += window.STIX_BOOKS.box(pid, mid); // other books: very bottom of the page (Michael)
  return h;
}

// "Bet on FanDuel": Over / Under buttons that open FanDuel with that bet on the slip (addToBetslip?marketId=…&selectionId=…,
// from the latest pull; built in pipeline/build.py from data/prop_links.csv). Shown before kickoff when FanDuel had a line
// for the player in that pull; no age cutoff. FanDuel's link names the market and the player's Over/Under, not a number:
// in Michael's 2026-10-27 test a link captured at 218.5 still worked after FanDuel moved to 221.5 and showed the current
// line (one test, not a guarantee). DraftKings slip links fail once DK changes the market, and DK's app ignores tab links,
// so Michael chose FanDuel only.
const FD_SLIP = /^https:\/\/sportsbook\.fanduel\.com\/addToBetslip\?/;
// Better book (Michael 2026-11-19; 4-hour limit removed 2026-11-26): each of the Over / Under buttons goes to whichever book
// has the better number for that side (Over: lower line; Under: higher line; same line: better odds; same rule as the
// Signals popup) and says FD or DK. Same row, so the page is no taller. Michael accepted that a DK slip link names one exact
// line and may not work once DK moves it; FanDuel's links follow moves.
const DK_SLIP = /^https:\/\/sportsbook\.draftkings\.com\/\?outcomes=[^&#]+$/;
function betBox(pid, mid) {
  const L = (((D.links || {})[pid] || {})[mid]) || {}, e = L.fanduel, k = L.draftkings;
  const gid = (e && e.gid) || (k && k.gid), g = gid && D.games[gid];
  if (!g || new Date(g.ko) <= new Date()) return "";
  const dkOk = k && k.gid === gid;
  const pickSide = (side) => {
    const f = e && e[side] && FD_SLIP.test(e[side].url || "") ? { book: "fanduel", ent: e, x: e[side] } : null;
    const d = dkOk && k[side] && DK_SLIP.test(k[side].url || "") && k.point != null ? { book: "draftkings", ent: k, x: k[side] } : null;
    if (!d) return f;
    if (!f || f.ent.point == null) return d;
    const lineWin = side === "o" ? k.point < e.point : k.point > e.point;
    const priceWin = k.point === e.point && d.x.price != null && f.x.price != null && d.x.price > f.x.price;
    return lineWin || priceWin ? d : f;
  };
  const o = pickSide("o"), u = pickSide("u");
  if (!o && !u) return "";
  const anyDk = (o && o.book === "draftkings") || (u && u.book === "draftkings");
  const a = (side, c) => c ? `<a class="betbtn" href="${esc(c.x.url)}" target="_blank" rel="noopener" title="Opens ${c.book === "draftkings" ? "DraftKings" : "FanDuel"} with this bet on the slip"
    data-bet="${side === "Over" ? "o" : "u"}" data-book="${c.book}" data-pid="${esc(pid)}" data-bmid="${esc(mid)}">${side} ${num(c.ent.point)} <span class="muted">${c.x.price == null ? "" : odds(c.x.price)}</span>${anyDk ? ` <span class="bk-tag">${c.book === "draftkings" ? "DK" : "FD"} ↗</span>` : " ↗"}</a>` : "";
  // Signed-in / set-up devices get a "Save to My picks" checkbox (on by default) that replaces the separate pick box.
  const opt = window.STIX_PICKS && window.STIX_PICKS.fdOptions ? window.STIX_PICKS.fdOptions(pid, mid) : { label: "", note: "" };
  return `<div class="betbox${anyDk ? " bk2" : ""}"><div class="bethead"><span class="betlbl">${anyDk ? "Bet at the better book" : "Bet on FanDuel"}</span>${opt.label}</div>${a("Over", o)}${a("Under", u)}${opt.note}</div>`;
}
// Tapping an Over/Under button also records the pick in My picks (picks.js) at the line and odds shown here
// (Michael's choice), then the link opens FanDuel or DraftKings as usual. DraftKings taps save as DraftKings / "Bet on DK".
document.addEventListener("click", (ev) => {
  const b = ev.target.closest && ev.target.closest("[data-bet]");
  if (!b || !window.STIX_PICKS) return;
  const cb = b.closest(".betbox") && b.closest(".betbox").querySelector("#fd-save");
  if (cb && !cb.checked) return; // box unticked: just open the book, save nothing
  try {
    const dk = b.dataset.book === "draftkings", e = D.links[b.dataset.pid][b.dataset.bmid][dk ? "draftkings" : "fanduel"];
    const x = b.dataset.bet === "o" ? e.o : e.u;
    window.STIX_PICKS.recordBet(b.dataset.pid, b.dataset.bmid, b.dataset.bet,
      { line: e.point, odds: x.price, cap: e.cap, gid: e.gid, book: dk ? "DraftKings" : "FanDuel", src: dk ? "Bet on DK" : "Bet on FD" });
  } catch (err) { console.error("pick from bet link failed", err); }
});

// My picks box (picks.js). Empty unless this browser has the owner's picks key; never breaks the page.
function pickBoxSafe(pid, mid) {
  try {
    // The Bet box (with its Save to My picks checkbox) takes over when it is showing, for signed-in and free visitors alike.
    if (window.STIX_PICKS && (window.STIX_PICKS.enabled() || (window.STIX_PICKS.offer && window.STIX_PICKS.offer())) && betBox(pid, mid)) return ""; return window.STIX_PICKS ? window.STIX_PICKS.box(pid, mid) : ""; } catch (e) { console.error("picks box failed", e); return ""; }
}

// ---------- Results tab: how graded pre-game lines finished, over vs under (pushes and voids left out) ----------
// Uses the app's own grading: the last line before kickoff (Weeks 1-15: ~3 h before) vs the actual stat. Snapshots are never graded.
// Extra players (not in our slots) are counted only when the "All players" switch is on.
const RES_POS = ["QB", "RB", "WR", "TE"];
function gradedProps() {
  const out = [];
  for (const p of D.players) {
    if (p.extra && !S.all) continue;
    for (const r of D.rows[p.id] || []) {
      for (const [mid, m] of Object.entries(r.m)) {
        if (!m || !["over", "under"].includes(m.res)) continue;
        out.push({ p, r, mid, m, pos: p.pos, wk: r.wk });
      }
    }
  }
  return out;
}
function resCount(list) {
  const c = { over: 0, under: 0 };
  for (const x of list) c[x.m.res]++;
  const n = c.over + c.under;
  return Object.assign(c, { n: list.length, pct: n ? Math.round((100 * c.over) / n) : null });
}
function resTable(title, keyLabel, groups) {
  let h = `<div class="panel scroll"><h3>${title}</h3><table class="rtable"><thead><tr><th>${keyLabel}</th><th class="num">Over</th><th class="num">Under</th>
    <th class="num" title="Overs ÷ (overs + unders)">Over %</th></tr></thead><tbody>`;
  for (const [label, list] of groups) {
    const c = resCount(list);
    h += `<tr><td>${label}</td><td class="num">${c.over}</td><td class="num">${c.under}</td>
      <td class="num">${c.pct == null ? `<span class="muted">—</span>` : `<b>${c.pct}%</b>`}</td></tr>`;
  }
  return h + `</tbody></table></div>`;
}
function viewResults() {
  const all = gradedProps();
  const weeks = [...new Set(all.map((x) => x.wk))].sort((a, b) => a - b);
  if (S.resWk && !weeks.includes(+S.resWk)) S.resWk = "";
  const f = all.filter((x) => (!S.resWk || x.wk === +S.resWk) && (!S.resMk || x.mid === S.resMk) && (!S.resPos || x.pos === S.resPos));
  const mkList = D.markets.filter((m) => !S.resPos || m.pos.includes(S.resPos));
  if (S.resMk && !mkList.some((m) => m.id === S.resMk)) S.resMk = "";
  // Button rows (no drop-downs): the first button is "All" and is the default; clicking the active button keeps it selected.
  const btns = (key, val, opts) => `<div class="rbtns">${opts.map(([v, l]) => `<button type="button" class="${String(v) === String(val) ? "on" : ""}" data-rf="${key}" data-v="${esc(v)}">${esc(l)}</button>`).join("")}</div>`;
  let h = `<h2 class="gsec">Results</h2>
    <div class="filters rfilters">
      <div class="flab">Week ${btns("resWk", S.resWk || "", [["", "All"], ...weeks.map((w) => [w, `Wk ${w}`])])}</div>
      <div class="flab">Position ${btns("resPos", S.resPos || "", [["", "All"], ...RES_POS.map((p) => [p, p])])}</div>
      <div class="flab">Market ${btns("resMk", S.resMk || "", [["", "All"], ...mkList.map((m) => [m.id, m.label])])}</div>
    </div>`;
  if (!all.length) return h + `<p class="muted">No graded lines yet. Results appear once a game with a captured pre-game line has final stats.</p>`;
  const tot = resCount(f);
  h += `<div class="rtot"><span><b>${tot.n}</b> props</span><span class="res over">${tot.over} over</span><span class="res under">${tot.under} under</span>
 <span>Over % <b>${tot.pct == null ? "—" : tot.pct + "%"}</b></span></div>`;
  if (!f.length) return h + `<p class="muted">No graded lines match these filters.</p>`;
  h += `<div class="grid2">`;
  h += resTable("By market", "Market", mkList.filter((m) => !S.resMk || m.id === S.resMk).map((m) => [esc(m.label), f.filter((x) => x.mid === m.id)]));
  h += resTable("By position", "Position", RES_POS.filter((p) => !S.resPos || p === S.resPos).map((p) => [p, f.filter((x) => x.pos === p)]));
  return h + `</div>`;
}

function viewLeads() { return viewResults(); }

function viewSlots() {
  const wk = S.slotWk;
  let rows = D.slots.filter((s) => s.wk === wk);
  if (S.slotTeam) rows = rows.filter((s) => s.team === S.slotTeam);
  rows.sort((a, b) => a.team.localeCompare(b.team) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot));
  let h = `<p class="callout">Slots use only pre-game information: the latest ESPN depth chart snapshot before kickoff (via nflverse), average offensive snap share over the player's last 3 games played for the team (players with no snaps yet: 0.6 × depth score), and that week's injury report (Out players excluded, Doubtful ranked last). Slots freeze at kickoff.</p>
  <div class="filters"><label>Week ${weekSelect("s-wk", wk)}</label><label>Team <select id="s-team">${teamOptions(S.slotTeam)}</select></label>
  <span class="muted small">${rows.filter((r) => r.change).length} changes from prior week</span></div>`;
  if (!rows.length) return h + `<p class="muted">No slots computed for week ${wk} yet (computed through each team's next game).</p>`;
  h += `<div class="panel scroll"><table><thead><tr><th>Team</th><th>Slot</th><th>Player</th><th>Basis</th><th>Change from prior week</th><th>Depth chart as of</th><th>Status</th></tr></thead><tbody>`;
  let last = null;
  for (const s of rows) {
    h += `<tr class="${s.team !== last ? "grp" : ""}"><td>${s.team !== last ? esc(s.team) : ""}</td><td>${s.slot}</td><td><a href="#/player/${s.pid}">${esc(s.name)}</a></td>
      <td class="note">${esc(s.basis)}</td><td class="note">${esc(s.change)}</td><td class="small muted">${fmtTime(s.snapshot)}</td><td class="small">${s.frozen ? "final" : "provisional"}</td></tr>`;
    last = s.team;
  }
  return h + `</tbody></table></div>`;
}

function weekPullsPanel() {
  if (!hasExtra()) return ""; // viewLog shows one "Loading…" note for the extra parts
  const W = D.week_pulls;
  if (!W || !W.pulls) return "";
  const PT = { pregame: "Pre-game", mon: "Mon", thu: "Thu", sun: "Sun AM" };
  const MK = Object.fromEntries(D.markets.map((m) => [m.key, m.label]));
  const pulls = [...W.pulls].sort((a, b) => b.attempted_utc.localeCompare(a.attempted_utc));
  let h = `<div class="panel"><h3>Week ${W.week} pulls (${pulls.length}) · tap a pull to see the lines it returned</h3><div class="body wkp">`;
  if (!pulls.length) return h + `<p class="muted">No pulls yet this week.</p></div></div>`;
  for (const p of pulls) {
    const key = `${p.game_id}|${p.pull_type || "pregame"}|${p.attempted_utc}`;
    const lines = (W.lines || {})[key] || [];
    const tracked = (W.tracked || {})[p.game_id] || [];
    const byPlayer = {};
    for (const [name, gs, mk, book, line, op, up] of lines) (byPlayer[gs || "?" + name] ||= { name, gs, items: [] }).items.push({ mk, book, line, op, up });
    const got = new Set(lines.map((l) => l[1]).filter(Boolean));
    const missing = tracked.filter(([pid]) => !got.has(pid));
    const trackedIds = new Set(tracked.map(([pid]) => pid));
    const slotOf = Object.fromEntries(tracked.map(([pid, , slot]) => [pid, slot]));
    const ok = p.status === "ok";
    h += `<details class="wkpull"><summary><span class="wkg">${esc(gameLabel(p.game_id))}</span>
      <span class="chip ${p.pull_type && p.pull_type !== "pregame" ? "snapchip" : ""}">${esc(PT[p.pull_type || "pregame"] || p.pull_type)}</span>
      <span class="${ok ? "" : "na"}">${esc(p.status)}</span>
      <span class="muted small">${fmtTime(p.attempted_utc)}${p.minutes_before_kickoff ? ` · ${esc(p.minutes_before_kickoff)} min before KO` : ""}</span>
      <span class="small">${lines.length} lines · ${Object.keys(byPlayer).length} players${tracked.length ? ` · <b class="${missing.length ? "wkmiss" : "wkall"}">${tracked.length - missing.length}/${tracked.length} tracked</b>` : ""}</span>
      <span class="muted small">credits ${esc(p.credits_last || "0")}</span></summary>`;
    if (p.note) h += `<p class="muted small">${esc(p.note)}</p>`;
    if (missing.length) h += `<p class="small"><b>Tracked players with no line in this pull:</b> ${missing.map(([pid, name, slot]) => `<a href="#/player/${pid}">${esc(name)}</a> <span class="muted">${esc(slot)}</span>`).join(", ")}</p>`;
    if (lines.length) {
      const players = Object.values(byPlayer).sort((a, b) => (trackedIds.has(b.gs) - trackedIds.has(a.gs)) || a.name.localeCompare(b.name));
      h += `<table class="wrap wkt"><tbody>`;
      for (const pl of players) {
        const tr = trackedIds.has(pl.gs);
        h += `<tr class="${tr ? "" : "untracked"}"><td>${tr ? `<a href="#/player/${pl.gs}">${esc(pl.name)}</a> <span class="muted small">${esc(slotOf[pl.gs])}</span>` : `${esc(pl.name)} <span class="muted small">not tracked</span>`}</td>
          <td class="small">${pl.items.sort((a, b) => a.mk.localeCompare(b.mk) || a.book.localeCompare(b.book)).map((it) => `${esc(MK[it.mk] || it.mk)} <b>${num(it.line)}</b> <span class="muted">${odds(it.op)}/${odds(it.up)} ${esc(BOOK_ABBR[it.book] || it.book)}</span>`).join(" · ")}</td></tr>`;
      }
      h += `</tbody></table>`;
    }
    h += `</details>`;
  }
  return h + `</div></div>`;
}
function viewLog(live) {
  const src = D.sources || {};
  let h = `<div class="grid2"><div class="panel"><h3>Data sources</h3><div class="body"><table class="wrap"><thead><tr><th>Dataset</th><th>Source last updated</th><th>Fetched</th></tr></thead><tbody>`;
  for (const [k, v] of Object.entries(src)) h += `<tr><td><a href="${esc(v.url)}">${esc(v.label)}</a></td><td class="small">${esc(v.last_updated)}</td><td class="small">${fmtTime(v.fetched_utc)}</td></tr>`;
  h += `</tbody></table></div></div>
    <div class="panel"><h3>Prop collection</h3><div class="body kv">
      <div>Collection started</div><div>${fmtTime(D.collection_start_utc)}</div>
      <div>Games with a pre-game line</div><div>${D.odds.games_captured}</div>
      <div>Stored lines (pre-game / snapshots)</div><div>${D.odds.captures} / ${D.odds.snapshot_captures ?? 0}</div>
      <div>Last capture</div><div>${D.odds.last_capture_utc ? fmtTime(D.odds.last_capture_utc) : NA("none yet")}</div>
      <div>API credits remaining</div><div>${D.odds.credits_remaining || NA("unknown until first pull")}</div>
      <div>Site data built</div><div>${fmtTime(D.generated_utc)}</div>
    </div></div></div>`;
  h += weekPullsPanel();
  if (live && live.length) {
    h += `<div class="panel scroll"><h3>Recent scheduled runs (live from GitHub)</h3><table><thead><tr><th>Started</th><th>Trigger</th><th>Result</th><th>Link</th></tr></thead><tbody>`;
    for (const r of live.slice(0, 15)) h += `<tr><td>${fmtTime(r.run_started_at || r.created_at)}</td><td>${esc(r.event)}</td><td>${esc(r.conclusion || r.status)}</td><td><a href="${esc(r.html_url)}">log</a></td></tr>`;
    h += `</tbody></table></div>`;
  }
  if (!hasExtra()) return h + `<div class="panel"><div class="body">${extraWait("this week's pulls, the pull log and run history")}</div></div>`;
  h += `<div class="panel scroll"><h3>Pull log (snapshots: Mon / Thu / Sun AM; graded line: last before kickoff; Weeks 1–15, ~3 h before)</h3><table><thead><tr><th>Game</th><th>Type</th><th>Status</th><th>Attempted</th><th class="num">Min before KO</th><th>In window</th><th>Markets</th><th class="num">Lines</th><th class="num">Credits used / left</th><th>Note</th></tr></thead><tbody>`;
  const pl = [...D.pull_log].reverse();
  if (!pl.length) h += `<tr><td colspan="10" class="muted">No pulls yet. The first pull runs about 3 hours before the next kickoff.</td></tr>`;
  const PT = { pregame: "Pre-game", mon: "Mon", thu: "Thu", sun: "Sun AM" };
  for (const p of pl) h += `<tr><td>${esc(gameLabel(p.game_id))}</td><td>${esc(PT[p.pull_type || "pregame"] || p.pull_type)}</td><td>${esc(p.status)}</td><td class="small">${fmtTime(p.attempted_utc)}</td><td class="num">${esc(p.minutes_before_kickoff)}</td><td>${esc(p.in_window)}</td><td class="small mono">${esc((p.markets || "").replace(/player_/g, ""))}</td><td class="num">${esc(p.outcomes)}</td><td class="num">${esc(p.credits_last)} / ${esc(p.credits_remaining)}</td><td class="note">${esc(p.note)}</td></tr>`;
  h += `</tbody></table></div>`;
  if (D.unmatched.length) {
    h += `<div class="panel scroll"><h3>Lines not matched to a player</h3><table><thead><tr><th>Game</th><th>Book</th><th>Market</th><th>Name from book</th></tr></thead><tbody>`;
    for (const u of D.unmatched) h += `<tr><td>${esc(gameLabel(u.game_id))}</td><td>${esc(u.book)}</td><td>${esc(u.market)}</td><td>${esc(u.name)}</td></tr>`;
    h += `</tbody></table></div>`;
  }
  h += `<div class="panel scroll"><h3>Run log (as of last data build)</h3><table><thead><tr><th>Run</th><th>Trigger</th><th>Status</th><th>Built</th><th>Summary</th></tr></thead><tbody>`;
  for (const r of [...D.runs].reverse().slice(0, 60)) h += `<tr><td class="small">${fmtTime(r.run_utc)}</td><td>${esc(r.trigger)}</td><td>${esc(r.status)}</td><td>${esc(r.built)}</td><td class="note">${esc(r.summary)}${r.error ? " · " + esc(r.error) : ""}</td></tr>`;
  return h + `</tbody></table></div>`;
}

// ---------- Upcoming week line status (Guide page) ----------
// From Monday 8 AM Central through the end of Sunday, the "upcoming week" is the week of the coming Sunday's games
// (so on Monday it already looks ahead, even while last week's Monday night game is still to be played).
function ctDate(d) { return d.toLocaleDateString("en-CA", { timeZone: "America/Chicago" }); }
function upcomingLinesWeek(now = new Date()) {
  const ct = new Date(now.toLocaleString("en-US", { timeZone: "America/Chicago" }));
  const dow = ct.getDay();
  const add = dow === 1 && ct.getHours() < 8 ? -1 : (7 - dow) % 7;
  const t = new Date(ctDate(now) + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + add);
  const sunday = t.toISOString().slice(0, 10);
  const games = Object.values(D.games);
  const sun = games.find((g) => ctDate(new Date(g.ko)) === sunday);
  if (sun) return sun.wk;
  const next = games.filter((g) => new Date(g.ko) > now).map((g) => g.wk);
  return next.length ? Math.min(...next) : D.current_week;
}
function weekLinesPanel() {
  if (!hasExtra()) return `<div class="panel"><div class="body">${extraWait("this week's line status")}</div></div>`;
  const wk = upcomingLinesWeek();
  const games = Object.entries(D.games).filter(([, g]) => g.wk === wk).sort((a, b) => a[1].ko.localeCompare(b[1].ko) || a[0].localeCompare(b[0]));
  if (!games.length) return "";
  const PT = { pregame: "pre-game line", mon: "Mon snapshot", thu: "Thu snapshot", sun: "Sun AM snapshot" };
  const slots = slotsFor(wk);
  let showing = 0, body = "";
  for (const [gid, g] of games) {
    let tracked = 0, players = 0, lines = 0, lastCap = "", kind = "";
    for (const s of slots) {
      const r = rowFor(s.pid, wk);
      if (!r || r.gid !== gid) continue;
      tracked++;
      let any = false;
      for (const m of Object.values(r.m || {})) {
        if (m.lstat === "ok") { any = true; lines++; if ((m.cap || "") > lastCap) { lastCap = m.cap; kind = "pregame"; } }
        else if (m.lstat === "pending" && latestSnap(m)) { any = true; lines++; const sn = latestSnap(m); if (sn.cap > lastCap) { lastCap = sn.cap; kind = sn.t; } }
      }
      if (any) players++;
    }
    const pulls = D.pull_log.filter((p) => p.game_id === gid);
    const last = pulls[pulls.length - 1];
    const empty = pulls.filter((p) => p.status === "empty").length;
    if (players) showing++;
    const status = players
      ? `<span class="wlok">✓ ${players}/${tracked} players · ${lines} lines</span><div class="muted small">${esc(PT[kind] || "")}${lastCap ? ` · ${fmtTime(lastCap)}` : ""}</div>`
      : last
        ? `<span class="wlno">No lines yet</span><div class="muted small">${empty} check${empty === 1 ? "" : "s"} came back empty · last ${fmtTime(last.attempted_utc)}</div>`
        : `<span class="wlno">No lines yet</span><div class="muted small">not checked yet</div>`;
    body += `<tr class="wlgame" data-wlgame="${esc(gid)}" data-wlwk="${wk}" role="link" tabindex="0" title="Show this game on the Board"><td><b>${esc(gameLabel(gid))}</b><div class="muted small">${fmtTime(g.ko)}</div></td><td class="wrapcell">${status}</td><td class="wlgo" aria-hidden="true">›</td></tr>`;
  }
  return `<div class="panel"><h3>Week ${wk} lines · ${showing} of ${games.length} games showing lines</h3><div class="body">
    <table class="wrap wltable"><tbody>${body}</tbody></table>
    <p class="muted small">Players = our slotted players in that game (QB1, RB1–2, WR1–3, TE1–2) with at least one line showing; lines = player-and-stat lines the app shows for them now (the pre-game line once captured, otherwise the latest snapshot or line check). "Came back empty" means the odds service answered but DraftKings/FanDuel had no player props posted for that game yet; empty checks use no credits. From Monday 8 AM Central this shows the coming Sunday's week.</p>
  </div></div>`;
}

// The old single Guide page is split in three (reached from the header's More+ menu):
// Account & Alerts (#/account), Slots & Week lines (#/slots), Guide & Log (#/guide, also #/log).
function viewAccount() {
  // Account info (signed-in users only); it used to sit at the top of the Guide page.
  let acct = "";
  try { const A = window.STIX_ACCOUNT; if (A && A.signedIn()) acct = A.accountBox(); } catch (e) { console.error("account box failed", e); }
  return `${acct}${window.alertsPanel ? window.alertsPanel() : ""}`;
}
function viewSlotsPage() {
  return `${weekLinesPanel()}<section id="g-slots"><h2 class="gsec">Slots</h2>${viewSlots()}</section>`;
}
function viewGuide() {
  return `<section id="g-guide"><h2 class="gsec">Guide</h2>${guideBody()}</section>
    <section id="g-log"><h2 class="gsec">Log &amp; sources</h2>${viewLog(LIVE)}</section>`;
}
function guideBody() {
  const R = WX_RULES;
  const row = (label, cls, rule) => `<tr><td><span class="wxb ${cls}">${label}</span></td><td class="wrapcell">${rule}</td></tr>`;
  return `${window.STIX_RESEARCH ? window.STIX_RESEARCH.settingsHtml() : ""}<div class="panel"><h3>Weather labels</h3><div class="body">
    <p class="callout">Each game's weather gets a one-glance label from the numbers below. Several can apply at once and are joined with "&amp;" (for example <b>🌧️ Rainy &amp; 💨 Windy</b>). If none apply, the label is <b>Nice</b>. Past games use observed weather; upcoming games use the latest forecast. Hover a label on the Board to see which values triggered it.</p>
    <table class="wrap"><thead><tr><th>Label</th><th>Triggered when</th></tr></thead><tbody>
    ${row("🌧️ Rainy", "bad", `Precipitation of <b>${R.rainIn} in or more</b> over the kickoff hour and next 3 hours, <b>or</b> a forecast chance of precipitation of <b>${R.rainProb}% or more</b>.`)}
    ${row("❄️ Snowy", "bad", `Temperature at kickoff of <b>${R.snowTempF}°F or colder</b> with <b>${R.snowIn} in or more</b> of precipitation (or a ${R.rainProb}%+ chance). Replaces Rainy.`)}
    ${row("💨 Windy", "bad", `Sustained wind at kickoff of <b>${R.windMph} mph or more</b>, <b>or</b> gusts of <b>${R.gustMph} mph or more</b>.`)}
    ${row("Freezing", "bad", `Temperature at kickoff of <b>${R.freezingF}°F or colder</b>.`)}
    ${row("Cold", "bad", `Temperature at kickoff of <b>${R.coldF}°F or colder</b> (and above ${R.freezingF}°F).`)}
    ${row("Hot", "bad", `Temperature at kickoff of <b>${R.hotF}°F or hotter</b>.`)}
    ${row("☀️ Nice", "nice", "None of the above.")}
    ${row("Dome", "dome", "Fixed-roof stadium. Weather does not apply.")}
    </tbody></table>
    <p class="muted small">These thresholds are this app's own rules of thumb for flagging games worth a closer look. They are not an official standard and not a prediction of how weather affects any stat. Weather data: Open-Meteo, at the stadium: temperature and wind at the kickoff hour, precipitation summed over the kickoff hour + next 3 hours.</p>
  </div></div>
  <div class="panel"><h3>Season average and trend (phone player cards)</h3><div class="body">
    <table class="wrap"><thead><tr><th>Item</th><th>Rule</th></tr></thead><tbody>
    <tr><td><b>Starts</b></td><td class="wrapcell">A game counts as a start when the player's pre-game slot was a starting spot: <b>${STARTER_SLOTS.join(", ")}</b> (slots come from the depth chart and recent snap share; see the Slots section at the top of this page), and he played. Our data sources have no official "started" field, so this is the app's definition.</td></tr>
    <tr><td><b>AVG</b> (season average)</td><td class="wrapcell">Average of the stat over every <b>start</b> this season before the upcoming game. Games he didn't start or didn't play are left out. Shows "—" with no starts yet.</td></tr>
    <tr><td><b>↑ Rising</b></td><td class="wrapcell">Average of his last <b>${TREND_RULES.lastN} starts</b> is <b>${TREND_RULES.pct}% or more above</b> his season average.</td></tr>
    <tr><td><b>↓ Falling</b></td><td class="wrapcell">Average of his last ${TREND_RULES.lastN} starts is <b>${TREND_RULES.pct}% or more below</b> his season average.</td></tr>
    <tr><td><b>→ Steady</b></td><td class="wrapcell">Within ±${TREND_RULES.pct}% of his season average.</td></tr>
    <tr><td><b>—</b></td><td class="wrapcell">Fewer than <b>${TREND_RULES.minGames} starts</b>: not enough to call a trend.</td></tr>
    <tr><td><b>usage ↑ / usage ↓</b></td><td class="wrapcell">Shown next to Rising or Falling when his usage over the same last ${TREND_RULES.lastN} starts moved <b>${TREND_RULES.usagePct}% or more</b> the same way vs. his season average: <b>target share</b> for WR/TE, <b>snap share</b> for RB (not used for QB). <b>mixed</b> means usage moved the opposite way.</td></tr>
    </tbody></table>
    <p class="muted small">Rules of thumb for spotting a player whose recent production differs from his season, not predictions.</p>
  </div></div>
  <div class="panel"><h3>Other symbols</h3><div class="body"><table class="wrap"><tbody>
    <tr><td><span class="chip snapchip">Mon</span> <span class="chip snapchip">Thu</span> <span class="chip snapchip">Sun AM</span> <span class="chip snapchip">Check</span></td><td class="wrapcell">Line-movement snapshots (Monday 8 AM, Thursday 2 PM, Sunday 8 AM Central) and the latest line check (2 PM Central before game day; more often on game day). Shown until the pre-game line arrives; never graded.</td></tr>
    <tr><td><b>Line</b> (no chip)</td><td class="wrapcell">The newest DraftKings / FanDuel line. It keeps updating until kickoff, and the last line before kickoff is graded over / under / push / void. Weeks 1–15 were graded on the line about 3 hours before kickoff.</td></tr>
    <tr><td><span class="drk tough">5th</span> / <span class="drk easy">28th</span></td><td class="wrapcell">Opp D rank: how the opponent ranks in that stat against that position, using only games before that game. 1 = fewest allowed (toughest), 32 = most allowed. Colored only after 3+ games: red = top quarter (toughest), green = bottom quarter.</td></tr>
    <tr><td><span class="chip chg">WR2 ↺</span></td><td class="wrapcell">The player's slot changed from the prior week (hover for the reason).</td></tr>
  </tbody></table></div></div>`;
}

// ---------- Defense ranks tab ----------
function defMarkets() {
  const out = [];
  for (const pos of ["QB", "RB", "WR", "TE"]) for (const m of D.markets) if (m.pos.includes(pos)) out.push({ key: `${pos}:${m.id}`, pos, m });
  return out;
}
function viewDefense() {
  const list = defMarkets();
  if (!list.some((x) => x.key === S.defMk)) S.defMk = list[0].key;
  const sel = list.find((x) => x.key === S.defMk);
  const tbl = ((D.defrank || {})[sel.pos] || {})[sel.m.id] || {};
  // This week's opponent for each defense (from the current week's schedule)
  const facing = {};
  for (const [gid, g] of Object.entries(D.games)) if (g.wk === D.current_week) {
    facing[g.home] = { opp: g.away, ha: "vs.", ko: g.ko };
    facing[g.away] = { opp: g.home, ha: "@", ko: g.ko };
  }
  // Slotted players at the selected position on each defense's opponent this week, with their line for the selected market
  const facingPlayers = {};
  for (const s of slotsShown(D.current_week)) {
    if (!s.slot.startsWith(sel.pos)) continue;
    const r = rowFor(s.pid, D.current_week);
    (facingPlayers[s.team] = facingPlayers[s.team] || []).push({ s, m: r ? r.m[sel.m.id] : null });
  }
  for (const arr of Object.values(facingPlayers)) arr.sort((a, b) => slotRank(a.s.slot) - slotRank(b.s.slot));
  const rows = Object.entries(tbl).map(([team, v]) => ({ team, rk: v[0], avg: v[1], n: v[2], of: v[3] }));
  rows.sort((a, b) => (S.defAsc ? a.rk - b.rk : b.rk - a.rk) || a.team.localeCompare(b.team));
  const of = rows.length ? rows[0].of : 32, q = Math.round(of / 4);
  let h = `<div class="gamebar" role="group" aria-label="Choose a market">` + list.map((x) =>
    `<button class="gchip ${x.key === S.defMk ? "on" : ""}" data-dm="${x.key}"><b>${x.pos}</b><span class="muted small">${esc(x.m.label)}</span></button>`).join("") + `</div>`;
  if (!rows.length) return h + `<p class="muted">No games with stats yet.</p>`;
  h += `<div class="panel scroll"><table class="dtable"><thead><tr>
    <th class="num"><button class="sortb" id="d-sort" title="Reverse order">Rank ${S.defAsc ? "▲" : "▼"}</button></th><th>Defense</th>
    <th class="num">${esc(sel.m.label)} <span class="hlong">allowed / game</span><span class="hshort">/g</span></th><th class="num">Games</th><th>This week</th>
    <th title="The opponent's slotted ${sel.pos}s this week and their ${esc(sel.m.label.toLowerCase())} line. The newest line, updated until kickoff; earlier in the week, the latest snapshot with a yellow Mon / Thu / Sun AM / Check chip.">Facing · <span class="hlong">${esc(sel.m.label)} </span>line</th></tr></thead><tbody>`;
  for (const r of rows) {
    const cls = r.n < 3 ? "" : r.rk <= q ? "tough" : r.rk > of - q ? "easy" : "";
    const f = facing[r.team];
    h += `<tr><td class="num"><span class="drk ${cls}">${ordinal(r.rk)}</span></td><td><b>${esc(r.team)}</b>${f ? `<span class="dopp">${f.ha === "@" ? "@" : "vs"} ${esc(f.opp)}</span>` : `<span class="dopp">bye</span>`}</td>
      <td class="num">${num(r.avg)}</td><td class="num">${r.n}</td>
      <td>${f ? `${f.ha} ${esc(f.opp)} <span class="muted small">${fmtTime(f.ko)}</span>` : `<span class="muted small">bye</span>`}</td>
      <td class="small">${!f ? "" : (facingPlayers[f.opp] || []).map(({ s, m }) =>
        `<div class="facing">${lineCell(m)} <a class="pname" href="#/player/${s.pid}">${esc(s.name)}</a> <span class="muted">${s.slot}</span></div>`).join("") || `<span class="muted">no slotted ${sel.pos}</span>`}</td></tr>`;
  }
  return h + `</tbody></table></div><p class="muted small">Ties share a rank. Red = top quarter (toughest), green = bottom quarter (most allowed). Same numbers as the Opp D rank column on the Board, which uses only games before each matchup.</p>`;
}

// ---------- routing ----------
let LIVE = null;
let GB_KEEP = null; // game strip scroll position, kept across redraws of the same page so tapping a game does not slide the strip back to the start
function render() {
  const hash = location.hash || "#/board";
  if (/^#\/(map|grid)\b/.test(hash)) { location.replace("#/board"); return; } // Map and Grid removed 2026-12-24
  { const gb = document.querySelector("#app .gamebar:not(.tv-chips)"); GB_KEEP = gb ? { hash: hash.split("/").slice(0, 2).join("/"), left: gb.scrollLeft } : null; }
  const [, tab, arg] = hash.split("/");
  if (tab === "tests") { location.replace("#/rules"); return; } // Signal tests page retired 2026-12-03: old links open Signal check
  const isCfb = tab === "cfb"; // college football (cfb.js): separate tabs, data from the Stix database, sign-in + 21+ required
  document.body.classList.toggle("cfb-on", isCfb);
  document.getElementById("tabs-cfb").hidden = !isCfb;
  document.querySelector(".foot-nfl").hidden = isCfb; document.querySelector(".foot-cfb").hidden = !isCfb;
  document.getElementById("brand-sub").textContent = isCfb ? "CFB props · 2026" : "NFL props · 2026";
  document.querySelectorAll(".sport a").forEach((a) => a.classList.toggle("on", (a.dataset.sport === "cfb") === isCfb));
  document.querySelectorAll("#tabs-cfb a").forEach((a) => a.classList.toggle("on", a.dataset.ctab === (arg === "results" || arg === "signals" || arg === "picks" ? arg : "board")));
  document.body.classList.toggle("rv-on", tab === "review"); // review queue: site footer shrinks to one line (review.js)
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === (tab === "player" || tab === "list" ? "board" : tab === "review" ? "picks" : tab)));
  // More+ menu (Results, Defense and the three Guide pages): the button is lit while one of those pages is open.
  const moreTab = ({ leads: "leads", defense: "defense", team: "team", weather: "weather", ledger: "ledger", locks: "locks", rules: "rules", guide: "guide", log: "guide", slots: "slots", account: "account" })[tab];
  document.querySelectorAll("#more-menu a").forEach((a) => a.classList.toggle("on", a.dataset.tab === moreTab));
  const mb = document.getElementById("more-btn"); if (mb) mb.classList.toggle("on", !!moreTab);
  closeMore();
  // NFL data (data.json) may still be downloading: college football pages draw without it; NFL pages wait.
  if (!D && !isCfb) { app.innerHTML = D_ERR ? loadFailed() : `<div class="ld-ring" role="status" aria-label="Loading"></div>`; return; }
  // Phone layout (mobile.js) may take over the Board and player pages on narrow screens.
  // If it is missing or throws, the normal desktop view renders instead.
  let mobileHtml = null;
  try { if (window.STIX_MOBILE) window.STIX_MOBILE.sync(); } catch (e) { /* duo look only */ }
  try { if (window.STIX_MOBILE && (window.STIX_MOBILE.active() || window.STIX_MOBILE.duo())) mobileHtml = window.STIX_MOBILE.render(tab, arg); }
  catch (e) { console.error("mobile view failed; showing desktop view", e); mobileHtml = null; }
  if (mobileHtml != null) app.innerHTML = mobileHtml;
  else if (isCfb) {
    try { app.innerHTML = window.STIX_CFB ? window.STIX_CFB.view(arg) : `<p class="pad">College football didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">College football hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "player") app.innerHTML = viewPlayer(arg);
  else if (tab === "leads") app.innerHTML = viewLeads();
  else if (tab === "account") app.innerHTML = viewAccount();
  else if (tab === "slots") app.innerHTML = viewSlotsPage();
  else if (tab === "guide" || tab === "log") app.innerHTML = viewGuide();
  else if (tab === "defense") app.innerHTML = viewDefense();
  else if (tab === "team") {
    try { app.innerHTML = window.STIX_TEAM ? window.STIX_TEAM.view() : `<p class="pad">Team view didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Team view hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "list") app.innerHTML = viewBoard(); // the older list view, unlinked (kept 2026-12-24)
  else if (!tab || tab === "board") {
    try { app.innerHTML = window.STIX_BOARD ? window.STIX_BOARD.view() : viewBoard(); }
    catch (e) { console.error(e); app.innerHTML = viewBoard(); }
  }
  else if (tab === "weather") {
    try { app.innerHTML = window.STIX_WEATHER ? window.STIX_WEATHER.view() : `<p class="pad">Weather didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Weather hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "rules") {
    try { app.innerHTML = window.STIX_RULECHECK ? window.STIX_RULECHECK.view() : `<p class="pad">Signal check didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Signal check hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "ledger") {
    try { app.innerHTML = window.STIX_LEDGER ? window.STIX_LEDGER.view() : `<p class="pad">Signal ledger didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Signal ledger hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "locks") {
    try { app.innerHTML = window.STIX_LOCKS ? window.STIX_LOCKS.view() : `<p class="pad">Mortal Locks didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Mortal Locks hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "arb") {
    try { app.innerHTML = window.STIX_BOOKS ? window.STIX_BOOKS.view(arg) : `<p class="pad">Arbitrage didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Arbitrage hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "picks") {
    try { app.innerHTML = window.STIX_PICKS ? window.STIX_PICKS.view() : `<p class="pad">Picks didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">My picks hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "review") {
    try { app.innerHTML = window.STIX_REVIEW ? window.STIX_REVIEW.view() : `<p class="pad">Review queue didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Review queue hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "welcome") {
    try { app.innerHTML = window.STIX_WELCOME ? window.STIX_WELCOME.view() : viewBoard(); }
    catch (e) { console.error(e); app.innerHTML = viewBoard(); }
  }
  else if (tab === "admin") {
    try { app.innerHTML = window.STIX_ADMIN ? window.STIX_ADMIN.view() : `<p class="pad">Admin page didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Admin page hit an error. Try refreshing.</p>`; }
  }
  else if (tab === "search") {
    // Search lives in search.js; if it is missing or throws, show a message instead of breaking the app.
    try { app.innerHTML = window.STIX_SEARCH ? window.STIX_SEARCH.view(arg) : `<p class="pad">Search didn't load. Try refreshing.</p>`; }
    catch (e) { console.error(e); app.innerHTML = `<p class="pad">Search hit an error on that request. Try rewording it, or <a href="#/search">see the examples</a>.</p>`; }
  }
  else app.innerHTML = viewBoard();
  bind(tab, arg);
  if (isCfb && window.STIX_CFB) { try { window.STIX_CFB.bind(arg); } catch (e) { console.error(e); } }
  try { initWeekSliders(); } catch (e) { console.error(e); }
  if (GB_KEEP && GB_KEEP.hash === hash.split("/").slice(0, 2).join("/")) { const gb = document.querySelector("#app .gamebar:not(.tv-chips)"); if (gb) gb.scrollLeft = GB_KEEP.left; }
  // Old #/log links open the Guide & Log page at the Log section.
  if (tab === "log") setTimeout(() => { const el = document.getElementById("g-log"); if (el) el.scrollIntoView(); }, 0);
  if (tab === "search" && window.STIX_SEARCH) { try { window.STIX_SEARCH.bind(); } catch (e) { console.error(e); } }
  if (mobileHtml != null) { try { window.STIX_MOBILE.bind(tab, arg); } catch (e) { console.error(e); } }
  if (window.STIX_PICKS) { try { window.STIX_PICKS.bind(tab, arg); } catch (e) { console.error(e); } }
  if (tab === "review" && window.STIX_REVIEW) { try { window.STIX_REVIEW.bind(tab); } catch (e) { console.error(e); } }
  if (tab === "admin" && window.STIX_ADMIN) { try { window.STIX_ADMIN.bind(); } catch (e) { console.error(e); } }
  if (tab === "locks" && window.STIX_LOCKS) { try { window.STIX_LOCKS.bind(); } catch (e) { console.error(e); } }
  if (tab === "arb" && window.STIX_BOOKS) { try { window.STIX_BOOKS.bind(); } catch (e) { console.error(e); } }
  if ((!tab || tab === "board") && window.STIX_BOARD) { try { window.STIX_BOARD.bind(); } catch (e) { console.error(e); } }
}
function bind(tab, arg) {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  document.querySelectorAll("[data-gid]").forEach((b) => b.addEventListener("click", () => { S.game = b.dataset.gid; render(); }));
  on("f-team", "change", (e) => { S.team = e.target.value; render(); });
  on("f-pos", "change", (e) => { S.pos = e.target.value; render(); });
  on("f-qx", "click", (e) => { e.preventDefault(); S.q = ""; clearTimeout(bind.t); render(); const el = document.getElementById("f-q"); if (el) el.focus(); });
  on("f-q", "input", (e) => { const x = document.getElementById("f-qx"); if (x) x.hidden = !e.target.value; S.q = e.target.value; clearTimeout(bind.t); bind.t = setTimeout(() => { render(); const el = document.getElementById("f-q"); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 200); });
  on("s-wk", "change", (e) => { S.slotWk = +e.target.value; render(); });
  on("s-team", "change", (e) => { S.slotTeam = e.target.value; render(); });
  on("an-toggle", "click", () => { S.showAn = !S.showAn; render(); });
  document.querySelectorAll("[data-dm]").forEach((b) => b.addEventListener("click", () => { S.defMk = b.dataset.dm; render(); }));
  on("d-sort", "click", () => { S.defAsc = !S.defAsc; render(); });
  document.querySelectorAll("[data-rf]").forEach((b) => b.addEventListener("click", () => { S[b.dataset.rf] = b.dataset.v; render(); }));
  document.querySelectorAll("[data-note]").forEach((b) => b.addEventListener("click", () => {
    const nr = b.closest("tr").nextElementSibling;
    if (nr && nr.classList.contains("noterow")) { nr.hidden = !nr.hidden; b.classList.toggle("on", !nr.hidden); }
  }));
  document.querySelectorAll("[data-mid]").forEach((b) => b.addEventListener("click", () => { S.market[arg] = b.dataset.mid; render(); }));
}

async function liveRuns() {
  if (!D.repo) return null;
  try {
    const r = await fetch(`https://api.github.com/repos/${D.repo}/actions/workflows/update.yml/runs?per_page=20`);
    if (!r.ok) return null;
    return (await r.json()).workflow_runs || null;
  } catch { return null; }
}
async function status() {
  const st = document.getElementById("status");
  const stale = document.getElementById("stale");
  LIVE = await liveRuns();
  const warn = [];
  if (LIVE && LIVE.length) {
    const done = LIVE.filter((r) => r.status === "completed");
    const ok = done.find((r) => r.conclusion === "success");
    const latest = done[0];
    if (ok) {
      const t = ok.updated_at;
      st.textContent = `Last updated ${ago(t)} (${fmtTime(t)})`;
      if (Date.now() - new Date(t).getTime() > 75 * 60000) warn.push(`Data may be stale: the last successful update was ${ago(t)}.`);
    } else st.textContent = "No successful run yet";
    if (latest && latest.conclusion && latest.conclusion !== "success") warn.push(`The most recent run (${fmtTime(latest.updated_at)}) ended with "${latest.conclusion}". It will retry on the next schedule.`);
  } else {
    st.textContent = `Data built ${ago(D.generated_utc)} (${fmtTime(D.generated_utc)})`;
    if (Date.now() - new Date(D.generated_utc).getTime() > 30 * 3600000) warn.push(`Data may be stale: last data build was ${ago(D.generated_utc)}.`);
  }
  if (warn.length) { stale.hidden = false; stale.textContent = "⚠ " + warn.join(" "); st.classList.add("bad"); }
  if (/^#\/(guide|log|slots|account)/.test(location.hash || "")) render();
}

// ---------- this device's copy of data.json ----------
// The last downloaded data.json is kept on the device (IndexedDB). On the next visit, if the tiny stamp (data/stamp.txt,
// the build time) still matches it, the page draws from that copy without downloading ~1 MB again. Any problem here
// (private browsing, storage full, blocked) just means the file is downloaded as before.
const DCACHE = (() => {
  const NAME = "stix", STORE = "files", WAIT_MS = 1500;
  const open = () => new Promise((ok, bad) => {
    const rq = indexedDB.open(NAME, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
    rq.onsuccess = () => ok(rq.result); rq.onerror = () => bad(rq.error); rq.onblocked = () => bad(new Error("blocked"));
  });
  const withTimeout = (p) => Promise.race([p, new Promise((ok) => setTimeout(() => ok(null), WAIT_MS))]);
  async function get(KEY) { // { stamp, text } or null
    try {
      return await withTimeout(open().then((db) => new Promise((ok) => {
        const rq = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
        rq.onsuccess = () => { const v = rq.result; ok(v && typeof v.stamp === "string" && typeof v.text === "string" ? v : null); };
        rq.onerror = () => ok(null);
      })));
    } catch { return null; }
  }
  async function put(KEY, stamp, text) {
    try {
      const db = await open();
      db.transaction(STORE, "readwrite").objectStore(STORE).put({ stamp, text, saved: Date.now() }, KEY);
    } catch { /* not kept: next visit downloads */ }
  }
  async function del(KEY) {
    try { const db = await open(); db.transaction(STORE, "readwrite").objectStore(STORE).delete(KEY); } catch { /* ignore */ }
  }
  return { get, put, del };
})();
async function readStamp() {
  try { const r = await fetch(`data/stamp.txt?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? (await r.text()).trim() : null; } catch { return null; }
}
// The data comes in two parts (split at deploy by pipeline/split_site_data.py): core.json has everything the first screens
// use; extra.json has the parts only the Guide / Slots / Log pages and a player's "Show analysis" use. If core.json isn't
// there (e.g. the split failed), the whole data.json is downloaded instead, as before.
const EXTRA_KEYS = ["analysis", "week_pulls", "pull_log", "runs"];
const hasExtra = () => !!(D && EXTRA_KEYS.every((k) => k in D));
async function downloadData() { // core.json (or data.json), keeps a copy on the device, returns the parsed data
  let err;
  // An empty or cut-off core.json (seen 2026-12-13: the host served 0-byte files with "200 OK") falls through to data.json.
  for (const file of ["core", "data"]) {
    try {
      const r = await fetch(`data/${file}.json?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const text = await r.text(), d = JSON.parse(text);
      if (d && d.generated_utc) DCACHE.put("nfl-core", d.generated_utc, text);
      return d;
    } catch (e) { err = e; }
  }
  throw err;
}
let extraLoading = null;
function loadExtra() { // fills D's extra parts (device copy if it matches, else extra.json); redraws pages that use them
  if (hasExtra() || extraLoading || EXTRA_ERR) return extraLoading; // EXTRA_ERR is cleared when new data arrives
  const want = D && D.generated_utc;
  extraLoading = (async () => {
    try {
      let text = null;
      const c = await DCACHE.get("nfl-extra");
      if (c && c.stamp === want) text = c.text;
      if (!text) {
        const r = await fetch(`data/extra.json?t=${Date.now()}`, { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        text = await r.text();
      }
      const x = JSON.parse(text);
      if (!D || D.generated_utc !== want) return; // newer data arrived meanwhile: that load asks again
      if (x.generated_utc !== want) throw new Error("extra.json is from another build");
      DCACHE.put("nfl-extra", want, text);
      for (const k of EXTRA_KEYS) if (k in x) D[k] = x[k];
      for (const k of EXTRA_KEYS) if (!(k in D)) D[k] = k === "analysis" ? {} : k === "week_pulls" ? null : [];
      const [, tab] = (location.hash || "").split("/");
      if (["guide", "log", "slots"].includes(tab) || (tab === "player" && S.showAn)) render();
    } catch (e) { EXTRA_ERR = e.message || "error"; const [, tab] = (location.hash || "").split("/"); if (["guide", "log", "slots", "player"].includes(tab)) render(); }
    finally { extraLoading = null; }
  })();
  return extraLoading;
}
let EXTRA_ERR = "";
const extraWait = (what) => { if (!extraLoading && !EXTRA_ERR) setTimeout(loadExtra, 0); // after a failure: retried on the next data refresh or page load, not in a loop
  return EXTRA_ERR ? `<p class="muted small">${esc(what)} couldn't load (${esc(EXTRA_ERR)}). Try refreshing.</p>` : `<p class="muted small">Loading ${esc(what)}…</p>`; };

const loadFailed = () => `<div class="pad"><p>Could not load data (${esc(D_ERR)}).</p><p><button type="button" onclick="location.reload()">Retry</button></p></div>`;

(async function init() {
  // College football doesn't use data.json, so a #/cfb page draws right away instead of waiting for the NFL download.
  const cfbFirst = () => /^#\/cfb/.test(location.hash || "");
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
  if (cfbFirst()) render();
  try {
    const [cached, stamp] = await Promise.all([DCACHE.get("nfl-core"), readStamp()]);
    let d = null;
    if (cached && stamp && cached.stamp === stamp) { try { d = JSON.parse(cached.text); } catch { d = null; } } // nothing new since last visit
    if (!d) {
      try { d = await downloadData(); }
      catch (e) { // offline or the site didn't answer: the device's copy (if any) is better than nothing; the status line shows its age
        if (!cached) throw e;
        d = JSON.parse(cached.text);
      }
    }
    D = d;
  } catch (e) {
    D_ERR = e.message || "error";
    if (!cfbFirst()) app.innerHTML = loadFailed();
    document.getElementById("status").textContent = "No data";
    return;
  }
  index();
  S.wk = defaultWeek();
  S.slotWk = D.current_week || S.wk;
  if (!cfbFirst()) render(); // a college football page already drawn is left as it is
  status();
  setTimeout(loadExtra, 1000); // the Guide / Slots / Log parts and "Show analysis", once the first screen is up
  DCACHE.del("nfl-data"); // device copy kept by the previous version (whole data.json): no longer used
  // Site code version (version.txt is written at deploy). If a newer version goes live, reload to pick it up.
  const getVer = async () => { try { const r = await fetch(`version.txt?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? (await r.text()).trim() : null; } catch { return null; } };
  let SITE_V = await getVer();
  const checkVer = async () => {
    const v = await getVer();
    const typing = document.activeElement && document.activeElement.tagName === "INPUT";
    if (SITE_V && v && v !== SITE_V && !typing) location.reload();
    else if (!SITE_V && v) SITE_V = v;
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkVer(); });
  // Pick up new lines / snapshots / stats without a manual reload: check for new site data every 2 minutes.
  // A tiny stamp (data/stamp.txt, the build time) is checked first; the full data file (~1 MB) is downloaded only when it differs.
  // If the stamp can't be read, the data file is downloaded as before.
  setInterval(async () => {
    checkVer();
    try {
      if ((await readStamp()) === D.generated_utc) return; // nothing new (no stamp: fall through to the full download)
      const nd = await downloadData();
      if (nd.generated_utc === D.generated_utc) return;
      D = nd; index(); EXTRA_ERR = ""; setTimeout(loadExtra, 1000);
      if (!S.wkUser) S.wk = defaultWeek(); // e.g. the page was open across Monday 8 AM
      const typing = document.activeElement && document.activeElement.id === "f-q";
      const board = document.querySelector(".panel.board"), keep = board ? board.scrollTop : 0;
      if (!typing) { render(); const b2 = document.querySelector(".panel.board"); if (b2) b2.scrollTop = keep; }
      status();
    } catch { /* try again next time */ }
  }, 2 * 60 * 1000);
})();
// Display-only team abbreviations: nflverse uses "LA" for the Rams; the app shows "LAR".
// Stored data (CSV files, captured lines, game ids) keeps nflverse codes; only the in-memory copy is relabeled.
const TEAM_DISPLAY = { LA: "LAR" };
function relabelTeams() {
  const t = (x) => TEAM_DISPLAY[x] || x;
  D.players.forEach((p) => (p.team = t(p.team)));
  Object.values(D.games).forEach((g) => { g.home = t(g.home); g.away = t(g.away); });
  Object.values(D.rows).forEach((rs) => rs.forEach((r) => { if (r.team) r.team = t(r.team); if (r.opp) r.opp = t(r.opp); }));
  D.slots.forEach((s) => (s.team = t(s.team)));
  for (const byMk of Object.values(D.defrank || {})) for (const tbl of Object.values(byMk))
    for (const [k, nk] of Object.entries(TEAM_DISPLAY)) if (k in tbl && !(nk in tbl)) { tbl[nk] = tbl[k]; delete tbl[k]; }
}
function index() {
  relabelTeams();
  for (const k in playerById) delete playerById[k];
  D.players.forEach((p) => (playerById[p.id] = p));
  D.markets.forEach((m) => (mkt[m.id] = m));
}

// Triple-tap the Signals tab (three taps within about 0.8 s) to open the Indicator page (#/search/indicators). Hidden on purpose: no link anywhere.
(function () {
  let taps = 0, timer = 0;
  function bindTab() {
    const a = document.querySelector('#tabs a[data-tab="search"]'); if (!a || a.dataset.tt) return;
    a.dataset.tt = "1";
    a.addEventListener("click", (e) => {
      taps++; clearTimeout(timer); timer = setTimeout(() => { taps = 0; }, 800);
      if (taps >= 3) { taps = 0; clearTimeout(timer); e.preventDefault(); location.hash = "#/search/indicators"; }
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindTab); else bindTab();
})();

// More+ dropdown in the header. The menu sits outside #tabs (which scrolls sideways on phones) and is positioned
// under the button with fixed coordinates, so it is never clipped. Closes on outside tap, Escape, scroll, resize or page change.
function closeMore() {
  const m = document.getElementById("more-menu"), b = document.getElementById("more-btn");
  if (m) m.hidden = true; if (b) b.setAttribute("aria-expanded", "false");
}
(function () {
  function openMore() {
    const m = document.getElementById("more-menu"), b = document.getElementById("more-btn"); if (!m || !b) return;
    m.hidden = false; b.setAttribute("aria-expanded", "true");
    const r = b.getBoundingClientRect(), w = m.offsetWidth;
    m.style.top = Math.round(r.bottom + 6) + "px";
    m.style.left = Math.max(8, Math.min(Math.round(r.right - w), window.innerWidth - w - 8)) + "px";
  }
  function init() {
    const b = document.getElementById("more-btn"), m = document.getElementById("more-menu"); if (!b || !m || b.dataset.mm) return;
    b.dataset.mm = "1";
    b.addEventListener("click", (e) => { e.stopPropagation(); m.hidden ? openMore() : closeMore(); });
    m.addEventListener("click", (e) => { if (e.target.closest("a")) closeMore(); });
    document.addEventListener("click", (e) => { if (!m.hidden && !m.contains(e.target)) closeMore(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !m.hidden) { closeMore(); b.focus(); } });
    window.addEventListener("resize", closeMore);
    window.addEventListener("scroll", closeMore, { passive: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
