"use strict";
// Anytime touchdowns (Michael 2026-12-24): the data behind the Board's TD tab, and the TD page of a player.
// data/td.json (pipeline/td.py): each player's touchdowns and red-zone carries + targets by week, every book's last price before kickoff,
// touchdowns each defense has allowed by position, and bet-slip links. Loaded the first time it is needed. Nothing is guessed: a game
// without published play-by-play shows a dash.
(function () {
  const MINUS = "\u2212";
  const BOOKS = [["draftkings", "DraftKings", "DK", "dk"], ["fanduel", "FanDuel", "FD", "fd"], ["betmgm", "BetMGM"], ["betrivers", "BetRivers"], ["hardrockbet", "Hard Rock"], ["ballybet", "Bally Bet"], ["novig", "Novig"]];
  const LINK = { dk: /^https:\/\/sportsbook\.draftkings\.com\/\?outcomes=[^&#]+$/, fd: /^https:\/\/sportsbook\.fanduel\.com\/addToBetslip\?/ };
  let T = null, stamp = null, failed = false;
  function load() {
    if (stamp === D.generated_utc) return;
    stamp = D.generated_utc;
    fetch("data/td.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
      .then((j) => { const first = !T; T = j; T.set = new Set(j.games); failed = false; if (first) redraw(); window.dispatchEvent(new CustomEvent("stix:td-loaded")); })
      .catch((e) => { console.warn("touchdown data not loaded", e); stamp = null; if (!T && !failed) { failed = true; redraw(); } });
  }
  function redraw() {
    const on = document.querySelector("[data-tdwait]"); if (!on) return;
    const y = window.scrollY; render(); window.scrollTo(0, y);
  }
  const wait = () => `<p class="muted small gmb-none" data-tdwait>${failed ? "Touchdown data could not be loaded. Try refreshing." : "Loading touchdown prices…"}</p>`;
  const prob = (o) => (o < 0 ? -o / (100 - o) : 100 / (100 + o));
  const fmt = (o) => (o > 0 ? "+" : MINUS) + Math.abs(o);
  const books = () => { const M = window.STIX_MYBOOKS; return BOOKS.filter((b) => !M || M.has(b[0])); };
  const at = (pid, wk) => ((((T || {}).players || {})[pid] || {}).o || {})[wk] || {};
  // The price shown for a week: DraftKings, else FanDuel; with My books on, the first picked book that has one.
  function price(pid, wk) {
    const o = at(pid, wk), M = window.STIX_MYBOOKS;
    for (const b of M && M.on() ? books() : BOOKS.slice(0, 2)) if (o[b[0]] != null) return o[b[0]];
    return null;
  }
  // [touchdowns, red-zone carries + targets] of a finished game he played, null when it is not published or he did not play.
  // While nflverse has not published a finished or live game yet, the box score gives the touchdowns alone.
  function got(pid, r) {
    if (!r) return null;
    if (r.played === true && r.final && T.set.has(gidOf(r))) return (T.players[pid] && (T.players[pid].w || {})[r.wk]) || [0, 0];
    const L = window.STIX_LIVE, v = L && L.stat ? L.stat(r.gid, r.team || playerById[pid].team, playerById[pid].name, "tds") : null;
    return v == null ? null : [v, null];
  }
  const gidOf = (r) => r.gid;
  // Touchdowns for grading a saved pick: published play-by-play only (never the live box score); null until then.
  function official(pid, r) {
    load();
    return T && r && r.final && r.played === true && T.set.has(r.gid) ? ((T.players[pid] && (T.players[pid].w || {})[r.wk]) || [0, 0])[0] : null;
  }
  // Tapping a bet-slip button also saves the pick (picks.js), unless "Save to My picks" is unticked.
  document.addEventListener("click", (ev) => {
    const b = ev.target.closest && ev.target.closest("[data-tdbet]");
    if (!b || !window.STIX_PICKS) return;
    const cb = b.closest(".betbox").querySelector("#fd-save");
    if (cb && !cb.checked) return;
    try {
      const dk = b.dataset.tdbet === "draftkings";
      window.STIX_PICKS.recordBet(b.dataset.pid, "td", "o", { line: 0.5, odds: Number(b.dataset.odds), gid: b.dataset.gid, book: dk ? "DraftKings" : "FanDuel", src: dk ? "Bet on DK" : "Bet on FD" });
    } catch (err) { console.error("pick from TD bet link failed", err); }
  });

  // ---------- player page ----------
  const cur = (rows) => rows.find((r) => !r.final) || rows[rows.length - 1];
  function opp(p, r) { // where the opponent ranks in touchdowns allowed to his position, 1 = fewest
    const all = (T || {}).allowed || {}, code = (t) => (all[t] ? t : { LAR: "LA" }[t]);
    const per = (t) => (all[t] && all[t][p.pos] && all[t][p.pos][1] ? all[t][p.pos][0] / all[t][p.pos][1] : null), mine = r && per(code(r.opp));
    if (mine == null) return "";
    const v = Object.keys(all).map(per).filter((x) => x != null), rank = v.filter((x) => x < mine - 1e-9).length + 1;
    const cls = rank <= 8 ? "tough" : rank > v.length - 8 ? "easy" : "";
    return `<span class="drk ${cls}">${ordinal(rank)}</span><small>${mine.toFixed(1)} ${esc(p.pos)} TD/g</small>`;
  }
  function chart(rows, pid) {
    const W = 400, st = (W - 16) / rows.length;
    const d = rows.map((r) => ({ r, g: got(pid, r) })), top = Math.max(1, ...d.map((x) => (x.g ? x.g[0] : 0))), bh = top > 3 ? 22 : 30, base = 22 + top * bh, H = base + 24;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Touchdowns and red-zone carries plus targets by week">`;
    const last = rows.length - 1;
    d.forEach(({ r, g }, i) => {
      const x = 8 + st * i + st / 2, w = Math.min(18, st - 5);
      if ((last - i) % 2 === 0) s += `<text x="${x}" y="${H - 6}" text-anchor="middle" font-size="12" fill="var(--muted)">W${r.wk}</text>`;
      if (!g) { if (r.final) s += `<text x="${x}" y="${base - 2}" text-anchor="middle" font-size="12" fill="var(--muted)" opacity=".6">${MINUS}</text>`; return; }
      for (let k = 0; k < g[0]; k++) s += `<rect x="${x - w / 2}" y="${base - (k + 1) * bh + 3}" width="${w}" height="${bh - 3}" rx="4" fill="var(--over)" opacity=".75"/>`;
      if (!g[0]) s += `<rect x="${x - w / 2}" y="${base - 3}" width="${w}" height="3" rx="1.5" fill="var(--muted)" opacity=".5"/>`;
      if (g[1] != null) s += `<text x="${x}" y="${base - Math.max(g[0] * bh, 4) - 5}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--push)">${g[1]}</text>`;
    });
    return s + "</svg>";
  }
  function page(pid, rows) {
    load();
    if (!T) return wait();
    const c = cur(rows), open = c && !c.final && Date.parse(c.ko) > Date.now(), o = c ? at(pid, c.wk) : {}, L = (T.players[pid] || {}).l || {};
    const opt = open && window.STIX_PICKS && window.STIX_PICKS.fdOptions ? window.STIX_PICKS.fdOptions(pid, "td") : { label: "", note: "" };
    const have = books().filter((b) => o[b[0]] != null).sort((a, b) => prob(o[a[0]]) - prob(o[b[0]])), best = have[0] && prob(o[have[0][0]]);
    let h = "";
    if (open && have.length) {
      const fast = have.filter((b) => b[3] && LINK[b[3]].test(L[b[3]] || "")), pills = fast.length ? fast : have.slice(0, 2), p0 = o[pills.map((b) => b[0]).sort((a, b) => prob(o[a]) - prob(o[b]))[0]];
      h += `<div class="betbox td-bet"><div class="bethead"><span class="betlbl">To score</span><span class="muted">needs ${Math.round(prob(p0) * 100)}% to break even</span>${fast.length ? opt.label : ""}</div>${pills.map((b) => {
        const in_ = `${fmt(o[b[0]])} <span class="bk-tag">${esc(b[2] || b[1])}${fast.length ? " ↗" : ""}</span>`, cls = `betbtn${o[b[0]] === p0 ? " td-best" : ""}`;
        return fast.length ? `<a class="${cls}" href="${esc(L[b[3]])}" data-tdbet="${b[0]}" data-pid="${esc(pid)}" data-gid="${esc(c.gid)}" data-odds="${o[b[0]]}" target="_blank" rel="noopener" title="Opens ${b[1]} with this bet on the slip">${in_}</a>` : `<span class="${cls}">${in_}</span>`;
      }).join("")}${opt.note}</div>`;
    } else if (open) h += `<p class="muted small gmb-none">No touchdown price ${window.STIX_MYBOOKS && window.STIX_MYBOOKS.on() ? "at your books" : "posted"} yet.</p>`;
    h += `<div class="panel"><h3>Touchdowns by week</h3><div class="chart">${chart(rows.filter((r) => r.wk <= (c ? c.wk : 99) && (r.final || got(pid, r))), pid)}</div>
      <div class="legend td-leg"><span><i class="td-k"></i>Touchdown</span><span><b>7</b>RZ carries + tgts</span></div></div>`;
    const log = [...rows].reverse().filter((r) => !c || r.wk <= c.wk).map((r) => {
      const g = got(pid, r), pr = price(pid, r.wk), dnp = r.final && r.played === false;
      return `<div class="lt-r${r.final ? "" : " up"}${dnp ? " dnp" : ""}"><span>${r.wk}</span><span>${r.ha === "home" ? "vs" : "@"} ${esc(r.opp)}</span><span>${pr == null ? "" : fmt(pr)}</span><span>${dnp ? `<span class="lt-a">DNP</span>` : g ? `<span class="lt-a${g[0] ? " o" : ""}">${g[0]}</span>` : ""}</span><span>${g && g[1] != null ? g[1] : ""}</span><span>${r.snap == null ? "" : Math.round(r.snap) + "%"}</span></div>`;
    }).join("");
    h += `<div class="panel"><h3>Game log</h3><div class="lt td"><div class="lt-r lt-h"><span>Wk</span><span>Opp</span><span>Price</span><span>TD</span><span>RZ</span><span>Snap</span></div>${log}</div></div>`;
    if (open && have.length > 1) h += `<div class="bkbox"><div class="bk-h"><b>${window.STIX_MYBOOKS && window.STIX_MYBOOKS.on() ? "Prices at my books" : "Prices at other books"}</b><span class="muted small">${have.length} books</span></div>
      <table class="bk-t small"><thead><tr><th>Book</th><th>To score</th><th>Needs</th></tr></thead><tbody>${have.map((b) => `<tr><td>${b[1]}</td><td class="${prob(o[b[0]]) === best ? "bk-best" : ""}">${fmt(o[b[0]])}${b[0] === "novig" ? ` (${Math.round(prob(o.novig) * 100)}¢)` : ""}</td><td>${Math.round(prob(o[b[0]]) * 100)}%</td></tr>`).join("")}</tbody></table></div>`;
    return h;
  }

  window.STIX_TD = { load, official, wait, ready: () => !!T, price, got, prob, fmt, opp, page };
})();
