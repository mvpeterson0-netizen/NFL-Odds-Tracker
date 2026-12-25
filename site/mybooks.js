"use strict";
// My books (Michael 2026-12-24): a signed-in user can pick any number of sportsbooks on the Account page and see only their lines on the
// Board, player pages and outlier pop-ups. Never required: with none picked, everything looks the way it does for everyone else.
// Display only: grading, Signals, Results and Arbitrage keep the app's own lines. The choice is saved on this device (like duo mode).
// Now = the book's row in D.books (every run); past weeks and this week's moves = data/books/<book>.json (pipeline/book_files.py),
// loaded only for the picked books. A week the book had no line stays blank; another book's line is never put in its place.
(function () {
  // Order = which book's number leads when several are picked: DraftKings, then FanDuel, then the rest.
  const BOOKS = [["draftkings", "DraftKings", "DK"], ["fanduel", "FanDuel", "FD"], ["betmgm", "BetMGM", "MGM"], ["betrivers", "BetRivers", "BR"],
    ["hardrockbet", "Hard Rock", "HR"], ["ballybet", "Bally Bet", "Bally"], ["novig", "Novig", "Novig"], ["kalshi", "Kalshi", "Kalshi"]];
  const NAME = Object.fromEntries(BOOKS.map((b) => [b[0], b[1]])), SHORT = Object.fromEntries(BOOKS.map((b) => [b[1], b[2]]));
  const KEY = "stix_books", FILES = {};
  const signedIn = () => { const a = window.STIX_ACCOUNT; return !!(a && a.signedIn && a.signedIn()); };
  const saved = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const list = () => { if (!signedIn()) return []; const s = saved(); return BOOKS.map((b) => b[0]).filter((b) => s.includes(b)); };
  const on = () => list().length > 0;
  const has = (book) => { const l = list(); return !l.length || l.includes(book); };

  function load() {
    for (const b of list()) {
      const f = FILES[b];
      if (f && f.at === D.generated_utc) continue;
      const cur = (FILES[b] = { at: D.generated_utc, p: f ? f.p : null });
      fetch(`data/books/${b}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((j) => { cur.p = j.p; memo = {}; if (/^#\/(board|player)|^#?\/?$/.test(location.hash || "")) draw(); })
        .catch((e) => { console.warn(`${b} lines not loaded`, e); if (!cur.p) cur.p = {}; cur.at = ""; });
    }
  }
  function draw() { const y = window.scrollY; render(); window.scrollTo(0, y); }

  // [line, over, under, captured] a book is offering now for a game that has not started, else null.
  function live(book, gid, pid, mid) {
    const g = (D.books || {})[gid]; if (!g) return null;
    const k = book === "kalshi" ? ((g.k || {})[pid] || {})[mid] : null, r = k || (((g.p || {})[pid] || {})[mid] || []).find((x) => x[0] === book);
    return r ? [r[1], r[2], r[3], k ? g.kcap : g.cap] : null;
  }
  // The player-week's market with the line of the first picked book that has one.
  function own(pid, r, mid, m) {
    const out = { ...m, mine: true, line: null, book: "", op: null, up: null, lstat: "none", live: false, snaps: null, chk: null, first: null, hist: null, alt: null, g3: null, res: null, cap: null };
    const open = !r.final && Date.parse(r.ko) > Date.now();
    for (const b of list()) {
      const f = (((FILES[b] || {}).p || {})[pid] || {})[mid] || {}, q = open && (D.books || {})[r.gid] ? live(b, r.gid, pid, mid) : null;
      const line = open && (D.books || {})[r.gid] ? (q ? q[0] : null) : (f.w || {})[r.wk];
      if (line == null) continue;
      const h = f.h && !r.final ? f.h : null;
      Object.assign(out, { line, book: NAME[b], lstat: "ok", live: !r.final, op: q ? q[1] : null, up: q ? q[2] : null, cap: q ? q[3] : h ? h[h.length - 1][0] : null, hist: h });
      if (h) out.chk = h.filter((x, i) => i < h.length - 1 || x[1] !== line).map(([cap, v]) => ({ t: "chk", label: "Line", cap, line: v, book: NAME[b] }));
      if (m.act != null && r.final) out.res = m.res === "void" ? "void" : m.act > line ? "over" : m.act < line ? "under" : "push";
      break;
    }
    return out;
  }
  let memo = {}, memoKey = "";
  function rows(pid) {
    const base = D.rows[pid] || [];
    if (!on()) return base;
    load();
    const k = `${D.generated_utc}|${list().join()}`;
    if (k !== memoKey) { memo = {}; memoKey = k; }
    return memo[pid] || (memo[pid] = base.map((r) => ({ ...r, m: Object.fromEntries(Object.entries(r.m || {}).map(([mid, m]) => [mid, own(pid, r, mid, m)])) })));
  }
  const row = (pid, wk) => rows(pid).find((r) => r.wk === wk);
  // The line a pick is saved at, when his next game's number comes from a picked book.
  function offer(pid, mid, r) {
    if (!on()) return undefined;
    const m = ((row(pid, r.wk) || {}).m || {})[mid];
    return m && m.lstat === "ok" ? { line: m.line, op: m.op, up: m.up, book: m.book, src: "Latest line", cap: m.cap } : null;
  }

  // Board: whose lines these are. A player the leading book has no line for shows the next picked book's, with its name beside his spot.
  const bar = () => { const l = list(); return l.length ? `<div class="mb-bar"><b>${esc(NAME[l[0]])} lines</b><a href="#/account">My books (${l.length})</a></div>` : ""; };
  const tag = (book) => (on() && book && book !== NAME[list()[0]] ? ` <i class="mb-tag">${esc(SHORT[book] || book)}</i>` : "");

  function panel() {
    const s = saved();
    return `<div class="panel mb"><h3>My books</h3><div class="body"><p class="muted">Optional. Pick any number to see only their lines. Pick none to see every book.</p>
      ${BOOKS.map(([id, name]) => `<button type="button" class="mb-row" role="checkbox" aria-checked="${s.includes(id)}" data-mybook="${id}"><span>${name}</span><i aria-hidden="true"></i></button>`).join("")}
      <p class="muted small">Used on the Board and player pages, on this device. Signals, Results and Arbitrage don't change.</p></div></div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-mybook]"); if (!b) return;
    const id = b.dataset.mybook, s = saved(), next = s.includes(id) ? s.filter((x) => x !== id) : s.concat(id);
    try { next.length ? localStorage.setItem(KEY, JSON.stringify(next)) : localStorage.removeItem(KEY); } catch (err) { return; } // storage blocked: nothing changes
    b.setAttribute("aria-checked", String(next.includes(id)));
    memo = {}; if (next.length) load();
  });

  window.STIX_MYBOOKS = { list, on, has, rows, row, offer, bar, tag, panel, name: (b) => NAME[b] || b };
})();
