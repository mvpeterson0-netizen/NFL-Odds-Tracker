"use strict";
// Frozen rule ledger export (More+ > Frozen rules, site/ledger.html). Loads the built site in a headless browser, asks the app's own
// rule code (research.js analyze) for every graded bet of every frozen rule, sorts them into before-forward / forward by the rules in
// claude/frozen-signal-register.md, and writes site/data/ledger.json. It re-implements no rule: the bets are exactly what the Signals
// pages show. Display data only: nothing in data/ or the pipeline is touched. Usage: node tools/ledger_export.js [siteDir] [outFile]
// Needs `playwright` or `playwright-core`; set LEDGER_CHROME to a Chrome/Chromium binary to use it instead of a bundled one.
const http = require("http"), fs = require("fs"), path = require("path");
const SITE = path.resolve(process.argv[2] || path.join(__dirname, "../site"));
const OUT = path.resolve(process.argv[3] || path.join(SITE, "data/ledger.json"));
let pw; try { pw = require("playwright"); } catch { pw = require("playwright-core"); }

// Rule order = oldest freeze first. [register id, app signal id, live-site name, frozen label, frozen CT time, first forward week, extra kickoff cutoff (UTC) or null]
// Freeze times are from claude/frozen-signal-register.md. A rule frozen part-way through a week also counts that week's games
// kicking off at or after the cutoff (Michael 2026-12-01: Sunday Nov 29, 00:00 Central, for rules frozen Nov 27 and 28).
const SUN = "2026-11-29T06:00:00Z";
const RULES = [
  ["QB-R4", "qbr4", "QB Rush · Line 25", "Nov 12", "2026-11-12 21:59", 11, null],
  ["QB-R1", "qbr1", "QB Rush · avg 25", "Nov 12", "2026-11-12 21:59", 11, null],
  ["QB-R2", "qbr2", "QB Rush · Line +5", "Nov 12", "2026-11-12 21:59", 11, null],
  ["SC1", "sc1", "Game Script · WR/TE", "Nov 12", "2026-11-12 21:59", 11, null],
  ["SC2", "sc2", "Game Script · RB", "Nov 12", "2026-11-12 21:59", 11, null],
  ["CM1-TE", "cm1te", "Line Lag · TE", "Nov 12", "2026-11-12 21:59", 11, null],
  ["CM1-20", "cm120", "Line Lag · All", "Nov 12", "2026-11-12 21:59", 11, null],
  ["QBCH", "qbch", "QBCH", "Nov 12", "2026-11-12 22:00", 11, null],
  ["L9", "l9", "3 Overs", "Nov 12", "2026-11-12 22:24", 11, null],
  ["S03", "s03", "Rising 3", "Nov 12", "2026-11-12 22:24", 11, null],
  ["SP1", "sp1", "Big Dog · Yds", "Nov 12", "2026-11-12 22:24", 11, null],
  ["SP2", "sp2", "Big Dog · Catch", "Nov 12", "2026-11-12 22:24", 11, null],
  ["SP3", "sp3", "SP3", "Nov 12", "2026-11-12 22:24", 11, null],
  ["SP5", "sp5", "Lil Dog", "Nov 12", "2026-11-12 22:24", 11, null],
  ["SY-YPC", "syypc", "Low YPC · Spike", "Nov 16", "2026-11-16 17:05", 11, null],
  ["SY-R25", "sy25", "SY-R25", "Nov 16", "2026-11-16 17:05", 11, null],
  ["SY-NL", "synl", "SY-NL", "Nov 16", "2026-11-16 17:05", 11, null],
  ["FH-R30", "fhr30", "1st Half · +30%", "Nov 16", "2026-11-16 17:05", 11, null],
  ["FH-NL", "fhnl", "1st Half · No Long", "Nov 16", "2026-11-16 17:05", 11, null],
  ["BL-200", "bl200", "Big Beat", "Nov 16", "2026-11-16 17:05", 11, null],
  ["NL-U20", "nlu20", "NL-U20", "Nov 16", "2026-11-16 17:05", 11, null],
  ["SY-c40", "syc40", "Low YPC · N=40", "Nov 24", "2026-11-24 19:11", 12, null],
  ["SY-L45+", "syl45", "Low YPC · 45+", "Nov 24", "2026-11-24 19:11", 12, null],
  ["GR1", "gr1", "GR1", "Nov 24", "2026-11-24 21:54", 12, null],
  ["SP6", "sp6", "SP6", "Nov 24", "2026-11-24 21:54", 12, null],
  ["TR-UP3", "tr3", "TR-UP3 · All", "Nov 26", "2026-11-26 06:43", 12, null],
  ["TR-UP3-R", "tr3r", "TR-UP3 · Line +10%", "Nov 26", "2026-11-26 06:43", 12, null],
  ["Catch ↑", "rrwt", "Catch ↑", "Nov 27", "2026-11-27 13:43", 13, SUN],
  ["GR1-D", "gr1d", "GR1-D", "Nov 27", "2026-11-27 13:56", 13, SUN],
  ["RP1", "rp1", "Price 130-149", "Nov 27", "2026-11-27 18:51", 13, SUN],
  ["NQB-2", "nqb2", "New QB · Start 1–2", "Nov 28", "2026-11-28 19:43", 13, SUN],
  ["NQB-1", "nqb1", "New QB · Start 1", "Nov 28", "2026-11-28 19:43", 13, SUN],
  ["WX-W", "wx18", "WX · Wind 18+", "Nov 28", "2026-11-28 20:55", 13, SUN],
  ["WX-R", "wxr3", "WX · Rain 0.3+", "Nov 28", "2026-11-28 20:55", 13, SUN],
  ["CU-aDOT", "cuadot", "Catch ↑+ · aDOT", "Dec 1", "2026-12-01 21:14", 13, null],
  ["CU-WOPR", "cuwopr", "Catch ↑+ · WOPR", "Dec 1", "2026-12-01 21:14", 13, null],
  ["YAC-LD", "yacs", "YAC Spike", "Dec 14", "2026-12-14 19:46", 15, null],
  ["CQ-CRIT", "cqcrit", "Called Out", "Dec 31", "2026-12-31 06:30", 17, null],
  ["CQ-RBPLAY", "cqrb", "RB Cleared", "Dec 31", "2026-12-31 06:30", 17, null],
];
// A rule is on the front page when its tile is on the Signals page, otherwise an indicator. Read from the app's own tile list each run.
const QBR = new Set(["qbr4", "qbr1", "qbr2"]);

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((q, s) => {
      let f = path.join(SITE, decodeURIComponent(q.url.split("?")[0])); if (f.endsWith(path.sep)) f += "index.html";
      if (!f.startsWith(SITE)) { s.statusCode = 403; return s.end(); }
      fs.readFile(f, (e, b) => { if (e) { s.statusCode = 404; return s.end(); } s.end(b); });
    }).listen(0, "127.0.0.1", () => res(srv));
  });
}
(async () => {
  const srv = await serve(), port = srv.address().port;
  const b = await pw.chromium.launch({ args: ["--no-sandbox"], ...(process.env.LEDGER_CHROME ? { executablePath: process.env.LEDGER_CHROME } : {}) });
  try {
    const p = await b.newPage();
    await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort()); // site files only; no analytics, fonts or database calls
    await p.goto(`http://127.0.0.1:${port}/index.html`);
    await p.waitForFunction(() => typeof D !== "undefined" && D && D.games && window.STIX_RESEARCH && window.STIX_RESEARCH.ledgerRow, null, { timeout: 90000 });
    const raw = await p.evaluate((ids) => {
      const R = window.STIX_RESEARCH, weeks = [...new Set(Object.values(D.games).filter((g) => g.final).map((g) => g.wk))].sort((a, b) => a - b);
      const tabs = R.TABS, grp = {};
      for (const id of ids) {
        const t = tabs.find((x) => x.id === id), par = tabs.find((x) => x.members && Object.values(x.members).includes(id));
        grp[id] = (par ? par.page === "ind" || par.moved : t.page === "ind" && !t.front) ? "ind" : "front"; // qbr* tiles (page "old") sit on the Signals page via the qbru tile
      }
      const bets = {};
      for (const id of ids) bets[id] = weeks.flatMap((w) => R.analyze(id, w).filter((x) => x.out !== "push").map(R.ledgerRow));
      return { weeks, grp, bets, gen: D.generated_utc, cw: D.current_week };
    }, RULES.map((r) => r[1]));
    const rules = RULES.map(([id, app, name, frozen, frozenAt, fwdFrom, cut]) => {
      const bets = {}, found = {}, pre = [0, 0, 0]; const cutMs = cut ? Date.parse(cut) : null;
      for (const r of raw.bets[app]) {
        const [pid, mid, nm, stat, game, pos, side, line, price, act, u, win, note, ko, wk] = r;
        const fwd = wk >= fwdFrom || (cutMs != null && ko && Date.parse(ko) >= cutMs);
        if (fwd) (bets[wk] = bets[wk] || []).push([pid, mid, nm, stat, game, pos, side, line, price, act, +u.toFixed(4), win, note]);
        else {
          pre[win ? 0 : 1]++; pre[2] += u;
          // Coach quote signals also keep the bets of the games they were found on, for the Week summary (Michael 2026-12-31). Never counted as forward.
          if (app.startsWith("cq")) (found[wk] = found[wk] || []).push([pid, mid, nm, stat, game, pos, side, line, price, act, +u.toFixed(4), win, note]);
        }
      }
      return { id, app, name, frozen, frozenAt, fwdFrom, grp: raw.grp[app], pre: [pre[0], pre[1], +pre[2].toFixed(2)], bets, partial: cut ? [fwdFrom - 1] : [], ...(app.startsWith("cq") ? { found } : {}) };
    });
    const last = raw.weeks[raw.weeks.length - 1];
    const out = { generated_utc: raw.gen || null, reportWeek: last, weeks: raw.weeks.filter((w) => w >= 11), rules, notShown: ["L10", "SP4"] };
    // Guard: never replace a good file with an empty or broken one (the page then keeps showing the last good file).
    const total = rules.reduce((a, r) => a + r.pre[0] + r.pre[1] + Object.values(r.bets).flat().length, 0);
    if (rules.length !== RULES.length || !last || total < 1000 || rules.some((r) => !r.pre[0] && !r.pre[1] && !Object.keys(r.bets).length && r.fwdFrom <= last)) throw new Error(`export looks wrong (${rules.length} signals, ${total} bets); not written`);
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT + ".tmp", JSON.stringify(out)); fs.renameSync(OUT + ".tmp", OUT);
    console.log(`ledger: ${rules.length} signals, weeks ${out.weeks.join(",")}, ${rules.reduce((a, r) => a + Object.values(r.bets).flat().length, 0)} forward bets -> ${OUT}`);
  } finally { await b.close(); srv.close(); }
})().catch((e) => { console.error("ledger export failed:", e.message); process.exit(1); });
