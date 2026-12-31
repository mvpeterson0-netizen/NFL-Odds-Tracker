// Coach usage quotes in the game log (2026-12-29, NFL side, Michael). A speaker sits next to each game that had a
// head-coach quote about the player (usage or praise) beforehand; tapping it shows the quote and a link to the video.
// Data: coach_quotes.json on the coach-quotes-data branch ({players: {pid: {week: [{c: coach, d: "YYYY-MM-DD", t: quote (optional), k: Y|N|S|P|R, s: seconds, u: url, r: 1|0|null}]}}}).
// Colors: blue = game not played yet; green = he did what he said; red = he did not; grey = not graded. Display only,
// not a signal. A quote that triggers one of the coach quote signals (D.coach_flags, the same list the signals are
// scored from) carries that signal's name. If both sources are missing, nothing changes on the page.
(function () {
  "use strict";
  // The laptop uploads this file to its own branch after each run, so new quotes appear without a site change.
  const SRC = "https://raw.githubusercontent.com/mvpeterson0-netizen/nfl-odds-tracker/coach-quotes-data/coach_quotes.json";
  let Q = null;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const SVG = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l6 5V4L7 9H3z" fill="currentColor"/><path d="M16 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const when = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "numeric", day: "numeric" });
  const tone = (list, upcoming) => upcoming ? "up" : list.some((x) => x.r === 0) ? (list.some((x) => x.r === 1) ? "na" : "no") : list.some((x) => x.r === 1) ? "yes" : "na";
  const LABEL = { Y: "Expected to play", N: "Expected to miss", S: "We'll see", P: "Bigger role", R: "Praise" };
  const clock = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  // Tapping a quote opens the video a few seconds before the words. With no quote words (t), the line says what kind of statement it was.
  const at = (x) => { if (!/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}/.test(x.u || "")) return "";
    return x.s != null ? x.u.split("&")[0] + "&t=" + Math.max(0, x.s - 3) + "s" : x.u; };
  const SIG = { cqcrit: "Called Out signal: Over", cqrb: "RB Cleared signal: rushing Under" };
  const vid = (u) => (/[?&]v=([\w-]{11})/.exec(u || "") || [])[1];
  const head = (t) => String(t || "").toLowerCase().replace(/[^a-z]/g, "").slice(0, 30);
  // This player's quotes by week: the feed's, plus every flagged quote, so the card never disagrees with the signal.
  function forPlayer(pid) {
    const by = {};
    for (const [w, list] of Object.entries((Q && Q[pid]) || {})) by[w] = list.map((x) => ({ ...x }));
    const flags = (typeof D !== "undefined" && D && D.coach_flags) || {};
    for (const id of Object.keys(SIG)) for (const [key, f] of Object.entries(flags[id] || {})) {
      const [w, p] = key.split("|");
      if (p !== pid) continue;
      const list = by[w] || (by[w] = []);
      let x = list.find((q) => vid(q.u) === vid(f.url) && head(q.t) === head(f.quote));
      if (!x) list.unshift((x = { c: f.coach, d: f.date, t: f.quote, u: f.url, r: null }));
      (x.sigs || (x.sigs = [])).push(id);
    }
    return by;
  }
  const quotes = (list) => list.map((x) => { const url = at(x), tags = (x.sigs || []).map((id) => `<span class="cq-sig ${id}">${SIG[id]}</span>`).join(""), body = `${tags}<p>${x.t ? "“" + esc(x.t) + "”" : esc(LABEL[x.k] || "Coach comment")}</p><div>${esc(x.c)}${x.d ? " · " + esc(when(x.d)) : ""}${url ? ` <b>▶ Watch${x.s != null ? " at " + clock(x.s) : ""}</b>` : ""}</div>`;
    return url ? `<a class="cq-q" href="${esc(url)}" target="_blank" rel="noopener">${body}</a>` : body; }).join("");

  function panel(row) {
    const table = row.tagName === "TR";
    const box = document.createElement(table ? "tr" : "div");
    box.className = "cq-row";
    const inner = `<div class="cq">${quotes(row.cqList)}</div>`;
    box.innerHTML = table ? `<td colspan="${row.children.length}">${inner}</td>` : inner;
    return box;
  }
  function toggle(row, btn) {
    if (row.cqBox && row.cqBox.isConnected) { row.cqBox.remove(); row.cqBox = null; }
    else { row.cqBox = panel(row); row.after(row.cqBox); }
    btn.setAttribute("aria-expanded", row.cqBox ? "true" : "false");
  }
  function mark(row, list, upcoming, cell) {
    if (row.dataset.cq) return;
    row.dataset.cq = "1";
    row.cqList = list;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cq-b " + tone(list, upcoming);
    btn.setAttribute("aria-label", "Coach quote before this game");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = SVG;
    // The row itself may replay the game on tap, so the speaker keeps its tap to itself.
    btn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); toggle(row, btn); });
    btn.addEventListener("keydown", (e) => e.stopPropagation());
    if (list.some((x) => x.sigs)) { btn.classList.add("sig"); btn.setAttribute("aria-label", "Coach quote before this game, part of a signal"); }
    cell.appendChild(btn);
    if (upcoming) toggle(row, btn); // this week's quote starts open
  }
  function decorate() {
    const m = /^#\/player\/([^/?]+)/.exec(location.hash || "");
    if (!m) return;
    const by = forPlayer(decodeURIComponent(m[1]));
    document.querySelectorAll("#app .lt-r:not(.lt-h)").forEach((row) => {
      const list = by[row.children[0].textContent.trim()];
      if (list && list.length) mark(row, list, row.classList.contains("up"), row.children[1]);
    });
    document.querySelectorAll("#app table.ptable").forEach((t) => {
      const head = t.tHead && t.tHead.rows[0];
      if (!head || head.cells[0].textContent !== "Wk" || head.cells[1].textContent !== "Opponent") return;
      [...t.tBodies[0].rows].forEach((row) => {
        if (row.className === "cq-row") return;
        const list = by[row.cells[0].textContent.trim()];
        const act = row.querySelector("td.num ~ td.num");
        if (list && list.length) mark(row, list, !!act && !act.textContent.trim(), row.cells[1]);
      });
    });
  }
  window.addEventListener("load", () => fetch(SRC, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      Q = (j && j.players) || null;
    })
    .catch(() => {})
    .then(() => {
      const app = document.getElementById("app");
      new MutationObserver(decorate).observe(app, { childList: true, subtree: true });
      decorate();
    }));
})();
