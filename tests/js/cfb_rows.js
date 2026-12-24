// Test helper (not part of the site): runs the app's own site/cfb.js buildRows on lines given on stdin and prints
// one entry per row, so tests/test_cfb_board.py can check pipeline/cfb_board.py gives the same answer.
// stdin: {"games": [cfb_games rows], "lines": [cfb_lines rows], "board": [cfb_board rows, optional]}. stdout: [{game_id, market, player_key, player_name, kind, books}].
"use strict";
const fs = require("fs"), path = require("path");
const input = JSON.parse(fs.readFileSync(0, "utf8"));
global.window = { matchMedia: () => ({ matches: false }) };
global.document = { addEventListener() {} };
global.location = { hash: "" };
global.render = () => {};
window.STIX_CFB_PICKS = null;
new Function("window", "document", "location", fs.readFileSync(path.join(__dirname, "../../site/cfb.js"), "utf8"))(window, document, location);
const X = window.STIX_CFB, C = X._state;
C.games = input.games;
const weeks = [...new Set(input.games.map((g) => g.week))];
for (const w of weeks) {
  const ids = new Set(input.games.filter((g) => g.week === w).map((g) => g.game_id));
  C.weekData[w] = { board: (input.board || []).filter((b) => ids.has(b.game_id)),
    lines: input.lines.filter((l) => ids.has(l.game_id)).sort((a, b) => a.id - b.id), results: [] };
}
const out = [];
for (const w of weeks) for (const r of X.rowsFor(w)) {
  out.push({ game_id: r.g.game_id, market: r.mk.id, player_key: r.key, player_name: r.name, kind: r.kind,
    books: r.books.map((b) => ({ book: b.book, line: b.line, over_price: b.over_price, under_price: b.under_price, captured_utc: b.captured_utc })) });
}
process.stdout.write(JSON.stringify(out));
