"use strict";
// Grid (Board page switch, NFL side, #/grid). UI only: it reads data the Board already loads (slots, rows, games, defrank)
// and changes nothing in the pipeline or the stored data. One market at a time; each team is one row of cells (QB1, RB1,
// RB2, WR1, WR2, WR3, TE1) with the player's last name, this week's line and the change from his previous game's line.
// Cells are tinted by the opponent's defense strength against that position in the picked market (same top-quarter /
// bottom-quarter rule as the Board's Opp D rank), with the rank in the cell's top corner.
(function () {
  const MINUS = "\u2212";
  const GV = { mk: "rec_yds" };
  const ORDER = ["rec_yds", "rec", "rush_yds", "rush_att", "pass_yds", "pass_att", "pass_cmp"];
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

  function cell(slot, s, id, pos) {
    if (!s) return `<div class="gd-c none"><span class="gd-s">${slot}</span><span class="gd-l">${MINUS}</span></div>`;
    const md = mdef(id), applies = md && md.pos.includes(pos);
    const href = `#/player/${esc(s.pid)}`;
    if (!applies) return `<a class="gd-c dim" href="${href}" title="${esc(s.name)}: no ${esc(md ? md.label : "")} line for this position"><span class="gd-s">${slot}</span><span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l">${MINUS}</span></a>`;
    const r = rowFor(s.pid, S.wk), m = r && r.m ? r.m[id] : null, L = lineOf(m);
    if (!L) return `<a class="gd-c" href="${href}" title="${esc(s.name)}: no line posted yet"><span class="gd-s">${slot}</span><span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l gd-na">${MINUS}</span></a>`;
    const pv = prevLine(s.pid, S.wk, id), chg = pv == null ? null : L.v - pv;
    const tint = rankCls(m) ? ` ${rankCls(m)}` : "";
    const rk = m && m.drk != null && m.dn >= 1 ? ordinal(m.drk) : "";
    const tip = `${s.name}: ${L.pend ? "latest snapshot " : ""}line ${num(L.v)}${pv != null ? `, last game's line ${num(pv)}` : ""}${m && m.drk != null ? `, opponent defense rank ${m.drk} of ${m.dof}` : ""}`;
    return `<a class="gd-c${tint}${L.pend ? " pend" : ""}" href="${href}" title="${esc(tip)}"><span class="gd-s">${slot}${rk ? `<b class="gd-r">${rk}</b>` : ""}</span>` +
      `<span class="gd-n">${esc(lastName(s.name))}</span><span class="gd-l${String(num(L.v)).length > 4 ? " w" : ""}">${esc(num(L.v))}</span><span class="gd-d">${chg == null ? "" : chg === 0 ? "0" : sg(chg)}</span></a>`;
  }

  function teamBlock(gid, team, opp, home) {
    const slots = slotsFor(S.wk).filter((s) => s.team === team);
    const by = (n) => slots.find((s) => s.slot === n);
    const cells = COLS.map((c) => cell(c, by(c), GV.mk, c.slice(0, 2))).join("");
    return `<div class="gd-team"><div class="gd-th"><b>${esc(team)}</b><span class="muted">${home ? "vs" : "@"} ${esc(opp)}</span></div><div class="gd-row">${cells}</div></div>`;
  }

  function tabs() {
    return `<div class="tv-tabs" role="group" aria-label="Market">` + ORDER.map((id) => `<button type="button" class="tv-tab${id === GV.mk ? " on" : ""}" data-gdmk="${id}" aria-pressed="${id === GV.mk}">${esc(mdef(id).label)}</button>`).join("") + `</div>`;
  }

  function view() {
    const wk = S.wk;
    if (S.game && !(D.games[S.game] && D.games[S.game].wk === wk)) S.game = "";
    const head = `${boardSwitch("grid")}${gameBar(wk)}${weekSlider(wk)}${tabs()}`;
    let gs = gamesFor(wk).sort((a, b) => (a[1].final ? 1 : 0) - (b[1].final ? 1 : 0));
    if (S.game) gs = gs.filter(([id]) => id === S.game);
    if (!gs.length) return `<div class="tv gd" id="gd">${head}<p class="muted pad">No games found for week ${wk}.</p></div>`;
    let h = "";
    for (const [gid, g] of gs) {
      h += `<section class="gd-game"><div class="gd-gh"><b>${esc(g.away)} @ ${esc(g.home)}</b><span class="muted">${g.final ? "Final" : esc(fmtTime(g.ko))}</span></div>` +
        teamBlock(gid, g.away, g.home, false) + teamBlock(gid, g.home, g.away, true) + `</section>`;
    }
    const key = `<div class="gd-key muted">Opp D <span class="gd-sw"><i class="tough"></i><i></i><i class="easy"></i></span></div>`;
    return `<div class="tv gd" id="gd">${head}${key}${h}</div>`;
  }

  function bind() {
    const root = document.getElementById("gd"); if (!root) return;
    root.querySelectorAll("[data-gdmk]").forEach((b) => b.addEventListener("click", () => { if (GV.mk !== b.dataset.gdmk) { GV.mk = b.dataset.gdmk; render(); } }));
    const strip = root.querySelector(".tv-tabs"), on = strip && strip.querySelector(".tv-tab.on");
    if (on) strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
  }

  window.STIX_GRID = { view, bind };
})();
