"use strict";
// Game notes (Michael, 2026-12-25; NFL side): private notes taken while watching a game.
// Owner only. The database (supabase/026_game_notes.sql) is the protection: only an admin account can read or write its own
// rows. This file just shows nothing to anyone else. Each note keeps the game, the live score/clock and stats (ESPN) and each
// tagged player's line at the moment of saving. A note that can't reach the database stays on this phone and is sent later.
(function () {
  const ACC = () => window.STIX_ACCOUNT, T = () => window.STIX_LIVE && window.STIX_LIVE._t;
  const SB = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";
  const SUM = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=";
  const PEND = "stix_notes_pending", HOUR = 3600e3;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const N = { owner: false, uid: null, list: [], loaded: false, sheet: null, busy: false, delId: null };
  const pend = () => { try { return JSON.parse(localStorage.getItem(PEND) || "[]"); } catch { return []; } };
  const setPend = (v) => { try { localStorage.setItem(PEND, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
  const ready = () => typeof D !== "undefined" && D && D.games;
  const nfl = () => !(location.hash || "").startsWith("#/cfb");
  const pl = (pid) => (ready() ? playerById[pid] : null);
  const short = (pid) => { const p = pl(pid); if (!p) return pid; const w = p.name.split(" "); return /^(jr|sr|ii|iii|iv|v)\.?$/i.test(w[w.length - 1]) && w.length > 2 ? w.slice(-2).join(" ") : w.slice(1).join(" ") || p.name; };
  const face = (pid) => { const p = pl(pid); return p && p.img ? `<img src="${esc(p.img)}" alt="">` : "<i></i>"; };
  const ko = (g) => (g && g.ko ? new Date(g.ko).getTime() : NaN);

  // ---------- which game and which players ----------
  // In progress (kicked off within 6 h, not marked final); else one from the last 3 days; else the next one.
  function gameFor(pid) {
    const rows = (D.rows[pid] || []).filter((r) => D.games[r.gid] && isFinite(ko(D.games[r.gid])));
    const now = Date.now(), at = (r) => ko(D.games[r.gid]);
    const live = rows.filter((r) => at(r) <= now && now - at(r) < 6 * HOUR).sort((a, b) => at(b) - at(a))[0];
    const past = rows.filter((r) => at(r) <= now && now - at(r) < 72 * HOUR).sort((a, b) => at(b) - at(a))[0];
    const next = rows.filter((r) => at(r) > now).sort((a, b) => at(a) - at(b))[0];
    return live || past || next || null;
  }
  const gameDay = () => ready() && Object.values(D.games).some((g) => { const d = ko(g) - Date.now(); return d > -6 * HOUR && d < 12 * HOUR; });
  // Other players a note about these probably also covers: same team, same kind of role. Suggested only, never added.
  function suggest(ids) {
    if (!ids.length) return [];
    const row = gameFor(ids[0]); if (!row) return [];
    const pos = new Set(ids.map((i) => (pl(i) || {}).pos));
    const want = new Set();
    if (pos.has("RB")) want.add("RB");
    if (pos.has("WR") || pos.has("TE")) { want.add("WR"); want.add("TE"); want.add("QB"); }
    if (pos.has("QB")) { want.add("WR"); want.add("TE"); }
    const score = (p) => {
      const rs = D.rows[p.id] || [], r = rs.find((x) => x.gid === row.gid);
      if (!r || r.team !== row.team) return -1;
      const hasLine = Object.values(r.m || {}).some((m) => window.STIX_PICKS && window.STIX_PICKS.lineNow(m));
      const last = rs.filter((x) => x.final && x.snap != null).pop();
      return (hasLine ? 1000 : 0) + (last ? last.snap : 0);
    };
    return D.players.filter((p) => want.has(p.pos) && !ids.includes(p.id)).map((p) => ({ id: p.id, s: score(p) }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.id);
  }

  // ---------- snapshot at save time ----------
  function linesFor(pid, gid) {
    const r = (D.rows[pid] || []).find((x) => x.gid === gid), out = {};
    if (!r || !window.STIX_PICKS) return out;
    for (const [mid, m] of Object.entries(r.m || {})) { const l = mid !== "td" && window.STIX_PICKS.lineNow(m); if (l && l.line != null) out[mid] = l.line; }
    return out;
  }
  async function getJson(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 6000);
    try { const r = await fetch(url, { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  const fix = (a) => { a = String(a || "").toUpperCase(); return { LA: "LAR", WSH: "WAS" }[a] || a; };
  async function liveState(gid) {
    const g = D.games[gid], t = T();
    if (!g || !t || !(ko(g) <= Date.now())) return null;
    const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
    const sb = await getJson(`${SB}?dates=${ymd(ko(g) - 24 * HOUR)}-${ymd(ko(g) + 24 * HOUR)}`);
    const ev = (sb.events || []).find((e) => {
      const c = ((e.competitions || [])[0] || {}).competitors || [];
      return c.some((x) => x.homeAway === "home" && fix(x.team.abbreviation) === fix(g.home)) && c.some((x) => x.homeAway === "away" && fix(x.team.abbreviation) === fix(g.away));
    });
    if (!ev) return null;
    const doc = await getJson(SUM + ev.id);
    return { st: t.parseStatus(doc), box: t.parseBox(doc) };
  }
  const STAT_KEYS = ["carries", "rushing_yards", "targets", "receptions", "receiving_yards", "completions", "attempts", "passing_yards"];
  async function send(row) {
    const r = await ACC().db("/rest/v1/game_notes", { method: "POST", body: row, prefer: "return=minimal", timeoutMs: 10000 });
    return r.ok || r.status === 409; // 409 = it already arrived
  }
  async function flush() {
    if (!N.owner || N.busy) return;
    N.busy = true;
    try {
      for (const p of pend()) {
        if (p.row.user_id !== N.uid || !p.ready) continue;
        if (!(await send(p.row))) break;
        setPend(pend().filter((x) => x.row.id !== p.row.id));
      }
    } finally { N.busy = false; }
  }
  async function save(body, ids) {
    const rows = ids.map((i) => gameFor(i)).filter(Boolean), gid = rows.length ? rows[0].gid : null, g = gid ? D.games[gid] : null;
    const snap = { wk: g ? g.wk : null, away: g ? g.away : null, home: g ? g.home : null, state: null, players: {} };
    for (const i of ids) {
      const p = pl(i), r = gid ? (D.rows[i] || []).find((x) => x.gid === gid) : null;
      snap.players[i] = { name: p ? p.name : i, team: r ? r.team : p && p.team, lines: gid ? linesFor(i, gid) : {}, stats: null };
    }
    const row = { id: crypto.randomUUID(), user_id: N.uid, created_at: new Date().toISOString(), body, player_ids: ids, game_id: gid, snapshot: snap };
    setPend([...pend(), { row, ready: false }]); // on the phone first, so nothing typed is lost
    paint();
    let note = "";
    try {
      const live = gid ? await liveState(gid) : null;
      if (live) {
        snap.state = { state: live.st.state, period: live.st.period, clock: live.st.clock, hs: live.st.hs, as: live.st.as };
        for (const i of ids) {
          const s = snap.players[i], key = `${s.team}|${T().normName(s.name)}`, eid = live.box.idx[key];
          if (!eid) continue;
          const v = live.box.players[eid].s; s.stats = {};
          for (const k of STAT_KEYS) if (v[k] != null) s.stats[k] = v[k];
          if (v.targets != null && live.box.tt[s.team]) s.stats.team_targets = live.box.tt[s.team];
        }
      }
    } catch (e) { note = " Live stats didn't load."; }
    setPend(pend().map((x) => (x.row.id === row.id ? { row, ready: true } : x)));
    await flush();
    const waiting = pend().some((x) => x.row.id === row.id);
    toast((waiting ? "Kept on this phone; it will send later." : "Note saved.") + note);
    await load();
  }
  async function load() {
    if (!N.owner) return;
    const r = await ACC().db("/rest/v1/game_notes?select=*&order=created_at.desc&limit=500", { timeoutMs: 12000, retries: 1 });
    if (r.ok && Array.isArray(r.data)) { N.list = r.data; N.loaded = true; }
    paint();
  }
  const all = () => {
    const have = new Set(N.list.map((n) => n.id));
    return [...pend().filter((p) => p.row.user_id === N.uid && !have.has(p.row.id)).map((p) => ({ ...p.row, unsent: true })), ...N.list];
  };

  // ---------- display ----------
  const clockTxt = (s) => {
    if (!s) return "";
    if (s.state === "post") return "Final";
    if (s.state === "pre") return "Before kickoff";
    return s.period >= 5 ? `OT ${s.clock}` : `Q${s.period} ${s.clock}`;
  };
  function statTxt(s) {
    if (!s) return "";
    const o = [];
    if (s.attempts != null) o.push(`${s.completions}/${s.attempts}, ${s.passing_yards} pass yds`);
    if (s.carries != null) o.push(`${s.carries} car, ${s.rushing_yards} rush yds`);
    if (s.targets != null) o.push(`Targets ${s.targets}${s.team_targets ? ` (${Math.round((100 * s.targets) / s.team_targets)}%)` : ""}, ${s.receptions} rec, ${s.receiving_yards} yds`);
    return o.join(" · ");
  }
  const lineTxt = (l) => Object.entries(l || {}).filter(([m]) => ["pass_yds", "rush_att", "rush_yds", "rec", "rec_yds"].includes(m)).map(([m, v]) => `${mkt[m] ? mkt[m].label : m} ${v}`).join(", ");
  const tagged = (body) => esc(body).replace(/(^|\s)(#[A-Za-z0-9_]+)/g, "$1<b>$2</b>");
  function noteHtml(n, pid) {
    const s = n.snapshot || {}, me = (s.players || {})[pid] || {}, st = s.state;
    const when = new Date(n.created_at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
    const opp = s.home ? (me.team === s.home ? `vs ${s.away}` : `@ ${s.home}`) : "";
    const score = st && st.hs != null && st.state !== "pre" ? `${s.away} ${st.as}, ${s.home} ${st.hs}` : "";
    const others = n.player_ids.filter((i) => i !== pid).map((i) => (((s.players || {})[i] || {}).name || short(i)));
    const stats = statTxt(me.stats), lines = lineTxt(me.lines);
    const fin = (D.rows[pid] || []).find((r) => r.gid === n.game_id);
    const after = fin && fin.final && fin.snap != null ? `Game finished: ${fin.car != null ? `${fin.car} car, ` : ""}${Math.round(fin.snap)}% snaps` : "";
    return `<div class="nt-note"><div class="nt-meta">${esc([when, s.wk ? `W${s.wk} ${opp}` : "", clockTxt(st), score].filter(Boolean).join(" · "))}${n.unsent ? " · not sent yet" : ""}
      <button type="button" class="nt-del" data-nt-del="${esc(n.id)}">${N.delId === n.id ? "Tap to delete" : "×"}</button></div>
      <div class="nt-body">${tagged(n.body)}</div>
      ${stats ? `<div class="nt-meta">Then: ${esc(stats)}</div>` : ""}${lines ? `<div class="nt-meta">Line: ${esc(lines)}</div>` : ""}
      ${after ? `<div class="nt-meta">${esc(after)}</div>` : ""}${others.length ? `<div class="nt-meta">Also: ${esc(others.join(", "))}</div>` : ""}</div>`;
  }
  function panelHtml(pid) {
    const mine = all().filter((n) => n.player_ids.includes(pid));
    return `<h3><span>My notes${mine.length ? ` (${mine.length})` : ""}</span><button type="button" class="nt-add" data-nt-add="${esc(pid)}">+ Add</button></h3>${mine.length ? `<div class="body">${mine.map((n) => noteHtml(n, pid)).join("")}</div>` : ""}`;
  }
  function paint() {
    const hash = (location.hash || "").split("/"), pid = hash[1] === "player" ? hash[2] : "";
    let panel = document.getElementById("nt-panel");
    if (panel && (!N.owner || !pid || panel.dataset.pid !== pid)) { panel.remove(); panel = null; }
    if (N.owner && ready() && nfl() && pid && playerById[pid]) {
      if (!panel) {
        const btn = document.querySelector("#app [data-mid]");
        if (btn) {
          panel = document.createElement("div"); panel.id = "nt-panel"; panel.className = "panel"; panel.dataset.pid = pid;
          btn.parentElement.before(panel);
        }
      }
      if (panel) panel.innerHTML = panelHtml(pid);
    }
    let fab = document.getElementById("nt-fab");
    const show = N.owner && nfl() && gameDay() && !N.sheet;
    if (!show) { if (fab) fab.remove(); return; }
    if (!fab) { fab = document.createElement("button"); fab.id = "nt-fab"; fab.type = "button"; fab.setAttribute("aria-label", "New note"); fab.textContent = "+"; fab.dataset.ntAdd = ""; document.body.appendChild(fab); }
  }
  let toastT = null;
  function toast(msg) {
    let el = document.getElementById("nt-toast");
    if (!el) { el = document.createElement("div"); el.id = "nt-toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 3000);
  }

  // ---------- the sheet ----------
  const recentTags = () => {
    const seen = new Map();
    for (const n of all()) for (const t of n.body.match(/#[A-Za-z0-9_]+/g) || []) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    return [...seen.values()].slice(0, 8);
  };
  function open(pid) {
    if (N.sheet || !ready()) return;
    let ids = pid ? [pid] : [];
    if (!ids.length) { const last = all()[0]; if (last && Date.now() - new Date(last.created_at) < 6 * HOUR) ids = last.player_ids.slice(); }
    const el = document.createElement("div"); el.id = "nt-sheet";
    el.innerHTML = `<div class="nt-card" role="dialog" aria-label="New note">
      <div class="nt-top"><button type="button" data-nt="cancel">Cancel</button><b>New note</b><button type="button" class="nt-save" data-nt="save" disabled>Save</button></div>
      <div class="nt-chips" id="nt-on"></div><div class="nt-chips" id="nt-sug"></div>
      <div id="nt-find" hidden><input type="search" id="nt-q" placeholder="Player name" autocomplete="off"><div class="nt-chips" id="nt-hits"></div></div>
      <textarea id="nt-text" rows="3" maxlength="2000" placeholder="What did you see? Use # for a tag"></textarea>
      <div class="nt-chips" id="nt-tags"></div></div>`;
    document.body.appendChild(el);
    N.sheet = { el, ids };
    const ta = el.querySelector("#nt-text"), q = el.querySelector("#nt-q");
    const chip = (i, on) => `<button type="button" class="nt-chip ${on ? "on" : ""}" data-nt="${on ? "drop" : "add"}" data-id="${esc(i)}">${face(i)}${esc(short(i))} <b>${on ? "×" : "+"}</b></button>`;
    const draw = () => {
      const s = N.sheet;
      el.querySelector("#nt-on").innerHTML = s.ids.map((i) => chip(i, true)).join("");
      const sug = suggest(s.ids);
      el.querySelector("#nt-sug").innerHTML = `${sug.length ? "<span>Also about?</span>" : s.ids.length ? "" : "<span>Who is it about?</span>"}${sug.map((i) => chip(i, false)).join("")}<button type="button" class="nt-chip" data-nt="find">Other player</button>`;
      el.querySelector("#nt-tags").innerHTML = recentTags().map((t) => `<button type="button" class="nt-chip" data-nt="tag" data-tag="${esc(t)}">${esc(t)}</button>`).join("");
      el.querySelector(".nt-save").disabled = !(ta.value.trim() && s.ids.length);
    };
    const vv = window.visualViewport;
    const fit = () => { if (!vv) return; el.style.height = vv.height + "px"; el.style.top = vv.offsetTop + "px"; };
    if (vv) { vv.addEventListener("resize", fit); vv.addEventListener("scroll", fit); fit(); }
    const close = () => { if (vv) { vv.removeEventListener("resize", fit); vv.removeEventListener("scroll", fit); } if (el.contains(document.activeElement)) document.activeElement.blur(); el.remove(); N.sheet = null; paint(); }; // blur first: iPhone skips focusout for a removed field, so the keyboard guard (glass.js) would not run
    el.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) e.preventDefault(); }); // taps on chips keep the keyboard up
    el.addEventListener("input", (e) => {
      if (e.target === q) {
        const v = q.value.trim().toLowerCase();
        el.querySelector("#nt-hits").innerHTML = v.length < 2 ? "" : D.players.filter((p) => p.name.toLowerCase().includes(v) && !N.sheet.ids.includes(p.id)).slice(0, 5).map((p) => chip(p.id, false)).join("");
      } else el.querySelector(".nt-save").disabled = !(ta.value.trim() && N.sheet.ids.length);
    });
    el.addEventListener("click", (e) => {
      const b = e.target.closest("[data-nt]"); if (!b) return;
      const a = b.dataset.nt, s = N.sheet;
      if (a === "cancel") close();
      else if (a === "add") { s.ids.push(b.dataset.id); el.querySelector("#nt-find").hidden = true; q.value = ""; el.querySelector("#nt-hits").innerHTML = ""; draw(); ta.focus(); }
      else if (a === "drop") { s.ids = s.ids.filter((i) => i !== b.dataset.id); draw(); }
      else if (a === "find") { el.querySelector("#nt-find").hidden = false; q.focus(); }
      else if (a === "tag") { ta.value = `${ta.value.replace(/\s*$/, "")}${ta.value.trim() ? " " : ""}${b.dataset.tag} `; draw(); ta.focus(); }
      else if (a === "save") { const body = ta.value.trim(), ids = s.ids.slice(0, 12); if (!body || !ids.length) return; close(); save(body, ids).catch((err) => { console.error("note save failed", err); toast("Kept on this phone; it will send later."); }); }
    });
    draw(); paint(); ta.focus();
  }
  document.addEventListener("click", (e) => {
    const add = e.target.closest && e.target.closest("[data-nt-add]");
    if (add && N.owner) { open(add.dataset.ntAdd || ((location.hash || "").split("/")[1] === "player" ? location.hash.split("/")[2] : "")); return; }
    const del = e.target.closest && e.target.closest("[data-nt-del]");
    if (del && N.owner) {
      const id = del.dataset.ntDel;
      if (N.delId !== id) { N.delId = id; paint(); return; }
      N.delId = null; setPend(pend().filter((x) => x.row.id !== id));
      ACC().db(`/rest/v1/game_notes?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => { if (r.ok) N.list = N.list.filter((n) => n.id !== id); else toast("Not deleted: no connection."); paint(); });
    }
  });

  // ---------- who sees it ----------
  async function check() {
    const uid = ACC() && ACC().signedIn() ? ACC().user().id : null;
    if (uid === N.uid) return;
    N.uid = uid; N.owner = false; N.list = []; N.loaded = false; paint();
    if (!uid) return;
    const r = await ACC().db("/rest/v1/rpc/is_admin", { method: "POST", body: {}, timeoutMs: 12000, retries: 1 });
    if (N.uid !== uid) return;
    if (!r.ok) { N.uid = null; return; } // couldn't ask: stay hidden and try again later
    N.owner = r.data === true;
    if (N.owner) { paint(); await flush(); await load(); }
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { check(); flush().then(paint); } });
  window.addEventListener("hashchange", () => setTimeout(() => { paint(); if (pend().length) flush().then(paint); }, 0));
  window.addEventListener("online", () => { check(); flush().then(load); }); // signal came back: send what is waiting
  if (ACC()) { ACC().onChange(() => { check(); }); check(); }
  window.STIX_NOTES = { after: paint, _t: { gameFor, suggest, save, open, N } };
})();
