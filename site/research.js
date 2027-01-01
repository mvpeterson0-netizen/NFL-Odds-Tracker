"use strict";
// Stix Research tab: pre-built "Leads" filters, then Leads Analysis (how a rule did in a past week / game).
// Uses only data already in data.json (players' per-game rows, lines, usage; game script minutes from play-by-play).
// Original leads 1–8 plus append-only forward candidates 9–12. Candidates, not proven edges.
(function () {
  // Record shown (Michael 2027-01-01): Signals opens on All 2026; the Indicators page still opens on since-freeze.
  const RL = { tab: "t1", mk: "", gid: "", fwdBy: { main: false, ind: true }, get fwd() { return this.fwdBy[SGPAGE]; }, set fwd(v) { this.fwdBy[SGPAGE] = v; } };
  // Game script (nflverse play-by-play, built into games[gid].scr as minutes leading "l<m>" / trailing "t<m>" by each
  // margin m): a team "led big" when ahead by MARGIN+ points for at least MINUTES of the game, "trailed big" likewise.
  // Default 13+ for 30 minutes (Michael's choice); each viewer can change both on the Guide tab (saved in this browser).
  const SCRIPT_DEFAULT = { margin: 13, minutes: 30 };
  const SCRIPT_MINUTES = [10, 15, 20, 25, 30, 35, 40, 45];
  const SCRIPT = (() => {
    try { const v = JSON.parse(localStorage.getItem("stix_script") || "null"); if (v && v.margin && v.minutes) return { margin: +v.margin, minutes: +v.minutes }; } catch { /* default */ }
    return { ...SCRIPT_DEFAULT };
  })();
  function scriptMargins() {
    for (const g of Object.values(D.games)) if (g.scr && g.scr.h) return Object.keys(g.scr.h).filter((k) => k[0] === "l").map((k) => +k.slice(1)).sort((a, b) => a - b);
    return [];
  }
  // Frozen theses (claude/frozen-theses.md; rules 1–5 frozen 2026-10-28 ~10:00 PM CT, 6–8 ~10:10 PM CT, Michael's Yes).
  // The lists below apply each rule to this week's upcoming games. Never change a rule's wording or thresholds here:
  // a changed rule is a new thesis with its own record.
  const USAGE_DROP = { tshare: 5, snap: 10 }; // percentage points (his last 2 games vs his earlier games) — rule 5
  const USAGE_N = 2;                            // rule 5 is frozen with the 2-game window
  const FLAT = { count: 0.5, yds: 5, pass_yds: 10 }; // "line flat" tolerance — rule 5
  const COUNT_MKTS = ["rec", "rush_att", "pass_att", "pass_cmp"];
  const BIG_SPREAD = 7;
  const UNIVERSE = "Slotted players only (not All players extras). The signal is scored on the last line before kickoff (Weeks 1–15: the line ~3 h before); until kickoff this list uses the latest line showing, so players can join or leave as lines move.";
  // Signals page (Michael 2026-11-12): the page now holds only the "bet every time" theses from the 2026-11-11 thesis audit.
  // Each is a historical replay, not a proven edge; it is scored here on 2026 data only, with the same grading as before
  // (graded pre-game line, saved odds, 1 unit). Thresholds are the audit's; QB-R2 / QB-R4 carry a viewer toggle.
  // Not on this page yet (own PRs): CM1-TE, CM1-20 (needs prior-week QB/receiver line gap) and QBCH (needs the starter data).
  const CM_READ = `<div class="sg-sub"><b>Reading a player row:</b></div><ul class="sg-ul"><li>"QB −20yds": the QB's passing-yards line fell 20 yards vs last week.</li><li>"6 receivers −4yds": the 6 receivers' receiving-yards lines changed by 4 yards in total, all added up.</li><li>"net +16": the receivers' total minus the QB's change (−4 − (−20)), so the QB's line fell 16 yards more.</li></ul>`;
  // Late-yardage indicator wording (shared by SY-*, FH-*, BL-200, NL-U20).
  const LY_WHO = `Bet a WR's, TE's or RB's <b>receiving yards Under</b> when all of these are true:`;
  const LY_SHORT = `<li>He is a <b>short-yardage receiver</b>: before that game he averaged <b>under 10.6 yards per catch</b> over his career since 2024 (at least 20 catches).</li>`;
  const LY_SHORT40 = `<li>He is a <b>short-yardage receiver</b>: before that game he averaged <b>under 10.6 yards per catch</b> over his career since 2024, with <b>at least 40 catches</b> behind that average.</li>`;
  const LY_L45 = `<li>This week's receiving-yards line is <b>45 or higher</b>.</li>`;
  const LY_PREV = `<li>In his <b>previous game</b> he finished <b>Over</b> his receiving-yards line with <b>40 or more</b> receiving yards.</li>`;
  const LY_UP = (pct) => pct ? `<li>This week's receiving-yards line is <b>${pct}% or more higher</b> than that game's line.</li>` : `<li>This week's receiving-yards line is <b>higher</b> than that game's line.</li>`;
  const LY_NOLONG = `<li>He would <b>still have been Over</b> that line without his single longest catch.</li>`;
  const LY_FH = `<li>His <b>first-half yards alone</b> were already above that game's line.</li>`;
  const CUP_ADOT = { WR: 12.27, TE: 6.97 }, CUP_WOPR = { WR: 0.516, TE: 0.348 }; // Catch ↑+ cut-offs (frozen 2026-12-01)
  const YACS = { adot: 4, over: 20, times: 1.5 }; // YAC Spike cut-offs (frozen 2026-12-14)
  const LY_IDS = new Set(["sy25", "synl", "syc40", "syl45", "syypc", "fhr30", "fhnl", "bl200", "nlu20"]);
  // QBRu (Michael 2026-11-20): QB-R1, QB-R2 and QB-R4 combined into one tile with a 3-way toggle (same pattern as the old QB-R4 25+/40+).
  // Modes are numbered so the toggle (data-sgopt) stays numeric: 1 = 25+ (old QB-R4 at 25), 2 = avg 25 (old QB-R1), 3 = +5 (old QB-R2 at +5).
  const QBRU_LBL = { 1: "25+", 2: "avg 25", 3: "+5" };
  const TABS = [
    { id: "qbru", n: 1, side: "under", label: "QBRu", tile: "QB Rush", optTile: (v) => ({ 1: "Line 25", 2: "avg 25", 3: "Line +5" })[v], opts: [1, 2, 3], optFmt: (v) => QBRU_LBL[v], short: () => ({ 1: "QB rushing yards Under when his line is 25 or higher", 2: "QB rushing yards Under when his line is 25+ and he averaged 25+ in his last 3 games", 3: "QB rushing yards Under when his line is 5+ above his last-game line" })[RL.opt.qbru],
      title: "QB rush Under (high line, really runs, or line jump)", why: "A QB's rushing line may be set too high after a few big games, a high-rushing stretch, or a sudden raise.",
      desc: () => ({
        1: `Bet a QB's <b>rushing yards Under</b> when this week's rushing-yards line is <b>25 or higher</b>. The idea is that a few big games can inflate high QB rushing lines.`,
        2: `Bet a QB's <b>rushing yards Under</b> when both are true:<ul class="sg-ul"><li>This week's rushing-yards line is <b>25 or more</b>.</li><li>In his <b>last 3 games played</b> he averaged <b>25 or more</b> rushing yards.</li></ul><div class="sg-sub">The idea is that a QB who runs a lot gets a high line, and that line may be set too high.</div>`,
        3: `Bet a QB's <b>rushing yards Under</b> when this week's rushing-yards line is at least <b>5 yards higher</b> than his line in his previous game. The idea is that a big raise may overshoot.`,
      })[RL.opt.qbru] },
    // Combined tiles (Michael 2026-11-20): each toggle position is one of the original signals, scored exactly as before (same rule, list,
    // grading and audit numbers); the tile just shows whichever one is toggled. Info (i) opens that signal's own explanation.
    ...[
      ["cm1", 6, "CM1", ["cm1te", "cm120"], ["TE", "All"], "QB line drop, receivers' lines don't follow", "Line Lag", null, "ind"],
      ["gs", 2, "GS", ["sc2", "sc1"], ["RB", "WR/TE"], "Over after a lopsided game script", "Game Script", null, "ind"],
      ["sy", 29, "↓YPC", ["syc40", "syl45", "syypc"], ["N=40", "45+", "Spike"], "Short-yardage receiver after a big Over", "Low YPC"],
      ["fh", 32, "1H", ["fhr30", "fhnl"], ["+30%", "No Long"], "First-half Over, line raised", "1st Half", null, "ind"],
      ["su", 41, "DOG", ["sp1", "sp2"], ["Yds", "Catch"], "Team a 10+ point underdog", "Big Dog", null, null, true],
      // TR (Michael 2026-11-29): the TR-UP3 tile now shows the line-raised version first; the original (no line condition) is the "All" toggle. Both keep their own record.
      ["tr", 22, "TR-UP3", ["tr3r", "tr3"], ["Line +10%", "All"], "Target rate jumped over his last 3 games", "TR-UP3", null, null],
      ["nqb", 44, "NQB", ["nqb2", "nqb1"], ["Start 1–2", "Start 1"], "Starting QB with few starts", "New QB", null, "ind"],
      // WX tile (Michael 2026-11-28): replaces WX1 on the page. Two toggles, each its own signal and record; a player in a game with both shows under both.
      ["wx", 36, "WX", ["wx18", "wxr3"], ["Wind 18+", "Rain 0.3+"], "Outdoor game with strong wind or heavy rain", "WX", null, "ind"],
      // Catch ↑+ (Michael 2026-12-01): Catch ↑ narrowed to downfield (aDOT) or high-share (WOPR) receivers. Each toggle is its own signal and record. Forward from Wk 13.
      ["cup", 47, "Rec ↑", ["rrwt", "cuadot", "cuwopr"], ["All", "aDOT", "WOPR"], "Catches line raised (all receivers, or only downfield or high-share ones)", "Catch ↑"],
    ].map(([id, n, label, mem, lbl, what, tile, lblT, pg, spr]) => ({
      id, n, side: "under", label, tile, page: pg || undefined, spread: !!spr, optTile: (v) => (lblT || lbl)[v - 1], opts: mem.map((_, i) => i + 1), optFmt: (v) => lbl[v - 1], members: Object.fromEntries(mem.map((m, i) => [i + 1, m])), cm: id === "cm1",
      short: () => memTab(id).short(), title: `${what} (${lbl.join(" / ")})`, why: "", desc: () => memTab(id).desc(),
    })),
    // Coach quote signals (Michael 2026-12-31). Flags are in data/coach_flags.json, read before kickoff from head coach press conferences.
    { id: "cqcrit", hid: true, n: 50, side: "over", cq: true, front: true, label: "Called Out", short: () => "His head coach criticized him: bet his Overs",
      title: "Every prop Over after his head coach criticized him", why: "A public knock may be followed by a bounce-back or a point made of using him.",
      desc: () => `Bet the <b>Over</b> on every posted passing, rushing and receiving prop of a player when his <b>head coach criticized him</b> in a press conference before the game (a fumble, drop, turnover, mistake, or "he has to be better").<div class="sg-sub">Claude reads each quote before kickoff and keeps only clear criticism of that player. Touchdown props are not included.</div>` },
    { id: "cqrb", hid: true, n: 51, side: "under", cq: true, front: true, label: "RB Cleared", short: () => "His head coach said the RB will play: bet his rushing Unders",
      title: "RB rushing yards and attempts Under after his head coach says he will play", why: "Many are backs coming back from an injury who may get a lighter load than the line assumes.",
      desc: () => `Bet an RB's <b>rushing yards Under</b> and <b>rush attempts Under</b> when his <b>head coach said before the game that he will play, practice, be available or be good to go</b>.<div class="sg-sub">Picked by a word list before kickoff, with no one reading it. "We'll see" and day-to-day do not count. A quote such as "I'm hopeful for how he's going to play" does.</div>` },
    // Michael 2027-01-01: one front tile for the coach quote signals, a button for each. Same rules, lists and records as before.
    { id: "coach", n: 50, side: "under", cq: true, front: true, label: "Coach Speak", tile: "Coach Speak", opts: [1, 2], optFmt: (v) => ["RB Cleared", "Called Out"][v - 1], optTile: (v) => ["RB Cleared", "Called Out"][v - 1],
      members: { 1: "cqrb", 2: "cqcrit" }, short: () => memTab("coach").short(), title: "What his head coach said before the game", why: "", desc: () => memTab("coach").desc() },
    { id: "qbr1", page: "old", n: 1, side: "under", combo: true, label: "QB-R1", short: () => "L3 gm avg ≥25yd and line ≥25yd",
      title: "QB rushing yards → Under (rushes a lot, high line)", why: "Books may price a rushing QB's recent output too high.",
      desc: () => `Bet a QB's <b>rushing yards Under</b> when both are true:<ul class="sg-ul"><li>This week's rushing-yards line is <b>25 or more</b>.</li><li>In his <b>last 3 games played</b> he averaged <b>25 or more</b> rushing yards.</li></ul><div class="sg-sub">The idea is that a QB who runs a lot gets a high line, and that line may be set too high.</div>` },
    { id: "sc2", hid: true, n: 2, side: "under", combo: true, label: "SC2", short: () => "RB rush yd under after leading big and hitting the over",
      title: "RB rush Under after a game his team led big", why: "A rushing Over built in a game his team led may not repeat.",
      desc: () => `Bet an RB's <b>rushing yards Under</b> when all three are true:<ul class="sg-ul"><li>In his team's <b>previous game</b> it led by 7+ points on at least <b>half of its offensive plays</b> (from play-by-play).</li><li>He finished <b>Over</b> his rushing line in that game.</li><li>This week's rushing line is <b>higher</b> than that game's line.</li></ul><div class="sg-sub">The idea is that a big rushing game in a game his team led may not repeat.</div>` },
    { id: "sc1", hid: true, n: 3, side: "under", combo: true, label: "SC1", short: () => "Rec yd under after trailing big and hitting the over",
      title: "WR/TE rec yds Under after a game his team trailed big", why: "Catch-up volume may not repeat.",
      desc: () => `Bet a WR's or TE's <b>receiving yards Under</b> when all three are true:<ul class="sg-ul"><li>In his team's <b>previous game</b> it trailed by 7+ points on at least <b>half of its offensive plays</b> (from play-by-play).</li><li>He finished <b>Over</b> his receiving-yards line in that game.</li><li>This week's line is <b>higher</b> than that game's line.</li></ul><div class="sg-sub">The idea is that catch-up passing volume may not repeat.</div>` },
    { id: "cm1te", hid: true, n: 6, side: "under", combo: true, cm: true, label: "CM1-TE", short: () => "TE rec yd under when QB line drops 15+ and receivers' lines don't follow", minDrop: 15, only: "TE",
      title: "TE rec yds Under when the QB line drops but receivers' lines don't follow", why: "Books cut the QB but not his pass catchers.",
      desc: () => `Bet the TE's <b>receiving yards Under</b> when both are true:<ul class="sg-ul"><li>The QB's passing-yards line is down <b>15+</b> vs last week.</li><li>The QB's line is down at least <b>10</b> yards more than all the receivers' line changes added up.</li></ul>${CM_READ}` },
    { id: "cm120", hid: true, n: 7, side: "under", combo: true, cm: true, label: "CM1-20", short: () => "Rec yd under when QB line drops 20+ and receivers' lines don't follow", minDrop: 20, only: null,
      title: "Receiving yards Under when the QB line drops 20+ but receivers' lines don't follow", why: "Books cut the QB but not his pass catchers.",
      desc: () => `Same as CM1-TE, with two differences:<ul class="sg-ul"><li>The QB line is down <b>20+</b>.</li><li>Every qualifying receiver (WR/TE/RB) is a bet.</li></ul>${CM_READ}` },
    { id: "qbch", n: 8, page: "ind", side: "under", qbch: true, label: "QBCH", short: () => "WR/TE rec yd under when the starting QB changed",
      title: "WR/TE rec yds Under when the starting QB changed", why: "A new starting QB may mean lower passing volume or a less proven connection, while the receivers' lines still reflect the old QB.",
      desc: () => `Bet a WR's or TE's <b>receiving yards Under</b> when his team's QB this game is <b>not the QB who played the 1st quarter of its previous game</b>.<div class="sg-sub"><b>How the QBs are picked:</b></div><ul class="sg-ul"><li>Previous game: the QB with the most 1st-quarter plays (play-by-play).</li><li>This game: the QB the book has posted a passing-yards line for, so players can be flagged before kickoff.</li></ul>` },
    { id: "nqb2", hid: true, n: 44, page: "ind", side: "under", nqb: true, nqbCur: 2, nqbPrev: 4, label: "NQB-2", short: () => "WR/TE rec yds and catches Under when the QB is in his 1st or 2nd start of the year and started 3 or fewer games last year",
      // NQB (2026-11-28, Michael): the "new / inexperienced starting QB" idea, two versions behind one tile toggle. QBCH is a separate, unchanged thesis and keeps running.
      title: "WR/TE Under when the starting QB has few starts (1st or 2nd start of the year)", why: "A QB new to the job may throw less or to different targets, while the receivers' lines still reflect the team's earlier QB.",
      desc: () => `Bet a WR's or TE's <b>receiving yards Under</b> or <b>receptions Under</b> when his team's QB this game meets both:<ul class="sg-ul"><li>It is his <b>1st or 2nd start of this season</b> (he started at most 1 earlier game this year, with any team).</li><li>He started <b>3 or fewer games last season</b> (regular season).</li></ul><div class="sg-sub"><b>How starts are counted:</b></div><ul class="sg-ul"><li>This game: the QB the book has posted a passing-yards line for, so players can be flagged before kickoff.</li><li>Earlier games this season: the QB with the most 1st-quarter plays in each finished game (play-by-play).</li><li>Last season: the starting QB in nflverse's game file.</li></ul><div class="sg-sub"><b>Where it comes from:</b> found after looking at 2024, 2025 and 2026 results (a side finding of the QB-quality study), so no season is a clean test. The Start 1 toggle is the strictest cut of the same idea.</div>` },
    { id: "nqb1", hid: true, n: 45, page: "ind", side: "under", nqb: true, nqbCur: 1, nqbPrev: 1, label: "NQB-1", short: () => "WR/TE rec yds and catches Under when the QB is making his first start of the year and did not start last year",
      title: "WR/TE Under when the starting QB is on his first start of the year with no starts last year", why: "A QB new to the job may throw less or to different targets, while the receivers' lines still reflect the team's earlier QB.",
      desc: () => `Bet a WR's or TE's <b>receiving yards Under</b> or <b>receptions Under</b> when his team's QB this game meets both:<ul class="sg-ul"><li>It is his <b>first start of this season</b> (no earlier start this year, with any team).</li><li>He <b>did not start a game last season</b>.</li></ul>This includes rookies and veterans who sat out last year. It is the strictest cut of the NQB idea; the other toggle also allows a 2nd start and up to 3 starts last year.<div class="sg-sub"><b>How starts are counted:</b></div><ul class="sg-ul"><li>This game: the QB the book has posted a passing-yards line for, so players can be flagged before kickoff.</li><li>Earlier games this season: the QB with the most 1st-quarter plays in each finished game (play-by-play).</li><li>Last season: the starting QB in nflverse's game file.</li></ul><div class="sg-sub"><b>Where it comes from:</b> found after looking at 2024, 2025 and 2026 results (a side finding of the QB-quality study), so no season is a clean test.</div>` },
    { id: "qbr2", page: "old", n: 4, side: "under", label: "QB-R2", opts: [5, 7], optFmt: (v) => `+${v}`, short: () => `QB rush yd under when line is ${RL.opt.qbr2}+yd above his last-game line`,
      title: "QB rush Under when the line jumps", why: "A raised QB rushing line may overshoot.",
      desc: () => `Bet a QB's <b>rushing yards Under</b> when this week's rushing-yards line is at least <b>${RL.opt.qbr2} yards higher</b> than his line in his previous game. The toggle changes the size of the jump. The idea is that a big raise may overshoot.` },
    { id: "qbr4", page: "old", n: 5, side: "under", label: "QB-R4", opts: [25, 40], optFmt: (v) => `${v}+`, short: () => `QB rush yd under when line is ${RL.opt.qbr4}+yd`,
      title: "QB rush Under on high lines", why: "High QB rushing lines may be inflated by a few big games.",
      desc: () => `Bet a QB's <b>rushing yards Under</b> when this week's rushing-yards line is <b>${RL.opt.qbr4} or higher</b>. The toggle changes the minimum line. The idea is that a few big games can inflate high QB rushing lines.` },
    // ---- Indicator page (#/search/indicators, long-press the Signals tab): the audit's tracked indicator rules, same format ----
    { id: "l9", n: 21, page: "ind", side: "under", label: "3 Overs",
      title: "WR rec yds Under after three straight Overs", why: "A run of Overs may be priced into the next line.",
      desc: () => `Bet a WR's <b>receiving yards Under</b> when each of his <b>last 3 games played</b> finished <b>Over</b> that game's graded pre-game receiving-yards line (a push or a missing line breaks the run).` },
    { id: "tr3", hid: true, n: 22, page: "ind", side: "under", label: "TR-UP3", short: () => "Targets per snap jumped over his last 3 games",
      title: "Target rate jumped over his last 3 games → receptions / rec yds Under", why: "A sharp, sustained jump in targets per snap tends to fade, while the line is raised to match it.",
      desc: () => `Bet a WR's, TE's or RB's <b>receptions Under</b> or <b>receiving yards Under</b> when both are true:<ul class="sg-ul"><li>His <b>targets per offensive snap</b> over his <b>last 3 games played</b> is well above his rate in his earlier games this season (a gap of at least <b>2 standard errors</b>: z = (targets in the last 3 − earlier rate × snaps in the last 3) ÷ √(earlier rate × (1 − earlier rate) × snaps in the last 3)).</li><li>He has at least <b>2 earlier games</b> this season and averaged <b>15+ offensive snaps</b> a game over the last 3.</li></ul><div class="sg-sub">The idea is that a short run of extra targets per snap usually fades (about 43% of the jump carried into the next game in the replay) while the book raises the line about 18% to match. Snap counts are nflverse offensive snaps, so the signal only fires once those are posted for his earlier games.</div>` },
    { id: "tr3r", hid: true, n: 46, page: "ind", side: "under", label: "TR-UP3-R", short: () => "Targets per snap jumped over his last 3 games and the line is up 10%+",
      title: "Target rate jumped over his last 3 games and the line is raised 10%+ → receptions / rec yds Under", why: "The same target-rate jump as TR-UP3, but only when the book has already raised the line 10%+ over his earlier lines.",
      desc: () => `Bet a WR's, TE's or RB's <b>receptions Under</b> or <b>receiving yards Under</b> when all of these are true:<ul class="sg-ul"><li>His <b>targets per offensive snap</b> over his <b>last 3 games played</b> is well above his rate in his earlier games this season (a gap of at least <b>2 standard errors</b>: z = (targets in the last 3 − earlier rate × snaps in the last 3) ÷ √(earlier rate × (1 − earlier rate) × snaps in the last 3)).</li><li>He has at least <b>2 earlier games</b> this season and averaged <b>15+ offensive snaps</b> a game over the last 3.</li><li>This week's line (same market) is at least <b>10% higher</b> than the average of his lines in those earlier games (the games before his last 3; games without a saved line are skipped).</li></ul><div class="sg-sub">It is the "All" version of TR-UP3 narrowed to the bets where the book has already raised the line. The idea is that a short run of extra targets per snap fades while the line is raised to match it. In the replay the raised-line bets did better than the rest (+17.7% vs +5.7%), but that split was chosen after seeing the results.</div>` },
    { id: "s03", n: 23, page: "ind", side: "under", label: "Rising 3",
      title: "WR rec yds Under after three rising games", why: "Rising yardage may overshoot his true level.",
      desc: () => `Bet a WR's <b>receiving yards Under</b> when his receiving yards rose in each of his <b>last 3 games played</b> (strictly higher each game).` },
    { id: "sp1", hid: true, n: 24, page: "ind", side: "under", label: "SP1",
      short: () => "WR/TE/RB receiving yards Under when his team is a 10+ point underdog",
      title: "Team a 10+ point underdog → rec yds Under", why: "Big underdogs' passing games may underperform.",
      desc: () => `Bet a WR's, TE's or RB's <b>receiving yards Under</b> when his team is a <b>10+ point underdog</b> (the opponent is favored by 10 or more). ${SPREAD_NOTE}` },
    { id: "sp2", hid: true, n: 25, page: "ind", side: "under", label: "SP2",
      short: () => "WR/TE/RB receptions Under when his team is a 10+ point underdog",
      title: "Team a 10+ point underdog → receptions Under", why: "Same idea as SP1, measured in catches (largely the same games).",
      desc: () => `Bet a WR's, TE's or RB's <b>receptions Under</b> when his team is a <b>10+ point underdog</b>. ${SPREAD_NOTE}` },
    { id: "sp3", n: 26, page: "ind", side: "over", label: "SP3",
      title: "Team favored by 10+ → QB pass yds Over", why: "A heavy favorite's QB may get more drives.",
      desc: () => `Bet a QB's <b>passing yards Over</b> when his team is <b>favored by 10 or more</b>. ${SPREAD_NOTE}` },
    { id: "sp4", hid: true, n: 27, page: "ind", side: "under", label: "SP4",
      short: () => "QB passing yards Under when his team is a 10+ point underdog",
      title: "Team a 10+ point underdog → QB pass yds Under", why: "The opposite of the trailing-teams-throw-more belief; it flips sign between seasons in the audit.",
      desc: () => `Bet a QB's <b>passing yards Under</b> when his team is a <b>10+ point underdog</b>. ${SPREAD_NOTE}` },
    { id: "sp5", spread: true, n: 28, page: "ind", side: "under", label: "SP5", tile: "Lil Dog",
      title: "Team a 3 to 6.5 point underdog → rushing Under", why: "Small underdogs play from slightly behind and may run less.",
      desc: () => `Bet a QB's or RB's <b>rushing yards Under</b> when his team is a <b>3 to 6.5 point underdog</b>. ${SPREAD_NOTE}` },
    // ---- Catches Raised (2026-11-27): WR/TE receptions Under when this week's line is higher than his line at his previous game PLAYED. Slotted players (as in the replay). ----
    { id: "rrwt", hid: true, n: 42, side: "under", label: "Rec ↑", tile: "Catch ↑", short: () => "WR/TE receptions Under when the line is higher than his last game's",
      title: "WR/TE receptions Under when his line went up from his last game", why: "A raised catches line may overshoot.",
      desc: () => `Bet a WR's or TE's <b>receptions Under</b> when this week's receptions line is <b>higher</b> than his receptions line in his <b>previous game played</b>.<div class="sg-sub"><b>Where it comes from:</b> the position cut (WR and TE only; RBs left out) was chosen after seeing the 2025 and 2026 weeks 1 to 11 results, so those weeks are discovery, not a clean test. 2024 receptions, added 2026-12-13 after it was chosen, are a blind test (see the result above).</div>` },
    // ---- Late-yardage indicators (2026-11-16, Michael's picks from the 2026-11-15 late-yardage study; receiving yards, WR/TE/RB) ----
    // Historical replay picked after seeing results (see STUDY below); scored here on 2026 games, tracked forward from the day they were added.
    { id: "syc40", hid: true, n: 37, page: "ind", side: "under", label: "SY-c40", short: () => "Short-yardage receiver (40+ catches) after a big Over",
      title: "Short-yardage receiver with 40+ catches behind his average → rec yds Under", why: "A receiver with a long record of short catches who just had a big game may be priced for a repeat.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_SHORT40}${LY_PREV}${LY_UP()}</ul>` },
    { id: "syl45", hid: true, n: 38, page: "ind", side: "under", label: "SY-L45+", short: () => "Short-yardage receiver, line 45+",
      title: "Short-yardage receiver, line 45+ → rec yds Under", why: "A big line after a big game for a short-catch receiver may overshoot.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_SHORT}${LY_PREV}${LY_UP()}${LY_L45}</ul>` },
    { id: "sy25", n: 29, page: "ind", side: "under", label: "SY-R25", short: () => "Short-yardage receiver, line raised 25%+",
      title: "Short-yardage receiver, line raised 25%+ → rec yds Under", why: "A big raise for a receiver who gets his yards on short catches may overshoot.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_SHORT}${LY_PREV}${LY_UP(25)}</ul>` },
    { id: "synl", n: 30, page: "ind", side: "under", label: "SY-NL", short: () => "Short-yardage receiver, Over without his longest catch",
      title: "Short-yardage receiver who didn't need his longest catch → rec yds Under", why: "His Over came from several short catches, not one play, yet the line still went up.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_SHORT}${LY_PREV}${LY_UP()}${LY_NOLONG}</ul>` },
    { id: "syypc", hid: true, n: 31, page: "ind", side: "under", label: "SY-YPC", short: () => "Short-yardage receiver with a long-catch game",
      title: "Short-yardage receiver whose yards per catch spiked → rec yds Under", why: "A game of unusually long catches for a short-catch receiver may not repeat.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_SHORT}${LY_PREV}${LY_UP()}<li>In that game his yards per catch were at least <b>1.5 times</b> his own career average (since 2024).</li></ul>` },
    { id: "fhr30", hid: true, n: 32, page: "ind", side: "under", label: "FH-R30", short: () => "First half alone beat the line, line raised 30%+",
      title: "First-half Over, line raised 30%+ → rec yds Under", why: "A line that jumps after a game where he was already Over by halftime may overreact.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_PREV}${LY_FH}${LY_UP(30)}</ul>` },
    { id: "fhnl", hid: true, n: 33, page: "ind", side: "under", label: "FH-NL", short: () => "First half alone beat the line, Over without his longest catch",
      title: "First-half Over without his longest catch → rec yds Under", why: "He was Over early and across several catches, yet the line still went up.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_PREV}${LY_UP()}${LY_FH}${LY_NOLONG}</ul>` },
    { id: "bl200", n: 34, page: "ind", side: "under", label: "BL-3x", tile: "Big Beat", short: () => "Beat his line by 200%+",
      title: "Beat his line by 200%+ → rec yds Under", why: "A huge game may be priced as a new normal.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_PREV}${LY_UP()}<li>He <b>beat that line by 200% or more</b> (at least 3 times the line).</li></ul>` },
    { id: "nlu20", n: 35, page: "ind", side: "under", label: "NL-U20", short: () => "Longest catch under 20 yards",
      title: "Over with no catch of 20+ yards → rec yds Under", why: "A game with no long catch means the Over came from steady volume the line may now overstate.",
      desc: () => `${LY_WHO}<ul class="sg-ul">${LY_PREV}${LY_UP()}<li>His longest catch in that game was <b>under 20 yards</b>.</li></ul>` },
    // ---- Weather indicator (2026-11-24, Michael): scored on the wind measured after the game, so it can only be scored on finished games ----
    // A forecast version has not been tested. Historical replay picked after seeing results; tracked forward from the day it was added.
    { id: "wx1", hid: true, n: 36, page: "ind", side: "under", label: "WX1", short: () => "Outdoor game, wind 15+ mph at 20 min before kickoff",
      title: "Outdoor game, wind 15+ mph (read 20 min before kickoff) → pass yds, receptions or rec yds Under", why: "Strong wind may hold down the passing game, and the line may not price it in.",
      desc: () => `Bet a QB's <b>passing yards Under</b>, or a WR's, TE's or RB's <b>receptions Under</b> or <b>receiving yards Under</b>, when both are true:<ul class="sg-ul"><li>The game is <b>outdoors</b> (an open-air stadium; domes and retractable roofs are left out).</li><li>The <b>wind is 15 mph or more</b>, read about <b>20 minutes before kickoff</b>.</li></ul><div class="sg-sub"><b>How it works:</b> before the 20-minute reading exists, players in an open-air game show here as <b>Projected</b> when the stadium's forecast wind (refreshed about every 3 hours) is 15 mph or more. About 20 minutes before each kickoff the app takes one wind reading for the stadium (a weather-model forecast for the kickoff hour) and keeps it. At 15+ the players are <b>locked in</b> (you get an alert) and the record is scored on that reading; under 15 they drop off. Projected players are never scored. A game with no reading does not count. The 2025 results use the wind measured after each game, which can't be known before kickoff, so they are a replay, not a test of this version.</div>` },
    // ---- WX toggles (Michael 2026-11-28): WR and TE only (RB receiving Unders were flat in wind), receptions and receiving yards Under, open-air games.
    // Both cut-offs were chosen after seeing the results (wind 18+ beat 15-17; rain 0.3 in was set on four 2026 games). Tracked forward from Wk 13. ----
    { id: "wx18", hid: true, n: 36, page: "ind", side: "under", label: "WX-W18", short: () => "Outdoor game, wind 18+ mph (WR/TE)",
      title: "Outdoor game, wind 18+ mph → WR/TE receptions or rec yds Under", why: "Strong wind can hold down the passing game.",
      desc: () => `Under on a WR's or TE's <b>receptions</b> or <b>receiving yards</b> when an <b>outdoor</b> game has wind of <b>18+ mph</b>.${WX_HOW}` },
    { id: "wxr3", hid: true, n: 36, page: "ind", side: "under", label: "WX-R0.3", short: () => "Outdoor game, 0.3+ in of rain (WR/TE)",
      title: "Outdoor game, 0.3+ in of rain → WR/TE receptions or rec yds Under", why: "Heavy rain can hold down the passing game.",
      desc: () => `Under on a WR's or TE's <b>receptions</b> or <b>receiving yards</b> when an <b>outdoor</b> game has <b>0.3+ inches of rain</b> over its first 4 hours.${WX_HOW}<div class="sg-sub">Based on only 4 games so far.</div>` },
    // ---- Catch ↑+ members (2026-12-01, claude/receiving-metric-scan-2026-12-01.md). Catch ↑ (rrwt) plus a season-to-date receiving metric in his position's top third.
    // Season = this season's games before this one with an nflverse stat line (row.wopr set), 3+ games. Cut-offs = top third of 2025 + 2026 wk 1-8 receptions props, by position. ----
    { id: "cuadot", hid: true, n: 47, page: "ind", side: "under", label: "CU-aDOT", short: () => "Catches line raised for a downfield receiver (season aDOT top third)",
      title: "Catches line raised, high season aDOT → WR/TE receptions Under", why: "Receivers who are targeted far downfield catch a smaller share of their targets, so a raised catches line may overshoot.",
      desc: () => `Bet a WR's or TE's <b>receptions Under</b> when both are true:<ul class="sg-ul"><li>This week's receptions line is <b>higher</b> than his receptions line in his <b>previous game played</b> (the Catch ↑ signal).</li><li>His <b>aDOT this season</b> (air yards ÷ targets, games before this one, 3+ games and 10+ targets) is <b>${CUP_ADOT.WR}+ for a WR</b> or <b>${CUP_ADOT.TE}+ for a TE</b>.</li></ul>${CUPWHERE}` },
    { id: "cuwopr", hid: true, n: 48, page: "ind", side: "under", label: "CU-WOPR", short: () => "Catches line raised for a high-share receiver (season WOPR top third)",
      title: "Catches line raised, high season WOPR → WR/TE receptions Under", why: "A receiver already getting a big share of targets and air yards has less room to grow, so a raised catches line may overshoot.",
      desc: () => `Bet a WR's or TE's <b>receptions Under</b> when both are true:<ul class="sg-ul"><li>This week's receptions line is <b>higher</b> than his receptions line in his <b>previous game played</b> (the Catch ↑ signal).</li><li>His <b>WOPR this season</b> (nflverse: 1.5 × target share + 0.7 × air-yards share, averaged over games before this one, 3+ games) is <b>${CUP_WOPR.WR}+ for a WR</b> or <b>${CUP_WOPR.TE}+ for a TE</b>.</li></ul>${CUPWHERE}` },
    // ---- Pooled-split indicators (2026-11-24, Michael): found in the all-player situational-splits study on 2024 + 2025 + 2026 wk 1-11 props.
    // Picked after seeing all three seasons, so none of them is a clean out-of-sample test; tracked forward from the day they were added. Definitions are frozen. ----
    { id: "gr1", n: 39, page: "ind", side: "under", label: "GR1", short: () => "Rushing Under on a natural grass field",
      title: "Game on natural grass → QB or RB rushing yards Under", why: "Rushers may gain more on turf than on grass, and the line may not price the surface in.",
      desc: () => `Bet a QB's or RB's <b>rushing yards Under</b> when the game is played on <b>natural grass</b>.<ul class="sg-ul"><li>Applies to <b>any game played on a grass field</b>, home or away for the player. The field is the stadium the game is in. In 2026 the turf stadiums are ${[...TURF26].filter((t) => t !== "LAR").join(", ")}; every other stadium (including Buffalo's new one) is grass.</li><li><b>Neutral-site and international games are left out</b> (no fixed surface).</li></ul><div class="sg-sub"><b>Where it comes from:</b> in 2024 to 2026 week 11, QB and RB rushing-yards Unders hit more on grass than on turf (55.7% vs 50.7%). The turf side loses at the saved prices, but it is not a tile: only the grass Under is tracked. The surface list is typed in by hand (nflverse's own field is out of date for some stadiums), so check it if a stadium changes.</div>` },
    { id: "sp6", n: 40, page: "ind", side: "under", label: "SP6", short: () => "Team a 6.5+ point underdog → rec yds Under",
      title: "Team a 6.5+ point underdog → rec yds Under", why: "Same idea as SP1 with a lower bar: it includes every SP1 game plus the 6.5 to under 10 point underdogs.",
      desc: () => `Bet a WR's, TE's or RB's <b>receiving yards Under</b> when his team is a <b>6.5+ point underdog</b> (the opponent is favored by 6.5 or more). ${SPREAD_NOTE}<div class="sg-sub"><b>Overlap with SP1:</b> SP1 is the 10+ point subset of these games, so the two tiles share many of the same players. The 6.5 to under 10 band alone is the weaker part of this signal in the replay, and by position it holds for TE and RB but not WR.</div>` },
    // ---- YAC Spike (Michael 2026-12-14, frozen today, forward from Week 15): a low-aDOT player coming off an unusually big yards-after-catch game. ----
    { id: "yacs", n: 49, page: "ind", side: "under", label: "YAC Spike", short: () => "Low-aDOT player after a big YAC game → rec yds Under",
      title: "Low aDOT and a YAC spike last game → rec yds Under", why: "A big after-catch day may not repeat, while the line goes up for it.",
      desc: () => `Bet a WR's, TE's or RB's <b>receiving yards Under</b> when both are true:<ul class="sg-ul"><li>His <b>aDOT this season</b> (air yards ÷ targets, games before this one, 3+ games and 10+ targets) is <b>${YACS.adot} or less</b>.</li><li>In his <b>last game</b> his yards after catch were at least <b>${YACS.over} above</b> his earlier average since 2023 and at least <b>${YACS.times}×</b> that average (4+ earlier games).</li></ul><div class="sg-sub">Games count when he had a target or a carry. The replay lean is small and could be luck.</div>` },
    // ---- GR1-D (Michael 2026-11-27, frozen today): the underdog subset of GR1. A NEW entry with its own freeze date; GR1 is unchanged. Chosen AFTER seeing that grass favorites were flat
    // (grass dogs 485-348, grass favorites about 0%), so it is a post hoc split of a rule that was itself found on the same data. Tracked forward only. ----
    { id: "gr1d", n: 41, page: "ind", front: true, side: "under", label: "GR1-D", short: () => "Rushing Under on natural grass, team an underdog",
      title: "Game on natural grass and his team an underdog → QB or RB rushing yards Under", why: "The grass edge in GR1 was concentrated in underdogs; grass favorites were flat in the replay.",
      desc: () => `Bet a QB's or RB's <b>rushing yards Under</b> when both are true:<ul class="sg-ul"><li>The game is played on <b>natural grass</b>, home or away for the player (same surface list as GR1: in 2026 the turf stadiums are ${[...TURF26].filter((t) => t !== "LAR").join(", ")}; every other stadium, including Buffalo's new one, is grass). <b>Neutral-site and international games are left out.</b></li><li>His team is an <b>underdog</b> in the game (the opponent is favored by more than 0; a pick'em never fires). ${SPREAD_NOTE}</li></ul><div class="sg-sub"><b>Where it comes from:</b> GR1 with an underdog filter. It was added <b>after</b> seeing that grass favorites were flat in the same replay, so it is a split chosen from results, on top of a signal that was itself found on these three seasons. Expect the real edge to be smaller than the replay. <b>Overlap with GR1:</b> every GR1-D bet is also a GR1 bet; the two records are not additive. All underdog rushing Unders returned about +2.3% in the replay, so that is the baseline to beat, not zero.</div>` },
    // ---- RP1 (Michael 2026-11-27): receptions Under when the Under itself is priced -130 to -149. A price band, not a line move. Found on 2025 + 2026 wk 1-11 after a price-bucket split
    // of every receptions prop; the band edges were picked after seeing the results (the -115 to -129 band was +3.5% and -150 to -164 was -1.7%). Tracked forward only. ----
    { id: "rp1", n: 43, page: "ind", side: "under", label: "Price 130-149", short: () => "Receptions Under priced −130 to −149",
      title: "Receptions Under priced −130 to −149 → receptions Under", why: "At this price the book already leans Under; the replay says it still paid across all seasons (not on 2023 alone), while heavier juice (−150 or worse) did not.",
      desc: () => `Bet a WR's or TE's <b>receptions Under</b> when the <b>Under price is between −130 and −149</b> (both ends included).<ul class="sg-ul"><li>The price is the Under price on the line being scored (the last line before kickoff; Weeks 1–15, the line about 3 hours before). Until kickoff, the list uses the latest price showing, so a player can join or leave the list when the price moves across the band.</li><li>No line-move, game or player-type condition. The odds are the only trigger.</li></ul><div class="sg-sub"><b>Where it comes from:</b> a price-bucket split of every receptions prop on 2025 and 2026 weeks 1 to 11 (2024 receptions did not exist yet; they were added 2026-12-13 as a blind test). The band was chosen <b>after</b> seeing that split, so those weeks are discovery, not a clean test. The neighbors in the same replay: Unders priced −115 to −129 returned about +4.2% and −150 to −164 about −1.6%, so the edge is not smooth across prices and part of it is probably noise. <b>Break-even:</b> 56.5% at −130 up to 59.8% at −149. <b>By position:</b> WR +13.6%, TE +1.6%. <b>Overlap:</b> a bet can also be a Rec Up, SP2 or WX1 bet.</div>` },
  ];
  const WX_HOW = `<div class="sg-sub">Checked about 20 minutes before kickoff. Before that, players show as Projected and don\'t count.</div>`;
  const OPT0 = { coach: 1, qbr2: 5, qbr4: 25, qbru: 2, cm1: 1, gs: 1, sy: 3, fh: 2, su: 1, nqb: 1, wx: 1, tr: 1, cup: 1 }; // QBRu avg 25; CM1 TE; GS RB; SY Spike (Michael 2026-12-14); 1H NL // default toggle values
  // Rules 1–3 for everyone; 4–8 only for people signed in to a Stix account (Google), Michael 2026-10-29.
  // Front-end gate only: the data behind every rule is in data.json, which anyone can download.
  const FREE_RULES = 3;
  const signedIn = () => { try { return !!(window.STIX_ACCOUNT && window.STIX_ACCOUNT.signedIn()); } catch (e) { return false; } };
  let SGPAGE = "main"; // "main" = Signals, "ind" = the Indicator page (#/search/indicators)
  // Michael 2026-12-31: Low YPC, Big Dog and Catch ↑ moved to the Indicators page (down since frozen). `moved` changes only where they show:
  // `page` stays as it was, so their rules, player pool and records are unchanged.
  for (const t of TABS) if (["sy", "su", "cup"].includes(t.id)) t.moved = true;
  const onSignals = (t) => !!t.front || (!t.moved && (t.page || "main") === "main");
  const visibleTabs = () => TABS.filter((t) => !t.hid && (t.front ? SGPAGE === "main" : (t.moved ? "ind" : t.page || "main") === SGPAGE)); // front = scored like an Indicator, shown on Signals // gating is by tile order on the page (first 3 free), see topSection
  // Combined tiles: the signal id currently toggled (a plain tile is its own id), and its tab.
  const MEM = (id) => { const t = TABS.find((x) => x.id === id); return t && t.members ? t.members[RL.opt[id]] : id; };
  const memTab = (id) => TABS.find((x) => x.id === MEM(id));
  const SPREAD_NOTE = "Spread = nflverse schedule spread_line (source book and time not stated by nflverse). It can move during the week; each game locks on the value at the last update before kickoff, typically within 30 minutes of game start (games from Nov 12; earlier games use nflverse's final value).";

  // ---------- helpers ----------
  function curLine(m) {
    if (!m) return null;
    if (m.lstat === "ok" && m.line != null) return { line: m.line, up: m.up, label: "pre-game", cap: m.cap };
    if (m.lstat === "pending") { const sn = latestSnap(m); if (sn) return { line: sn.line, up: sn.up, label: sn.label, cap: sn.cap }; }
    return null;
  }
  function sd(xs) {
    if (xs.length < 3) return null;
    const mu = xs.reduce((a, b) => a + b, 0) / xs.length;
    const v = xs.reduce((a, b) => a + (b - mu) ** 2, 0) / (xs.length - 1);
    return v > 0 ? Math.sqrt(v) : null;
  }
  const signed = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), d);
  // Game script for a team in a game: minutes leading / trailing by 10+ and 13+, and whether it counts as big.
  function scriptInfo(gid, team) {
    const g = D.games[gid];
    if (!g || !g.scr) return null;
    const home = g.home === team, x = g.scr[home ? "h" : "a"]; if (!x) return null;
    const us = home ? g.hs : g.as, them = home ? g.as : g.hs;
    const score = us == null || them == null ? "" : `${us > them ? "W" : us < them ? "L" : "T"} ${us}–${them} ${home ? "vs" : "@"} ${home ? g.away : g.home}`;
    const M = SCRIPT.margin, l = x["l" + M], t = x["t" + M];
    if (l == null || t == null) return null; // margin not in the data
    const led = l >= SCRIPT.minutes, trailed = t >= SCRIPT.minutes;
    return { x, l, t, score, led, trailed, big: led !== trailed ? (led ? "led" : "trailed") : null };
  }
  // +1 the script helped this position, -1 it worked against him, 0 neither
  function scriptFor(pos, info) {
    if (!info || !info.big) return 0;
    const led = info.big === "led";
    return pos === "RB" ? (led ? 1 : -1) : (led ? -1 : 1);
  }
  const scriptTxt = (info) => `${info.big === "led" ? "Led" : "Trailed"} by ${SCRIPT.margin}+ for ${Math.round(info.big === "led" ? info.l : info.t)} min`;

  // ---------- game script indicator on player game logs (tap for a pop-up) ----------
  function badge(gid, team, pos, pid) {
    try {
      const info = scriptInfo(gid, team); if (!info || !info.big) return "";
      const sc = scriptFor(pos, info), cls = sc > 0 ? "help" : "hurt", led = info.big === "led";
      const tip = `${scriptTxt(info)} (${sc > 0 ? "helps" : "works against"} ${pos}s). Tap for the game script.`;
      return `<span class="scrb ${cls}" role="button" tabindex="0" data-scr="${esc(gid)}|${esc(team)}|${esc(pos)}|${esc(pid || "")}" title="${esc(tip)}">${led ? "Led big" : "Trailed big"}</span>`;
    } catch (e) { console.error("game script badge failed", e); return ""; }
  }
  // The opponent text in a game log row: tappable (opens the game script) when the game has play-by-play data.
  function oppLink(gid, team, pos, pid, label) {
    try {
      const g = D.games[gid];
      if (!g || !g.scr || !g.scr.flow) return label;
      return `<span class="scrlink" role="button" tabindex="0" data-scr="${esc(gid)}|${esc(team)}|${esc(pos)}|${esc(pid || "")}" title="Tap for the game script">${label}</span>`;
    } catch (e) { return label; }
  }

  // Season totals for a team: add up its per-game counts (games with play-by-play data).
  function teamSeason(team) {
    const tot = { g: 0, np: 0, npp: 0, up: [0, 0], cl: [0, 0], dn: [0, 0], last: 0 };
    for (const g of Object.values(D.games)) {
      if (!g.scr || !g.scr.t) continue;
      const side = g.home === team ? "h" : g.away === team ? "a" : null; if (!side) continue;
      const t = g.scr.t[side]; if (!t) continue;
      tot.g++; tot.last = Math.max(tot.last, g.wk);
      for (const k of ["np", "npp"]) tot[k] += t[k] || 0;
      for (const k of ["up", "cl", "dn"]) { tot[k][0] += t[k][0]; tot[k][1] += t[k][1]; }
    }
    return tot;
  }
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "—");
  const pctN = (a, b) => (b ? `${Math.round((100 * a) / b)}% <span class="muted">(${b})</span>` : `<span class="muted">—</span>`);
  function leaguePass() {
    let n = 0, p = 0;
    for (const g of Object.values(D.games)) if (g.scr && g.scr.t) for (const s of ["h", "a"]) { const t = g.scr.t[s]; if (t) { n += t.np; p += t.npp; } }
    return pct(p, n);
  }

  // Game-flow chart: the team's score margin over the game (from each scoring change).
  // info (scriptInfo) adds dashed lines at ± the big-margin setting and, when the margin went past one, the
  // minutes beyond it written on the chart (top for leading, bottom for trailing).
  function flowSvg(flow, home, info) {
    const pts = flow.map(([m, d]) => [m, home ? d : -d]);
    const hi = Math.max(0, ...pts.map((x) => x[1])), lo = Math.min(0, ...pts.map((x) => x[1]));
    const T = [0, 7, 13, 21, 28, 35, 42, 49, 56];
    const top = T.find((t) => t >= Math.max(13, hi)) || hi, bot = T.find((t) => t >= Math.max(13, -lo)) || -lo;
    const W = 340, H = 190, L = 30, R = 8, Tp = 10, B = 22, end = Math.max(60, pts[pts.length - 1][0]);
    const xs = (m) => L + ((W - L - R) * m) / end, ys = (v) => Tp + ((H - Tp - B) * (top - v)) / (top + bot);
    let g = "";
    const ticks = [...T.filter((t) => t <= top), ...T.filter((t) => t > 0 && t <= bot).map((t) => -t)].sort((a, b) => a - b);
    for (const t of ticks) g += `<line x1="${L}" x2="${W - R}" y1="${ys(t)}" y2="${ys(t)}" stroke="var(--line)" stroke-width="${t === 0 ? 1.4 : 1}"/><text x="${L - 4}" y="${ys(t) + 3.5}" font-size="10" text-anchor="end" fill="var(--muted)">${t > 0 ? "+" : ""}${t}</text>`;
    for (const q of [15, 30, 45]) g += `<line x1="${xs(q)}" x2="${xs(q)}" y1="${Tp}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="2 3"/>`;
    ["Q1", "Q2", "Q3", "Q4"].forEach((q, i) => { g += `<text x="${xs(7.5 + 15 * i)}" y="${H - 7}" font-size="10" text-anchor="middle" fill="var(--muted)">${q}</text>`; });
    if (end > 60) g += `<text x="${xs((60 + end) / 2)}" y="${H - 7}" font-size="10" text-anchor="middle" fill="var(--muted)">OT</text>`;
    let d = "", prev = 0;
    pts.forEach(([m, v], i) => { d += i === 0 ? `M${xs(m)},${ys(v)}` : ` L${xs(m)},${ys(prev)} L${xs(m)},${ys(v)}`; prev = v; });
    const area = `${d} L${xs(end)},${ys(prev)} L${xs(end)},${ys(0)} L${xs(0)},${ys(0)} Z`;
    const id = "f" + Math.random().toString(36).slice(2, 7);
    g += `<clipPath id="${id}u"><rect x="0" y="0" width="${W}" height="${ys(0)}"/></clipPath><clipPath id="${id}d"><rect x="0" y="${ys(0)}" width="${W}" height="${H}"/></clipPath>`;
    g += `<path d="${area}" fill="var(--over)" opacity=".28" clip-path="url(#${id}u)"/><path d="${area}" fill="var(--under)" opacity=".28" clip-path="url(#${id}d)"/>`;
    g += `<path d="${d} L${xs(end)},${ys(prev)}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;
    if (info) {
      const M = SCRIPT.margin;
      for (const v of [M, -M]) g += `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}" stroke="var(--warn-ink)" stroke-width="1" stroke-dasharray="5 3"/>`;
      const big = (mins) => mins >= SCRIPT.minutes;
      if (info.l > 0) g += `<text x="${L + 6}" y="${Tp + 12}" font-size="11.5" font-weight="700" fill="var(--over)">Led ${M}+ for ${Math.round(info.l)} min${big(info.l) ? " · big" : ""}</text>`;
      if (info.t > 0) g += `<text x="${L + 6}" y="${H - B - 6}" font-size="11.5" font-weight="700" fill="var(--under)">Trailed ${M}+ for ${Math.round(info.t)} min${big(info.t) ? " · big" : ""}</text>`;
    }
    return `<svg viewBox="0 0 ${W} ${H}" class="flowsvg" role="img" aria-label="Score margin over the game">${g}</svg>`;
  }

  function closePop() { const o = document.getElementById("scr-ov"); if (o) o.remove(); }
  function openPop(gid, team, pos, pid) {
    closePop();
    const g = D.games[gid]; if (!g || !g.scr) return;
    const info = scriptInfo(gid, team), home = g.home === team, opp = home ? g.away : g.home;
    const my = (g.scr.t || {})[home ? "h" : "a"], th = (g.scr.t || {})[home ? "a" : "h"];
    const S1 = teamSeason(team), S2 = teamSeason(opp);
    const row = (...c) => `<tr>${c.map((x, i) => `<td${i ? ' class="num"' : ""}>${x}</td>`).join("")}</tr>`;
    const sec = (title, sub, body) => `<div class="scrsec"><div class="scrh">${title}</div>${sub ? `<div class="muted small">${sub}</div>` : ""}${body}</div>`;
    let h = `<div class="share-box nw-box scrbox" role="dialog" aria-label="Game script">
      <div class="nw-h"><b>Game script</b> <span class="muted">${esc(team)} · W${g.wk}</span><button class="nw-x" aria-label="Close">✕</button></div>
      <p><b>${esc(info ? info.score : gameLabel(gid))}</b></p>`;
    if (g.scr.flow) h += flowSvg(g.scr.flow, home, info);
    if (my && th) {
      h += sec("Neutral pass rate", "Pass share of plays with the score within 7, quarters 1–3 (true run/pass tendency)",
        `<table class="wrap scrtab"><thead><tr><th></th><th class="num">This game</th><th class="num">Season</th></tr></thead><tbody>
        ${row(esc(team), pctN(my.npp, my.np), pctN(S1.npp, S1.np))}${row(esc(opp), pctN(th.npp, th.np), pctN(S2.npp, S2.np))}${row("League", "", leaguePass())}</tbody></table>`);
      h += sec("Pass rate by score", "Season pass share when up 13+, within 6, down 13+",
        `<table class="wrap scrtab"><thead><tr><th></th><th class="num">Up 13+</th><th class="num">Within 6</th><th class="num">Down 13+</th></tr></thead><tbody>
        ${row(esc(team), pctN(S1.up[1], S1.up[0]), pctN(S1.cl[1], S1.cl[0]), pctN(S1.dn[1], S1.dn[0]))}${row(esc(opp), pctN(S2.up[1], S2.up[0]), pctN(S2.cl[1], S2.cl[0]), pctN(S2.dn[1], S2.dn[0]))}</tbody></table>`);
    }
    h += `<p class="muted small">Dashed lines = your big-margin setting (${SCRIPT.margin}+; "big" = ${SCRIPT.minutes}+ min, Guide tab). Season = ${S1.g} games with play-by-play through W${S1.last}. Source: nflverse play-by-play.</p></div>`;
    const ov = document.createElement("div");
    ov.id = "scr-ov"; ov.className = "share-ov";
    ov.innerHTML = h;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest(".nw-x")) closePop(); });
  }
  const popHandler = (e) => {
    const b = e.target.closest && e.target.closest("[data-scr]"); if (!b) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); e.stopPropagation();
    const [gid, team, pos, pid] = b.dataset.scr.split("|");
    try { openPop(gid, team, pos, pid); } catch (err) { console.error("game script pop-up failed", err); }
  };
  document.addEventListener("click", popHandler, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); else popHandler(e); }, true);
  window.addEventListener("hashchange", closePop);

  function usageOf(pos, r) {
    if (pos === "RB") return r.snap == null ? null : r.snap;
    if (pos === "WR" || pos === "TE") return r.tshare == null ? null : r.tshare * 100;
    return null;
  }

  // Which games a pass looks at. Normal pass: games not started yet. In-progress pass (LIVE_PASS, used only to build the
  // "Game in progress" list on Signals): games that kicked off but are not final. Nothing else reads LIVE_PASS.
  let LIVE_PASS = false;
  const gameScope = (final, ko, now) => !final && !!ko && (LIVE_PASS ? new Date(ko).getTime() <= now : new Date(ko).getTime() > now);

  // Speed (Michael 2026-12-05): while one page is being built, lists that are the same every time are worked out once, not once
  // per tile. The cache exists only inside that single build and is thrown away after it. Display only: no rule or number changes.
  let PASS = null;
  const inPass = (fn) => { if (PASS) return fn(); PASS = new Map(); try { return fn(); } finally { PASS = null; } };
  const once = (k, fn) => { if (!PASS) return fn(); if (!PASS.has(k)) PASS.set(k, fn()); return PASS.get(k); };
  const candidates = (withExtras) => once(`c|${!!withExtras}|${LIVE_PASS}|${RL.gid}|${RL.mk}`, () => candidatesRaw(withExtras)).slice();
  const cmGames = (final) => once(`cm|${!!final}|${LIVE_PASS}`, () => cmGamesRaw(final)).slice();
  const sgToggleOn = () => once("tog", sgToggleRaw);

  // Every upcoming (not started) player × market with a line showing, plus his history. Slotted players only (the rules' universe).
  function candidatesRaw(withExtras) {
    const now = Date.now(), out = [];
    for (const p of D.players) {
      if (p.extra && !withExtras) continue;
      const rows = D.rows[p.id] || [];
      for (const r of rows) {
        if (!gameScope(r.final, r.ko, now)) continue;
        if (RL.gid && r.gid !== RL.gid) continue;
        const past = rows.filter((x) => x.wk < r.wk && x.final).sort((a, b) => a.wk - b.wk);
        const played = past.filter((x) => x.played === true);
        const prev = past[past.length - 1] || null;
        for (const [mid, m] of Object.entries(r.m || {})) {
          if (RL.mk && mid !== RL.mk) continue;
          const cur = curLine(m); if (!cur) continue;
          const pm = prev && prev.m ? prev.m[mid] : null;
          out.push({ p, r, mid, m, cur, past, played, prev, pm });
        }
      }
    }
    return out;
  }
  // Game filter options: upcoming (not started) games where at least one slotted player has a line showing.
  function gameOptions() {
    const now = Date.now(), seen = new Map();
    for (const p of D.players) {
      if (p.extra) continue;
      for (const r of D.rows[p.id] || []) {
        if (r.final || !r.ko || new Date(r.ko).getTime() <= now || seen.has(r.gid)) continue;
        if (Object.values(r.m || {}).some((m) => curLine(m))) seen.set(r.gid, r.ko);
      }
    }
    return [...seen.entries()].sort((a, b) => new Date(a[1]) - new Date(b[1]) || a[0].localeCompare(b[0]));
  }
  const prevLine = (c) => (c.pm && c.pm.lstat === "ok" && c.pm.line != null ? c.pm.line : null);
  // Points his team is favored by (negative = underdog), from nflverse spread_line (home team favored by). null if not posted.
  function favBy(r) {
    const g = D.games[r.gid];
    if (!g || g.spread == null) return null;
    return g.spread * (r.ha === "home" ? 1 : -1);
  }
  // WX1 wind (Michael 2026-11-24): the one reading the pipeline stores about 20 minutes before kickoff (weather.csv pre_wind_mph, never changed
  // afterwards). It is the ONLY wind that scores finished games and counts in the record. Open-air stadiums only (retractable roofs are left out:
  // roof position unknown). Games with no reading (before this existed, or a missed window) are never scored; no guess, no fallback to the 3-hour
  // forecast or observed wind.
  function obsWind(gid) {
    const w = D.games[gid] && D.games[gid].wx;
    const raw = w && w.pre_wind_mph;
    if (!w || w.roof !== "open" || raw == null || raw === "") return null;
    const v = +raw;
    return Number.isFinite(v) ? v : null;
  }
  // WX1 projected (Michael 2026-11-26): before the 20-minute reading exists, an open-air game that has not kicked off is LISTED (upcoming list only) when
  // the stadium's 3-hour forecast wind (weather.csv fc_wind_mph) is 15+ mph. Never scored and never in any record: once the 20-minute reading lands it
  // decides (15+ = locked in and later scored; under 15 = the players drop off). No reading by kickoff = never scored.
  function projWind(gid, ko) {
    const w = D.games[gid] && D.games[gid].wx;
    if (!w || w.roof !== "open" || (w.pre_wind_mph != null && w.pre_wind_mph !== "")) return null;
    if (!(new Date(ko).getTime() > Date.now())) return null;
    const raw = w.fc_wind_mph;
    if (raw == null || raw === "") return null;
    const v = +raw;
    return Number.isFinite(v) ? v : null;
  }
  // WX toggles (Michael 2026-11-28): same reading as WX1. wxNum = the stored ~20-minute pre-kickoff value (the only one that scores);
  // wxProj = the 3-hour forecast value for an upcoming open-air game with no reading yet (listed as Projected, never scored).
  function wxNum(gid, k) {
    const w = D.games[gid] && D.games[gid].wx, raw = w && w["pre_" + k];
    if (!w || w.roof !== "open" || raw == null || raw === "") return null;
    const v = +raw;
    return Number.isFinite(v) ? v : null;
  }
  function wxProj(gid, ko, k) {
    const w = D.games[gid] && D.games[gid].wx;
    if (!w || w.roof !== "open" || (w.pre_fetched_utc != null && w.pre_fetched_utc !== "") || !(new Date(ko).getTime() > Date.now())) return null;
    const raw = w["fc_" + k];
    if (raw == null || raw === "") return null;
    const v = +raw;
    return Number.isFinite(v) ? v : null;
  }
  const WX_BAR = { wx18: ["wind_mph", 18], wxr3: ["precip_in", 0.3] };
  // {v, proj} for a WX toggle in this game, or null. A locked reading wins; a projection only for an upcoming game with no reading.
  function wxVal(id, r) {
    const [k] = WX_BAR[id], v = wxNum(r.gid, k);
    if (v != null) return { v, proj: false };
    const pv = r.final ? null : wxProj(r.gid, r.ko, k);
    return pv != null ? { v: pv, proj: true } : null;
  }
  // WX popup list (Michael 2026-11-28): games in the signal week that meet this toggle's bar, with the reading behind it (locked ~20-minute reading, else the latest forecast).
  function wxWeekHtml(id) {
    const wk = sigWeek(), out = [];
    for (const [gid, g] of Object.entries(D.games)) {
      if (g.wk !== wk) continue;
      const x = wxVal(id, { gid, ko: g.ko, final: g.final });
      if (x && x.v >= WX_BAR[id][1]) out.push({ g, x, fc: (g.wx && g.wx.fc_fetched_utc) || "" });
    }
    out.sort((a, b) => new Date(a.g.ko) - new Date(b.g.ko));
    const what = id === "wx18" ? "wind" : "rain";
    const rows = out.map(({ g, x, fc }) => `<li><b>${esc(g.away)} @ ${esc(g.home)}</b> · ${fmtTime(g.ko)}<br><b>${wxTxt(id, x.v)}</b> <span class="muted">${x.proj ? `forecast${fc ? ", updated " + ago(fc) : ""}` : g.final ? "reading before kickoff · final" : "locked reading before kickoff"}</span></li>`).join("");
    return `<div class="sgp-res"><div class="small"><b>Week ${wk} games that qualify</b></div>${rows ? `<ul class="sg-ul small">${rows}</ul>` : `<p class="small muted">No game has a ${what} ${id === "wx18" ? "forecast of 18+ mph" : "forecast of 0.3+ in"} this week yet.</p>`}<p class="small muted">Forecasts update about every 3 hours until the reading about 20 minutes before kickoff.</p></div>`;
  }
  const wxTxt = (id, v) => (id === "wx18" ? `${num(v, 0)} mph` : `${(+v).toFixed(2)} in`);
  // GR1 surface (Michael 2026-11-24): set by the home team's stadium (nflverse's surface field is stale for several stadiums). 2026: the 7 World Cup stadiums
  // went back to turf; Buffalo's new stadium is natural grass. Neutral-site games have no fixed surface and never fire.
  const TURF26 = new Set(["ATL", "CAR", "CIN", "DAL", "DET", "HOU", "IND", "LAC", "LA", "LAR", "MIN", "NE", "NO", "NYG", "NYJ", "SEA", "TEN"]);
  function surfaceOf(gid) {
    const g = D.games[gid];
    if (!g || !g.home || g.loc === "Neutral") return null;
    return TURF26.has(g.home) ? "turf" : "grass";
  }
  const spreadTxt = (f) => (f > 0 ? `favored by ${num(f)}` : f < 0 ? `${num(-f)}-pt underdog` : "pick'em");
  const koMs = (c) => new Date(c.r.ko).getTime();

  const cqDay = (d) => { const [, m, day] = String(d).split("-"); return `${+m}/${+day}`; };
  function compute(tab) {
    tab = MEM(tab);
    if (TABS.find((t) => t.id === tab)?.cm) return computeCM(TABS.find((t) => t.id === tab));
    if (TABS.find((t) => t.id === tab)?.qbch) return computeQBCH();
    if (TABS.find((t) => t.id === tab)?.nqb) return computeNQB(TABS.find((t) => t.id === tab));
    if (TABS.find((t) => t.id === tab)?.frozen) return frozenCandidates(tab);
    const out = [];
    const indTab = TABS.find((t) => t.id === tab)?.page === "ind" || !!TABS.find((t) => t.id === tab)?.cq; // Indicator and coach quote rules cover every quoted player, not just slotted ones
    for (const c of candidates(indTab)) {
      const pl = prevLine(c), line = c.cur.line;
      if (!ruleHits(c.r, c.mid, { line, up: c.cur.up }, c.p, c.past, c.played, c.prev).hits.includes(tab)) continue;
      const l3 = c.played.map((x) => (x.m && x.m[c.mid] ? x.m[c.mid].act : null)).filter((v) => v != null).slice(-3);
      const l3t = l3.length ? l3.map((v) => num(v, 0)).join(", ") : `<span class="muted">—</span>`;
      const sh = sharesOf(c.prev);
      let cells, note;
      const ind = TABS.find((t) => t.id === tab)?.page === "ind";
      if (tab === "cqcrit" || tab === "cqrb") {
        const q = (D.coach_flags || {})[tab][`${c.r.wk}|${c.p.id}`];
        cells = [`<b>${num(line)}</b>`, `${esc(q.coach)} · ${cqDay(q.date)}`];
        note = `${q.coach}, ${cqDay(q.date)}: “${q.quote}”`; // the row renderer escapes notes
      } else if (ind && LY_IDS.has(tab)) {
        const d = c.prev && c.prev.rd;
        cells = [`${num(pl)} → <b>${num(line)}</b> <b>${signed(line - pl)}</b>`, d ? `${d.rc} catches, ${num(c.pm.act, 0)} yds · 1st half ${num(d.h1, 0)} · longest ${num(d.lc, 0)}` : "—"];
        note = d ? `Last game: ${num(c.pm.act, 0)} yds vs ${num(pl)} line` : "";
      } else if (ind && (tab === "gr1" || tab === "gr1d")) {
        const st = (D.games[c.r.gid] && D.games[c.r.gid].stadium) || "";
        cells = [`<b>${num(line)}</b>`, esc(st) || "Grass"];
        note = `Natural grass${st ? " · " + esc(st) : ""}${tab === "gr1d" && favBy(c.r) != null ? " · team " + spreadTxt(favBy(c.r)) : ""}`;
      } else if (ind && tab === "wx1") {
        const wd = obsWind(c.r.gid), pw = wd == null ? projWind(c.r.gid, c.r.ko) : null;
        cells = pw != null ? [`<b>${num(line)}</b>`, `${num(pw, 0)} mph <span class="muted">proj.</span>`] : [`<b>${num(line)}</b>`, `${num(wd, 0)} mph`];
        note = pw != null ? `Projected: forecast wind ${num(pw, 0)} mph. Locks in or drops at the reading ~20 min before kickoff; only a locked player is scored.` : `Locked: wind ${num(wd, 0)} mph (~20 min before kickoff)`;
      } else if (ind && (tab === "wx18" || tab === "wxr3")) {
        const x = wxVal(tab, c.r), nm2 = tab === "wx18" ? "wind" : "rain";
        cells = [`<b>${num(line)}</b>`, x ? `${wxTxt(tab, x.v)}${x.proj ? ' <span class="muted">proj.</span>' : ""}` : "—"];
        note = !x ? "" : x.proj ? `Projected: forecast ${nm2} ${wxTxt(tab, x.v)}. Locks in or drops at the reading ~20 min before kickoff; only a locked player is scored.` : `Locked: ${nm2} ${wxTxt(tab, x.v)} (~20 min before kickoff)`;
      } else if (ind && (tab === "cuadot" || tab === "cuwopr")) {
        const lpl = lastPlayedLine(c.played, c.mid), sr = seasonRecv(c.played);
        const mv = sr ? (tab === "cuadot" ? `aDOT ${num(sr.adot, 1)}` : `WOPR ${sr.wopr.toFixed(2)}`) : "—";
        cells = [`${num(lpl)} → <b>${num(line)}</b> <b>${signed(line - lpl)}</b>`, mv];
        note = sr ? `Season (${sr.n} games before this one): aDOT ${num(sr.adot, 1)} · WOPR ${sr.wopr.toFixed(2)} · ${num(sr.tgt, 0)} targets` : "";
      } else if (ind && tab === "yacs") {
        const ys = yacSpike(c.p, c.played);
        cells = [`<b>${num(line)}</b>`, ys ? `${num(ys.yac, 0)} vs ${num(ys.norm, 0)}` : "—"];
        note = ys ? `aDOT ${num(ys.adot, 1)} · last game ${num(ys.yac, 0)} YAC vs his ${num(ys.norm, 0)} average` : "";
      } else if (ind && tab === "rp1") {
        cells = [`<b>${num(line)}</b>`, `Under ${odds(c.cur.up)}`];
        note = `Under priced ${odds(c.cur.up)} (${c.cur.label})`;
      } else if (ind && (tab === "tr3" || tab === "tr3r")) {
        const tr = targetRate(c.played), tl = tr ? trBaseLine(tr, c.mid) : null;
        cells = [`<b>${num(line)}</b>`, tr ? `${(100 * tr.rec).toFixed(1)}% vs ${(100 * tr.base).toFixed(1)}%` : "—"];
        note = tr ? `Targets per snap: ${(100 * tr.rec).toFixed(1)}% in his last 3 games (${num(tr.ro, 0)} on ${num(tr.rs, 0)} snaps) vs ${(100 * tr.base).toFixed(1)}% before · z ${tr.z.toFixed(1)}${tab === "tr3r" && tl != null ? ` · line ${num(line)} vs his earlier average ${num(tl)} (${signed(100 * (line / tl - 1))}%)` : ""}` : "";
      } else if (ind) {
        const fb = favBy(c.r), last = c.played.slice(-3).map((x) => (x.m && x.m[c.mid] ? x.m[c.mid].act : null)).filter((v) => v != null).map((v) => num(v, 0)).join(", ");
        cells = [`<b>${num(line)}</b>`, fb != null && tab.startsWith("sp") ? esc(spreadTxt(fb)) : esc(last || "—")];
        note = tab.startsWith("sp") ? `Team ${spreadTxt(fb)}` : `Last 3: ${last}`;
      }
      else if (tab === "rrwt") {
        const lpl = lastPlayedLine(c.played, c.mid), lg = c.played[c.played.length - 1], la = lg && lg.m && lg.m[c.mid] ? lg.m[c.mid].act : null;
        cells = [`${num(lpl)} → <b>${num(line)}</b> <b>${signed(line - lpl)}</b>`, la != null ? `${num(la, 0)} catches` : "—"];
        note = la != null ? `Last game: ${num(la, 0)} catches vs ${num(lpl)} line` : "";
      }
      else if (tab === "qbr1" || tab === "qbr4" || (tab === "qbru" && RL.opt.qbru !== 3)) cells = [`<b>${num(line)}</b>`, l3t];
      else if (tab === "qbr2" || tab === "qbru") cells = [`${num(pl)} → <b>${num(line)}</b> <b>${signed(line - pl)}</b>`, l3t];
      else cells = [`${num(pl)} → <b>${num(line)}</b>`, `${num(c.pm.act)} vs ${num(pl)} · ${Math.round(100 * (tab === "sc1" ? sh.trail : sh.lead))}% of plays ${tab === "sc1" ? "trailing" : "leading"} 7+`];
      // Coach Speak holds an Over and an Under signal, so each row carries its own side.
      const cqSide = tab === "cqcrit" || tab === "cqrb" ? { side: TABS.find((t) => t.id === tab).side } : null;
      out.push({ c, rank: -koMs(c), cells, note, ...cqSide });
    }
    out.sort((a, b) => b.rank - a.rank || a.c.p.name.localeCompare(b.c.p.name));
    return out;
  }
  const HEADS = {
    cqcrit: ["Line", "Coach"], cqrb: ["Line", "Coach"],
    qbru: ["Line", "Last 3"], qbr1: ["Line", "Last 3"], qbr4: ["Line", "Last 3"], qbr2: ["Line (last game → now)", "Last 3"],
    cm1te: ["Line (last week → now)", "QB vs receivers"], cm120: ["Line (last week → now)", "QB vs receivers"],
    qbch: ["Line", "QB"], nqb2: ["Line", "QB"], nqb1: ["Line", "QB"],
    sc1: ["Line (last game → now)", "Last game"], sc2: ["Line (last game → now)", "Last game"],
    l9: ["Line", "Last 3"], tr3: ["Line", "Target rate"], tr3r: ["Line", "Target rate"], s03: ["Line", "Last 3"],
    sp1: ["Line", "Spread"], sp2: ["Line", "Spread"], sp3: ["Line", "Spread"], sp4: ["Line", "Spread"], sp5: ["Line", "Spread"],
    sy25: ["Line (last game → now)", "Last game"], synl: ["Line (last game → now)", "Last game"], syc40: ["Line (last game → now)", "Last game"], syl45: ["Line (last game → now)", "Last game"], syypc: ["Line (last game → now)", "Last game"],
    fhr30: ["Line (last game → now)", "Last game"], fhnl: ["Line (last game → now)", "Last game"], bl200: ["Line (last game → now)", "Last game"], nlu20: ["Line (last game → now)", "Last game"],
    wx1: ["Line", "Wind"], wx18: ["Line", "Wind"], wxr3: ["Line", "Rain"], gr1: ["Line", "Stadium"], gr1d: ["Line", "Stadium"], sp6: ["Line", "Spread"], rrwt: ["Line (last game → now)", "Last game"], cuadot: ["Line (last game → now)", "Season aDOT"], cuwopr: ["Line (last game → now)", "Season WOPR"], rp1: ["Line", "Under price"], yacs: ["Line", "YAC vs avg"],
  };
  const sideChip = (t) => `<span class="chip rl-side ${t.side}">${t.side === "model" ? "Over / Under" : `Bet ${t.side === "over" ? "Over" : "Under"}`}</span>`;
  // Season record for original leads 1–8: every graded week so far (weeks 1 through the latest week with a final game),
  // recomputed from data.json each time, so it updates as games finish. Same grading as Leads Analysis.
  function seasonRecLine(t) {
    const wks = laWeeks().slice().reverse();
    const by = wks.map((w) => [w, analyze(t.id, w)]);
    const used = by.filter(([, l]) => l.length).map(([w]) => w);
    if (!used.length) return t.frozen ? "No graded bets yet." : "No graded games yet.";
    // Original leads cover week 1 on; leads 9–12 only have bets recorded after their Oct 30 freeze, so they start at their first week.
    const first = t.frozen ? used[0] : wks[0], last = t.frozen ? used[used.length - 1] : wks[wks.length - 1];
    const s = tally(by.flatMap(([, l]) => l));
    const label = first === last ? `Week ${first}` : `Weeks ${first}–${last}`;
    return `${label}: <b>${recTxt(s)} · ${s.hit == null ? "–" : s.hit.toFixed(1) + "%"} · ${unitsTxt(s.U)}${s.roi == null ? "" : ` · ${s.roi >= 0 ? "+" : "−"}${Math.abs(s.roi).toFixed(1)}% ROI`}</b>.`;
  }
  const recLine = (t) => t.challenger ? `Weekly learning · ${esc(D.challenger?.version || "awaiting first Tuesday training")} · 10% estimated-return trigger. Watchlist is provisional; only pregame-locked decisions enter the forward record.` : t.frozen ? `${seasonRecLine(t)} Frozen Oct 30, 2026 · forward paper record only. Early-week matches are provisional. Decisions lock at the pregame capture (~3 h before kickoff), at saved odds, 1 unit per bet. No historical results are added.` : seasonRecLine(t);

  function frozenEntries(tab) {
    const out = [];
    const source = tab === "t13" ? D.challenger : D.frozen_research;
    for (const [v, locked] of [...Object.values(source?.records || {}).map((v) => [v, true]), ...Object.values(source?.watchlist || {}).filter((v) => !source?.records?.[[v.gid,v.pid,v.mid].join("|")]).map((v) => [v, false])]) {
      const decision = v.decisions?.[tab];
      if (!decision || decision.qualifies === false) continue;
      const p = D.players.find((x) => x.id === v.pid);
      const r = (D.rows[v.pid] || []).find((x) => x.gid === v.gid);
      if (p && r) out.push({ v, decision, p, r, locked, mid: v.mid });
    }
    return out;
  }
  function frozenCandidates(tab) {
    return frozenEntries(tab).filter((x) => gameScope(x.r.final, x.r.ko, Date.now())
      && (!RL.gid || x.r.gid === RL.gid) && (!RL.mk || x.mid === RL.mk)).map((x) => {
        const { v, decision, p, r, mid } = x, cur = { line: v.quote.line, label: x.locked ? "locked pregame quote" : "provisional weekly snapshot", cap: v.quote.cap };
        const price = decision.side === "over" ? v.quote.op : v.quote.up;
        return { side: decision.side, c: { p, r, mid, cur }, rank: decision.edge || -new Date(r.ko).getTime(),
          badge: `${x.locked ? "Locked" : "Watchlist"} · ${decision.side === "over" ? "Over" : "Under"}`,
          cells: [`<b>${decision.side === "over" ? "Over" : "Under"} ${num(cur.line)}</b> ${odds(price)} · ${esc(v.quote.book)}`,
            decision.edge != null ? `${num(100 * decision.probability)}% win · ${signed(100 * decision.edge)}% estimated ROI` : fmtTime(v.observed_at)] };
      }).sort((a, b) => b.rank - a.rank);
  }

  // "Add all to FanDuel slip" (Michael 2026-10-29): one link that puts the rule's bet side for every listed player
  // (the rows shown, top 40) on the FanDuel bet slip. FanDuel takes several bets in one addToBetslip link as
  // marketId[i]=…&selectionId[i]=… (Michael's iPhone test 2026-10-29: 3 bets all landed; repeated or comma-separated
  // parameters did not work). Each bet uses FanDuel's own current line. Players without a FanDuel link in the latest
  // pull, or whose game has started, are left out and named. Tapping also saves the picks to My picks (one save) only when the switch above the list is on (off by default).
  const DK_SET = 5; // bets per DraftKings link in the better-line popup (Michael, 2026-11-29: small sets so he can see which loaded)
  const FD_SLIP_MAX = 25; // most bets in one FanDuel slip link (Michael, 2026-11-01)
  const FD_SLIP = /^https:\/\/sportsbook\.fanduel\.com\/addToBetslip\?/;
  // Whether a tap on "Add all to FanDuel slip" also saves those picks to My picks. Off unless switched on (Michael,
  // 2026-11-01: he mostly taps it to try the slip, not to log picks). Per browser: localStorage `stix_fd_save` = "1" (save) / "0".
  const fdSave = () => { try { return localStorage.getItem("stix_fd_save") === "1"; } catch { return false; } };
  const setFdSave = (on) => { try { localStorage.setItem("stix_fd_save", on ? "1" : "0"); } catch { /* ignore */ } };
  // Checkboxes (Michael 2026-11-07): the slip holds only the players whose box is checked, per lead, nothing checked to start.
  // Selection lives in memory only (per lead; survives the 5-minute refresh, not a reload).
  const rowKey = (x) => `${x.c.p.id}|${x.c.mid}|${x.c.r.gid}${x.bp ? "|" + x.side : ""}`;
  const selOf = (id) => (RL.sel = RL.sel || {})[id] || (RL.sel[id] = new Set());
  // DraftKings comparison (Michael 2026-11-16): before FanDuel opens, flag any bet where DraftKings (same game, same market,
  // pre-game, same latest pull) offers a better number on the same side. Better = a lower line for an Over, a higher line for
  // an Under; on the same line, better odds (higher American price). Returns null when DraftKings has no comparable line.
  function dkBetter(pid, mid, side, gid, fd) {
    const dk = ((((D.links || {})[pid] || {})[mid]) || {}).draftkings, g = D.games[gid];
    if (!dk || dk.gid !== gid || !g || new Date(g.ko).getTime() <= Date.now()) return null;
    const x = dk[side], fp = fd && fd.point, fx = fd && fd[side];
    if (!x || x.price == null || dk.point == null || fp == null || !fx || fx.price == null) return null;
    const lineWin = side === "o" ? dk.point < fp : dk.point > fp;
    const priceWin = dk.point === fp && x.price > fx.price;
    // oc: DraftKings' outcome id from its slip link (kept URL-encoded), for the "to DK" button. Missing if no usable link.
    const m = DK_SLIP.exec(x.url || "");
    return (lineWin || priceWin) ? { line: dk.point, odds: x.price, why: lineWin ? "line" : "odds", cap: dk.cap, oc: m ? m[1] : null } : null;
  }
  // DraftKings slip links (Michael 2026-11-19). One link holds several bets as ?outcomes=<id>+<id> (his iPhone test that day:
  // "+", "%2B" and repeated outcomes= all put both bets on; comma, outcomes[0]= and the /event/ page did not). A DK outcome id
  // names one exact line, so the link works only while DK still shows the line from Stix's latest pull (every DK line move
  // in 3 days of history changed the id); the button shows when those lines were pulled.
  const DK_SLIP = /^https:\/\/sportsbook\.draftkings\.com\/\?outcomes=([^&#]+)$/;
  const dkSlipUrl = (legs) => "https://sportsbook.draftkings.com/?outcomes=" + legs.map((l) => l.dk.oc).join("+");
  const dkLeg = (l) => Object.assign({}, l, { bet: { line: l.dk.line, odds: l.dk.odds, cap: l.dk.cap, gid: l.bet.gid, book: "DraftKings", src: "Bet on DK" } });
  const slipUrl = (legs) => "https://sportsbook.fanduel.com/addToBetslip?" + legs.map((l, j) => `marketId[${j}]=${l.m}&selectionId[${j}]=${l.sel}`).join("&");
  // Both FD buttons save every checked bet to My picks (when the save switch is on), even ones left off the "best FD only" slip (Michael 2026-11-16); Cancel saves nothing.
  // Popup shown when a tapped slip link includes bets with a better DraftKings number. Every choice is a real link
  // (so the phone doesn't block it); "best FD only" opens a slip without the flagged bets.
  // 2026-11-19 (Michael): "Better DK lines to DK" opens DraftKings with the flagged bets (saved as DraftKings picks when the
  // switch is on), and "Do both" opens the best-FD slip, then the popup stays up with "Next: open DraftKings" for a second
  // tap (a phone opens only one app per tap). The popup now stays open after any link until Close or a tap outside it.
  function dkPopup(chunk, tId) {
    document.querySelector(".rl-dkpop")?.remove();
    const flagged = chunk.legs.filter((l) => l.dk), keep = chunk.legs.filter((l) => !l.dk);
    const toDk = flagged.filter((l) => l.dk.oc), noDk = flagged.filter((l) => !l.dk.oc);
    const caps = toDk.map((l) => l.dk.cap).filter(Boolean).sort(), asOf = caps.length ? fmtTime(caps[0]) : "";
    // DK bets go in sets of DK_SET per link, numbered in list order, so a set that loads short is easy to spot (Michael, 2026-11-29).
    const dkSets = [];
    for (let i = 0; i < toDk.length; i += DK_SET) dkSets.push(toDk.slice(i, i + DK_SET));
    const numOf = new Map(toDk.map((l, i) => [l, i + 1]));
    const dkRange = (k) => { const from = k * DK_SET + 1, to = from + dkSets[k].length - 1; return from === to ? `bet ${from}` : `bets ${from}–${to}`; };
    const rows = [...toDk, ...noDk].map((l) => `${numOf.has(l) && dkSets.length > 1 && (numOf.get(l) - 1) % DK_SET === 0 ? `<li class="rl-dkh">DK ${dkRange((numOf.get(l) - 1) / DK_SET)}</li>` : ""}<li>${numOf.has(l) ? `${numOf.get(l)}. ` : ""}<b>${esc(l.name)}</b> ${esc(l.label)} ${l.side === "o" ? "Over" : "Under"}<br><span class="muted small">FD ${num(l.bet.line)} ${odds(l.bet.odds)} · DK ${num(l.dk.line)} ${odds(l.dk.odds)} (better ${l.dk.why})</span></li>`).join("");
    const fdUrl = keep.length ? slipUrl(keep) : "";
    const dkBtns = (one) => `<div class="rl-dksets">${dkSets.map((set, k) => `<a class="betbtn rl-dkset" data-dkpick="dk" data-dkset="${k}" href="${esc(dkSlipUrl(set))}" target="_blank" rel="noopener" title="Opens DraftKings with ${set.length} bet${set.length === 1 ? "" : "s"} on the slip">${dkSets.length > 1 ? `DK ${dkRange(k)}` : `${one} (${set.length})`} ↗</a>`).join("")}</div><span class="muted small rl-dkasof">DK lines as of ${esc(asOf)}. If DK moved a line since, that bet won't load.</span>`;
    const close = `<button type="button" class="betbtn" data-dkpick="cancel">Close</button>`;
    const el = document.createElement("div"); el.className = "rl-dkpop"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    const step1 = () => {
      const both = keep.length && toDk.length
        ? `<a class="betbtn rl-both" data-dkpick="both" href="${esc(fdUrl)}" target="_blank" rel="noopener">Do both: ${keep.length} to FD, then ${toDk.length} to DK ↗</a>` : "";
      const only = keep.length
        ? `<a class="betbtn" data-dkpick="best" href="${esc(fdUrl)}" target="_blank" rel="noopener">Only take best FD lines to FD (${keep.length}) ↗</a>`
        : `<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">No bets have the best line on FD</span>`;
      const dk = toDk.length ? dkBtns("Take better DK lines to DK") : "";
      el.innerHTML = `<div class="rl-dkcard"><b>${flagged.length} of ${chunk.legs.length} bets ${flagged.length === 1 ? "has" : "have"} a better line on DraftKings</b><ul class="rl-dkl">${rows}</ul>
        ${noDk.length ? `<p class="muted small">No DraftKings link for: ${esc(noDk.map((l) => l.name).join(", "))}</p>` : ""}
        <div class="rl-dkbtns">${both}${only}${dk}<a class="betbtn" data-dkpick="all" href="${esc(chunk.url)}" target="_blank" rel="noopener">Take all ${chunk.legs.length} to FD ↗</a>${close}</div></div>`;
    };
    const step2 = () => {
      el.innerHTML = `<div class="rl-dkcard"><b>Step 2 of 2</b><p class="small">Sent ${keep.length} bet${keep.length === 1 ? "" : "s"} to FanDuel. Now the ${toDk.length} better on DraftKings:</p>
        <div class="rl-dkbtns">${dkBtns("Next: open DraftKings")}${close}</div></div>`;
    };
    const save = (legs) => {
      if (!window.STIX_PICKS || !fdSave() || !legs.length) return;
      try { window.STIX_PICKS.recordBets(legs); } catch (err) { console.error("picks from slip popup failed", err); }
    };
    el.addEventListener("click", (ev) => {
      const b = ev.target.closest && ev.target.closest("[data-dkpick]");
      if (!b) { if (ev.target === el) el.remove(); return; } // tap outside the card closes; on the card does nothing
      const pick = b.dataset.dkpick;
      if (pick === "cancel") { el.remove(); return; }
      // The link opens as usual; the popup stays so the next choice is one tap away.
      if (pick === "dk") save((dkSets[+b.dataset.dkset] || []).map(dkLeg));
      else save(chunk.legs); // best, all, both: every checked bet as FanDuel (Michael 2026-11-16), as before
      if (pick === "both") { setTimeout(step2, 0); return; }
      if (!b.querySelector(".rl-done")) b.insertAdjacentHTML("beforeend", ` <span class="rl-done">✓ opened</span>`);
    });
    step1();
    document.body.appendChild(el);
  }
  function fdSlip(t, rows) {
    const now = Date.now(), legs = [], missing = [], chosen = selOf(t.id);
    for (const x of rows) {
      if (!chosen.has(rowKey(x))) continue;
      const { p, r, mid } = x.c;
      // Leads 1–8 have one side for the whole rule; frozen leads 9–12 carry each row's own recorded side (the models can pick Over or Under per player).
      const originalSide = (x.side || t.side) === "over" ? "o" : "u";
      const side = (RL.inverse || {})[t.id] ? (originalSide === "o" ? "u" : "o") : originalSide;
      const e = ((((D.links || {})[p.id] || {})[mid]) || {}).fanduel, o = e && e[side], g = e && D.games[e.gid];
      let m = null, sel = null;
      if (o && FD_SLIP.test(o.url || "") && g && e.gid === r.gid && new Date(g.ko).getTime() > now) {
        try { const u = new URL(o.url); m = u.searchParams.get("marketId"); sel = u.searchParams.get("selectionId"); } catch (err) { m = sel = null; }
      }
      if (m && sel && /^[\d.]+$/.test(m) && /^\d+$/.test(sel)) legs.push({ pid: p.id, mid, side, m, sel, name: p.name, label: mkt[mid].label, dk: dkBetter(p.id, mid, side, r.gid, e), bet: { line: e.point, odds: o.price, cap: e.cap, gid: e.gid, book: "FanDuel", src: "Bet on FD" } });
      else missing.push(`${p.name} (${mkt[mid].label})`);
    }
    // More than FD_SLIP_MAX bets are split into several links of at most FD_SLIP_MAX bets each, in list order.
    const chunks = [];
    for (let i = 0; i < legs.length; i += FD_SLIP_MAX) {
      const part = legs.slice(i, i + FD_SLIP_MAX);
      chunks.push({ legs: part, from: i + 1, to: i + part.length,
        url: slipUrl(part) });
    }
    return { legs, missing, chunks };
  }
  // Shown only where saving picks is possible (signed in with 21+ done, or the old GitHub key on this device).
  function saveSwitch() {
    if (!window.STIX_PICKS || !window.STIX_PICKS.enabled()) return "";
    return `<label class="rl-fdsave small"><input type="checkbox" data-fdsave ${fdSave() ? "checked" : ""}> Also save these to My picks when I tap <span class="muted">(${fdSave() ? "on" : "off: the slip opens, nothing is saved"})</span></label>`;
  }
  function fdSlipBox(t, rows) {
    if (t.challenger) return ""; // Lead 13 (learning challenger): no slip button.
    RL.fdT = t; RL.fdRows = rows;
    const f = fdSlip(t, rows); RL.fdChunks = f.chunks;
    const nSel = selOf(t.id).size;
    const inverseOn = !!((RL.inverse || {})[t.id]);
    const picker = `<div class="small rl-pick" style="display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;flex-wrap:wrap"><span class="rl-pick-actions"><button type="button" class="linkbtn" data-rlall="1">Select all</button> · <button type="button" class="linkbtn" data-rlall="0">Clear</button> <span class="muted">${nSel} selected</span></span><button type="button" class="linkbtn rl-inverse" data-rlall="inverse" aria-pressed="${inverseOn}" title="Bet the opposite side for the selected players" style="margin-left:auto;border:1px solid var(--accent);border-radius:999px;padding:7px 13px;color:var(--ink);white-space:nowrap">${inverseOn ? "⇄ Inverse Stix ON" : "⇄ Inverse Stix"}</button></div>`;
    if (!f.legs.length && !f.missing.length) return `<div class="betbox rl-fd">${picker}<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">Check players to add them to the FanDuel slip</span></div>`;
    if (!f.legs.length) return `<div class="betbox rl-fd">${picker}<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">None of the checked players are on FanDuel</span><span class="muted small">Not on FanDuel: ${esc(f.missing.join(", "))}</span></div>`;
    // Frozen leads 9–12: the slip only opens FanDuel with the recorded side at FanDuel's current line. It never changes the frozen
    // paper record (side, saved quote), which is written elsewhere and scored on the saved pregame quote.
    const sides = new Set(f.legs.map((l) => l.side)), word = sides.size > 1 ? "bet" : sides.has("o") ? "Over" : "Under", many = f.chunks.length > 1;
    const btns = f.chunks.map((c, k) => `<a class="betbtn${many ? " rl-slip" : ""}" href="${esc(c.url)}" target="_blank" rel="noopener" data-fdall="${esc(t.id)}" data-fdchunk="${k}" title="Opens FanDuel with ${c.legs.length} bets on the slip">${many ? `Slip ${k + 1} · ${c.from === c.to ? `bet ${c.from}` : `bets ${c.from}–${c.to}`} ↗` : `Add ${f.legs.length} checked ${word}${f.legs.length > 1 ? "s" : ""} to FanDuel slip ↗`}</a>`).join("");
    return `<div class="betbox rl-fd">${picker}${many ? `<span class="muted small rl-fdnote">FanDuel takes up to ${FD_SLIP_MAX} bets per link, so these ${f.legs.length} ${word}s are split into ${f.chunks.length} slips. Open each one.</span><div class="rl-slips">${btns}</div>` : btns}${t.frozen ? `<span class="muted small">Opens FanDuel at its current line, which can differ from the saved line shown. The frozen record is not changed.</span>` : ""}${f.missing.length ? `<span class="muted small">Not on FanDuel: ${esc(f.missing.join(", "))}</span>` : ""}${saveSwitch()}</div>`;
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("[data-rlall]");
    if (a && RL.fdT && RL.fdRows) {
      const s = selOf(RL.fdT.id);
      if (a.dataset.rlall === "inverse") {
        // Keep the selected players; reverse each selected signal's Over/Under direction.
        RL.inverse = RL.inverse || {};
        RL.inverse[RL.fdT.id] = !RL.inverse[RL.fdT.id];
      } else {
        s.clear();
        if (a.dataset.rlall === "1") RL.fdRows.forEach((x) => s.add(rowKey(x)));
      }
      document.querySelectorAll("[data-rlck]").forEach((el) => { el.checked = s.has(el.dataset.rlck); });
      refreshSlipBox(); return;
    }
  });
  document.addEventListener("click", (e) => {
    // Switch off: FanDuel opens and nothing is saved. Switch on: save only the slip (chunk) that was tapped.
    const b = e.target.closest && e.target.closest("[data-fdall]"); if (!b) return;
    const chunk = (RL.fdChunks || [])[+b.dataset.fdchunk || 0];
    // Any bet with a better DraftKings number: hold the tap and ask first (the popup's links open FanDuel and save as chosen).
    if (chunk && chunk.legs.some((l) => l.dk)) { e.preventDefault(); dkPopup(chunk, b.dataset.fdall); return; }
    if (!window.STIX_PICKS || !fdSave()) return;
    try { window.STIX_PICKS.recordBets((chunk || {}).legs || []); } catch (err) { console.error("picks from FanDuel slip failed", err); }
  });
  function refreshSlipBox() {
    const box = document.querySelector(".rl-fd"); if (!box || !RL.fdT || !RL.fdRows) return;
    box.outerHTML = fdSlipBox(RL.fdT, RL.fdRows);
  }
  document.addEventListener("change", (e) => {
    const k = e.target && e.target.matches && e.target.matches("[data-rlck]") ? e.target : null;
    if (k && RL.fdT) { const s = selOf(RL.fdT.id); if (k.checked) s.add(k.dataset.rlck); else s.delete(k.dataset.rlck); refreshSlipBox(); return; }
    const c = e.target && e.target.matches && e.target.matches("[data-fdsave]") ? e.target : null; if (!c) return;
    setFdSave(c.checked);
    const note = c.parentNode && c.parentNode.querySelector(".muted"); if (note) note.textContent = `(${c.checked ? "on" : "off: the slip opens, nothing is saved"})`;
  });

  const PAGE = 10;
  const pageKey = (t) => `${t.id}|${RL.gid || ""}|${RL.mk || ""}`;
  function body(head) {
    const t = visibleTabs().find((x) => x.id === RL.tab) || TABS[0];
    const list = compute(t.id).filter(nm);
    let h = head === false ? "" : `<p class="callout small"><b>${t.n}. ${esc(t.title)}.</b> ${sideChip(t)}<br><span class="muted">${recLine(t)}</span></p>`;
    if (t.challenger && !D.challenger?.version) return h + `<p class="muted">Awaiting the first Tuesday-afternoon training run. Frozen signals continue unchanged.</p>`;
    if (t.frozen && !list.length) return h + `<p class="muted">No upcoming matches yet. Weekly snapshots populate a provisional watchlist; matches can change until the pregame capture locks the decision. Only locked decisions are scored.</p>`;
    if (t.spread && !Object.values(D.games).some((g) => g.spread != null)) return h + `<p class="muted">Point spreads (nflverse schedule) aren't in the app's data yet, so this signal can't be filled.</p>`;
    if (!list.length && RL.gid) return h + `<p class="muted">No players in ${esc(gameLabel(RL.gid))} match signal ${t.n} right now.</p>`;
    if (!list.length) return h + `<p class="muted">No upcoming lines match right now. Lines for most games arrive Monday night to Tuesday; this fills in as they do.</p>`;
    const heads = t.id === "qbru" && RL.opt.qbru === 3 ? ["Line (last game → now)", "Last 3"] : HEADS[MEM(t.id)];
    // 10 players per page (Michael 2026-11-07). The FanDuel slip and Select all work on the whole list, not just the page shown.
    const pages = Math.ceil(list.length / PAGE), key = pageKey(t), pg = Math.min(Math.max(+(RL.pg || {})[key] || 0, 0), pages - 1);
    (RL.pg = RL.pg || {})[key] = pg; RL.curKey = key;
    h += fdSlipBox(t, list);
    h += `<div class="panel rlist">`;
    for (const x of list.slice(pg * PAGE, pg * PAGE + PAGE)) {
      const { p, r, mid, cur } = x.c;
      h += `<div class="rlrow"><div class="rlhead">${t.challenger ? "" : `<input type="checkbox" class="rl-ck" data-rlck="${esc(rowKey(x))}" aria-label="Add ${esc(p.name)} to the FanDuel slip" ${selOf(t.id).has(rowKey(x)) ? "checked" : ""}>`}<a class="pname" href="#/player/${p.id}" data-rpid="${esc(p.id)}" data-rmid="${esc(mid)}">${esc(p.name)}</a>
          <span class="rlstat">${esc(mkt[mid].label)}</span><span class="rlsize">${x.badge || ""}</span></div>
        <div class="muted small">${esc(p.pos)} · ${esc(r.slot || "")} · ${esc(r.team)} · ${esc(rowGame(r))} · ${fmtTime(r.ko)} · line from ${esc(cur.label)}</div>
        <div class="rlcells">${x.cells.map((v, k) => `<span><span class="muted small">${heads[k]}</span> ${v}</span>`).join("")}</div></div>`;
    }
    const pager = pages > 1 ? `<div class="rl-pager small"><button type="button" class="linkbtn" data-rlpg="-1" ${pg === 0 ? "disabled" : ""}>‹ Prev</button><span class="muted">Page ${pg + 1} of ${pages} · ${pg * PAGE + 1}–${Math.min(list.length, pg * PAGE + PAGE)} of ${list.length}</span><button type="button" class="linkbtn" data-rlpg="1" ${pg === pages - 1 ? "disabled" : ""}>Next ›</button></div>` : "";
    return h + `</div>${pager}`;
  }

  // Week-cluster 95% intervals from the 2026-11-11 thesis audit (2025 wk1-18 + 2026 wk1-9 replay, flat 1-unit bets). Historical, not live.
  const AUDIT = {
    qbr1: { rec: "62–28", roi: 30.2, lo: 11.3, hi: 48.2 }, sc1: { rec: "187–132", roi: 10.9, lo: 1.9, hi: 19.6 },
    sc2: { rec: "50–26", roi: 24.2, lo: -0.2, hi: 44.3 }, cm1te: { rec: "32–14", roi: 31.4, lo: 8.8, hi: 53.6 },
    cm120: { rec: "67–36", roi: 23.2, lo: 9.3, hi: 38.3 }, qbch: { rec: "173–128", roi: 8.4, lo: -0.9, hi: 16.9 }, // QBCH: replay of the 2026-11-20 rule (1st-quarter QB); old rule was 182–126, +11.5%
    l9: { rec: "91–56", roi: 17.1, lo: 2.9, hi: 31.4 }, s03: { rec: "159–119", roi: 8.3, lo: -1.1, hi: 18.6 },
    sp1: { rec: "126–80", roi: 15.9, lo: -1.5, hi: 31.3 }, sp2: { rec: "121–81", roi: 12.7, lo: -1.8, hi: 28.8 }, sp3: { rec: "24–17", roi: 10.9, lo: -23.2, hi: 44.4 },
    sp4: { rec: "23–16", roi: 11.7, lo: -20.3, hi: 40.9 }, sp5: { rec: "297–224", roi: 7.6, lo: 1.2, hi: 13.9 },
    qbr2: { 5: { rec: "29–12", roi: 33.8, lo: 14.5, hi: 54.9 } },
    qbr4: { 25: { rec: "85–59", roi: 11.7, lo: -1.9, hi: 26.3, note: "tested as lines of 25 to 39.5" }, 40: { rec: "16–9", roi: 20.8, lo: -26.7, hi: 70.8 } },
  };
  // ROI by season from the same audit (2025 weeks 1-18, 2026 weeks 1-9). The audit report gives each season's ROI but not each season's W-L.
  const AUDIT_YR = {
    qbr1: [23.2, 46.6], sc1: [5.0, 20.3], sc2: [20.9, 30.7], cm1te: [29.8, 35.1], cm120: [24.7, 19.6], qbch: [11.5, 2.6],
    qbr2: { 5: [32.5, 37.1] }, qbr4: { 25: [6.2, 21.2], 40: [13.2, 51.3] },
    l9: [20.0, 10.9], s03: [7.5, 10.3], sp1: [17.8, 10.0], sp2: [16.6, 0.5], sp3: [9.0, 18.5], sp4: [22.2, -28.9], sp5: [7.5, 7.9],
  };
  AUDIT.qbru = { 1: AUDIT.qbr4[25], 2: AUDIT.qbr1, 3: AUDIT.qbr2[5] }; // QBRu modes = the three old signals' audit rows
  AUDIT_YR.qbru = { 1: AUDIT_YR.qbr4[25], 2: AUDIT_YR.qbr1, 3: AUDIT_YR.qbr2[5] };
  const pc = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
  // Late-yardage study (2026-11-15), now shown as the three-season replay (Michael 2026-11-24, claude/three-season-rerun-2026-11-22.md):
  // 2024 + 2025 + 2026 wk 1-11, receiving yards, 1 unit at the saved price, week-cluster 95% intervals. Picked after seeing results;
  // yr = ROI by season [2024, 2025, 2026]. Historical, not live.
  const Y3 = ["2024", "2025", "2026"], W3 = "2024 + 2025 + 2026 wk 1–11";
  // 2023 receiving lines, bought 2026-12-14 after every signal was chosen (research/history_2023). Y4 rows include them.
  const Y4 = ["2023", ...Y3], W4 = "2023 + 2024 + 2025 + 2026 wk 1–11";
  const F23 = " The 2023 lines were added 2026-12-14 and were not used to find it.";
  const STUDY = {
    sy25: { rec: "96–68", roi: 10.6, lo: -4.3, hi: 25.9, yr: [-13.7, -15.5, 24.0, 47.4], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 }, synl: { rec: "210–165", roi: 5.9, lo: -6.0, hi: 17.1, yr: [-6.0, -11.8, 14.5, 35.6], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 },
    // SY toggle (Michael 2026-11-24): three-season replay (2024, 2025 and 2026 weeks 1–11; claude/three-season-rerun-2026-11-22.md). 2024 is the only season not used to find them.
    syc40: { rec: "226–166", roi: 8.7, lo: -0.9, hi: 18.1, yr: [-12.5, 14.9, 19.1, 28.4], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11", found: "Picked after seeing 2024 to 2026." + F23 },
    syl45: { rec: "78–54", roi: 11.5, lo: -5.5, hi: 29.6, yr: [-13.8, 19.7, 36.8, 21.8], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11", found: "Picked after seeing 2024 to 2026." + F23 },
    syypc: { rec: "113–76", roi: 12.9, lo: 0.5, hi: 24.8, yr: [5.9, 3.3, 19.2, 28.5], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11", found: "Picked after seeing 2024 to 2026." + F23 }, fhr30: { rec: "167–132", roi: 5.4, lo: -5.6, hi: 16.1, yr: [-13.5, -11.3, 16.9, 28.9], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 },
    fhnl: { rec: "419–332", roi: 5.4, lo: -0.7, hi: 11.5, yr: [0.8, -7.6, 11.9, 23.4], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 }, bl200: { rec: "228–203", roi: 0.0, lo: -8.9, hi: 8.6, yr: [-7.3, -20.6, 6.6, 26.0], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 },
    nlu20: { rec: "217–210", roi: -4.1, lo: -13.8, hi: 5.2, yr: [-8.9, -28.5, 4.2, 26.3], yrl: Y4, win: W4, found: "Picked after seeing 2024 to 2026." + F23 },
  };
  // WX1 replay (2026-11-24, data/history_graded props_2024.csv + props_2025.csv, nflverse results): Under on WR/TE/RB receiving yards, open-air games with
  // wind of 15+ mph, 1 unit at the saved price (kickoff-3h snapshot), pushes refunded, 35 games, week-cluster 95% interval (20,000 resamples of weeks).
  // Receiving yards only because the 2024 archive has no receptions or passing lines (2025 alone on all three markets: 270-170, +15.5%).
  // The wind is the one measured AFTER the game (nflverse), so this is a replay, not a bet that could be placed. The tile's own record uses only the
  // stored ~20-minute pre-kickoff reading and starts empty.
  STUDY.wx1 = { rec: "225–160", roi: 10.2, lo: 0.1, hi: 19.9, yr: [6.5, 13.5], yrl: ["2024", "2025"], win: "2024 + 2025 · receiving yards · wind measured after the game (replay)" };
  // WX replays (2026-11-28, claude/weather-wx-real-odds-2026-11-28.md): WR + TE receptions and receiving yards Under, DraftKings main line (FanDuel fallback), 1 unit at the saved
  // Under price, pushes refunded, week-cluster 95% interval (20,000 resamples of weeks). Wind 18+: 2024 + 2025 use the wind nflverse reports after the game (2024 has receiving yards
  // only), 2026 the stored reading; 11 games. Rain 0.3+: 2026 only (no rain data before), mostly the archive rain measured after the game, 4 games; too few for an interval.
  STUDY.wx18 = { rec: "115–63", roi: 22.0, lo: -3.1, hi: 44.3, yr: [-23.0, 34.7, 23.0, 49.9], yrl: Y4, win: "2023–2026 · wind measured after the game in 2023 to 2025", found: "Wind cut-off picked after seeing these games. These figures leave out the 2024 receptions added 2026-12-13 (shown separately above)." + F23 };
  STUDY.wxr3 = { rec: "55–19", roi: 35.8, lo: null, hi: null, yr: [35.8], yrl: ["2026"], win: "2026 · 4 games", found: "Rain cut-off picked after seeing these games." };
  // GR1 / SP6 replay (2026-11-24, situational-splits study): data/history_graded props_2024.csv + props_2025.csv + the app's 2026 wk 1-11 lines, DraftKings main line (FanDuel
  // fallback), 1 unit at the saved Under price, pushes refunded, week-cluster 95% interval (20,000 resamples of weeks). Both rules were found on these same three seasons.
  const F_SPLIT = "Found in the situational-splits study on 2024 to 2026. The 2023 rushing lines, added 2027-01-01, were not used to find it.";
  STUDY.gr1 = { rec: "1368–1091", roi: 4.6, lo: 1.1, hi: 7.9, yr: [2.9, 5.6, 2.3, 8.8], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · QB + RB rushing yards · neutral sites left out", found: F_SPLIT };
  // TR-UP3 replay (2026-11-26, claude/snap-rate-shift-study-2026-11-26.md): WR/TE/RB receptions + receiving yards, DraftKings main line (FanDuel fallback), 1 unit at the saved Under price,
  // pushes refunded, 2024 + 2025 + 2026 wk 1-11, week-cluster 95% interval (2,000 resamples of weeks). Found on all three seasons, so no season is a clean out-of-sample test.
  // TR-UP3-R replay (2026-11-29, claude/snap-rate-shift-study-2026-11-26.md): the TR-UP3 bets where this week's line is 10%+ above the average of his lines in his earlier games (needs at least one earlier line). Same bets, prices and interval method as TR-UP3.
  STUDY.tr3r = { rec: "406–287", roi: 8.8, lo: -0.0, hi: 17.3, yr: [-5.0, 2.9, 17.4, 30.6], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE + RB receptions + receiving yards", found: "The 10% line condition was chosen after seeing TR-UP3 results on 2024 to 2026 receiving yards and 2025 to 2026 receptions. 2024 receptions were added 2026-12-13 and are the only part of 2024 to 2026 not seen." + F23 };
  STUDY.tr3 = { rec: "734–586", roi: 4.0, lo: -3.1, hi: 10.9, yr: [-9.1, 2.1, 15.0, 12.9], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE + RB receptions + receiving yards", found: "Found in the 2026-11-26 snap-rate study on 2024 to 2026 receiving yards and 2025 to 2026 receptions. 2024 receptions were added 2026-12-13 and are the only part of 2024 to 2026 not seen." + F23 };
  // RR (Catches Raised) replay (2026-11-27): WR + TE receptions Under, slotted players, DraftKings main line (FanDuel fallback), 1 unit at the saved Under price, pushes refunded,
  // 2024 + 2025 + 2026 wk 1-11 (2024 receptions added 2026-12-13; research/history_2024/blind_rec.py --study), week-cluster 95% interval (4,000 resamples of weeks). The WR + TE cut was chosen after seeing the results (RBs were the weak group).
  // RP1 replay (2026-11-27, claude/rec-price-split-2026-11-27.md; WR + TE only since 2026-12-05, figures re-run on research/three_season): WR + TE receptions Under priced -130 to -149 (inclusive), DraftKings main line (FanDuel fallback), 1 unit at the saved Under price,
  // 2024 + 2025 + 2026 wk 1-11 (2024 receptions added 2026-12-13; research/history_2024/blind_rec.py --study), week-cluster 95% interval (4,000 resamples of weeks). The price band was chosen after seeing the price-bucket split.
  STUDY.rp1 = { rec: "858–565", roi: 3.9, lo: -0.9, hi: 8.4, yr: [-3.5, 0.4, 9.5, 9.2], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE receptions · Under priced −130 to −149", found: "Found on 2025 and 2026: the −130 to −149 band was picked after seeing every price bucket. 2024 receptions were added 2026-12-13, so 2024 is a blind test." + F23 };
  // NQB replay (2026-11-28, claude/nqb-replay-2026-11-28.md): WR + TE receiving yards Under and receptions Under, DraftKings main line (FanDuel fallback), 1 unit at the saved Under price, pushes
  // refunded, 2024 + 2025 + 2026 wk 1-11 (2024 receptions added 2026-12-13), week-cluster 95% interval (20,000 resamples of weeks). "This game's QB" is the QB with a posted
  // pass-yds line where the data has one (2025 archive, 2026 live rule); 2024 has no QB lines, so 2024 uses the nflverse game file's actual starter. Earlier starts come from the game file (2024, 2025) or the
  // 1st-quarter QB (2026). Found as a side finding on these same seasons, so no season is a clean test.
  const NQB_FOUND = "Found as a side finding of the QB-quality study on all three seasons, so 2024 to 2026 are not clean out-of-sample tests. Several cuts of the idea were tried and these are the better-looking ones. Both intervals include zero.";
  STUDY.nqb2 = { rec: "680–577", roi: 1.1, lo: -7.5, hi: 9.3, yr: [-13.9, 10.4, 6.9, 5.6], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE receiving yards + receptions", found: NQB_FOUND + F23 };
  STUDY.nqb1 = { rec: "262–205", roi: 4.7, lo: -10.3, hi: 18.9, yr: [-13.9, 18.2, 16.4, 0.5], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE receiving yards + receptions", found: NQB_FOUND + F23 };
  // Catch ↑+ replay (2026-12-01, claude/receiving-metric-scan-2026-12-01.md): WR + TE receptions Under, line above his line at his previous game, season metric in his position's top third
  // (cut-offs set on 2025 + 2026 wk 1-8). DraftKings main line (FanDuel fallback), 1 unit at the saved Under price, pushes 0, week-cluster 95% interval (4,000 resamples of weeks).
  const CUP_FOUND = "Picked from the 2026-12-01 receiving-metric scan after seeing 2025 and 2026. 2024 receptions were added 2026-12-13, so 2024 is a blind test. In weeks 9 to 12 it went {f} while the rest of Catch ↑ went {r}.";
  STUDY.cuadot = { rec: "177–114", roi: 5.6, lo: -4.2, hi: 15.8, yr: [1.3, -20.4, 23.8, 45.7], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–8 · WR + TE receptions", found: CUP_FOUND.replace("{f}", "20–9 (+19.4%)").replace("{r}", "+9.1%") + F23 };
  STUDY.cuwopr = { rec: "236–161", roi: 5.2, lo: -4.1, hi: 14.7, yr: [10.7, -20.2, 21.6, 20.9], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–8 · WR + TE receptions", found: CUP_FOUND.replace("{f}", "25–9 (+27.2%)").replace("{r}", "+6.7%") + F23 };
  STUDY.rrwt = { rec: "761–544", roi: 1.5, lo: -4.2, hi: 7.2, yr: [-0.6, -12.7, 9.4, 12.1], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE receptions", found: "Found on 2025 and 2026, and the WR + TE cut was chosen after seeing them. 2024 receptions were added 2026-12-13, so 2024 is a blind test." + F23 };
  // YAC Spike replay (2026-12-14, chat study): WR+TE+RB receiving yards, 2023-2025 graded files + 2026 wk 1-14, saved price, week-cluster interval.
  STUDY.yacs = { rec: "178–139", roi: 6.0, lo: -5.6, hi: 17.9, yr: [2.0, 1.3, -1.1, 27.2], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–14 · WR + TE + RB receiving yards", found: "Picked after seeing all four seasons, so no season is unseen." };
  // GR1-D replay (2026-11-27): the GR1 universe (QB + RB rushing yards, grass, neutral sites left out) with his team an underdog (nflverse spread_line, pick'em left out), same source,
  // price rule and week-cluster interval (20,000 resamples) as GR1, 2024 + 2025 + 2026 wk 1-11 (the window before the 2026-11-27 freeze). Underdog filter chosen after seeing the results.
  STUDY.gr1d = { rec: "706–494", roi: 10.5, lo: 5.0, hi: 15.9, yr: [12.5, 7.5, 13.5, 7.5], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · QB + RB rushing yards · grass · team an underdog · neutral sites left out", found: "The underdog filter was chosen after seeing that grass favorites were flat, on 2024 to 2026, so those seasons overstate it. The 2023 rushing lines, added 2027-01-01, were not used.", approx: " The point spread is a closing-type number from nflverse." };
  STUDY.sp6 = { rec: "909–703", roi: 6.3, lo: 1.0, hi: 11.3, yr: [2.2, 2.5, 14.4, 4.8], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE + RB receiving yards", found: "Found in the situational-splits study on 2024 to 2026.", approx: " The point spread is a closing-type number from nflverse." + F23 };
  STUDY.sp2 = { rec: "273–189", roi: 10.9, lo: 1.6, hi: 19.9, yr: [1.6, 9.0, 16.6, 16.1], yrl: Y4, win: "2023 + 2024 + 2025 + 2026 wk 1–11 · WR + TE + RB receptions", found: "Found on 2025 and 2026 weeks 1–9 (the 2026-11-11 audit). 2024 receptions were added 2026-12-13, so 2024 is a blind test.", approx: " The point spread is a closing-type number from nflverse." + F23 };
  // 2024 receptions blind back test (2026-12-13, research/history_2024/blind_rec.py; same numbers as data/blind_2024_rec.json).
  const BLIND = {"rrwt": {"w": 177, "l": 176, "roi": -12.7, "lo": -23.7, "hi": -0.8, "clean": "full", "verdict": "Failed"}, "cuadot": {"w": 42, "l": 48, "roi": -20.4, "lo": -34.5, "hi": -7.2, "clean": "full", "verdict": "Failed"}, "cuwopr": {"w": 55, "l": 68, "roi": -20.2, "lo": -34.2, "hi": -4.3, "clean": "full", "verdict": "Failed"}, "rp1": {"w": 213, "l": 154, "roi": 0.4, "lo": -11.1, "hi": 11.6, "clean": "full", "verdict": "About break even"}, "sp2": {"w": 48, "l": 34, "roi": 9.0, "lo": -6.0, "hi": 23.4, "clean": "part", "verdict": "Positive, not proven"}, "l10": {"w": 69, "l": 61, "roi": -0.2, "lo": -18.1, "hi": 18.6, "clean": "full", "verdict": "About break even"}, "tr3": {"w": 111, "l": 99, "roi": -1.5, "lo": -15.4, "hi": 11.7, "clean": "part", "verdict": "About break even"}, "tr3r": {"w": 59, "l": 58, "roi": -6.5, "lo": -26.6, "hi": 10.1, "clean": "part", "verdict": "Lost money"}, "nqb2": {"w": 89, "l": 68, "roi": 6.3, "lo": -8.0, "hi": 17.8, "clean": "part", "verdict": "Positive, not proven"}, "nqb1": {"w": 31, "l": 23, "roi": 8.7, "lo": -16.9, "hi": 25.9, "clean": "part", "verdict": "Positive, not proven"}, "wx18": {"w": 12, "l": 7, "roi": 21.7, "lo": 1.3, "hi": 45.3, "clean": "part", "verdict": "Too few bets"}};
  const BLIND_BASE = -2.0;
  const blindLine = (id) => { const b = BLIND[id]; return b ? `<b>2024 receptions · blind test: ${b.verdict}</b><br>${b.w}–${b.l}, <b>${pc(b.roi)}</b> ROI (95% interval ${pc(b.lo)} to ${pc(b.hi)}). Every 2024 WR/TE receptions Under: ${pc(BLIND_BASE)}.${b.clean === "part" ? " Not fully blind: the signal had been looked at on 2024 receiving yards." : ""}` : ""; };
  // Three-season replay for the audit and indicator tiles (Michael 2026-11-24), same source as the SY tiles above: claude/three-season-rerun-2026-11-22.md and its ledger
  // 2023 back test (2026-12-14, research/history_2023; same numbers as data/backtest_2023.json). Regular season, Under.
  const BT23 = {"sy25": {"w": 25, "l": 30, "roi": -13.7, "lo": -38.7, "hi": 12.6, "verdict": "Lost money", "m": "rec_yds"}, "synl": {"w": 61, "l": 62, "roi": -6.0, "lo": -24.5, "hi": 11.6, "verdict": "Lost money", "m": "rec_yds"}, "syc40": {"w": 70, "l": 80, "roi": -12.5, "lo": -25.0, "hi": 0.0, "verdict": "Lost money", "m": "rec_yds"}, "syl45": {"w": 22, "l": 26, "roi": -13.8, "lo": -32.7, "hi": 10.3, "verdict": "Lost money", "m": "rec_yds"}, "syypc": {"w": 33, "l": 26, "roi": 5.9, "lo": -15.2, "hi": 24.0, "verdict": "Positive, not proven", "m": "rec_yds"}, "fhr30": {"w": 29, "l": 34, "roi": -13.5, "lo": -32.8, "hi": 5.0, "verdict": "Lost money", "m": "rec_yds"}, "fhnl": {"w": 112, "l": 98, "roi": 0.8, "lo": -6.9, "hi": 9.1, "verdict": "About break even", "m": "rec_yds"}, "bl200": {"w": 52, "l": 54, "roi": -7.3, "lo": -22.8, "hi": 8.4, "verdict": "Lost money", "m": "rec_yds"}, "nlu20": {"w": 59, "l": 63, "roi": -8.9, "lo": -26.3, "hi": 8.2, "verdict": "Lost money", "m": "rec_yds"}, "wx18": {"w": 9, "l": 13, "roi": -23.0, "lo": -69.1, "hi": 32.3, "verdict": "Too few bets", "m": "recrec_yds"}, "tr3r": {"w": 84, "l": 78, "roi": -5.0, "lo": -18.4, "hi": 9.0, "verdict": "Lost money", "m": "recrec_yds"}, "tr3": {"w": 171, "l": 179, "roi": -9.1, "lo": -16.4, "hi": -2.4, "verdict": "Failed", "m": "recrec_yds"}, "rp1": {"w": 193, "l": 153, "roi": -3.5, "lo": -12.0, "hi": 5.0, "verdict": "Lost money", "m": "rec"}, "nqb2": {"w": 177, "l": 207, "roi": -13.9, "lo": -25.8, "hi": -0.8, "verdict": "Failed", "m": "recrec_yds"}, "nqb1": {"w": 63, "l": 75, "roi": -13.9, "lo": -36.3, "hi": 15.7, "verdict": "Lost money", "m": "recrec_yds"}, "cuadot": {"w": 52, "l": 35, "roi": 1.3, "lo": -12.6, "hi": 18.0, "verdict": "About break even", "m": "rec"}, "cuwopr": {"w": 78, "l": 47, "roi": 10.7, "lo": -1.2, "hi": 25.5, "verdict": "Held up", "m": "rec"}, "rrwt": {"w": 185, "l": 137, "roi": -0.6, "lo": -11.1, "hi": 10.2, "verdict": "About break even", "m": "rec"}, "sp6": {"w": 216, "l": 180, "roi": 2.2, "lo": -5.3, "hi": 8.5, "verdict": "Positive, not proven", "m": "rec_yds"}, "sp2": {"w": 71, "l": 61, "roi": 1.6, "lo": -12.9, "hi": 15.7, "verdict": "About break even", "m": "rec"}, "sc1": {"w": 81, "l": 79, "roi": -4.0, "lo": -18.9, "hi": 10.0, "verdict": "Lost money", "m": "rec_yds"}, "qbch": {"w": 113, "l": 101, "roi": -1.4, "lo": -13.1, "hi": 9.6, "verdict": "About break even", "m": "rec_yds"}, "l9": {"w": 71, "l": 53, "roi": 8.0, "lo": -12.4, "hi": 29.4, "verdict": "Positive, not proven", "m": "rec_yds"}, "s03": {"w": 103, "l": 103, "roi": -5.6, "lo": -23.2, "hi": 11.6, "verdict": "Lost money", "m": "rec_yds"}, "sp1": {"w": 82, "l": 58, "roi": 9.9, "lo": -6.6, "hi": 25.1, "verdict": "Positive, not proven", "m": "rec_yds"}};
  const BT23_BASE = {"rec_yds": -4.9, "rec": -4.6};
  const bt23Line = (id) => { const b = BT23[id]; if (!b) return ""; const base = [b.m.includes("rec_yds") ? `receiving yards ${pc(BT23_BASE.rec_yds)}` : "", /rec(?!_)/.test(b.m) ? `receptions ${pc(BT23_BASE.rec)}` : ""].filter(Boolean).join(", "); return `<b>2023 back test: ${b.verdict}</b><br>${b.w}–${b.l}, <b>${pc(b.roi)}</b> ROI (95% interval ${pc(b.lo)} to ${pc(b.hi)}). Every 2023 WR/TE Under: ${base}.${id === "nqb1" || id === "nqb2" || id === "qbch" ? " Uses the QB who played the first quarter, known only after kickoff." : ""}${id === "wx18" ? " Uses wind measured after the game." : ""}`; };
  // CSV (2023 to 2026 wk 1-11, DraftKings main line, 1 unit at the saved price, week-cluster 95% intervals). Shown in each tile's info
  // popup in place of the 2025 + 2026 wk 1-9 audit figures; the tile's rule, list and live record are untouched.
  const F_AUD = "Found on 2025 and 2026 weeks 1–9 (the 2026-11-11 audit), so 2024 is the only full season not used to find it.";
  const F_LEAD = "Found on 2026 weeks 1–7, so 2024 and 2025 were both not used to find it.";
  const A_SLOT = " The 2024 depth slots are rebuilt from snap share, so they approximate the app's slots.";
  const A_SPREAD = " The point spread is a closing-type number from nflverse.";
  const mk3 = (rec, roi, lo, hi, yr, found, approx) => ({ rec, roi, lo, hi, yr, yrl: Y3, win: W3, found, approx });
  const mk4 = (rec, roi, lo, hi, yr, found, approx) => ({ rec, roi, lo, hi, yr, yrl: Y4, win: W4, found: found.replace("so 2024 is the only full season not used to find it", "so 2024 was not used to find it") + F23, approx });
  // Rushing and passing lines for 2023, and passing lines for 2024, bought 2027-01-01 (research/history_unseen).
  const F_BOUGHT = "Found on 2025 and 2026 weeks 1–9 (the 2026-11-11 audit). ";
  const F_RUSH = F_BOUGHT + "2024 was not used to find it, and neither were the 2023 rushing lines, added 2027-01-01.";
  const F_PASS = F_BOUGHT + "The 2023 lines and the 2024 passing lines, added 2027-01-01, were not used to find it.";
  const F_LINES = F_BOUGHT + "2024 was not used to find it, nor was 2023. Passing lines added 2027-01-01 now show this game's QB for 2023 and 2024.";
  const mkN = (rec, roi, lo, hi, yr, found, approx) => ({ rec, roi, lo, hi, yr, yrl: Y4, win: W4, found, approx });
  const R3 = {
    qbru: { 1: mkN("238–164", 11.8, 2.9, 21.0, [20.7, 2.6, 7.5, 25.9], F_RUSH, A_SLOT), 2: mkN("151–83", 21.9, 9.8, 33.6, [31.4, 6.6, 23.2, 46.6], F_RUSH, A_SLOT), 3: mkN("66–39", 18.1, 3.1, 33.4, [11.0, -3.4, 34.3, 45.0], F_RUSH, A_SLOT) },
    qbr1: mkN("151–83", 21.9, 9.8, 33.6, [31.4, 6.6, 23.2, 46.6], F_RUSH, A_SLOT),
    qbr2: { 5: mkN("66–39", 18.1, 3.1, 33.4, [11.0, -3.4, 34.3, 45.0], F_RUSH, A_SLOT), 7: mkN("32–14", 30.4, 5.4, 55.5, [35.6, -13.1, 70.2, 41.4], F_RUSH, A_SLOT) },
    qbr4: { 25: mkN("164–120", 9.1, -1.1, 19.7, [11.7, -0.4, 6.2, 25.9], F_RUSH, " Tested as lines of 25 to 39.5."), 40: mkN("74–44", 18.4, -1.0, 36.5, [30.4, 8.0, 13.2, 26.1], F_RUSH) },
    sc1: mk4("306–251", 4.0, -4.7, 12.6, [-4.0, -6.1, 4.7, 31.3], F_AUD, A_SLOT), sc2: mkN("88–71", 4.5, -12.4, 21.1, [-22.4, -8.0, 20.3, 36.9], F_RUSH, A_SLOT),
    qbch: mkN("402–338", 2.1, -4.2, 7.9, [-1.8, -0.6, 7.3, 3.3], F_LINES),
    l9: mk4("239–181", 7.5, -2.0, 16.8, [8.0, -4.4, 20.0, 11.2], F_LEAD), s03: mk4("387–356", -1.5, -9.4, 6.3, [-5.6, -12.1, 7.1, 11.1], F_LEAD),
    sp1: mk4("290–193", 13.2, 3.5, 22.2, [9.9, 3.0, 17.8, 20.2], F_AUD, A_SPREAD), sp5: mkN("715–552", 5.9, 1.3, 10.5, [6.5, 2.2, 8.4, 7.7], F_RUSH, A_SPREAD),
    cm1te: mkN("71–54", 7.0, -13.2, 25.6, [-59.9, 19.4, 27.9, 37.7], F_PASS),
    cm120: mkN("184–139", 7.1, -3.3, 16.9, [-20.3, 14.8, 23.7, 11.4], F_PASS),
    sp3: mkN("54–39", 9.3, -10.5, 29.4, [10.6, -6.5, 9.0, 26.3], F_PASS, A_SPREAD), sp4: mkN("51–40", 5.3, -15.9, 24.9, [-0.1, -6.7, 17.0, 1.0], F_PASS, A_SPREAD),
  };
  const r3 = (t) => { const e = R3[t.id]; return (e && (e.rec ? e : e[RL.opt[t.id]])) || null; };
  // Back light for the tile run charts (Michael 2026-11-16): each signal's 95% ROI interval from the audit/study tables above, or null if untested.
  function roiBand(t) {
    t = memTab(t.id) || t;
    if (t.id === "wx1") return null; // replay used a different wind (measured after the game): no back light on the live tile chart
    const x = STUDY[t.id] || r3(t) || (AUDIT[t.id] && (t.opts ? AUDIT[t.id][RL.opt[t.id]] : AUDIT[t.id]));
    return x && x.lo != null && x.hi != null ? { lo: x.lo, hi: x.hi } : null;
  }
  const NO_REPLAY = "No historical replay is loaded for this signal yet. The tile scores finished games on the wind reading taken about 20 minutes before kickoff, and starts with no record.";
  // Coach quote signals (2026-12-31): discovery weeks only, week-cluster 95% interval. Forward from Week 17.
  STUDY.cqcrit = { rec: "69–33", roi: 26.6, lo: 7.7, hi: 46.2, yr: null, win: "2026 wk 1–16, the weeks it was found in", found: "Found on these same weeks after testing several kinds of quote, so this is not proof. 32 player-games. Only the forward record counts." };
  STUDY.cqrb = { rec: "24–3", roi: 67.4, lo: 33.6, hi: 89.1, yr: null, win: "2026 wk 1–16, the weeks it was found in", found: "Found on these same weeks, one of many splits looked at, so expect much less going forward. Only the forward record counts." };
  function auditLine(t) {
    const st = STUDY[t.id] || r3(t);
    if (st && t.cq) return `<b>Discovery weeks only</b> (${st.win})<br><b>${st.rec}</b>, <b>${pc(st.roi)}</b> ROI, 95% interval <b>${pc(st.lo)} to ${pc(st.hi)}</b>.<br>${st.found}`;
    if (st && t.id === "wx1") return `<b>Replay on wind measured after the game</b><br>2024 + 2025, receiving yards Under (WR/TE/RB): <b>${st.rec}</b>, <b>${pc(st.roi)}</b> ROI, 95% interval <b>${pc(st.lo)} to ${pc(st.hi)}</b>. 2024 alone: ${pc(st.yr[0])} (interval spans zero); 2025 alone: ${pc(st.yr[1])}.<br>Passing yards are not in these figures; 2024 receptions, added 2026-12-13, are not in these figures (they went 82–73, +0.8%). (2025 alone, all three markets: 270–170, +15.5%). This is not a test of the 20-minute reading, which has no record yet. Picked after seeing results.`;
    if (st && t.id === "wxr3") return `<b>2026, 4 games</b><br><b>${st.rec}</b>, <b>${pc(st.roi)}</b> ROI.`;
    if (st && st.yrl) return `<b>${st.yrl.length === 4 ? "Four" : "Three"}-season replay</b> (${st.win})<br>${st.yrl.map((y, i) => `${y}: <b>${pc(st.yr[i])}</b> ROI`).join("<br>")}<br>All seasons: <b>${st.rec}</b>, <b>${pc(st.roi)}</b> ROI, 95% interval <b>${pc(st.lo)} to ${pc(st.hi)}</b>.<br>${st.found || "Found on 2025 and 2026 weeks 1–10, so 2024 is the only season not used to find it."}${st.approx || ""} Picked after seeing results; the interval does not account for the many versions tried.`;
    if (st) return `<b>Late-yardage study replay</b> (2025 weeks 1–18 + 2026 weeks 1–10)<br>2025: <b>${pc(st.yr[0])}</b> ROI<br>2026: <b>${pc(st.yr[1])}</b> ROI<br>Both seasons: <b>${st.rec}</b>, <b>${pc(st.roi)}</b> ROI, 95% interval <b>${pc(st.lo)} to ${pc(st.hi)}</b>.`;
    const a = AUDIT[t.id], x = a && (t.opts ? a[RL.opt[t.id]] : a);
    if (!x && t.id === "wx1") return NO_REPLAY;
    if (!x) return `The audit did not test this setting (${t.optFmt(RL.opt[t.id])}), so there is no interval for it.`;
    const y = AUDIT_YR[t.id], yr = y && (t.opts ? y[RL.opt[t.id]] : y);
    const seasons = yr ? `2025: <b>${pc(yr[0])}</b> ROI<br>2026: <b>${pc(yr[1])}</b> ROI<br>` : "";
    return `<b>Audit replay</b> (2025 wk 1–18 + 2026 wk 1–9)<br>${seasons}Both seasons: <b>${x.rec}</b>, <b>${pc(x.roi)}</b> ROI, 95% interval <b>${pc(x.lo)} to ${pc(x.hi)}</b>${x.note ? ` (${x.note})` : ""}.`;
  }
  // ---------- Signal info popup (Michael 2026-11-17 redesign) ----------
  // Display only: the same rules, wording taken from each tab's desc() above, shown as gate cards plus a results chart.
  // No rule, threshold, list, score or number changes. Numbers come from the AUDIT / AUDIT_YR / STUDY tables above.
  const SGI_SPRITE = `<svg id="sgi-sprite" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="sgi-callout" viewBox="0 0 48 48"><path d="M8 9h32a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H21l-9 8v-8H8a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><line x1="24" y1="15" x2="24" y2="23" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="29" r="2.4" fill="currentColor"/></symbol>
<symbol id="sgi-cleared" viewBox="0 0 48 48"><path d="M8 9h32a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H21l-9 8v-8H8a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3z" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M16 22l6 6 11-12" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></symbol>
<symbol id="sgi-read" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="21" cy="21" r="13"/><line x1="31" y1="31" x2="41" y2="41" stroke-width="5"/><line x1="15" y1="18" x2="27" y2="18"/><line x1="15" y1="25" x2="23" y2="25"/></g></symbol>
<symbol id="sgi-form" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="22.5" x2="44" y2="22.5" stroke-width="1" stroke-dasharray="2.5 2.5" stroke-opacity=".45"/><g fill="currentColor" fill-opacity=".6" stroke="none"><circle cx="11" cy="27" r="2.7"/><circle cx="17.5" cy="27" r="2.7"/><circle cx="24" cy="27" r="2.7"/><circle cx="30.5" cy="27" r="2.7"/><circle cx="37" cy="27" r="2.7"/></g><circle cx="24" cy="34" r="3.2" fill="currentColor" stroke="none"/><circle cx="31.5" cy="40" r="3.2" fill="currentColor" stroke="none"/><path d="M34.5 40C42 40 44 33 44 25L44 9" stroke-width="2.6"/><path d="M44 5.5L40.2 10M44 5.5L47.8 10" stroke-width="2.6"/></g></symbol>
<symbol id="sgi-streak" viewBox="0 0 48 48"><line x1="5" y1="26" x2="43" y2="26" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/><rect x="8" y="20" width="8" height="22" rx="2" fill="currentColor"/><rect x="20" y="22" width="8" height="20" rx="2" fill="currentColor"/><rect x="32" y="17" width="8" height="25" rx="2" fill="currentColor"/></symbol>
<symbol id="sgi-up" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round"><line x1="7" y1="36" x2="21" y2="36" stroke-opacity=".4" stroke-width="3"/><line x1="27" y1="14" x2="41" y2="14" stroke-width="3.5"/><line x1="24" y1="33" x2="24" y2="19" stroke-width="2.5" stroke-dasharray="1 4"/><path d="M24 17l-4 4.5M24 17l4 4.5" stroke-width="2.5"/></g></symbol>
<symbol id="sgi-upt" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round"><line x1="4" y1="40" x2="13" y2="40" stroke-opacity=".4" stroke-width="3"/><line x1="19" y1="13" x2="42" y2="13" stroke-width="3.5"/><line x1="16" y1="35" x2="16" y2="20" stroke-width="2.5" stroke-dasharray="1 4"/><path d="M16 16.5l-4 4.5M16 16.5l4 4.5" stroke-width="2.5"/></g></symbol>
<symbol id="sgi-down" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round"><line x1="7" y1="12" x2="21" y2="12" stroke-opacity=".4" stroke-width="3"/><line x1="27" y1="36" x2="41" y2="36" stroke-width="3.5"/><line x1="24" y1="15" x2="24" y2="29" stroke-width="2.5" stroke-dasharray="1 4"/><path d="M24 31l-4-4.5M24 31l4-4.5" stroke-width="2.5"/></g></symbol>
<symbol id="sgi-lag" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="12" x2="36" y2="38" stroke-width="3"/><line x1="8" y1="12" x2="36" y2="24" stroke-width="3" stroke-opacity=".45"/><circle cx="8" cy="12" r="3" fill="currentColor"/><path d="M42 25v12M39 28l3-3 3 3M39 34l3 3 3-3" stroke-width="1.8"/></g></symbol>
<symbol id="sgi-swap" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><circle cx="12" cy="24" r="5" fill="currentColor" fill-opacity=".25"/><circle cx="36" cy="24" r="5" fill="currentColor"/><path d="M12 15C18 8 30 8 36 15M36 15l-5-1M36 15l1 5"/><path d="M36 33C30 40 18 40 12 33M12 33l5 1M12 33l-1-5"/></g></symbol>
<symbol id="sgi-trail" viewBox="0 0 48 48"><path d="M6 18L16 24L24 30L32 28L42 36V18Z" fill="currentColor" fill-opacity=".25"/><path d="M6 18L16 24L24 30L32 28L42 36" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><line x1="6" y1="18" x2="42" y2="18" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/></symbol>
<symbol id="sgi-lead" viewBox="0 0 48 48"><path d="M6 30L16 24L24 18L32 20L42 12V30Z" fill="currentColor" fill-opacity=".25"/><path d="M6 30L16 24L24 18L32 20L42 12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><line x1="6" y1="30" x2="42" y2="30" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/></symbol>
<symbol id="sgi-cal" viewBox="0 0 48 48"><rect x="2" y="2" width="44" height="44" rx="6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M2 8a6 6 0 0 1 6-6h32a6 6 0 0 1 6 6v3H2z" fill="currentColor" fill-opacity=".35"/><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2.5" stroke-opacity=".5" stroke-dasharray="0 5.333"><line x1="24" y1="18" x2="40.1" y2="18"/><line x1="8" y1="25.5" x2="40.1" y2="25.5"/><line x1="8" y1="33" x2="40.1" y2="33"/><line x1="8" y1="40.5" x2="40.1" y2="40.5"/></g><circle cx="8" cy="25.5" r="4" style="fill:var(--over)"/><path d="M8 27.9V23.1M5.8 25.3l2.2-2.2 2.2 2.2" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="stroke:var(--panel)"/><circle cx="8" cy="33" r="3.1" fill="currentColor"/></symbol>
<symbol id="sgi-rise" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="40" x2="43" y2="40" stroke-opacity=".4" stroke-width="1.5"/><polyline points="8,34 24,24 40,10" stroke-width="2.5"/><circle cx="8" cy="34" r="4" fill="currentColor"/><circle cx="24" cy="24" r="4" fill="currentColor"/><circle cx="40" cy="10" r="4" fill="currentColor"/></g></symbol>
<symbol id="sgi-risef" viewBox="0 0 48 48"><rect x="5" y="5" width="38" height="38" rx="4" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.5"/><g stroke="currentColor" stroke-opacity=".3"><line x1="6" y1="14.5" x2="42" y2="14.5"/><line x1="6" y1="24" x2="42" y2="24"/><line x1="6" y1="33.5" x2="42" y2="33.5"/></g><rect x="8" y="33" width="7" height="7" rx="1.5" fill="currentColor"/><rect x="17" y="27" width="7" height="13" rx="1.5" fill="currentColor"/><rect x="26" y="20" width="7" height="20" rx="1.5" fill="currentColor"/><rect x="35" y="13" width="7" height="27" rx="1.5" fill="currentColor"/></symbol>
<symbol id="sgi-sfav" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="16" font-size="14" font-weight="500">−10</text><text x="24" y="28" font-size="11" opacity=".6">vs</text><text x="24" y="43" font-size="14" font-weight="500" opacity=".4">+10</text></g><ellipse cx="24" cy="11" rx="16" ry="8.5" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-sdog" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="16" font-size="14" font-weight="500" opacity=".4">−10</text><text x="24" y="28" font-size="11" opacity=".6">vs</text><text x="24" y="43" font-size="14" font-weight="500">+10</text></g><ellipse cx="24" cy="38" rx="16" ry="8.5" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-sdogany" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="15" font-size="12" font-weight="500" opacity=".4">fav</text><text x="24" y="27" font-size="10" opacity=".6">vs</text><text x="24" y="41" font-size="12" font-weight="500">dog</text></g><ellipse cx="24" cy="37" rx="15" ry="8" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-sdog65" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="15" font-size="11.5" font-weight="500" opacity=".4">−6.5</text><text x="24" y="27" font-size="10" opacity=".6">vs</text><text x="24" y="41" font-size="11.5" font-weight="500">+6.5</text></g><ellipse cx="24" cy="37" rx="18" ry="8.5" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-rprice" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="17" font-size="13" font-weight="500">−130</text><text x="24" y="28" font-size="11" opacity=".6">to</text><text x="24" y="42" font-size="13" font-weight="500">−149</text></g><rect x="3" y="3" width="42" height="42" rx="10" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-sband" viewBox="0 0 48 48"><g text-anchor="middle" fill="currentColor"><text x="24" y="17" font-size="14" font-weight="500">+3</text><text x="24" y="28" font-size="11" opacity=".6">to</text><text x="24" y="42" font-size="14" font-weight="500">+6.5</text></g><rect x="5" y="3" width="38" height="42" rx="10" fill="none" stroke="currentColor" stroke-width="2"/></symbol>
<symbol id="sgi-field" viewBox="0 0 48 48"><rect x="5" y="10" width="38" height="28" rx="4" fill="currentColor" fill-opacity=".12" stroke="currentColor" stroke-width="1.5"/><g stroke="currentColor" stroke-opacity=".35"><line x1="16" y1="11" x2="16" y2="37"/><line x1="27" y1="11" x2="27" y2="37"/><line x1="38" y1="11" x2="38" y2="37"/></g><line x1="11" y1="14" x2="11" y2="34" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2"/><circle cx="11" cy="24" r="3" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="14" y1="24" x2="23" y2="24"/><path d="M24 24l-4-3.5M24 24l-4 3.5"/><line x1="29" y1="24" x2="40" y2="24" stroke-opacity=".4" stroke-width="2" stroke-dasharray="2 3"/></g></symbol>
<symbol id="sgi-fluke" viewBox="0 0 48 48"><line x1="6" y1="40" x2="42" y2="40" stroke="currentColor" stroke-opacity=".5" stroke-width="1.5"/><rect x="10" y="30" width="11" height="10" rx="2" fill="currentColor" fill-opacity=".4"/><rect x="28" y="9" width="11" height="31" rx="2" fill="currentColor"/><line x1="6" y1="22" x2="42" y2="22" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2.5"/><path d="M33.5 15l-3 6h5l-3 6" fill="none" style="stroke:var(--sgi-bg)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></symbol>
<symbol id="sgi-nolong" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-linecap="round"><rect x="6" y="19" width="10" height="10" rx="2" fill="currentColor"/><rect x="18" y="19" width="8" height="10" rx="2" fill="currentColor"/><rect x="28" y="19" width="14" height="10" rx="2" stroke-width="1.8" stroke-dasharray="3 2" stroke-opacity=".6"/><line x1="30" y1="36" x2="40" y2="12" stroke-width="2.5"/></g></symbol>
<symbol id="sgi-half" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="24" cy="24" r="15"/><path d="M24 24V9A15 15 0 0 0 24 39Z" fill="currentColor" fill-opacity=".35" stroke="none"/><path d="M24 15v9l6 4"/></g></symbol>
<symbol id="sgi-beat" viewBox="0 0 48 48"><line x1="4" y1="34" x2="44" y2="34" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/><rect x="25" y="8" width="17" height="32" rx="2.5" fill="currentColor"/><rect x="6" y="28" width="10" height="12" rx="2" fill="currentColor" fill-opacity=".4"/><path d="M20.5 10v22M17.5 13l3-3 3 3M17.5 29l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><text x="33.5" y="28" text-anchor="middle" font-size="12" font-weight="500" style="fill:var(--sgi-bg)">3x</text></symbol>
<symbol id="sgi-u20" viewBox="0 0 48 48"><line x1="4" y1="38" x2="44" y2="38" stroke="currentColor" stroke-width="1.5" stroke-opacity=".5"/><line x1="35" y1="10" x2="35" y2="38" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2"/><rect x="4" y="19" width="27" height="15" rx="2.5" fill="currentColor"/><text x="17.5" y="30" text-anchor="middle" font-size="11" font-weight="500" style="fill:var(--sgi-bg)">&lt;20</text></symbol>
<symbol id="sgi-rain" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 27a8 8 0 1 1 3-15.4A10 10 0 0 1 36 15a6 6 0 0 1-1 12H14z"/><path d="M16 33l-2 6M24 33l-2 6M32 33l-2 6"/></g></symbol>
<symbol id="sgi-wind" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 17h22a5 5 0 1 0-5-5"/><path d="M6 26h31a5 5 0 1 1-5 5"/><path d="M6 35h14"/></g></symbol>
<symbol id="sgi-startn" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="13" width="11" height="22" rx="2.5" fill="currentColor"/><rect x="18.5" y="13" width="11" height="22" rx="2.5" fill="currentColor" fill-opacity=".38"/><rect x="33" y="13" width="11" height="22" rx="2.5" stroke-opacity=".4" stroke-dasharray="3 3"/></g></symbol>
<symbol id="sgi-exp" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="15" r="4.5" fill="currentColor"/><circle cx="24" cy="15" r="4.5" fill="currentColor"/><circle cx="37" cy="15" r="4.5" fill="currentColor"/><circle cx="11" cy="33" r="4.5" stroke-opacity=".4"/><circle cx="24" cy="33" r="4.5" stroke-opacity=".4"/><circle cx="37" cy="33" r="4.5" stroke-opacity=".4"/></g></symbol>
<symbol id="sgi-exp0" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="15" r="4.5" stroke-opacity=".4"/><circle cx="24" cy="15" r="4.5" stroke-opacity=".4"/><circle cx="37" cy="15" r="4.5" stroke-opacity=".4"/><circle cx="11" cy="33" r="4.5" stroke-opacity=".4"/><circle cx="24" cy="33" r="4.5" stroke-opacity=".4"/><circle cx="37" cy="33" r="4.5" stroke-opacity=".4"/><line x1="5" y1="40" x2="43" y2="8" stroke-width="2.5" stroke-linecap="round"/></g></symbol>
<symbol id="sgi-open" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 38c4-14 10-21 19-21s15 7 19 21"/><line x1="5" y1="38" x2="43" y2="38" stroke-opacity=".5"/><circle cx="24" cy="9" r="3" fill="currentColor"/></g></symbol>
</defs></svg>`;
  // Gate pieces shared by the late-yardage rules (wording follows LY_* above).
  const GP = {
    SHORT: { i: "field", c: "gr", l: "Short-catch type", s: "Under 10.6 yards per catch since 2024 · 20+ catches" },
    SHORT40: { i: "field", c: "gr", t: "40+", tp: "br", l: "Short-catch type · 40+ catches", s: "Under 10.6 yards per catch since 2024" },
    L45: { i: "form", c: "bl", t: "45+", tp: "br", l: "High line", s: "This week's receiving-yards line is 45 or more" },
    PREV: { i: "cal", c: "bl", l: "Last Week Over, 40+", s: "Receiving yards in his previous game" },
    UP: { i: "up", c: "pu", l: "Line raised", s: "Higher than that game's line" },
    UPP: (n) => ({ i: "upt", c: "pu", x: `${n}%+`, l: `Line raised ${n}%+`, s: "vs that game's line" }),
    NOLONG: { i: "nolong", c: "am", l: "Over without longest catch", s: "Still Over that line without it" },
    FH: { i: "half", c: "bl", l: "First half beat the line", s: "First-half yards alone were above that game's line" },
    YPC: { i: "fluke", c: "am", l: "Last game was a yards-per-catch fluke", s: "Yards per catch at least 1.5× his career average" },
    BL: { i: "beat", c: "bl", l: "Beat his line by 200%+", s: "At least 3 times that game's line" },
    U20: { i: "u20", c: "am", l: "Longest catch under 20 yds", s: "In that game" },
  };
  const RAISE = { i: "up", c: "pu", l: "Line raised", s: "Higher than that game's line" };
  const SGP = {
    qbru: { bet: "Under · QB rush yds", g: () => ({
      1: [{ i: "form", c: "bl", l: "High rushing line", s: "Line is 25+ rush yds · toggle: Line 25+, Average 25 or Line up 5+" }],
      2: [{ i: "form", c: "bl", l: "High rushing line", s: "Line is 25+ rush yds" }, { i: "streak", c: "bl", l: "Really runs", s: "Averaged 25+ rush yds over his last 3 games played" }],
      3: [{ i: "up", c: "pu", t: "5+", tp: "br", l: "Line up 5+ yds", s: "vs his previous game's line" }],
    })[RL.opt.qbru] },
    qbr1: { bet: "Under · QB rush yds", g: () => [{ i: "form", c: "bl", l: "High rushing line", s: "Line is 25+ rush yds" }, { i: "streak", c: "bl", l: "Really runs", s: "Averaged 25+ rush yds over his last 3 games played" }] },
    qbr2: { bet: "Under · QB rush yds", g: () => [{ i: "up", c: "pu", t: `${RL.opt.qbr2}+`, tp: "br", l: `Line up ${RL.opt.qbr2}+ yds`, s: "vs his previous game's line · toggle: 5 or 7" }] },
    qbr4: { bet: "Under · QB rush yds", g: () => [{ i: "form", c: "bl", l: "High rushing line", s: `Line is ${RL.opt.qbr4}+ rush yds · toggle: 25 or 40` }] },
    qbch: { bet: "Under · rec yds · WR TE", g: () => [{ i: "swap", c: "am", l: "New starting QB", s: "Not the QB who played the 1st quarter of his team's last game" }] },
    nqb2: { bet: "Under · rec yds + receptions · WR TE", g: () => [{ i: "startn", c: "am", t: "1–2", tp: "br", l: "1st or 2nd start of the year", s: "At most 1 earlier start this season, with any team" }, { i: "exp", c: "bl", t: "≤3", tp: "br", l: "Few starts last season", s: "3 or fewer regular-season starts last year" }] },
    nqb1: { bet: "Under · rec yds + receptions · WR TE", g: () => [{ i: "startn", c: "am", t: "1", tp: "br", l: "First start of the year", s: "No earlier start this season, with any team" }, { i: "exp0", c: "bl", t: "0", tp: "br", l: "No starts last season", s: "Not the starting QB in any game last year" }] },
    sc1: { bet: "Under · rec yds · WR TE", g: () => [{ i: "trail", c: "gr", l: "Team was trailing", s: "Down 7+ on half or more of its plays, last game" }, { i: "cal", c: "bl", l: "Last Week Over", s: "Receiving yards" }, RAISE] },
    sc2: { bet: "Under · rush yds · RB", g: () => [{ i: "lead", c: "gr", l: "Team was leading", s: "Up 7+ on half or more of its plays, last game" }, { i: "cal", c: "bl", l: "Last Week Over", s: "Rushing yards" }, RAISE] },
    cm1te: { bet: "Under · rec yds · TE", g: () => [{ i: "down", c: "pu", t: "15+", tp: "tr", l: "QB pass line cut 15+", s: "vs last week" }, { i: "lag", c: "am", l: "Receiver lines lag 10+", s: "QB's line fell 10+ more than the receivers' lines combined" }] },
    cm120: { bet: "Under · rec yds · WR TE RB", g: () => [{ i: "down", c: "pu", t: "20+", tp: "tr", l: "QB pass line cut 20+", s: "vs last week" }, { i: "lag", c: "am", l: "Receiver lines lag 10+", s: "QB's line fell 10+ more than the receivers' lines combined" }] },
    l9: { bet: "Under · rec yds · WR", g: () => [{ i: "streak", c: "bl", l: "Three straight Overs", s: "His last 3 games played, receiving yards" }] },
    tr3r: { bet: "Under · receptions + rec yds · WR TE RB", g: () => [{ i: "rise", c: "bl", l: "Target rate jumped", s: "Targets per snap, last 3 games played vs his earlier games (z ≥ 2)" }, { i: "up", c: "pu", t: "10%+", tp: "br", l: "Line up 10%+", s: "vs the average of his lines in his earlier games" }] },
    tr3: { bet: "Under · receptions + rec yds · WR TE RB", g: () => [{ i: "rise", c: "bl", l: "Target rate jumped", s: "Targets per snap, last 3 games played vs his earlier games (z ≥ 2)" }] },
    s03: { bet: "Under · rec yds · WR", g: () => [{ i: "risef", c: "bl", l: "Yards rising", s: "Strictly higher in each of his last 3 games played" }] },
    sp1: { bet: "Under · rec yds · WR TE RB", g: () => [{ i: "sdog", c: "gr", l: "Team underdog by 10+", s: "Opponent favored by 10 or more" }] },
    sp2: { bet: "Under · receptions · WR TE RB", g: () => [{ i: "sdog", c: "gr", l: "Team underdog by 10+", s: "Opponent favored by 10 or more" }] },
    cqcrit: { bet: "Over · passing, rushing and receiving props", g: () => [{ i: "callout", c: "am", l: "His head coach calls him out", s: "A fumble, drop, turnover, mistake or \"has to be better\"" }, { i: "read", c: "bl", l: "The quote passes a read", s: "A word list finds it. Claude keeps only clear fault of that player, before kickoff" }] },
    cqrb: { bet: "Under · rush yds + attempts · RB", g: () => [{ i: "cleared", c: "bl", l: "His head coach says he will play", s: "Will play, practice, be available or good to go. A word list picks it, and \"we'll see\" does not count. Running backs only" }] },
    sp3: { bet: "Over · QB pass yds", g: () => [{ i: "sfav", c: "gr", l: "Team favored by 10+", s: "Spread of 10 or more in his team's favor" }] },
    sp4: { bet: "Under · QB pass yds", g: () => [{ i: "sdog", c: "gr", l: "Team underdog by 10+", s: "Opponent favored by 10 or more" }] },
    sp5: { bet: "Under · rushing · QB RB", g: () => [{ i: "sband", c: "gr", l: "Underdog by 3 to 6.5", s: "Opponent favored by 3 to 6.5" }] },
    sy25: { bet: "Under · rec yds · WR TE RB", g: () => [GP.SHORT, GP.PREV, GP.UPP(25)] },
    synl: { bet: "Under · rec yds · WR TE RB", g: () => [GP.SHORT, GP.PREV, GP.UP, GP.NOLONG] },
    syc40: { bet: "Under · rec yds · WR TE RB", g: () => [GP.SHORT40, GP.PREV, GP.UP] },
    syl45: { bet: "Under · rec yds · WR TE RB", g: () => [GP.SHORT, GP.PREV, GP.UP, GP.L45] },
    syypc: { bet: "Under · rec yds · WR TE RB", g: () => [GP.SHORT, GP.PREV, GP.UP, GP.YPC] },
    fhr30: { bet: "Under · rec yds · WR TE RB", g: () => [GP.PREV, GP.FH, GP.UPP(30)] },
    fhnl: { bet: "Under · rec yds · WR TE RB", g: () => [GP.PREV, GP.UP, GP.FH, GP.NOLONG] },
    bl200: { bet: "Under · rec yds · WR TE RB", g: () => [GP.PREV, GP.UP, GP.BL] },
    nlu20: { bet: "Under · rec yds · WR TE RB", g: () => [GP.PREV, GP.UP, GP.U20] },
    gr1: { bet: "Under · rushing · QB RB", g: () => [{ i: "field", c: "gr", l: "Natural grass field", s: "Game is played on a grass field, home or away (neutral-site games left out)" }] },
    gr1d: { bet: "Under · rushing · QB RB", g: () => [{ i: "field", c: "gr", l: "Natural grass field", s: "Game is played on a grass field, home or away (neutral-site games left out)" }, { i: "sdogany", c: "gr", l: "Team an underdog", s: "Opponent favored by more than 0 (pick'em never fires)" }] },
    rp1: { bet: "Under · receptions · WR TE", g: () => [{ i: "rprice", c: "pu", l: "Under priced −130 to −149", s: "Under price on this line, both ends included" }] },
    rrwt: { bet: "Under · receptions · WR TE", g: () => [{ i: "up", c: "pu", l: "Catches line raised", s: "Higher than his receptions line at his previous game played" }] },
    cuadot: { bet: "Under · receptions · WR TE", g: () => [{ i: "up", c: "pu", l: "Catches line raised", s: "Higher than his receptions line at his previous game played" }, { i: "rise", c: "bl", l: "Downfield receiver", s: `Season aDOT ${CUP_ADOT.WR}+ (WR) or ${CUP_ADOT.TE}+ (TE)` }] },
    cuwopr: { bet: "Under · receptions · WR TE", g: () => [{ i: "up", c: "pu", l: "Catches line raised", s: "Higher than his receptions line at his previous game played" }, { i: "rise", c: "bl", l: "High-share receiver", s: `Season WOPR ${CUP_WOPR.WR}+ (WR) or ${CUP_WOPR.TE}+ (TE)` }] },
    sp6: { bet: "Under · rec yds · WR TE RB", g: () => [{ i: "sdog65", c: "gr", l: "Team underdog by 6.5+", s: "Opponent favored by 6.5 or more" }] },
    wx18: { bet: "Under · receptions + rec yds · WR TE", g: () => [{ i: "open", c: "gr", l: "Outdoor game", s: "Open-air stadiums only" }, { i: "wind", c: "am", t: "18+", tp: "br", l: "Wind 18+ mph", s: "Checked 20 min before kickoff" }] },
    yacs: { bet: "Under · rec yds · WR TE RB", g: () => [{ i: "rise", c: "bl", l: "Low aDOT", s: `Season aDOT ${YACS.adot} or less` }, { i: "up", c: "pu", l: "YAC spike last game", s: `${YACS.over}+ above and ${YACS.times}× his average` }] },
    wxr3: { bet: "Under · receptions + rec yds · WR TE", g: () => [{ i: "open", c: "gr", l: "Outdoor game", s: "Open-air stadiums only" }, { i: "rain", c: "bl", t: "0.3+", tp: "br", l: "Rain 0.3+ in", s: "First 4 hours of the game, checked 20 min before kickoff" }] },
    wx1: { bet: "Under · pass yds QB · receptions, rec yds WR TE RB", g: () => [{ i: "open", c: "gr", l: "Outdoor game", s: "Open-air stadium (domes and retractable roofs left out)" }, { i: "wind", c: "am", t: "15+", tp: "br", l: "Wind 15+ mph", s: "Forecast lists players as Projected; the reading about 20 minutes before kickoff locks them in (scored)" }] },
  };
  // "Why it works" (Michael 2026-12-13): proposed explanations approved by Michael, not tested causes. Display only.
  const WHY = {
    cqcrit: "A player his coach calls out often gets the chance to make it right, with more looks and more focus on him. The lines do not seem to price that. This reason is a guess and has not been tested.",
    cqrb: "Many of these backs are coming back from an injury. The coach says he will play, the line expects a normal day, and he gets a lighter share. This reason is a guess and has not been tested.",
    qbru: { 1: "Running QBs see lots of variance in their lines, and high rushing lines are easy to fall short of.", 2: "The public heavily favors rushing Overs on QBs who really run, especially after a recent running game.", 3: "Running QBs see lots of variance in their lines, and high rushing lines are easy to fall short of. Play-calling very rarely shifts toward more QB runs, so the raise responds to an outlier." },
    cm1te: "When the QB's line drops, his receivers have less yardage to share than their lines suggest, especially for TEs.",
    cm120: "When the QB's line drops, his receivers have less yardage to share than their lines suggest.",
    sc2: "Extra carries from playing ahead may not repeat.",
    sc1: "Catch-up passing may have inflated last game's yards.",
    syc40: "A short-catch receiver's big game is likely above his norm, yet the line rises.",
    syl45: "A line this high asks a short-catch player for a lot of catches.",
    syypc: "Unusually long gains per catch tend not to repeat.",
    fhr30: "A fast first half can drive a big raise that overshoots.",
    fhnl: "Beating the line by halftime may reflect an early game plan that won't recur.",
    sp1: "A struggling offense may not produce the catch-up yards the line expects.",
    sp2: "A heavy underdog may sustain fewer drives, leaving fewer catches.",
    tr3r: "The line has chased a three-game target surge that may fade.",
    tr3: "The public has seen a recent target surge and is responding to it. Catches are flukier, so regression to the mean is more likely.",
    nqb2: "Receiver lines may not fully discount an inexperienced QB.",
    nqb1: "With no recent starts, timing with receivers may be poor and hard to price.",
    wx18: "Strong wind makes throws less accurate, especially downfield.",
    wxr3: "A wet ball and poor footing can mean more drops and fewer throws.",
    rrwt: "One catch can be a big line move, sometimes 50% or more. The price accounts for some of that, but the Under was still profitable across the four-season replay (2023 alone lost slightly).",
    cuadot: "Deep targets vary the most, so a raised catch line for a deep receiver is likely a public reaction.",
    cuwopr: "A featured receiver's line may be priced for his peak usage.",
    qbch: "Lines may still reflect the previous QB's connection with his receivers.",
    l9: "A streak can push the line past the player's true level.",
    s03: "Three straight increases invite bettors to expect a fourth.",
    sp3: "A much stronger team may move the ball through the air more than priced.",
    sp5: "Modest underdogs may fall behind and run less.",
    sy25: "A short-catch player's big game has driven a large raise.",
    synl: "Even a volume-driven big game may not repeat at the new line.",
    bl200: "A huge game can anchor the next line too high.",
    nlu20: "Yards built on many short catches depend on volume that can dry up.",
    gr1: "Grass may give runners slightly slower footing than the line assumes.",
    gr1d: "Slower footing plus a likely deficit may both cut rushing yards.",
    sp6: "An overmatched offense may gain fewer receiving yards than priced.",
    rp1: "A moderately expensive Under may still be priced too cheaply.",
  };
  // Positions in the popup header, best ROI first (Michael 2026-11-18). The last one is the position to drop first and is not bold.
  // Order = each position's historical-replay ROI (2025 wk 2-18 + 2026 wk 2-10); see claude/late-yardage-by-position-2026-11-17.md
  // and claude/signals-by-position-2026-11-18.md. Display only: no rule, list, score or number changes.
  const POS_ORDER = {
    sy25: ["TE", "RB", "WR"], synl: ["WR", "TE", "RB"], syc40: ["TE", "RB", "WR"], syl45: ["TE", "WR", "RB"], syypc: ["WR", "TE", "RB"], fhr30: ["RB", "TE", "WR"], fhnl: ["WR", "TE", "RB"],
    bl200: ["TE", "WR", "RB"], nlu20: ["RB", "TE", "WR"],
    sc1: ["TE", "WR"], qbch: ["TE", "WR"], nqb2: ["WR", "TE"], nqb1: ["WR", "TE"], cm120: ["TE", "RB", "WR"], sp1: ["TE", "RB", "WR"], sp2: ["TE", "WR", "RB"], sp5: ["RB", "QB"], gr1: ["RB", "QB"], gr1d: ["RB", "QB"], sp6: ["TE", "RB", "WR"], tr3: ["TE", "WR", "RB"], tr3r: ["TE", "WR", "RB"], rrwt: ["TE", "WR"], cuadot: ["TE", "WR"], cuwopr: ["WR", "TE"], yacs: ["RB", "TE", "WR"], rp1: ["WR", "TE"], wx18: ["TE", "WR"], wxr3: ["WR", "TE"],
  };
  function betText(id, sg) {
    const rest = sg.bet.slice(sg.bet.indexOf(" ") + 1), po = POS_ORDER[id];
    if (!po) return esc(rest);
    const base = rest.replace(/(\s·\s)?(\s?\b(WR|TE|RB|QB)\b)+$/, "");
    return `${esc(base)} · ${po.map((x, i) => (i < po.length - 1 ? `<b class="sgp-pb">${x}</b>` : x)).join(" ")}`;
  }
  // Pop-up test table (Michael 2026-12-14): "Unseen backtest" (bets not used to find the signal, from data/signal_tests.json) and
  // "Forward test" (bets since the freeze, from data/ledger.json). Same two files Signal check reads. Display only.
  let TESTS = null, TESTS_P = null;
  function testsLoad() {
    const get = (f) => fetch(`data/${f}?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (!TESTS_P) TESTS_P = Promise.all([get("signal_tests.json"), get("ledger.json")]).then(([S, L]) => {
      if (!S || !L) throw new Error("missing");
      const by = {};
      for (const r of L.rules) {
        const xs = Object.values(r.bets || {}).flat().map((b) => b[10]).filter((u) => typeof u === "number");
        const w = xs.filter((u) => u > 0).length, l = xs.filter((u) => u < 0).length;
        const h = ((S.rules || {})[r.id] || {}).hist || {}, o = h.oos || {};
        const has23 = (h.seasons || []).some((x) => x.y === "2023" && x.n);
        const m = /never looked at: ([^)]*)/.exec(o.def || "");
        by[r.app] = {
          un: o.roi == null ? null : { rec: String(o.rec).replace("-", "–"), roi: o.roi, what: m ? m[1].split(", ").filter((y) => has23 || y !== "2023").join(", ") : "" },
          fw: w + l ? { rec: `${w}–${l}`, roi: (100 * xs.reduce((a, b) => a + b, 0)) / (w + l) } : null,
        };
      }
      TESTS = by;
    }).catch(() => { TESTS_P = null; });
    return TESTS_P;
  }
  function testsTable(app) {
    const d = TESTS && TESTS[app];
    const row = (name, note, x, none) => `<tr><th scope="row">${name}<span>${esc(note)}</span></th>${x ? `<td>${x.rec}</td><td class="${x.roi >= 0 ? "la-pos" : "la-neg"}">${pc(x.roi)}</td>` : `<td colspan="2" class="muted">${d ? none : "—"}</td>`}</tr>`;
    return `<table class="sgp-tt"><thead><tr><th></th><th scope="col">W–L</th><th scope="col">ROI</th></tr></thead><tbody>${row("Unseen backtest", d && d.un && d.un.what ? d.un.what : d && !d.un ? "no untouched seasons" : "data not used to pick it", d && d.un, "None")}${row("Forward test", "live since it was set", d && d.fw, "No bets yet")}</tbody></table>`;
  }
  // Results numbers for a signal (null when the audit did not test this setting).
  function sgpData(t) {
    const st = STUDY[t.id] || r3(t);
    if (st) return { win: st.win || "2025 wk 1–18 + 2026 wk 1–10", rec: st.rec, roi: st.roi, lo: st.lo, hi: st.hi, yr: st.yr, yrl: st.yrl };
    const a = AUDIT[t.id], x = a && (t.opts ? a[RL.opt[t.id]] : a);
    if (!x) return null;
    const y = AUDIT_YR[t.id], yr = y && (t.opts ? y[RL.opt[t.id]] : y);
    return { win: "2025 wk 1–18 + 2026 wk 1–9", rec: x.rec, roi: x.roi, lo: x.lo, hi: x.hi, yr: yr || null, note: x.note };
  }
  const col0 = (v) => (v >= 0 ? "var(--over)" : "var(--under)");
  // Whole-market return on the same graph (Michael 2026-12-14): every line in the signal's market(s), positions and side, same seasons and weeks,
  // no signal condition. 1 unit at the saved price. Written by research/popup_base/base.py. Display only.
  const MKT = {"yacs":{"yr":[-4.6,-2.5,1.2,-2.1],"t":-2.0,"m":"every WR/TE/RB receiving yards Under"},"qbru":{"yr":[0.7,-0.4,-5.3,7.8],"t":-0.2,"m":"same mix as this signal of QB rush yds Unders"},"qbr1":{"yr":[0.7,-0.4,-5.3,7.8],"t":-0.5,"m":"same mix as this signal of QB rush yds Unders"},"qbr2":{"yr":[0.7,-0.4,-5.3,7.8],"t":-0.5,"m":"same mix as this signal of QB rush yds Unders"},"qbr4":{"yr":[0.7,-0.4,-5.3,7.8],"t":-0.2,"m":"same mix as this signal of QB rush yds Unders"},"sy25":{"yr":[-5.6,-2.3,1.6,1.8],"t":-1.3,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"synl":{"yr":[-6.0,-2.5,1.5,2.0],"t":-1.7,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"syc40":{"yr":[-6.2,-2.7,1.6,2.0],"t":-1.7,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"syl45":{"yr":[-6.1,-2.9,1.8,1.3],"t":-2.6,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"syypc":{"yr":[-5.2,-2.6,1.2,2.3],"t":-1.5,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"fhr30":{"yr":[-4.9,-2.7,1.3,-0.2],"t":-1.4,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"fhnl":{"yr":[-4.6,-2.7,1.3,-0.0],"t":-1.7,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"bl200":{"yr":[-4.5,-2.5,0.9,0.4],"t":-1.5,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"nlu20":{"yr":[-5.5,-2.7,1.6,1.1],"t":-1.7,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"sp6":{"yr":[-4.6,-2.6,1.2,0.1],"t":-1.5,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"sp1":{"yr":[-4.5,-2.6,1.2,0.0],"t":-1.4,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"l9":{"yr":[-2.8,-3.0,1.0,-2.6],"t":-1.9,"m":"same mix as this signal of WR rec yds Unders"},"s03":{"yr":[-2.8,-3.0,1.0,-2.6],"t":-1.8,"m":"same mix as this signal of WR rec yds Unders"},"sc1":{"yr":[-5.1,-2.9,1.7,0.2],"t":-1.8,"m":"same mix as this signal of WR/TE rec yds Unders"},"qbch":{"yr":[-5.1,-2.9,1.7,-0.1],"t":-1.7,"m":"same mix as this signal of WR/TE rec yds Unders"},"sc2":{"yr":[-0.3,-2.1,0.3,1.4],"t":-0.4,"m":"same mix as this signal of RB rush yds Unders"},"sp5":{"yr":[0.0,-1.5,-1.8,3.6],"t":-0.2,"m":"same mix as this signal of QB/RB rush yds Unders"},"gr1":{"yr":[0.1,-1.5,-1.8,3.6],"t":-0.2,"m":"same mix as this signal of QB/RB rush yds Unders"},"gr1d":{"yr":[0.1,-1.5,-1.8,3.6],"t":-0.2,"m":"same mix as this signal of QB/RB rush yds Unders"},"sp2":{"yr":[-4.5,-1.3,2.4,-1.4],"t":-1.0,"m":"same mix as this signal of WR/TE/RB receptions Unders"},"tr3":{"yr":[-5.3,-2.1,1.8,0.0],"t":-1.6,"m":"same mix as this signal of WR/TE/RB rec yds + receptions Unders"},"tr3r":{"yr":[-4.8,-2.2,1.9,0.1],"t":-1.4,"m":"same mix as this signal of WR/TE/RB rec yds + receptions Unders"},"rp1":{"yr":[-4.3,-2.0,3.1,-0.5],"t":-0.7,"m":"same mix as this signal of WR/TE receptions Unders"},"rrwt":{"yr":[-4.3,-2.0,3.2,-0.3],"t":-0.8,"m":"same mix as this signal of WR/TE receptions Unders"},"cuadot":{"yr":[-4.4,-1.9,3.2,-1.9],"t":-1.2,"m":"same mix as this signal of WR/TE receptions Unders"},"cuwopr":{"yr":[-4.2,-2.0,3.0,-1.7],"t":-1.3,"m":"same mix as this signal of WR/TE receptions Unders"},"nqb2":{"yr":[-4.8,-2.5,2.4,-0.3],"t":-1.6,"m":"same mix as this signal of WR/TE rec yds + receptions Unders"},"nqb1":{"yr":[-4.6,-2.5,2.4,-0.0],"t":-1.3,"m":"same mix as this signal of WR/TE rec yds + receptions Unders"},"wx18":{"yr":[-4.8,-2.9,2.4,0.4],"t":-1.1,"m":"every WR/TE rec yds + receptions Unders"},"wxr3":{"yr":[0.4],"t":0.4,"m":"every WR/TE rec yds + receptions Unders"},"wx1":{"yr":[-2.6,1.2],"t":-0.5,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"cm1te":{"yr":[-10.4,-2.9,3.1,4.6],"t":-1.8,"m":"same mix as this signal of TE rec yds Unders"},"cm120":{"yr":[-4.9,-2.6,1.1,0.6],"t":-2.0,"m":"same mix as this signal of WR/TE/RB rec yds Unders"},"sp3":{"yr":[-3.1,-8.8,-4.8,1.3],"t":-4.1,"m":"same mix as this signal of QB pass yds Overs"},"sp4":{"yr":[-9.4,-4.1,-5.9,-12.1],"t":-7.6,"m":"same mix as this signal of QB pass yds Unders"}};
  // Results chart: one shared, zero-centered axis (±40, widened in steps of 20 only if a value needs it).
  function sgpResults(t, why) {
    const d = sgpData(t);
    if (!d && t.id === "wx1") return `${why}<div class="sgp-res"><p class="small muted">${NO_REPLAY}</p></div>`;
    if (!d) return `${why}<div class="sgp-res"><p class="small muted">${esc(`The audit did not test this setting (${t.optFmt ? t.optFmt(RL.opt[t.id]) : ""}), so there is no interval for it.`)}</p></div>`;
    if (d.lo == null || d.hi == null) return `<div class="sgp-res">${why}<div class="sgp-hero"><b style="color:${col0(d.roi)}">${pc(d.roi)}</b><b>${esc(d.rec)}</b></div><p class="small muted">Too few games for an interval.${MKT[t.id] ? ` Whole market, ${esc(MKT[t.id].m)}: ${pc(MKT[t.id].t)}.` : ""}</p></div>`;
    const mk = MKT[t.id];
    const vals = [d.roi, d.lo, d.hi].concat(d.yr || [], mk ? mk.yr.concat(mk.t) : []);
    const A = Math.max(40, Math.ceil(Math.max(...vals.map((v) => Math.abs(v))) / 20) * 20);
    const P = (v) => ((v + A) / (2 * A)) * 100;
    const cl = (p, a, b) => Math.min(b, Math.max(a, p));
    const col = (v) => (v >= 0 ? "var(--over)" : "var(--under)");
    const centers = d.yr ? [...d.yr.map((_, i) => 28 + 40 * i), 28 + 40 * d.yr.length + 4] : [28];
    const tc = centers[centers.length - 1];
    const ci = mk ? 30 : 14; // the interval numbers sit below the market number on the Total row
    const plotH = tc + ci + 22, boxH = plotH + 22;
    const boxW = Math.min(460, Math.max(280, window.innerWidth - 32)) - 28, W = boxW - 54;
    const wide = ((P(d.hi) - P(d.lo)) / 100) * W >= 116;
    let h = `<div class="sgp-plot" style="height:${boxH}px"><div class="sgp-area" style="height:${plotH}px">`;
    for (const k of [-A / 2, A / 2]) h += `<i class="sgp-grid" style="left:${P(k)}%"></i>`;
    h += `<i class="sgp-zero" style="left:50%"></i>`;
    const mkAt = (v, c) => `<i class="sgp-mkt" style="left:${P(v)}%;top:${c}px"></i>`;
    (d.yr || []).forEach((v, i) => {
      const c = centers[i];
      if (mk && mk.yr[i] != null) h += mkAt(mk.yr[i], c);
      h += `<i class="sgp-dot" style="left:${P(v)}%;top:${c}px;background:${col(v)}"></i><span class="sgp-lab" style="left:${cl(P(v), 9, 91)}%;top:${c - 26}px">${pc(v)}</span>`;
    });
    h += `<i class="sgp-wh" style="left:${P(d.lo)}%;width:${P(d.hi) - P(d.lo)}%;top:${tc - 1}px"></i><i class="sgp-cap" style="left:${P(d.lo)}%;top:${tc - 6}px"></i><i class="sgp-cap" style="left:${P(d.hi)}%;top:${tc - 6}px"></i>`;
    if (mk) h += `${mkAt(mk.t, tc)}<span class="sgp-lab sgp-sm" style="left:${cl(P(mk.t), 14, 86)}%;top:${tc + 8}px">mkt ${pc(mk.t)}</span>`;
    h += `<i class="sgp-dia" style="left:${P(d.roi)}%;top:${tc}px;background:${col(d.roi)}"></i><span class="sgp-lab" style="left:${cl(P(d.roi), 9, 91)}%;top:${tc - 28}px">${pc(d.roi)}</span>`;
    if (wide) {
      h += `<span class="sgp-lab sgp-sm" style="left:${cl(P(d.lo), 7, 93)}%;top:${tc + ci}px">${pc(d.lo)}</span><span class="sgp-lab sgp-sm" style="left:${cl(P(d.hi), 7, 93)}%;top:${tc + ci}px">${pc(d.hi)}</span>`;
    } else {
      h += `<span class="sgp-lab sgp-sm" style="left:${cl(P(d.roi), 22, 78)}%;top:${tc + ci}px">${pc(d.lo)} to ${pc(d.hi)}</span>`;
    }
    h += `</div>`;
    (d.yr ? d.yrl || ["2025", "2026"] : []).forEach((y, i) => { h += `<span class="sgp-row" style="top:${centers[i] - 8}px">${y}</span>`; });
    h += `<span class="sgp-row sgp-tot" style="top:${tc - 8}px">Total</span><span class="sgp-row sgp-sm" style="top:${tc + ci}px">95% CI</span>`;
    h += `<div class="sgp-axis">${[-A, -A / 2, 0, A / 2, A].map((k) => `<span style="left:${P(k)}%">${k > 0 ? "+" : k < 0 ? "−" : ""}${Math.abs(k)}${k === -A || k === A ? "%" : ""}</span>`).join("")}</div></div>`;
    return `<div class="sgp-res">${why}<div class="sgp-hero"><b style="color:${col(d.roi)}">${pc(d.roi)}</b><b>${esc(d.rec)}</b></div>${mk ? `<p class="small muted sgp-key"><i class="sgp-key-s"></i>This signal <i class="sgp-key-m"></i>Market: ${esc(mk.m)}, no signal filter</p>` : ""}${h}</div>`;
  }
  // Info popup header (Michael 2026-11-21): the tile name and toggle spelled out in full words; tiles keep their short names.
  const POPN = { coach: ["Coach Speak", ["RB Cleared", "Called Out"]], qbru: ["QB Rush", { 1: "Line 25+", 2: "Average 25", 3: "Line up 5+" }], cm1: ["Line Lag", ["TE", "All receivers"]], gs: ["Game Script", ["RB", "WR/TE"]], sy: ["Low YPC", ["N=40", "45+", "Spike"]], fh: ["First Half", ["Line +30%", "No longest catch"]], bl200: ["Big Beat", null], su: ["Big Underdog", ["Yds", "Catch"]], sp5: ["Lil Dog", null], rrwt: ["Catch ↑", null], cup: ["Catch ↑", ["All receivers", "High season aDOT", "High season WOPR"]], nqb: ["New QB", ["Start 1–2", "Start 1"]], wx: ["Weather", ["Wind 18+ mph", "Rain 0.3+ in"]], tr: ["TR-UP3", ["Line up 10%+", "All"]] };
  const popLabel = (t) => { const e = t && POPN[t.id]; if (!e) return null; const v = RL.opt[t.id], o = e[1] ? (Array.isArray(e[1]) ? e[1][v - 1] : e[1][v]) : null; return o ? `${e[0]} · ${o}` : e[0]; };
  const togLabel = (t) => (t.opts ? `${t.label} · ${t.optFmt(RL.opt[t.id])}` : t.label);
  // Panel under the tiles (Michael 2026-11-28): the tile's own name and toggle as printed on the tile, a one-line explanation, and the same (i).
  const tileName = (t) => `${t.tile || t.label}${t.opts && t.optTile ? ` · ${t.optTile(RL.opt[t.id])}` : ""}`;
  const anyName = (t) => `${t.tile || t.label} · ${RL.any[t.id].map((v) => (t.optTile || t.optFmt)(v)).join(" / ")} (any)`;
  const tileOne = (t) => { try { return (t.short ? t.short() : t.title) || ""; } catch (e) { return t.title || ""; } };
  const tileHead = (t) => `<b>${esc(anyTog(t.id) ? anyName(t) : tileName(t))}</b><span class="rinfo" role="button" tabindex="0" data-rinfo="${t.id}" aria-label="About ${esc(tileName(t))}">i</span>`;
  function openInfo(id) {
    closePop();
    const tile = TABS.find((x) => x.id === id), disp = popLabel(tile) || (tile && tile.opts ? togLabel(tile) : null); // "SY · NL": tile name · toggle, as on the tiles
    id = MEM(id); // a combined tile explains whichever signal is toggled
    const t = TABS.find((x) => x.id === id); if (!t) return;
    const sg = SGP[id];
    const ov = document.createElement("div");
    ov.id = "scr-ov"; ov.className = "share-ov";
    if (!document.getElementById("sgi-sprite")) document.body.insertAdjacentHTML("beforeend", SGI_SPRITE);
    const gates = sg.g();
    const w = typeof WHY[id] === "string" ? WHY[id] : (WHY[id] || {})[RL.opt[id]];
    const rows = gates.map((g, i) => `<div class="sgp-g"><div class="sgp-t ${g.c}"><svg viewBox="0 0 48 48" aria-hidden="true"><use href="#sgi-${g.i}"/></svg>${g.t ? `<span class="sgp-tg sgp-${g.tp}">${esc(g.t)}</span>` : ""}${g.x ? `<span class="sgp-sd">${esc(g.x)}</span>` : ""}<span class="sgp-n">${i + 1}</span></div><div><div class="sgp-l">${esc(g.l)}</div><div class="small muted">${esc(g.s)}</div></div></div>`).join("");
    const bulb = `<svg class="sgp-bulb" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    const why = w ? `<div class="sgp-why">${bulb}<b>Why it works:</b></div><p class="small muted sgp-whytx">${esc(w)}</p>` : "";
    ov.innerHTML = `<div class="share-box nw-box sgp" role="dialog" aria-label="${esc(disp || t.label)} - ${esc(t.short ? t.short() : t.title)}">
      <div class="sgp-h"><div><div class="sgp-code">${esc(disp || t.label)}</div><div class="small muted"><span class="chip rl-side ${sg.bet.startsWith("Over") ? "over" : "under"}" style="margin-left:0">${sg.bet.split(" ")[0]}</span> ${betText(id, sg)}</div></div><button class="nw-x" aria-label="Close">✕</button></div>
      <div class="sgp-gs${gates.length > 1 ? " chain" : ""}">${rows}</div>
      <div class="sgp-tests" data-tests="${id === "qbru" ? FLAG_MEMBERS.qbru[RL.opt.qbru - 1] : id}">${testsTable(id === "qbru" ? FLAG_MEMBERS.qbru[RL.opt.qbru - 1] : id)}</div>
      ${sgpResults(t, why)}
      ${id === "syc40" || id === "syl45" || id === "syypc" ? `<div class="small muted">These three signals overlap: in the replay, about 70% of Spike and 45+ bets were also 40+ catches bets.</div>` : ""}
      ${id === "cuwopr" ? `<div class="small muted sgp-why">${bulb}<span><b>What is WOPR?</b> Weighted Opportunity Rating, from nflverse: 1.5 × his share of the team's targets + 0.7 × his share of the team's air yards. The higher it is, the more of the passing game runs through him. The gate uses his average over this season's games before this one.</span></div>` : ""}
      ${id === "wx18" || id === "wxr3" ? wxWeekHtml(id) : ""}
      <details class="sgp-how"><summary>How we measured this</summary><p class="small">${auditLine(t)}</p>
      <p class="small"><b>What the interval means:</b> the range of ROI you would plausibly get if the same signal were run on other weeks (made by resampling whole weeks 4,000 times). If it reaches below 0%, the result could be luck.${STUDY[t.id] || r3(t) ? "" : " It does not account for picking the best hypotheses out of many tried, so it is likely optimistic."}</p></details></div>`;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest(".nw-x") || e.target.closest("a")) closePop(); });
    testsLoad().then(() => { const el = ov.querySelector("[data-tests]"); if (el) el.innerHTML = testsTable(el.dataset.tests); });
  }
  const infoHandler = (e) => {
    const b = e.target.closest && e.target.closest("[data-rinfo]"); if (!b) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); e.stopPropagation();
    openInfo(b.dataset.rinfo);
  };
  document.addEventListener("click", infoHandler, true);
  document.addEventListener("keydown", infoHandler, true);
  // ---------- Signals (Michael 2026-11-10): the old Leads + Leads Analysis, redone as one page ----------
  // Top: how every signal is doing (Last week / Last month / This season), ranked by ROI, each with a run chart of units.
  // Tap a signal (or several) to see its run chart and week-by-week record, and to narrow the players below to those who fit
  // ANY of the picked signals (Indicators page, 2026-11-29; each player once). Below: this week's players ranked by how many signals fit them, with FanDuel checkboxes.
  // Week is the smallest level shown (no per-game split). Scoring is unchanged: same analyze() as before.
  // Multi-select (Michael 2026-12-03, replaces the 2026-11-12 "one at a time on Signals" rule): long-press several tiles on the Signals or
  // Indicators page (a tap picks just one, 2026-12-14); the list shows players who fit ANY of them, each bet once, so the same bet isn't picked twice.
  const multiSelect = () => SGPAGE !== "ps";
  Object.assign(RL, { sigs: [], scope: "season", q: "", opt: { ...OPT0 }, any: {} });
  // Long press a tile (Michael 2026-11-22): the list below shows players matching ANY of that tile's toggles (sub filters / sub signals), not just the one it is set to.
  // Display filter only: RL.any[id] (the list of toggles showing) is read by togsOf(); no rule, score, ROI or tile number changes. A tap on the tile, a toggle or a chip returns to the normal one-toggle pick.
  // Two of three (Michael 2026-12-13): any one, two or all three toggles can show; since 2026-12-14 they are added by long press.
  const anyTog = (id) => !!(RL.any && RL.any[id] && RL.sigs.includes(id));
  const BE = 52.38; // break-even hit rate (%) at -110
  const memo = { d: null, m: new Map() };
  function AN(tab, wk) {
    if (memo.d !== D) { memo.d = D; memo.m = new Map(); }
    const k = tab + "|" + wk + "|" + Object.values(RL.opt).join(",");
    if (!memo.m.has(k)) memo.m.set(k, analyze(tab, wk));
    return memo.m.get(k);
  }
  const nm = (x) => !RL.q || x.c.p.name.toLowerCase().includes(RL.q.trim().toLowerCase());
  const roiTxt = (s) => (s.roi == null ? "—" : `${s.roi >= 0 ? "+" : "−"}${Math.abs(s.roi).toFixed(1)}% ROI`);
  const curWk = () => (typeof defaultWeek === "function" ? defaultWeek() : D.current_week);
  const SCOPES = [["last", "Prior week"], ["month", "This month"], ["season", "This season"]];
  // This month = from the 1st of the current month (by kickoff date, Central time)
  const monthCut = () => ctDate(new Date()).slice(0, 8) + "01";
  const inMonth = (ko) => !!ko && ctDate(new Date(ko)) >= monthCut();
  function inScope(x) {
    if (SGPAGE !== "ind") return true; // Signals page: this season only (no time buttons)
    if (RL.scope === "last") return x.r.wk === curWk() - 1;
    if (RL.scope === "month") return inMonth(x.r.ko);
    return true;
  }
  const scopeName = () => (SCOPES.find((x) => x[0] === RL.scope) || SCOPES[2])[1].toLowerCase();
  function sigRec(t) {
    const by = laWeeks().slice().reverse().map((w) => ({ w, list: AN(t.id, w) }));
    const all = by.flatMap((x) => x.list);
    return { by, all, s: tally(all) };
  }
  const bkey = (x) => `${x.p.id}|${x.mid}|${x.r.gid}|${x.side}`;
  // "Since freeze" view (Michael 2026-11-27): swipe right on the Signals heading to switch every tile to the record counted from the week each signal was frozen.
  // Display only: no rule, list, score or stored data changes, and the tile order does not move. A freeze week is the first week whose bets are forward;
  // FWD_WK is from claude/frozen-signal-register.md and the CHANGELOG (Wk 10 is a transition week, left out). tr3 (merged Thu 2026-11-26) starts Wk 13 to be safe.
  const FWD_WK0 = 11, FWD_WK = { cqcrit: 17, cqrb: 17, syc40: 12, syl45: 12, wx1: 12, gr1: 12, gr1d: 13, sp6: 12, tr3: 13, tr3r: 13, rrwt: 13, cuadot: 13, cuwopr: 13, yacs: 15, rp1: 13, nqb2: 13, nqb1: 13, wx18: 13, wxr3: 13 };
  const fwdId = (t) => (t.members ? t.members[RL.opt[t.id]] : t.id);
  const fwdWk = (t) => FWD_WK[fwdId(t)] ?? FWD_WK0;
  // Michael 2026-11-28: Week 12 Sunday/Monday games count as forward for the signals frozen during Week 12 (GR1-D, NQB). Week 12 Thursday/Friday games stay out.
  // FWD_KO is a kickoff cutoff (Sunday 2026-11-29 00:00 Central) that adds those games to the week filter; display only.
  const FWD_KO_T = Date.parse("2026-11-29T06:00:00Z"), FWD_KO = { gr1d: FWD_KO_T, nqb2: FWD_KO_T, nqb1: FWD_KO_T, wx18: FWD_KO_T, wxr3: FWD_KO_T };
  const fwdList = (t, list) => {
    if (!RL.fwd) return list;
    const w = fwdWk(t), cut = FWD_KO[fwdId(t)];
    return list.filter((x) => x.r.wk >= w || (cut && x.r.ko && Date.parse(x.r.ko) >= cut));
  };
  // bets for the picked signals: one signal = its bets; several = bets that fit any picked signal, each counted once (same player, stat, game, side)
  function betsFor(ts) {
    // a long-pressed tile counts all of its toggles, the same as the player list does
    const lists = ts.map((t) => (anyTog(t.id) ? RL.any[t.id].flatMap((v) => withOpt(t, v, () => fwdList(t, sigRec(t).all))) : fwdList(t, sigRec(t).all)));
    if (lists.length === 1 && !anyTog(ts[0].id)) return lists[0];
    const seen = new Set(); // Michael 2026-11-29: several picked signals = a bet that fits ANY of them, each bet counted once (same player, stat, game, side)
    return lists.flat().filter((x) => { const k = bkey(x); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  const byWeek = (bets) => laWeeks().slice().reverse().map((w) => ({ w, list: bets.filter((x) => x.r.wk === w) }));
  // Tile chart (Michael 2026-11-12): a dot for each week's ROI plus a line for the running (cumulative) ROI, with real axes:
  // weeks (W#) along the bottom, ROI % up the side. Weeks with no bets get no dot; the cumulative line carries through.
  // Desktop layout (Michael 2026-12-03): Signals main page on a screen 1100 px or wider: all tiles across the top (6 in a row from 1350 px, else 3),
  // every matching player below, no paging. Phones, duo mode, the Indicators page and CFB are unchanged. Display only.
  const sgWide = () => SGPAGE === "main" && !!window.matchMedia && matchMedia("(min-width: 1100px)").matches && !document.body.classList.contains("duo-on");
  const sgCols = () => (SGPAGE === "main" && visibleTabs().length === 4 ? 4 : document.documentElement.clientWidth >= 1330 ? (SGPAGE === "main" && visibleTabs().length === 5 ? 5 : 6) : 3); // 5 Signals tiles = 5 columns
  const sgChartW = () => { const n = sgCols(), main = Math.min(document.documentElement.clientWidth, 1840) - 40; return Math.floor((main - (n - 1) * 10) / n) - 22; };
  function spark(by, band, hOverride) {
    let W = 0, L = 0, U = 0; const pts = by.map(({ w, list }) => {
      const s = tally(list); U += s.U; W += s.W + s.L;
      return { w, n: s.n, roi: s.n ? s.roi : null, cum: W ? (100 * U) / W : null };
    });
    if (!pts.some((q) => q.n)) return `<div class="sg-nospark muted small">no graded bets</div>`;
    const wd = sgWide(), k = wd ? 1.5 : 1; // k scales the label spacing: on desktop the chart is drawn at its real pixel size
    const w = wd ? sgChartW() : 170, h = wd ? 160 : hOverride || 68, l = wd ? 40 : 40, r = wd ? 14 : 11, tp = wd ? 8 : 6, bt = wd ? 20 : 17, n = pts.length, base = h - bt;
    const vals = pts.flatMap((q) => [q.roi, q.cum]).filter((v) => v != null).concat(0, band ? [band.lo, band.hi] : []);
    let mn = Math.min(...vals), mx = Math.max(...vals); if (mx - mn < 20) { mx += 10; mn -= 10; }
    const rg = mx - mn, X = (i) => (n < 2 ? (l + w - r) / 2 : l + (i * (w - l - r)) / (n - 1)), Y = (v) => tp + ((mx - v) / rg) * (base - tp);
    const fmt = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}%`;
    const ticks = []; let prevY = -99;
    for (const v of [...new Set([mx, 0, mn])].sort((a, b) => b - a)) { if (Y(v) - prevY >= (wd ? 11 * k : 14)) { ticks.push(v); prevY = Y(v); } }
    const every = wd ? (w < 230 && n > 8 ? 3 : n > 9 ? 2 : 1) : n > 9 ? 5 : n > 3 ? 2 : 1, cp = pts.map((q, i) => [i, q]).filter(([, q]) => q.cum != null);
    const last = cp.length ? cp[cp.length - 1][1].cum : 0, col = last >= 0 ? "--over" : "--under";
    return `<svg class="sg-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="Weekly ROI and running ROI by week, now ${fmt(last)}${band ? `. Shaded band: 95% ROI interval ${fmt(band.lo)} to ${fmt(band.hi)}` : ""}">
      <g class="sg-ax"><line x1="${l}" x2="${l}" y1="${tp}" y2="${base}"/><line x1="${l}" x2="${w - r}" y1="${base}" y2="${base}"/>
      ${ticks.map((v) => `<line class="sg-gl" x1="${l}" x2="${w - r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${l - 3}" y="${(Y(v) + 2.8 * k).toFixed(1)}" text-anchor="end">${fmt(v)}</text>`).join("")}
      ${pts.map((q, i) => ((n - 1 - i) % every ? "" : `<text x="${X(i).toFixed(1)}" y="${h - 3 * k}" text-anchor="middle">W${q.w}</text>`)).join("")}</g>
      ${band ? `<rect class="sg-band" x="${l}" y="${Y(band.hi).toFixed(1)}" width="${w - r - l}" height="${Math.max(1, Y(band.lo) - Y(band.hi)).toFixed(1)}"><title>95% ROI interval ${fmt(band.lo)} to ${fmt(band.hi)}</title></rect>${(() => { const yh = Y(band.hi), yl = Y(band.lo), tall = yl - yh >= 17 * k; return `<g class="sg-bl"><text x="${l + 2}" y="${Math.max(tp + 6 * k, tall ? yh + 6.5 * k : yh - 1.5 * k).toFixed(1)}">${fmt(band.hi)}</text><text x="${l + 2}" y="${Math.min(base - 1.5 * k, tall ? yl - 1.5 * k : yl + 6.5 * k).toFixed(1)}">${fmt(band.lo)}</text></g>`; })()}` : ""}
      <line x1="${l}" x2="${w - r}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" style="stroke:var(--line)" stroke-dasharray="3 3"/>
      <path d="${cp.map(([i, q], k) => `${k ? "L" : "M"}${X(i).toFixed(1)},${Y(q.cum).toFixed(1)}`).join(" ")}" fill="none" style="stroke:var(${col})" stroke-width="${wd ? 2 : 1.6}" stroke-linejoin="round"/>
      ${pts.filter((q) => q.n).map((q) => `<circle cx="${X(pts.indexOf(q)).toFixed(1)}" cy="${Y(q.roi).toFixed(1)}" r="${wd ? 3.5 : 2.3}" style="fill:var(${q.roi >= 0 ? "--over" : "--under"})"><title>Week ${q.w}: ${fmt(q.roi)} ROI (${q.n} bets) · running ${fmt(q.cum)}</title></circle>`).join("")}</svg>`;
  }
  // Tile flag (Michael 2026-12-01): a small mark in the tile's top-left corner. Dim = Promising (the Ledger's Promising or Strong lead), solid = Must-play.
  // Display only. The verdict comes from the Ledger page's own data (data/ledger.json, its forward windows and bets) with the same rules and maths as
  // site/ledger.html (pushes already left out, one-sided t-test, K = number of rules), so the two pages cannot disagree. A tile with toggles gets the best
  // verdict among its toggle settings. p-values are optimistic (bets overlap).
  function lgam(x){var c=[76.18009172947146,-86.50532032941677,24.01409824083091,-1.231739572450155,0.1208650973866179e-2,-0.5395239384953e-5],y=x,t=x+5.5;t-=(x+.5)*Math.log(t);var s=1.000000000190015;for(var j=0;j<6;j++){y+=1;s+=c[j]/y}return -t+Math.log(2.5066282746310005*s/x)}
  function betacf(a,b,x){var m,m2,aa,c=1,d=1-(a+b)*x/(a+1),h;if(Math.abs(d)<1e-30)d=1e-30;d=1/d;h=d;for(m=1;m<=200;m++){m2=2*m;aa=m*(b-m)*x/((a+m2-1)*(a+m2));d=1+aa*d;if(Math.abs(d)<1e-30)d=1e-30;c=1+aa/c;if(Math.abs(c)<1e-30)c=1e-30;d=1/d;h*=d*c;aa=-(a+m)*(a+b+m)*x/((a+m2)*(a+m2+1));d=1+aa*d;if(Math.abs(d)<1e-30)d=1e-30;c=1+aa/c;if(Math.abs(c)<1e-30)c=1e-30;d=1/d;var del=d*c;h*=del;if(Math.abs(del-1)<3e-9)break}return h}
  function ibeta(a,b,x){if(x<=0)return 0;if(x>=1)return 1;var bt=Math.exp(lgam(a+b)-lgam(a)-lgam(b)+a*Math.log(x)+b*Math.log(1-x));return x<(a+1)/(a+b+2)?bt*betacf(a,b,x)/a:1-bt*betacf(b,a,1-x)/b}
  function tUpper(t,df){var x=df/(df+t*t),p=0.5*ibeta(df/2,0.5,x);return t>=0?p:1-p}
  const FLAG_MEMBERS = { qbru: ["qbr4", "qbr1", "qbr2"] }; // QBRu toggle 1 / 2 / 3 = QB-R4 25+, QB-R1, QB-R2 +5; every other toggle tile lists its own members
  let FLAG_BY = null, FLAG_ASKED = false; // ledger app id -> "prom" | "must"
  function flagLoad() {
    fetch(`data/ledger.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((L) => {
      if (!L || !Array.isArray(L.rules)) return;
      const K = L.rules.length, by = {};
      for (const r of L.rules) {
        const xs = Object.keys(r.bets || {}).flatMap((w) => r.bets[w]).map((b) => b[10]), n = xs.length; if (n < 20) continue;
        const m = xs.reduce((a, b) => a + b, 0) / n, sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) * (b - m), 0) / (n - 1));
        if (!(sd > 0) || !(m > 0)) continue;
        const p = tUpper(m / (sd / Math.sqrt(n)), n - 1);
        if (Math.min(1, p * K) < 0.05 && n >= 100) by[r.app] = "must";
        else if (p < 0.05 && n >= 30 || p < 0.25) by[r.app] = "prom";
      }
      FLAG_BY = by;
      if (document.getElementById("rl")) redraw();
    }).catch(() => {});
  }
  function flagOf(t) {
    if (!FLAG_BY) return "";
    const ids = FLAG_MEMBERS[t.id] || (t.members ? Object.values(t.members) : [t.id]);
    return ids.some((i) => FLAG_BY[i] === "must") ? "must" : ids.some((i) => FLAG_BY[i] === "prom") ? "prom" : "";
  }
  // Coach quote tiles before their first graded forward week (Michael 2026-12-31): the weekly chart's frame, waiting on that week.
  function fwdWait(t) {
    return `<svg class="sg-spark" viewBox="0 0 170 90" role="img" aria-label="Weekly ROI starts with Week ${fwdWk(t)}"><g class="sg-ax"><line x1="40" x2="40" y1="6" y2="73"/><line x1="40" x2="159" y1="73" y2="73"/><text x="37" y="43" text-anchor="end">0%</text><text x="99.5" y="87" text-anchor="middle">W${fwdWk(t)}</text></g><line x1="40" x2="159" y1="40" y2="40" style="stroke:var(--line)" stroke-dasharray="3 3"/><g class="sg-ax"><text x="99.5" y="28" text-anchor="middle">first results after W${fwdWk(t)}</text></g></svg>`;
  }
  function tileHtml(t, st, locked) {
    const on = RL.sigs.includes(t.id), s = st.s, cls = s.n ? (s.U > 0 ? "la-pos" : s.U < 0 ? "la-neg" : "") : "";
    const cnt = sgFilt(compute(t.id)).length + computeLiveCount(t.id) + doneBets(t.id).length; // this week's players: upcoming + in progress + completed
    const t3 = !!t.opts || !!t.front, ttl = t.tile || t.label, roiSpan = `<span class="sg-roi ${cls}">${s.n ? `${s.roi > 0 ? "+" : s.roi < 0 ? "−" : ""}${Math.abs(s.roi).toFixed(Math.abs(s.roi) >= 100 ? 0 : 1)}%` : "—"}</span>`; // 3-way toggle tiles: ROI sits in the title row, toggles go under it
    const optN = (v) => withOpt(t, v, () => sgFilt(compute(t.id)).length + computeLiveCount(t.id) + doneBets(t.id).length); // this week's props for that toggle
    const tg = t.opts ? `<span class="sg-tg" role="group" aria-label="${esc(ttl)} threshold">${t.opts.map((v) => `<button type="button" class="${(anyTog(t.id) ? RL.any[t.id].includes(v) : RL.opt[t.id] === v) ? "on" : ""}" data-sgopt="${t.id}:${v}" ${locked ? "tabindex=\"-1\"" : ""}>${(t.optTile || t.optFmt)(v)} <span class="sg-n">${optN(v)}</span></button>`).join("")}</span>` : "";
    return `<div class="sg-cell${t.opts ? " sg-cell3" : t.front ? " sg-cell3 sg-ntg" : ""}${locked ? " sg-locked" : ""}"${locked ? ' aria-hidden="true"' : ""}><button type="button" class="sg-tile ${on ? "on" : ""}${anyTog(t.id) ? " any" : ""}${(() => { const f = flagOf(t); return f ? " sg-flag-" + f : ""; })()}" data-sig="${t.id}" aria-pressed="${on}" ${locked ? "tabindex=\"-1\"" : ""}>
      <div class="sg-hd"><b class="sg-ttl2" role="button" tabindex="0" data-rinfo="${t.id}" aria-label="About ${esc(ttl)}">${esc(ttl)}</b><span class="rinfo" role="button" tabindex="0" data-rinfo="${t.id}" aria-label="About ${esc(ttl)}" ${locked ? "tabindex=\"-1\"" : ""}>i</span>${t3 ? roiSpan : ""}</div>
      <div class="sg-r2">${t3 ? "" : roiSpan}<span class="small sg-st">${s.n ? `${recTxt(s)} <span class="muted sg-nb">${s.n} bets</span>` : `<span class="muted">no bets</span>`}<br><span class="sg-wk"><b>${cnt}</b> ${tnfOn() ? "today" : (sgView() === "last" ? "last" : sgView() === "next" ? "next" : "this") + " wk"}</span></span></div>
      ${t.cq && RL.fwd && !s.n ? fwdWait(t) : st.by ? spark(st.by, RL.fwd ? null : roiBand(t), t.front && !t.opts ? 90 : 0) : ""}</button>${tg}</div>`;
  }
  const sideTxt = (t) => (t.side === "over" ? "Over" : t.side === "under" ? "Under" : "Over / Under");
  // Toggle default (Michael 2026-11-12): a signal with a toggle (QB-R2, QB-R4) opens on whichever setting has the larger ROI so far this season.
  // Worked out once when the page first draws; a tap on the toggle then overrides it.
  function withOpt(t, v, fn) { const old = RL.opt[t.id]; RL.opt[t.id] = v; try { return fn(); } finally { RL.opt[t.id] = old; } }
  function bestOpt(t, tallyOf) {
    let best = t.opts[0], bestRoi = -Infinity;
    for (const v of t.opts) { const r = withOpt(t, v, () => tallyOf(t).roi); if (r != null && r > bestRoi) { best = v; bestRoi = r; } }
    return best;
  }
  const seasonTally = (t) => tally(sigRec(t).all);
  // Toggles that keep their OPT0 default instead of auto-picking the best season setting (Michael 2026-11-16: QB-R4 opens on 25+, not 40+).
  const PINNED_OPT = { coach: true, qbr4: true, qbru: true, cm1: true, gs: true, sy: true, fh: true, su: true, nqb: true, wx: true, tr: true }; // QBRu opens on avg 25 (Michael 2026-11-20)
  function initOpts(tabs) {
    RL.optInit = RL.optInit || {};
    if (RL.optInit[SGPAGE] || !laWeeks().length) return;
    RL.optInit[SGPAGE] = true; RL.optTouched = RL.optTouched || {};
    for (const t of tabs) if (t.opts && !RL.optTouched[t.id] && !PINNED_OPT[t.id]) RL.opt[t.id] = bestOpt(t, seasonTally);
  }
  // Card order (Michael 2026-11-12): changes once a week, not as the toggles are tapped or games finish. Cards are ranked on ROI through
  // the last completed week (before the upcoming-lines week), using each toggle's better setting, so tapping a toggle never reorders them.
  const rankTally = (t) => tally(sigRec(t).all.filter((x) => x.r.wk < curWk()));
  function rankStat(t) { return t.opts ? withOpt(t, bestOpt(t, rankTally), () => rankTally(t)) : rankTally(t); }
  const IND_GROUPS = [
    ["Moved off Signals", "Down since they were frozen.", ["sy", "su", "cup"]],
    ["Spread-based · timing unverified", "The spread is nflverse's closing-type number, which may differ from the one posted 3 hours before kickoff.", ["sp3", "sp6", "gr1d", "sp5"]],
    ["Found on 2024 to 2026", "Picked after seeing results. 2024 receptions and 2023 were added later and are the unseen slices, shown in each pop-up. On 2023, Price 130-149 and New QB lost money.", ["gr1", "wx", "rp1", "nqb"]],
    ["Low aDOT after a YAC spike · forward from Week 15", "Picked after seeing 2023 to 2026. The range of likely returns includes zero.", ["yacs"]],
    ["Fading", "Much smaller on the 2024 hold-out than when found (L9 +4.5%, S03 −1%). On 2023: L9 +8.0%, S03 −5.6%.", ["l9", "s03"]],
    ["Did not hold up on 2024", "Negative on 2024, the season held out when these were found. None made more than +1% on 2023 receiving bets either. Definitions stay frozen and forward logging continues.", ["gs", "qbch", "fh", "bl200", "nlu20", "sy25", "synl"], "fold"], // "fold": starts closed, opened with its header button (Michael 2026-11-27)
  ];
  function topSection(tabs) {
    // Chart window: Prior week = just that week; This month / This season = every week in the window.
    const scopeNow = SGPAGE === "ind" ? RL.scope : "season";
    const mWeeks = scopeNow === "month" ? new Set(Object.values(D.games).filter((g) => g.final && inMonth(g.ko)).map((g) => g.wk)) : null;
    const rows = tabs.map((t) => {
      const r = sigRec(t), fz = RL.fwd ? fwdWk(t) : 0, sc = fwdList(t, r.all.filter(inScope)); // fwdList also counts the part-week after a freeze (GR1-D: Week 12 Sunday/Monday)
      let by = scopeNow === "last" ? r.by.filter((x) => x.w === curWk() - 1) : scopeNow === "month" ? r.by.filter((x) => mWeeks.has(x.w)).map((x) => ({ w: x.w, list: x.list.filter(inScope) })) : r.by;
      if (RL.fwd) by = by.map((x) => ({ w: x.w, list: fwdList(t, x.list) })).filter((x) => x.w >= fz || x.list.length);
      return { t, by, s: tally(sc) };
    });
    const rk = new Map(tabs.map((t) => [t.id, rankStat(t)]));
    // Michael 2026-12-31: a tile with no graded bets in the record shown goes last, so two empty tiles share a short row.
    rows.sort((a, b) => { if (SGPAGE === "main" && !a.s.n !== !b.s.n) return a.s.n ? -1 : 1; const x = rk.get(a.t.id), y = rk.get(b.t.id); return (b.t.id === "sy" ? 1 : 0) - (a.t.id === "sy" ? 1 : 0) || (y.n ? 1 : 0) - (x.n ? 1 : 0) || (y.roi ?? -1e9) - (x.roi ?? -1e9) || a.t.n - b.t.n; });
    // Michael 2026-11-13: every Signals tile is open to everyone; no sign-in gate. (FREE_TILES / placeGate / the sign-in box stay in the file, unused.)
    const gate = false;
    RL.unlocked = new Set(rows.filter((x, i) => !gate || i < FREE_TILES).map((x) => x.t.id));
    const gridOf = (rs) => `<div class="sg-grid${SGPAGE === "main" && rs.length === 5 ? " sg-n5" : ""}">${rs.map((x) => tileHtml(x.t, x, !RL.unlocked.has(x.t.id))).join("")}</div>`;
    let body = gridOf(rows);
    if (SGPAGE === "ind") { // grouped by how each held up (2026-11-27); a tile not named in a group goes into a last "Other" group so none is lost
      const used = new Set(), grp = (ttl, note, rs, fold) => {
        if (!rs.length) return "";
        if (!fold) return `<div class="sg-grp"><b>${ttl}</b><span class="muted small">${note}</span></div>${gridOf(rs)}`;
        const open = !!(RL.grpOpen && RL.grpOpen[ttl]); // closed until tapped; the choice survives redraws
        return `<button type="button" class="sg-grp sg-grp-btn" data-sggrp="${esc(ttl)}" aria-expanded="${open}"><span class="sg-grp-row"><b>${ttl} (${rs.length})</b><span class="sg-grp-car" aria-hidden="true">${open ? "▴" : "▾"}</span></span><span class="muted small">${note}</span></button>${open ? gridOf(rs) : ""}`;
      };
      body = IND_GROUPS.map(([ttl, note, ids, fold]) => { const rs = rows.filter((x) => ids.includes(x.t.id)); rs.forEach((x) => used.add(x.t.id)); return grp(ttl, note, rs, fold); }).join("") + grp("Other", "", rows.filter((x) => !used.has(x.t.id)));
    }
    let h = `${SGPAGE === "ind" ? `<div class="sg-scope" role="tablist" aria-label="Time">${SCOPES.map(([k, l]) => `<button class="gchip ${RL.scope === k ? "on" : ""}" data-rscope="${k}">${l}</button>`).join("")}</div>` : ""}<div class="sg-wrap">${body}`;
    if (gate && rows.length > FREE_TILES) h += `<div class="sg-gate" id="sg-gate">${ACCT() ? ACCT().googleBlock("sg") : ""}</div>`;
    return h + `</div>`;
  }
  const ACCT = () => window.STIX_ACCOUNT;
  const FREE_TILES = 3;
  // Put the sign-in box over the faded tiles (they share the grid with the free ones, so it is placed after drawing).
  function placeGate() {
    const g = document.getElementById("sg-gate"), grid = document.querySelector("#rl .sg-grid"); if (!g || !grid) return;
    const cells = [...grid.querySelectorAll(".sg-locked")]; if (!cells.length) return;
    const gr = grid.getBoundingClientRect(), free = [...grid.querySelectorAll(".sg-cell:not(.sg-locked)")].map((c) => c.getBoundingClientRect().bottom - gr.top);
    // centre the box on the faded tiles below the last free one, so it never sits on a free tile
    const top = Math.max(Math.max(0, ...free), Math.min(...cells.map((c) => c.getBoundingClientRect().top - gr.top))), bot = Math.max(...cells.map((c) => c.getBoundingClientRect().bottom - gr.top));
    g.style.top = Math.max(0, (top + bot) / 2 - g.offsetHeight / 2) + "px";
    try { if (ACCT() && ACCT().bindGoogle) ACCT().bindGoogle("sg"); } catch (e) { console.error("sign-in button failed", e); }
  }
  window.addEventListener("resize", () => { try { placeGate(); } catch (e) { /* ignore */ } });
  function sigChart(by) {
    let W = 0, L = 0; const pts = [];
    for (const { w, list } of by) {
      const s = tally(list); W += s.W; L += s.L;
      if (W + L) pts.push({ w, h: (100 * W) / (W + L), wk: s.n ? (100 * s.W) / s.n : null, s });
    }
    if (!pts.length) return "";
    const w = 320, h = 170, l = 34, r = 8, tp = 10, bt = 24;
    const vals = pts.map((q) => q.h).concat(pts.filter((q) => q.wk != null).map((q) => q.wk), [BE]);
    const lo = Math.max(0, Math.floor((Math.min(...vals) - 5) / 10) * 10), hi = Math.min(100, Math.ceil((Math.max(...vals) + 5) / 10) * 10);
    const X = (i) => l + (pts.length < 2 ? (w - l - r) / 2 : (i * (w - l - r)) / (pts.length - 1));
    const Y = (v) => tp + ((hi - v) / (hi - lo)) * (h - tp - bt);
    const stp = hi - lo > 60 ? 20 : 10, grid = [];
    for (let v = lo; v <= hi; v += stp) grid.push(`<line x1="${l}" x2="${w - r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" style="stroke:var(--line)"/><text x="${l - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" font-size="10" style="fill:var(--muted)">${v}%</text>`);
    const path = pts.map((q, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(q.h).toFixed(1)}`).join(" "), last = pts[pts.length - 1], every = pts.length > 12 ? 2 : 1;
    return `<svg class="sg-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Running hit rate by week. Now ${last.h.toFixed(1)}%.">
      ${grid.join("")}
      <line x1="${l}" x2="${w - r}" y1="${Y(BE).toFixed(1)}" y2="${Y(BE).toFixed(1)}" stroke="#d29922" stroke-dasharray="4 3"/>
      <text x="${w - r}" y="${(Y(BE) - 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#d29922">break-even 52.4%</text>
      <path d="${path}" fill="none" style="stroke:var(--accent)" stroke-width="2" stroke-linejoin="round"/>
      ${pts.filter((q) => q.wk != null).map((q) => `<circle cx="${X(pts.indexOf(q)).toFixed(1)}" cy="${Y(q.wk).toFixed(1)}" r="3" style="fill:var(${q.wk >= BE ? "--over" : "--under"})"><title>Week ${q.w}: ${recTxt(q.s)} (${q.wk.toFixed(0)}%) that week</title></circle>`).join("")}
      <circle cx="${X(pts.length - 1).toFixed(1)}" cy="${Y(last.h).toFixed(1)}" r="4" style="fill:var(--accent)"/>
      <text x="${Math.min(X(pts.length - 1), w - r - 2).toFixed(1)}" y="${(Y(last.h) - 8).toFixed(1)}" text-anchor="end" font-size="11" font-weight="700" style="fill:var(--ink)">${last.h.toFixed(1)}%</text>
      ${pts.map((q, i) => (i % every ? "" : `<text x="${X(i).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" style="fill:var(--muted)">W${q.w}</text>`)).join("")}</svg>`;
  }
  // Record panel for the picked signal(s): summary, running hit rate, week by week (week = smallest level)
  function recordPanel(ts) {
    const bets = betsFor(ts), by = byWeek(bets), key0 = ts.map((t) => t.id).join("+");
    const many = ts.length > 1;
    let h = `<div class="panel sg-rec"><div class="body"><div class="sg-rec-h"><span class="sg-rec-t">${many ? `<b>Fits any of:</b>` : tileHead(ts[0])}</span> <button type="button" class="linkbtn" data-sgclear>Clear</button></div>${many ? ts.map((t) => `<p class="muted small sg-rec-s"><span class="sg-rec-t">${tileHead(t)}</span> ${esc(anyTog(t.id) ? "Fits any of the toggles that are on." : tileOne(t))}</p>`).join("") : `<p class="muted small sg-rec-s">${esc(tileOne(ts[0]))}</p>`}`;
    if (!bets.length) return h + `<p class="muted small">${many ? "No graded bets fit any of these signals." : "No graded bets yet."}</p></div></div>`;
    const s = tally(bets), cls = s.U > 0 ? "la-pos" : s.U < 0 ? "la-neg" : "";
    const gapSort = ts.length === 1 && ts[0].cm;
    const sortK = (a, b) => (gapSort ? (b.gap ?? -1e9) - (a.gap ?? -1e9) : 0) || (a.r.ko || "").localeCompare(b.r.ko || "") || a.r.gid.localeCompare(b.r.gid) || a.p.name.localeCompare(b.p.name) || a.mid.localeCompare(b.mid);
    const sec = (k, t2, g) => (g.length ? `<h3 class="la-h ${k}">${t2} (${g.length})</h3><div class="panel rlist">${g.map(laRow).join("")}</div>` : "");
    const weeks = by.slice().reverse().filter((x) => x.list.length).map(({ w, list }) => {
      const st = tally(list), key = `${key0}|${w}`, sorted = list.slice().sort(sortK);
      return `<details class="la-wk" data-lawk="${key}" ${LA.open.has(key) ? "open" : ""}><summary><span class="la-wk-t">Week ${w}</span><span class="muted small">${recTxt(st)} · ${st.n ? unitsTxt(st.U) : "push"}${st.roi == null ? "" : ` · ${roiTxt(st)}`}</span></summary>
        ${sec("hit", "Hits", sorted.filter((x) => x.out === "hit"))}${sec("miss", "Misses", sorted.filter((x) => x.out === "miss"))}${sec("push", "Pushes", sorted.filter((x) => x.out === "push"))}</details>`;
    }).join("");
    return h + `${many ? `<div class="la-sum"><div><span class="muted small">Season</span><b>${recTxt(s)}</b></div><div><span class="muted small">Hit rate</span><b>${s.hit == null ? "—" : s.hit.toFixed(1) + "%"}</b></div><div><span class="muted small">Units</span><b class="${cls}">${s.n ? unitsTxt(s.U) : "—"}</b></div><div><span class="muted small">ROI</span><b>${s.roi == null ? "—" : `${s.roi > 0 ? "+" : s.roi < 0 ? "−" : ""}${Math.abs(s.roi).toFixed(1)}%`}</b></div></div>` : ""}
      <details class="sg-weeks" data-wopen ${RL.wopen ? "open" : ""}><summary>Week by week (${by.filter((x) => x.list.length).length} weeks)</summary>${weeks}</details></div></div>`;
  }
  // Long-press view: the record panel is per toggle, so while a tile shows all its toggles this slim header stands in for it.
  const anyPanel = (t) => `<div class="panel sg-rec"><div class="body"><div class="sg-rec-h"><span class="sg-rec-t"><b>${esc(t.tile || t.label)} · ${RL.any[t.id].map((v) => esc((t.optTile || t.optFmt)(v))).join(" / ")} (any)</b><span class="rinfo" role="button" tabindex="0" data-rinfo="${t.id}" aria-label="About ${esc(t.tile || t.label)}">i</span></span> <button type="button" class="linkbtn" data-sgclear>Clear</button></div><p class="muted small">Players below fit any of the toggles that are on. Leave one toggle on to see its record.</p></div></div>`;
  const BP = { id: "bp", n: 0, side: "mixed", title: "Players" };
  // Players who fit the picked signals. live=false: games not started yet (the main list). live=true: games that have started but
  // are not final (the "Game in progress" list). Same rules and sorting either way; only the games looked at differ.
  // The week in play = the earliest week that still has a game not final (all final: the last week). Its finished games feed the
  // "Completed" list and stay in the signal cards' "this wk" counts, so the count doesn't shrink as games end.
  function sigWeek() {
    const gs = Object.values(D.games), open = gs.filter((g) => !g.final).map((g) => g.wk);
    return open.length ? Math.min(...open) : Math.max(...gs.map((g) => g.wk));
  }
  // Last week / Upcoming week toggle (Michael 2026-11-16): Monday 8 AM through Wednesday (Central) the Signals page can show last week's
  // games (still to play tonight, in progress, completed) or the upcoming week's games, one at a time. Other days: no toggle, and the page
  // behaves as before (sgWk() is null, so every week filter below is a no-op). "Upcoming" = curWk() (the coming Sunday's week).
  function sgToggleRaw() {
    const ct = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Chicago" })), dow = ct.getDay();
    if (!(dow === 2 || dow === 3 || (dow === 1 && ct.getHours() >= 8))) return false;
    return curWk() > 1 && laGames(curWk() - 1).length > 0;
  }
  function sgView() { // "last" | "next" | null (toggle not shown)
    if (!sgToggleOn()) return null;
    if (RL.sgView) return RL.sgView;
    // Not picked yet: open on last week while any of its games is not final, else on the upcoming week.
    return laGames(curWk() - 1).some(([, g]) => !g.final) ? "last" : "next";
  }
  const sgWk = () => { const v = sgView(); return v == null ? null : v === "next" ? curWk() : curWk() - 1; };
  // Today filter (Michael 2026-11-24, replaces the TNF-only button of 2026-11-19): on any day (Central) that has at least one game kicking
  // off that day, a "Today" button beside the page title narrows every signal card's count and the player lists to today's games.
  // No games today = no button. Display only: no rule, score, list order or stored number changes. (Internal names still say "tnf".)
  const ctDay = (d) => d.toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "short" });
  // Sunday slots (Michael 2026-12-06): on Sundays (Central) the single "Today" button becomes one button per kickoff window, 12p / 3p / SNF,
  // each narrowing to the games kicking off in that window. Windows (Central kickoff hour): before 11:00 = early international game (8:30a),
  // 11:00-13:59 = 12p, 14:00-17:59 = 3p (3:05 and 3:25), 18:00+ = SNF. A window with no games has no button. Tap the active one again to clear.
  // Other days keep the single "Today" button. Display only: no rule, score, list order or stored number changes.
  const tnfMemo = { d: null, t: null, s: null };
  function tnfToday() { // every game kicking off today (Central)
    const t = ctDate(new Date());
    if (tnfMemo.d !== D || tnfMemo.t !== t) tnfMemo.d = D, tnfMemo.t = t, tnfMemo.s = new Set(Object.entries(D.games).filter(([, g]) => g.ko && ctDate(new Date(g.ko)) === t).map(([id]) => id));
    return tnfMemo.s;
  }
  const tnfSun = () => ctDay(new Date()) === "Sun";
  const SLOTS = [["am", "8:30a"], ["12p", "12p"], ["3p", "3p"], ["snf", "SNF"]];
  const slotOf = (ko) => { const h = +new Date(ko).toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", hour12: false }) % 24; return h < 11 ? "am" : h < 14 ? "12p" : h < 18 ? "3p" : "snf"; };
  const slotsToday = () => { const have = new Set([...tnfToday()].map((id) => slotOf(D.games[id].ko))); return SLOTS.filter(([k]) => have.has(k)); };
  function tnfGids() { // today's games, narrowed to the chosen Sunday slot when one is on
    const all = tnfToday();
    if (!(RL.tnf && RL.tslot && tnfSun())) return all;
    return new Set([...all].filter((id) => slotOf(D.games[id].ko) === RL.tslot));
  }
  const todayWk = () => { const w = [...tnfToday()].map((id) => D.games[id].wk); return w.length ? Math.min(...w) : null; }; // week the day's games belong to
  const tnfShow = () => tnfToday().size > 0;
  const tnfOn = () => !!RL.tnf && tnfShow() && (!tnfSun() || !!RL.tslot);
  const sgFilt = (list) => { if (tnfOn()) { const g = tnfGids(); return list.filter((x) => g.has(x.c.r.gid)); } const w = sgWk(); return w == null ? list : list.filter((x) => x.c.r.wk === w); };
  const TNF_STY = "margin:0;padding:4px 11px;font-size:12px;font-weight:700;line-height:1;border-radius:999px";
  const tnfBtn = () => {
    if (!tnfShow()) return "";
    if (tnfSun()) return `<span style="position:absolute;right:0;top:50%;transform:translateY(-50%);display:flex;gap:5px">${slotsToday().map(([k, l]) => { const on = tnfOn() && RL.tslot === k; return `<button type="button" class="sg-tnf ${on ? "on" : ""}" data-sgtnf="${k}" aria-pressed="${on}" style="position:static;transform:none;${TNF_STY}">${l}</button>`; }).join("")}</span>`;
    return `<button type="button" class="sg-tnf ${tnfOn() ? "on" : ""}" data-sgtnf="" aria-pressed="${tnfOn()}" style="position:absolute;right:0;top:50%;transform:translateY(-50%);${TNF_STY}">Today</button>`;
  };
  const gsecRow = (t, side = "") => `<div class="sg-ttl${side ? " sg-ttl-side" : ""}" style="position:relative"><h2 class="gsec" data-sgfwd style="-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:pan-y">${t}</h2>${side}${tnfBtn()}</div>`;
  function sgToggleHtml() {
    const v = sgView(); if (v == null) return "";
    return `<div class="sgview" role="tablist" aria-label="Week"><button type="button" role="tab" aria-selected="${v === "last"}" class="${v === "last" ? "on" : ""}" data-sgview="last">Last week · W${curWk() - 1}</button><button type="button" role="tab" aria-selected="${v === "next"}" class="${v === "next" ? "on" : ""}" data-sgview="next">Upcoming · W${curWk()}</button></div>`;
  }
  // Graded bets for one rule in the week in play (final games only), honoring the game and market filters like compute() does.
  function doneBets(tab) {
    return analyze(tab, tnfOn() ? todayWk() : (sgWk() ?? sigWeek())).filter((x) => (!RL.gid || x.r.gid === RL.gid) && (!RL.mk || x.mid === RL.mk) && (!tnfOn() || tnfGids().has(x.r.gid)));
  }
  function computeLiveCount(tab) {
    LIVE_PASS = true;
    try { return sgFilt(compute(tab)).length; } finally { LIVE_PASS = false; }
  }
  // Option A (Michael 2026-11-20): below the tiles, a tile that isn't picked lists the props that fit ANY of its toggles; each row's chip names
  // the toggle(s) that hit. Picking a tile narrows the list to the toggle it is set to. Display only: no rule, score or number changes.
  const togsOf = (t, picked) => (!t.opts ? [null] : picked.some((q) => q.id === t.id) ? (anyTog(t.id) ? RL.any[t.id] : [RL.opt[t.id]]) : t.opts);
  const chipTxt = (t) => esc(t.label) + (t.tog && t.tog.length ? ` · ${t.tog.map(esc).join(", ")}` : "");
  // WX1 chip on an upcoming row says Projected while only the forecast wind is behind it (display only).
  const chipRow = (t, x) => chipTxt(t) + ((t.id === "wx1" && x.c && obsWind(x.c.r.gid) == null && projWind(x.c.r.gid, x.c.r.ko) != null) || (t.id === "wx" && x.c && ["wx18", "wxr3"].some((id) => { const w = wxVal(id, x.c.r); return w && w.proj && w.v >= WX_BAR[id][1]; })) ? " · Projected" : "");
  const atToggle = (t, v, fn) => (v == null ? fn() : withOpt(t, v, fn));
  function addSig(entry, t, v) {
    let g = entry.sigs.find((y) => y.id === t.id);
    if (!g) { g = { ...t, tog: [] }; entry.sigs.push(g); }
    if (v != null && !g.tog.includes(t.optFmt(v))) g.tog.push(t.optFmt(v));
  }
  const HID = { up: 0, live: 0 }; // how many players the last playerRows() calls left out because the pick is already saved
  function pickSaved(x) {
    const PK = window.STIX_PICKS; if (!PK || !PK.pickFor) return false;
    const q = PK.pickFor(`${x.c.r.wk}|${x.c.p.id}|${x.c.mid}`);
    return !!q && q.side === (x.side === "over" ? "o" : "u");
  }
  function playerRows(tabs, picked, live) {
    const map = new Map();
    LIVE_PASS = !!live;
    try {
      for (const t of tabs.filter((x) => !RL.unlocked || RL.unlocked.has(x.id))) {
        if (t.challenger) continue;
        for (const v of togsOf(t, picked)) {
          for (const x of atToggle(t, v, () => sgFilt(compute(t.id)).filter(nm))) {
            const side = x.side || t.side;
            if (side !== "over" && side !== "under") continue;
            const k = `${x.c.p.id}|${x.c.mid}|${x.c.r.gid}|${side}`;
            if (!map.has(k)) map.set(k, { ...x, side, bp: true, sigs: [] });
            if (t.qbch && x.note) map.get(k).qbNote = x.note; // QBCH's "new QB (last game: old QB)" line shows even when another signal got the row first
            addSig(map.get(k), t, v);
          }
        }
      }
    } finally { LIVE_PASS = false; }
    let rows = [...map.values()];
    if (picked.length) rows = rows.filter((x) => picked.some((t) => x.sigs.some((y) => y.id === t.id)));
    // Already saved to My picks on the same side (Michael 2026-11-29, same as the CFB side): kept off the upcoming and in-progress lists
    // (and so off Select all / the FanDuel slip); it lives on the Picks tab, and shows under "Completed" once the game is final.
    const nAll = rows.length; rows = rows.filter((x) => !pickSaved(x));
    HID[live ? "live" : "up"] = nAll - rows.length;
    const byGap = picked.length === 1 && picked[0].cm;
    rows.sort((a, b) => (byGap ? (b.gap ?? -1e9) - (a.gap ?? -1e9) : 0) || b.sigs.length - a.sigs.length || (b.gap ?? -1e9) - (a.gap ?? -1e9) || koMs(a.c) - koMs(b.c) || a.c.p.name.localeCompare(b.c.p.name));
    return rows;
  }
  // "Game in progress" list (Michael 2026-11-15): players who fit a signal this week whose game has started but isn't final.
  // Shown below the main list. No FanDuel checkboxes (betting on the game is closed); the line shown is the one captured for the signal.
  function liveHtml(tabs, picked) {
    const rows = playerRows(tabs, picked, true); if (!rows.length) return "";
    let h = `<h3 class="sg-sec">Game in progress (${rows.length})</h3><p class="muted small">These players fit a signal this week, but their game has started. Lines shown are the ones the signal used; no new picks.</p><div class="panel rlist">`;
    for (const x of rows) {
      const { p, r, mid, cur } = x.c;
      h += `<div class="rlrow sg-pr"><div class="rlhead"><a class="pname" href="#/player/${p.id}" data-rpid="${esc(p.id)}" data-rmid="${esc(mid)}">${esc(p.name)}</a>
        <span class="rlstat">${esc(mkt[mid].label)}</span><span class="chip rl-side ${x.side}">${x.side === "over" ? "Over" : "Under"} ${num(cur.line)}</span></div>
        <div class="sg-m"><span class="muted small">${esc(r.slot || p.pos)} · ${esc(r.team)} · ${esc(rowGame(r))} · ${fmtTime(r.ko)}</span><span class="sg-chips">${x.sigs.map((t) => `<span class="chip ${RL.sigs.includes(t.id) ? "on" : ""}" role="button" tabindex="0" data-sig="${t.id}">${chipRow(t, x)}</span>`).join("")}</span></div></div>`;
    }
    return h + `</div>`;
  }
  // For the live tracker on the Picks tab (live.js): the same in-progress signal bets as the "Game in progress" list, without the Signals page's
  // week / name / game / market filters. Read-only; the filters are put back as they were.
  function livePlays() {
    const keep = { q: RL.q, gid: RL.gid, mk: RL.mk };
    RL.q = ""; RL.gid = ""; RL.mk = "";
    LIVE_PASS = true;
    try {
      const map = new Map();
      for (const t of TABS.filter((x) => !x.hid && !x.challenger && onSignals(x))) {
        for (const v of togsOf(t, [])) {
          for (const x of atToggle(t, v, () => compute(t.id))) {
            const side = x.side || t.side;
            if (side !== "over" && side !== "under") continue;
            const k = `${x.c.p.id}|${x.c.mid}|${x.c.r.gid}|${side}`;
            if (!map.has(k)) map.set(k, { ...x, side, sigs: [] });
            addSig(map.get(k), t, v);
          }
        }
      }
      return [...map.values()].map((x) => { const { p, r, mid, cur } = x.c;
        return { pid: p.id, name: p.name, pos: p.pos, team: r.team, opp: r.opp, ha: r.ha, gid: r.gid, mid, side: x.side === "over" ? "o" : "u", line: cur.line, op: cur.op, up: cur.up, codes: x.sigs.map((t) => t.label) }; });
    } catch (e) { console.error("live signals failed", e); return []; } finally { LIVE_PASS = false; RL.q = keep.q; RL.gid = keep.gid; RL.mk = keep.mk; }
  }
  // "Completed this week" list: same players as the cards count, graded hit / miss / push against the line the signal used.
  function doneHtml(tabs, picked) {
    const map = new Map();
    for (const t of tabs.filter((x) => !RL.unlocked || RL.unlocked.has(x.id))) {
      if (t.challenger) continue;
      for (const v of togsOf(t, picked)) {
        for (const x of atToggle(t, v, () => doneBets(t.id))) {
          const k = `${x.p.id}|${x.mid}|${x.r.gid}|${x.side}`;
          if (!map.has(k)) map.set(k, { ...x, sigs: [] });
          addSig(map.get(k), t, v);
        }
      }
    }
    let rows = [...map.values()];
    if (picked.length) rows = rows.filter((x) => picked.some((t) => x.sigs.some((y) => y.id === t.id)));
    if (!rows.length) return "";
    const ord = { hit: 0, miss: 1, push: 2 };
    rows.sort((a, b) => ord[a.out] - ord[b.out] || b.sigs.length - a.sigs.length || new Date(a.r.ko) - new Date(b.r.ko) || a.p.name.localeCompare(b.p.name));
    const n = (o) => rows.filter((x) => x.out === o).length, push = n("push");
    let h = `<h3 class="sg-sec">Completed this week (${rows.length})</h3><p class="muted small">${n("hit")} hit · ${n("miss")} missed${push ? ` · ${push} push` : ""}. Graded against the line the signal used.</p><div class="panel rlist">`;
    for (const x of rows) {
      const { p, r, mid } = x, line = x.m.line, act = x.m.act;
      h += `<div class="rlrow sg-pr"><div class="rlhead"><a class="pname" href="#/player/${p.id}" data-rpid="${esc(p.id)}" data-rmid="${esc(mid)}">${esc(p.name)}</a>
        <span class="rlstat">${esc(mkt[mid].label)}</span><span class="chip rl-side ${x.side}">${x.side === "over" ? "Over" : "Under"} ${num(line)}</span><span class="pk-res ${x.out}">${x.out === "hit" ? "Hit" : x.out === "miss" ? "Miss" : "Push"}${act != null ? ` · ${num(act)}` : ""}</span></div>
        <div class="sg-m"><span class="muted small">${esc(r.slot || p.pos)} · ${esc(r.team)} · ${esc(rowGame(r))} · ${fmtTime(r.ko)}</span><span class="sg-chips">${x.sigs.map((t) => `<span class="chip ${RL.sigs.includes(t.id) ? "on" : ""}" role="button" tabindex="0" data-sig="${t.id}">${chipRow(t, x)}</span>`).join("")}</span></div></div>`;
    }
    return h + `</div>`;
  }
  function playersHtml(tabs, picked) {
    const rows = playerRows(tabs, picked, false), live = liveHtml(tabs, picked) + doneHtml(tabs, picked);
    const lastV = sgView() === "last";
    const head = picked.length && !lastV ? "" : `<h3 class="sg-sec">${lastV ? `Still to play, week ${sgWk()}${picked.length ? ` · ${picked.length > 1 ? "fit any of " + picked.length + " picked signals" : "fit this signal"}` : ""} (${rows.length})` : `Players hitting the most signals (${rows.length})`}</h3>`;
    const hidN = HID.up + HID.live, hidNote = hidN ? `<p class="muted small">${hidN} pick${hidN === 1 ? "" : "s"} already in My picks ${hidN === 1 ? "is" : "are"} hidden here until the game is final.</p>` : "";
    if (!rows.length) return head + hidNote + `<p class="muted">${lastV ? "No players left to play from last week's games." : picked.length > 1 ? "No upcoming player fits any of those signals." : picked.length === 1 && picked[0] && picked[0].id === "wx1" ? "No open-air game has a forecast or locked wind of 15+ mph right now. Players show as Projected while the forecast is 15+ mph, then lock in or drop at the wind reading about 20 minutes before kickoff (you get an alert when it locks in)." : "No upcoming players right now. Lines for most games arrive Monday night to Tuesday; this fills in as they do."}</p>` + live;
    const per = sgWide() ? Math.max(1, rows.length) : PAGE;
    const pages = Math.ceil(rows.length / per), key = `bp|${sgWk() ?? ""}|${picked.map((t) => t.id).join("+")}|${RL.gid || ""}|${RL.mk || ""}|${RL.q}|${tnfOn() ? "today" + (RL.tslot || "") : ""}`, pg = Math.min(Math.max(+(RL.pg || {})[key] || 0, 0), pages - 1);
    (RL.pg = RL.pg || {})[key] = pg; RL.curKey = key;
    let h = head + hidNote + fdSlipBox(BP, rows) + `<div class="panel rlist">`;
    for (const x of rows.slice(pg * per, pg * per + per)) {
      const { p, r, mid, cur } = x.c;
      h += `<div class="rlrow sg-pr"><div class="rlhead"><input type="checkbox" class="rl-ck" data-rlck="${esc(rowKey(x))}" aria-label="Add ${esc(p.name)} to the FanDuel slip" ${selOf(BP.id).has(rowKey(x)) ? "checked" : ""}><a class="pname" href="#/player/${p.id}" data-rpid="${esc(p.id)}" data-rmid="${esc(mid)}">${esc(p.name)}</a>
        <span class="rlstat">${esc(mkt[mid].label)}</span><span class="chip rl-side ${x.side}">${x.side === "over" ? "Over" : "Under"} ${num(cur.line)}</span></div>
        ${(() => { const chips = `<span class="sg-chips">${x.sigs.map((t) => `<span class="chip ${RL.sigs.includes(t.id) ? "on" : ""}" role="button" tabindex="0" data-sig="${t.id}">${chipRow(t, x)}</span>`).join("")}</span>`, meta = `<span class="muted small">${esc(r.slot || p.pos)} · ${esc(r.team)} · ${esc(rowGame(r))} · ${fmtTime(r.ko)}</span>`;
          const notes = [...new Set([x.note, x.qbNote].filter(Boolean))];
          return notes.length ? `<div class="sg-m"><span class="small sg-gap">${esc(notes[0])}</span>${chips}</div>${notes.slice(1).map((n) => `<div class="sg-m"><span class="small sg-gap">${esc(n)}</span></div>`).join("")}<div class="sg-m">${meta}</div>` : `<div class="sg-m">${meta}${chips}</div>`; })()}</div>`;
    }
    const pager = pages > 1 ? `<div class="rl-pager small"><button type="button" class="linkbtn" data-rlpg="-1" ${pg === 0 ? "disabled" : ""}>‹ Prev</button><span class="muted">Page ${pg + 1} of ${pages} · ${pg * PAGE + 1}–${Math.min(rows.length, pg * PAGE + PAGE)} of ${rows.length}</span><button type="button" class="linkbtn" data-rlpg="1" ${pg === pages - 1 ? "disabled" : ""}>Next ›</button></div>` : "";
    return h + `</div>${pager}` + live;
  }
  // Indicators page (Michael 2026-11-27): the page is long, so the record panel + player list slide up to sit right under the picked tile's row,
  // and the tile scrolls to the middle of the screen. Display only: no rule, list, score or number changes.
  function placeDetail() {
    const root = document.getElementById("rl"), d = document.getElementById("sg-detail");
    // Signals page: the list stays below all the tiles (2026-12-03), so a second tile can be tapped without scrolling past the first one's list.
    if (!root || !d || root.dataset.page !== "ind") return;
    const id = RL.sigs[RL.sigs.length - 1], focus = RL.focus; RL.focus = null;
    if (!id || sgWide()) return; // nothing picked, or desktop: the list stays below all the tiles
    const tile = root.querySelector(`.sg-tile[data-sig="${id}"]`), cell = tile && tile.closest(".sg-cell"), grid = cell && cell.parentElement;
    if (!cell || !grid || !grid.classList.contains("sg-grid")) return;
    let last = cell; // the detail goes after the last tile on the same row (two tiles per row on a phone)
    for (let n = cell.nextElementSibling; n && n.classList.contains("sg-cell") && n.offsetTop === cell.offsetTop; n = n.nextElementSibling) last = n;
    grid.insertBefore(d, last.nextSibling);
    if (focus === id) {
      d.classList.add("sg-detail-in");
      const calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
      cell.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    }
  }
  function html(page) {
    if (!FLAG_ASKED) { FLAG_ASKED = true; flagLoad(); }
    if (page === "ps") { SGPAGE = "ps"; return psHtml(); }
    if (page === undefined && SGPAGE === "ps") return psHtml();
    if (page !== undefined && page !== SGPAGE) { SGPAGE = page === "ind" ? "ind" : "main"; RL.sigs = []; }
    const tabs = visibleTabs();
    initOpts(tabs);
    let inner = topSection(tabs); // also sets RL.unlocked
    RL.sigs = RL.sigs.filter((id) => RL.unlocked.has(id));
    const picked = RL.sigs.map((id) => tabs.find((t) => t.id === id));
    // Michael 2026-12-31: a picked signal goes straight to its players (no record box or heading above the list).
    const det = `<div id="rl-body">${playersHtml(tabs, picked)}</div>`;
    inner += `<div class="sg-detail" id="sg-detail">${det}</div>`; // Indicators: placeDetail() moves this block under the picked tile
    setTimeout(placeGate, 0);
    setTimeout(placeDetail, 0);
    const head = SGPAGE === "ind" ? `${gsecRow("Signals · Indicators")}<p class="small"><a href="#/search" data-ind-back>← Back to Signals</a> <span class="muted">Four tiles live on Signals: QB Rush, TR-UP3, GR1-D and Coach Speak. Everything else is here, grouped by how it held up. Same tiles, charts and lists as Signals.</span></p>` : gsecRow("Signals", `<a class="ps-link" href="#/search/players">Player signals ›</a>`);
    const fwdNote = SGPAGE === "main" ? `<div class="sgview sg-seg" role="tablist" aria-label="Record shown"><button type="button" role="tab" aria-selected="${!!RL.fwd}" class="${RL.fwd ? "on" : ""}" data-sgrec="1">Forward Record</button><button type="button" role="tab" aria-selected="${!RL.fwd}" class="${RL.fwd ? "" : "on"}" data-sgrec="0">All 2026</button></div>` : RL.fwd ? `<p class="muted small sg-fwdnote">Since freeze: each tile counts only bets from the week its signal was frozen (Week ${FWD_WK0} for most; later for signals added after; GR1-D and NQB also count Week 12 Sunday/Monday games). Earlier weeks are discovery. Swipe left on the heading to go back.</p>` : "";
    SG_DRAWN = sgShape();
    return `<section id="rl" data-page="${SGPAGE}"${sgWide() ? ` class="sg-wide${sgCols() === 6 ? " sg-six" : sgCols() === 5 ? " sg-five" : sgCols() === 4 ? " sg-four" : ""}"` : ""}>${head}${fwdNote}${sgToggleHtml()}${inner}</section>`;
  }
  // Redraw when a resize changes the desktop shape (layout on/off or chart width).
  let SG_DRAWN = "", sgT = 0;
  const sgShape = () => (sgWide() ? `w${sgCols()}:${sgChartW()}` : "n");
  window.addEventListener("resize", () => { clearTimeout(sgT); sgT = setTimeout(() => { const el = document.getElementById("rl"); if (el && el.dataset.page === "main" && sgShape() !== SG_DRAWN) redraw(); }, 150); });
  function redraw() {
    const el = document.getElementById("rl"); if (!el) return;
    el.outerHTML = html();
  }
  // Tap vs long press (Michael 2026-12-14): a tap leaves only the tapped tile or toggle picked. A long press is the only way to pick
  // more than one tile or toggle. Display only.
  function tapToggle(k, v) {
    (RL.optTouched = RL.optTouched || {})[k] = true;
    RL.opt[k] = v; RL.any = {}; RL.sigs = [k]; RL.focus = k;
  }
  // A long press on a toggle adds it to what is picked, or takes it off; taking off a tile's last one unpicks the tile.
  function pressToggle(k, v) {
    const t = TABS.find((x) => x.id === k); if (!t) return;
    (RL.optTouched = RL.optTouched || {})[k] = true;
    const cur = !RL.sigs.includes(k) ? [] : anyTog(k) ? RL.any[k] : [RL.opt[k]];
    const next = t.opts.filter((x) => (x === v ? !cur.includes(v) : cur.includes(x)));
    delete RL.any[k];
    if (!next.length) { RL.sigs = RL.sigs.filter((x) => x !== k); RL.focus = null; return; }
    if (!next.includes(RL.opt[k])) RL.opt[k] = next[0]; // the tile's own numbers follow one toggle that is still on
    if (next.length > 1) RL.any[k] = next;
    if (!RL.sigs.includes(k)) RL.sigs = multiSelect() ? [...RL.sigs, k] : [k];
    RL.focus = k;
  }
  document.addEventListener("click", (e) => {
    const o = e.target.closest && e.target.closest("[data-sgopt]");
    if (o) { const [k, v] = o.dataset.sgopt.split(":"); tapToggle(k, +v); redraw(); return; }
    const c = e.target.closest && e.target.closest("[data-sig]");
    if (c) { // only this one; tapping the sole picked tile again clears it
      const id = c.dataset.sig, again = RL.sigs.length === 1 && RL.sigs[0] === id && !anyTog(id);
      RL.any = {}; RL.sigs = again ? [] : [id]; RL.focus = again ? null : id; redraw(); return;
    }
    if (e.target.closest && e.target.closest("[data-sgclear]")) { RL.sigs = []; RL.any = {}; redraw(); return; }
    const tb = e.target.closest && e.target.closest("[data-sgtnf]");
    if (tb) { const k = tb.dataset.sgtnf; if (k) { const same = tnfOn() && RL.tslot === k; RL.tnf = !same; RL.tslot = same ? null : k; } else { RL.tnf = !tnfOn(); RL.tslot = null; } if (RL.tnf && sgToggleOn()) RL.sgView = todayWk() === curWk() ? "next" : "last"; redraw(); return; }
    const rc = e.target.closest && e.target.closest("[data-sgrec]"); if (rc) { RL.fwd = rc.dataset.sgrec === "1"; redraw(); return; }
    const sv = e.target.closest && e.target.closest("[data-sgview]"); if (sv) { RL.sgView = sv.dataset.sgview; if (RL.tnf && todayWk() !== (RL.sgView === "last" ? curWk() - 1 : curWk())) RL.tnf = false; redraw(); return; }
    const sc = e.target.closest && e.target.closest("[data-rscope]"); if (sc) { RL.scope = sc.dataset.rscope; redraw(); return; }
    const gb = e.target.closest && e.target.closest("[data-sggrp]"); if (gb) { const k = gb.dataset.sggrp; RL.grpOpen = RL.grpOpen || {}; RL.grpOpen[k] = !RL.grpOpen[k]; redraw(); return; }
  });
  // Swipe right (Michael 2026-11-27) starting on the "Signals" heading of the Signals or Indicators page shows the "since freeze" view for every tile; swipe left goes back.
  // Replaces the earlier long-press on the heading. Vertical scrolling is untouched (the heading allows pan-y only).
  (function headingSwipe() {
    let sx = 0, sy = 0, live = false;
    const inHead = (e) => e.target.closest && e.target.closest("#rl h2[data-sgfwd]") && e.target.closest('#rl[data-page="main"], #rl[data-page="ind"]');
    document.addEventListener("pointerdown", (e) => {
      if (!inHead(e) || (e.pointerType === "mouse" && e.button !== 0)) return;
      sx = e.clientX; sy = e.clientY; live = true;
    });
    document.addEventListener("pointermove", (e) => {
      if (!live) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dy) > 30 && Math.abs(dy) > Math.abs(dx)) { live = false; return; } // a vertical move is a scroll, not a swipe
      if (Math.abs(dx) < 50 || Math.abs(dx) < 2 * Math.abs(dy)) return;
      live = false;
      const want = dx > 0; // right = since freeze, left = back
      if (!!RL.fwd === want) return;
      RL.fwd = want;
      try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) { /* not supported */ }
      redraw();
    });
    for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { live = false; }, true);
  })();
  // Long press (Michael 2026-11-22, widened 2026-12-14). On a tile: add it with ALL its toggles on (list = players matching any of them), keeping the
  // other picks; long press again to take it off. On a toggle: add or take off just that one. The click that follows is swallowed so it doesn't undo it.
  (function longPress() {
    let timer = 0, sx = 0, sy = 0, swallowUntil = 0, fired = false;
    const stop = () => { clearTimeout(timer); timer = 0; };
    const HOLD = ".sg-tile[data-sig], .sg-tg button[data-sgopt]";
    document.addEventListener("pointerdown", (e) => {
      // A new press clears what the last long press left behind. On some phones the release never reaches the page after the redraw,
      // which would otherwise make the next tile tap get swallowed.
      fired = false; swallowUntil = 0;
      const c = e.target.closest && e.target.closest(HOLD);
      if (!c || (e.pointerType === "mouse" && e.button !== 0) || e.target.closest(".rinfo")) return;
      stop(); sx = e.clientX; sy = e.clientY;
      timer = setTimeout(() => {
        timer = 0;
        const [id, v] = c.dataset.sgopt ? c.dataset.sgopt.split(":") : [c.dataset.sig], t = TABS.find((x) => x.id === id); if (!t) return;
        fired = true; // the click that ends this press is swallowed (see pointerup below)
        if (v != null) pressToggle(id, +v);
        else {
          const off = RL.sigs.includes(id) && (!t.opts || (anyTog(id) && RL.any[id].length === t.opts.length));
          if (off) { RL.sigs = RL.sigs.filter((x) => x !== id); delete RL.any[id]; }
          else { RL.sigs = multiSelect() ? [...new Set([...RL.sigs, id])] : [id]; if (t.opts) RL.any[id] = t.opts.slice(); }
          RL.focus = off ? null : id;
        }
        try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) { /* not supported */ }
        redraw();
      }, 500);
    });
    document.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
    for (const ev of ["pointerup", "pointercancel", "scroll"]) document.addEventListener(ev, stop, true);
    for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => { if (fired) { fired = false; swallowUntil = Date.now() + 80; } }, true);
    document.addEventListener("click", (e) => { if (Date.now() < swallowUntil && e.target.closest && e.target.closest(HOLD)) { e.stopImmediatePropagation(); e.preventDefault(); swallowUntil = 0; } }, true);
    document.addEventListener("contextmenu", (e) => { if (e.target.closest && e.target.closest(HOLD) && (fired || Date.now() < swallowUntil || timer || (window.matchMedia && matchMedia("(pointer: coarse)").matches))) e.preventDefault(); });
  })();
  document.addEventListener("toggle", (e) => { if (e.target && e.target.matches && e.target.matches("[data-fopen]")) RL.fopen = e.target.open; if (e.target && e.target.matches && e.target.matches("[data-wopen]")) RL.wopen = e.target.open; }, true);
  let qT = 0;
  document.addEventListener("input", (e) => {
    if (!e.target || e.target.id !== "rl-q") return;
    RL.q = e.target.value; clearTimeout(qT);
    qT = setTimeout(() => { redraw(); const el = document.getElementById("rl-q"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 250);
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-rlpg]"); if (!b) return;
    const key = RL.curKey || pageKey(visibleTabs().find((x) => x.id === RL.tab) || TABS[0]); (RL.pg = RL.pg || {})[key] = (+RL.pg[key] || 0) + (+b.dataset.rlpg);
    redraw();
    const top = document.querySelector("#rl .rl-fd") || document.getElementById("rl"); if (top && top.scrollIntoView) top.scrollIntoView({ block: "start" });
  });
  // "Sign in to see all 8": the Google sign-in pop-up (whatsnew.js); signing in there keeps the visitor on Research.
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-rlsignin]"); if (!b) return;
    e.preventDefault();
    try { window.STIX_WHATSNEW.open({ leads: TABS.length }); } catch (err) { console.error("leads sign-in failed", err); location.hash = "#/picks"; }
  });
  // Signing in or out redraws the Leads (rules 4–8 appear or disappear).
  (function watchAccount() {
    if (window.STIX_ACCOUNT && window.STIX_ACCOUNT.onChange) window.STIX_ACCOUNT.onChange(() => { try { redraw(); } catch (e) { console.error(e); } });
    else setTimeout(watchAccount, 500);
  })();
  // Opening a player from a lead shows the lead's stat on his player page (same per-player choice the stat tabs set).
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("[data-rmid]"); if (!a) return;
    try { S.market[a.dataset.rpid] = a.dataset.rmid; } catch (err) { console.error(err); }
  }, true);
  function safeHtml() { try { return inPass(() => html()); } catch (e) { console.error("research leads failed", e); return ""; } }

  // ---------- Leads Analysis (Michael 2026-10-30): how one rule did in one week, optionally one game ----------
  // Scores exactly like claude/frozen-theses.md's frozen.py: slotted players, final games, graded pre-game line with
  // both saved odds, result over/under/push (voids skipped), 1 unit at that line's saved odds for the rule's side.
  // "Last week" = his most recent earlier final game; spread = data.json games[gid].spread (nflverse spread_line).
  const LA = { tab: "t1", wk: null, gid: "", open: new Set() }; // wk: a week number, or "all" (Michael 2026-11-01)
  const payout = (o) => (o > 0 ? o / 100 : 100 / Math.abs(o));
  // Share of the team's offensive plays last game spent trailing / leading by 7+ (game_script.json s7; null until the data is there).
  function sharesOf(prev) {
    if (!prev) return null;
    const g = D.games[prev.gid], t = g && g.scr && g.scr.t && g.scr.t[g.home === prev.team ? "h" : "a"], v = t && t.s7;
    return v && v[0] ? { trail: v[1] / v[0], lead: v[2] / v[0] } : null;
  }
  // Targets per offensive snap, last 3 games played vs his earlier games this season (all known pregame). null until row.sn (nflverse snap count) and targets are there.
  function targetRate(played) {
    const g = played.filter((x) => x.sn != null && x.sn > 0 && x.tgt != null);
    if (g.length < 5) return null;
    const rec = g.slice(-3), base = g.slice(0, -3);
    const sum = (a, k) => a.reduce((t, x) => t + x[k], 0);
    const rs = sum(rec, "sn"), ro = sum(rec, "tgt"), bs = sum(base, "sn"), bo = sum(base, "tgt");
    if (bs <= 0 || rs / 3 < 15) return null;
    const br = bo / bs, v = br * (1 - br) * rs;
    return v > 0 ? { z: (ro - br * rs) / Math.sqrt(v), rec: ro / rs, base: br, ro, rs, baseRows: base } : null;
  }
  // Average of his saved lines (same market) in the games before his last 3 played (TR-UP3-R); null if none of those games has a line.
  const trBaseLine = (tr, mid) => { const v = tr.baseRows.map((x) => (x.m && x.m[mid] && x.m[mid].lstat === "ok" && x.m[mid].line != null ? x.m[mid].line : null)).filter((y) => y != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  // Catch ↑+: this season's games before this one with an nflverse stat line (row.wopr set). aDOT needs 10+ targets; null under 3 games.
  function seasonRecv(played) {
    const g = played.filter((x) => x.wopr != null);
    if (g.length < 3) return null;
    const tgt = g.reduce((a, x) => a + (x.tgt || 0), 0), ay = g.reduce((a, x) => a + (x.ay || 0), 0);
    return { n: g.length, tgt, adot: tgt >= 10 ? ay / tgt : null, wopr: g.reduce((a, x) => a + x.wopr, 0) / g.length };
  }
  // YAC Spike: season aDOT before this game, and last game's YAC against his earlier average since 2023 (p.yh = 2023-2025 [YAC, games]). null if either test lacks games.
  function yacSpike(p, played) {
    const g = played.filter((x) => (x.tgt || 0) + (x.car || 0) > 0 && x.yac != null);
    if (g.length < 3) return null;
    const tgt = g.reduce((a, x) => a + (x.tgt || 0), 0), h = p.yh || [0, 0], n = h[1] + g.length - 1;
    if (tgt < 10 || n < 4) return null;
    const last = g[g.length - 1], norm = (h[0] + g.slice(0, -1).reduce((a, x) => a + x.yac, 0)) / n;
    const adot = g.reduce((a, x) => a + (x.ay || 0), 0) / tgt;
    return { adot, yac: last.yac, norm, hit: adot <= YACS.adot && last.yac - norm >= YACS.over && last.yac >= YACS.times * norm };
  }
  const lastPlayedLine = (played, mid) => { const g = played.length ? played[played.length - 1] : null, x = g && g.m ? g.m[mid] : null; return x && x.lstat === "ok" && x.line != null ? x.line : null; };
  function ruleHits(r, mid, m, p, past, played, prev) {
    const pm = prev && prev.m ? prev.m[mid] : null;
    const pl = pm && pm.lstat === "ok" && pm.line != null ? pm.line : null;
    const hits = [], line = m.line;
    const cqKey = `${r.wk}|${p.id}`, cqF = D.coach_flags || {};
    if (cqF.cqcrit && cqF.cqcrit[cqKey]) hits.push("cqcrit");
    if (p.pos === "RB" && (mid === "rush_yds" || mid === "rush_att") && cqF.cqrb && cqF.cqrb[cqKey]) hits.push("cqrb");
    if (p.pos === "QB" && mid === "rush_yds") {
      const l3 = played.map((x) => (x.m && x.m[mid] ? x.m[mid].act : null)).filter((v) => v != null).slice(-3);
      if (line >= 25 && l3.length === 3 && l3.reduce((a, b) => a + b, 0) / 3 >= 25) hits.push("qbr1");
      if (pl != null && line - pl >= RL.opt.qbr2) hits.push("qbr2");
      if (line >= RL.opt.qbr4) hits.push("qbr4");
      // QBRu: one of the three rules above, picked by the tile toggle (1 = 25+, 2 = avg 25, 3 = +5)
      const qm = RL.opt.qbru;
      if ((qm === 1 && line >= 25) || (qm === 2 && line >= 25 && l3.length === 3 && l3.reduce((a, b) => a + b, 0) / 3 >= 25) || (qm === 3 && pl != null && line - pl >= 5)) hits.push("qbru");
    }
    const raised = pm && pm.res === "over" && pl != null && line > pl, sh = raised ? sharesOf(prev) : null;
    if (sh && (p.pos === "WR" || p.pos === "TE") && mid === "rec_yds" && sh.trail >= 0.5) hits.push("sc1");
    if (sh && p.pos === "RB" && mid === "rush_yds" && sh.lead >= 0.5) hits.push("sc2");
    // Indicator page rules. Streaks use his last 3 games played; spread rules use his team's spread (negative = underdog).
    const l3 = played.slice(-3);
    if (p.pos === "WR" && l3.length === 3) {
      if (mid === "rec_yds") {
        if (l3.every((x) => x.m && x.m.rec_yds && x.m.rec_yds.lstat === "ok" && x.m.rec_yds.res === "over")) hits.push("l9");
        const a = l3.map((x) => (x.m && x.m.rec_yds ? x.m.rec_yds.act : null));
        if (a.every((v) => v != null) && a[0] < a[1] && a[1] < a[2]) hits.push("s03");
      }
    }
    // TR-UP3 (replaces L10, 2026-11-26): WR/TE/RB receptions or receiving yards Under when his targets per offensive snap over his last 3 games played is
    // z >= 2 above his rate in his earlier games this season (needs 2+ earlier games, 15+ snaps a game over the last 3). Snap counts come from data.json row.sn.
    if (["WR", "TE", "RB"].includes(p.pos) && (mid === "rec" || mid === "rec_yds")) {
      const tr = targetRate(played);
      if (tr && tr.z >= 2) { hits.push("tr3"); const bl = trBaseLine(tr, mid); if (bl != null && bl > 0 && line / bl - 1 >= 0.1) hits.push("tr3r"); } // TR-UP3-R (2026-11-29): same, and the line is 10%+ above his earlier lines
    }
    if (["WR", "TE", "RB"].includes(p.pos) && mid === "rec_yds") { const ys = yacSpike(p, played); if (ys && ys.hit) hits.push("yacs"); }
    // RR (Catches Raised): WR/TE receptions Under when this week's line is higher than his line at his previous game PLAYED.
    const lpl = lastPlayedLine(played, mid);
    if ((p.pos === "WR" || p.pos === "TE") && mid === "rec" && lpl != null && line > lpl) {
      hits.push("rrwt");
      const sr = seasonRecv(played); // Catch ↑+ (2026-12-01): same bet, season metric in his position's top third
      if (sr && sr.adot != null && sr.adot >= CUP_ADOT[p.pos]) hits.push("cuadot");
      if (sr && sr.wopr >= CUP_WOPR[p.pos]) hits.push("cuwopr");
    }
    // RP1: receptions Under when the Under price is -130 to -149 (graded: the saved pre-game Under price; upcoming: the price showing).
    if (["WR", "TE"].includes(p.pos) && mid === "rec" && m.up != null && m.up <= -130 && m.up >= -149) hits.push("rp1");
    const fb = favBy(r);
    if (fb != null) {
      if (fb <= -10 && ["WR", "TE", "RB"].includes(p.pos)) { if (mid === "rec_yds") hits.push("sp1"); if (mid === "rec") hits.push("sp2"); }
      if (p.pos === "QB" && mid === "pass_yds") { if (fb >= 10) hits.push("sp3"); if (fb <= -10) hits.push("sp4"); }
      if (fb <= -3 && fb >= -6.5 && (p.pos === "QB" || p.pos === "RB") && mid === "rush_yds") hits.push("sp5");
      if (fb <= -6.5 && ["WR", "TE", "RB"].includes(p.pos) && mid === "rec_yds") hits.push("sp6"); // SP6: 6.5+ point underdog -> rec yds Under (SP1 is the 10+ subset)
    }
    // GR1: Under on QB/RB rushing yards in a game on natural grass (home team's stadium; neutral-site games never fire).
    if ((p.pos === "QB" || p.pos === "RB") && mid === "rush_yds" && surfaceOf(r.gid) === "grass") hits.push("gr1");
    // GR1-D (frozen 2026-11-27): GR1 with his team an underdog (favBy < 0; a pick'em never fires). Same surface rule and universe as GR1.
    if ((p.pos === "QB" || p.pos === "RB") && mid === "rush_yds" && surfaceOf(r.gid) === "grass" && fb != null && fb < 0) hits.push("gr1d");
    // WX1: Under on QB passing yards, WR/TE/RB receptions and receiving yards in an open-air game with a ~20-minute pre-kickoff wind reading of 15+ mph.
    // Locked = the 20-minute reading (scores). Projected = forecast wind, upcoming games with no reading yet; list only (the graded scan below only reads final rows,
    // which never have a projection because a projection needs a kickoff in the future).
    const wind = obsWind(r.gid), pwind = wind == null && !r.final ? projWind(r.gid, r.ko) : null;
    if (((wind != null && wind >= 15) || (pwind != null && pwind >= 15)) && ((p.pos === "QB" && mid === "pass_yds") || (["WR", "TE", "RB"].includes(p.pos) && (mid === "rec" || mid === "rec_yds")))) hits.push("wx1");
    // WX toggles (2026-11-28): WR/TE receptions and receiving yards Under; wind 18+ mph or rain 0.3+ in (locked = ~20-minute reading, Projected = forecast, list only).
    if (["WR", "TE"].includes(p.pos) && (mid === "rec" || mid === "rec_yds")) for (const id of ["wx18", "wxr3"]) { const x = wxVal(id, r); if (x && x.v >= WX_BAR[id][1]) hits.push(id); }
    // Late-yardage indicators: receiving yards Under for WR/TE/RB after an Over of 40+ yards with a higher line this week.
    // Needs his previous game's play-by-play detail (prev.rd, from data/rec_detail.json); no detail yet = no signal, never a guess.
    if (mid === "rec_yds" && ["WR", "TE", "RB"].includes(p.pos) && pm && pm.res === "over" && pl != null && line > pl && prev.rd && prev.rd.tot >= 40) {
      const d = prev.rd, up = line / pl - 1, needLong = d.tot - d.lc < pl;
      const ypc = d.hc >= 20 ? d.hy / d.hc : null, short = ypc != null && ypc < 10.6;
      if (short && up >= 0.25) hits.push("sy25");
      if (short && !needLong) hits.push("synl");
      if (d.hc >= 40 && d.hy / d.hc < 10.6) hits.push("syc40");
      if (short && line >= 45) hits.push("syl45");
      if (short && d.rc > 0 && d.tot / d.rc >= 1.5 * ypc) hits.push("syypc");
      if (d.h1 > pl && up >= 0.30) hits.push("fhr30");
      if (d.h1 > pl && !needLong) hits.push("fhnl");
      if (pm.act != null && pm.act / pl - 1 >= 2) hits.push("bl200");
      if (d.lc < 20) hits.push("nlu20");
    }
    return { hits, pm, pl, lpl, f: null };
  }
  // CM1 (correlated line movement): per team-game, the QB's passing-yards line change vs the previous week (his previous
  // game, which must be the week before) against the receiving-yards line changes of his WR/TE/RB teammates (matched = a line both weeks).
  // gap = sum of the receivers' line changes minus the QB's change; the rule needs >= 3 matched receivers, a QB drop of at least
  // the rule's minimum and gap >= CM_GAP (receivers' lines fell 10+ yards less than the QB's).
  // Lines are the app's pre-game line per player (DraftKings, FanDuel fallback); the audit matched the same book one calendar week
  // earlier from raw captures, so results here can differ slightly. This week's line is the latest one showing until it is captured.
  const CM_GAP = 10, CM_RECS = 3;
  function cmGamesRaw(final) {
    const now = Date.now(), by = new Map();
    for (const p of D.players) {
      const rows = (D.rows[p.id] || []).slice().sort((a, b) => a.wk - b.wk);
      for (const r of rows) {
        if (final ? !r.final : !gameScope(r.final, r.ko, now)) continue;
        const mid = p.pos === "QB" ? "pass_yds" : (p.pos === "WR" || p.pos === "TE" || p.pos === "RB") ? "rec_yds" : null;
        const m = mid && r.m && r.m[mid]; if (!m) continue;
        const prev = rows.filter((x) => x.wk < r.wk && x.final).pop();
        if (!prev || prev.wk !== r.wk - 1) continue;
        const pm = prev.m && prev.m[mid], pl = pm && pm.lstat === "ok" && pm.line != null ? pm.line : null;
        const cur = final ? (m.lstat === "ok" && m.line != null ? { line: m.line, label: "pre-game", cap: m.cap } : null) : curLine(m);
        if (pl == null || !cur) continue;
        const k = r.gid + "|" + r.team; if (!by.has(k)) by.set(k, { gid: r.gid, team: r.team, qb: null, recs: [] });
        const e = { p, r, mid, m, cur, pl, pm, chg: cur.line - pl };
        if (mid === "pass_yds") { if (!by.get(k).qb) by.get(k).qb = e; } else by.get(k).recs.push(e);
      }
    }
    const out = [];
    for (const g of by.values()) {
      if (!g.qb || g.recs.length < CM_RECS) continue;
      const sum = g.recs.reduce((a, x) => a + x.chg, 0);
      out.push({ ...g, qbChg: g.qb.chg, sum, gap: sum - g.qb.chg });
    }
    return out;
  }
  // QB prop = his passing-yards line change vs last week; Receivers (n) = the SUM of the line changes of his n WR/TE/RB teammates (not each); net = receivers' sum minus the QB change.
  // Non-breaking spaces inside each part so a narrow screen only wraps between the parts.
  const cmNote = (g) => [`QB ${signed(g.qbChg, 0)}yds`, `${g.recs.length} receivers ${signed(g.sum, 0)}yds`, `net ${signed(g.gap, 0)}`].map((x) => x.replace(/ /g, "\u00a0")).join(" · ");
  function cmBets(t, final) {
    const out = [];
    for (const g of cmGames(final)) {
      if (!(g.qbChg <= -t.minDrop && g.gap >= CM_GAP)) continue;
      for (const e of g.recs) if (!t.only || e.p.pos === t.only) out.push({ g, e });
    }
    return out;
  }
  function computeCM(t) {
    return cmBets(t, false).filter(({ e }) => (!RL.gid || e.r.gid === RL.gid) && (!RL.mk || e.mid === RL.mk)).map(({ g, e }) => ({
      c: { p: e.p, r: e.r, mid: e.mid, cur: e.cur }, gap: g.gap, note: cmNote(g), rank: g.gap,
      cells: [`${num(e.pl)} → <b>${num(e.cur.line)}</b>`, cmNote(g)] }));
  }
  function analyzeCM(t, wk) {
    const out = [];
    for (const { g, e } of cmBets(t, true)) {
      const { p, r, mid, m } = e;
      if (r.wk !== wk || m.op == null || m.up == null || !["over", "under", "push"].includes(recRes(m))) continue;
      const o = recRes(m) === "push" ? "push" : recRes(m) === "under" ? "hit" : "miss";
      out.push({ p, r, mid, m, rule: t, side: "under", out: o, u: o === "hit" ? payout(m.up) : o === "miss" ? -1 : 0, odds: m.up, pl: e.pl, pm: e.pm, f: null, gap: g.gap, note: cmNote(g) });
    }
    return out;
  }
  // QBCH (starting QB changed): bet WR/TE receiving yards Under for a team whose QB this game is not the QB of its previous game.
  // Rule changed 2026-11-20 (Michael; same signal, same freeze date, record not restarted): "last game's QB" = the QB with the most
  // 1st-quarter plays in that game (nflverse play-by-play, g.hq1 / g.aq1; the old rule used the game file's starter, which was wrong
  // for some games, e.g. BAL wk 10). If the play-by-play doesn't have that game yet: the game file's starter (g.hq / g.aq), then the
  // QB with the most snaps. "This game's QB" = the QB the book posted a passing-yards line for (QB1 slot first, else the biggest
  // line): the captured pre-game line for past games, the current line for this week's games (a flag can change until the line is
  // captured). No passing-yards line, no flag. "Previous game" = the team's most recent earlier final game.
  function qbchTeams(final) {
    const now = Date.now(), starters = new Map(), snapQB = new Map(); // team -> [{wk, gid, id, name}]
    const teamList = (t) => { if (!starters.has(t)) starters.set(t, []); return starters.get(t); };
    for (const p of D.players) if (p.pos === "QB") for (const r of D.rows[p.id] || []) {
      if (!r.final || r.played !== true) continue;
      const k = r.gid + "|" + r.team, cur = snapQB.get(k);
      if (!cur || (r.snap ?? 0) > (cur.snap ?? 0)) snapQB.set(k, { id: p.id, name: p.name, snap: r.snap, wk: r.wk, gid: r.gid, team: r.team });
    }
    const startOf = (gid, team) => {
      const g = D.games[gid], side = g && (g.home === team ? "h" : g.away === team ? "a" : null);
      if (!side) return null;
      const q = g[side + "q1"]; if (q && q.id) return { id: q.id, name: q.n };
      const f = g[side + "q"]; return f && f.id ? { id: f.id, name: f.n } : (snapQB.get(gid + "|" + team) || null);
    };
    for (const [gid, g] of Object.entries(D.games)) {
      if (!g.final) continue;
      for (const team of [g.home, g.away]) { const s = startOf(gid, team); if (s) teamList(team).push({ wk: g.wk, gid, id: s.id, name: s.name }); }
    }
    const prevOf = (team, wk) => (starters.get(team) || []).filter((x) => x.wk < wk).sort((a, b) => a.wk - b.wk).pop();
    const lineOf = (m) => (final ? (m && m.lstat === "ok" && m.line != null ? m.line : null) : (curLine(m) || {}).line ?? null);
    const out = [];
    for (const [gid, g] of Object.entries(D.games)) {
      if (final ? !g.final : !gameScope(g.final, g.ko, now)) continue;
      for (const team of [g.home, g.away]) {
        const lined = D.players.filter((p) => p.pos === "QB").map((p) => ({ p, r: (D.rows[p.id] || []).find((x) => x.gid === gid && x.team === team) }))
          .map((x) => ({ ...x, l: x.r ? lineOf(x.r.m && x.r.m.pass_yds) : null })).filter((x) => x.l != null);
        const pick = lined.find((x) => x.r.slot === "QB1") || lined.sort((a, b) => b.l - a.l)[0];
        if (!pick) continue;
        const starter = { id: pick.p.id, name: pick.p.name }, prev = prevOf(team, g.wk);
        if (!prev || prev.id === starter.id) continue;
        out.push({ gid, team, wk: g.wk, starter, prev });
      }
    }
    return out;
  }
  function qbchBets(final) {
    const out = [];
    for (const g of qbchTeams(final)) {
      const note = `${g.starter.name} (last game: ${g.prev.name})`;
      for (const p of D.players) {
        if (p.pos !== "WR" && p.pos !== "TE") continue;
        const r = (D.rows[p.id] || []).find((x) => x.gid === g.gid && x.team === g.team), m = r && r.m && r.m.rec_yds; if (!m) continue;
        const cur = final ? (m.lstat === "ok" && m.line != null ? { line: m.line, label: "pre-game", cap: m.cap } : null) : curLine(m);
        if (cur) out.push({ g, p, r, m, cur, note });
      }
    }
    return out;
  }
  function computeQBCH() {
    return qbchBets(false).filter((e) => (!RL.gid || e.r.gid === RL.gid) && (!RL.mk || RL.mk === "rec_yds")).map((e) => ({
      c: { p: e.p, r: e.r, mid: "rec_yds", cur: e.cur }, note: e.note, rank: -koMs({ r: e.r }), cells: [`<b>${num(e.cur.line)}</b>`, e.note] }));
  }
  function analyzeQBCH(t, wk) {
    const out = [];
    for (const e of qbchBets(true)) {
      const { p, r, m } = e;
      if (r.wk !== wk || m.op == null || m.up == null || !["over", "under", "push"].includes(recRes(m))) continue;
      const o = recRes(m) === "push" ? "push" : recRes(m) === "under" ? "hit" : "miss";
      out.push({ p, r, mid: "rec_yds", m, rule: t, side: "under", out: o, u: o === "hit" ? payout(m.up) : o === "miss" ? -1 : 0, odds: m.up, pl: null, pm: null, f: null, note: e.note });
    }
    return out;
  }
  // NQB (2026-11-28, Michael): WR/TE receiving yards Under and receptions Under when this game's QB has few starts. QBCH (above) is a separate, unchanged thesis.
  // "This game's QB" = the QB the book posted a passing-yards line for (QB1 slot first, else the biggest line), as in QBCH. His starts this season before this game =
  // finished games where he was his team's starter (1st-quarter QB from play-by-play, else the game file's starter, else the QB with the most snaps; any team).
  // His starts last season = the player's st_prev (nflverse game file, added by the pipeline); a QB without st_prev is skipped rather than guessed.
  // The tab sets the limits: starts this season before this game < nqbCur and starts last season < nqbPrev.
  function nqbTeams(final, cMax, pMax) {
    const now = Date.now(), qbs = D.players.filter((p) => p.pos === "QB"), snapQB = new Map(), byId = new Map(); // QB id -> weeks he started
    for (const p of qbs) for (const r of D.rows[p.id] || []) {
      if (!r.final || r.played !== true) continue;
      const k = r.gid + "|" + r.team, cur = snapQB.get(k);
      if (!cur || (r.snap ?? 0) > (cur.snap ?? 0)) snapQB.set(k, { id: p.id, snap: r.snap });
    }
    const startOf = (gid, team) => {
      const g = D.games[gid], side = g && (g.home === team ? "h" : g.away === team ? "a" : null);
      if (!side) return null;
      const q = g[side + "q1"]; if (q && q.id) return q.id;
      const f = g[side + "q"]; return f && f.id ? f.id : (snapQB.get(gid + "|" + team) || {}).id || null;
    };
    for (const [gid, g] of Object.entries(D.games)) {
      if (!g.final) continue;
      for (const team of [g.home, g.away]) { const id = startOf(gid, team); if (id) { if (!byId.has(id)) byId.set(id, []); byId.get(id).push(g.wk); } }
    }
    const lineOf = (m) => (final ? (m && m.lstat === "ok" && m.line != null ? m.line : null) : (curLine(m) || {}).line ?? null);
    const out = [];
    for (const [gid, g] of Object.entries(D.games)) {
      if (final ? !g.final : !gameScope(g.final, g.ko, now)) continue;
      for (const team of [g.home, g.away]) {
        const lined = qbs.map((p) => ({ p, r: (D.rows[p.id] || []).find((x) => x.gid === gid && x.team === team) }))
          .map((x) => ({ ...x, l: x.r ? lineOf(x.r.m && x.r.m.pass_yds) : null })).filter((x) => x.l != null);
        const pick = lined.find((x) => x.r.slot === "QB1") || lined.sort((a, b) => b.l - a.l)[0];
        if (!pick || pick.p.st_prev == null) continue;
        const nCur = (byId.get(pick.p.id) || []).filter((w) => w < g.wk).length;
        if (nCur >= cMax || pick.p.st_prev >= pMax) continue;
        out.push({ gid, team, wk: g.wk, starter: { id: pick.p.id, name: pick.p.name }, nCur, nPrev: pick.p.st_prev });
      }
    }
    return out;
  }
  function nqbBets(final, t) {
    const out = [];
    for (const g of nqbTeams(final, t.nqbCur, t.nqbPrev)) {
      const note = `${g.starter.name} (start ${g.nCur + 1} this season · ${g.nPrev} last season)`;
      for (const p of D.players) {
        if (p.pos !== "WR" && p.pos !== "TE") continue;
        const r = (D.rows[p.id] || []).find((x) => x.gid === g.gid && x.team === g.team); if (!r || !r.m) continue;
        for (const mid of ["rec_yds", "rec"]) {
          const m = r.m[mid]; if (!m) continue;
          const cur = final ? (m.lstat === "ok" && m.line != null ? { line: m.line, label: "pre-game", cap: m.cap } : null) : curLine(m);
          if (cur) out.push({ g, p, r, mid, m, cur, note });
        }
      }
    }
    return out;
  }
  function computeNQB(t) {
    return nqbBets(false, t).filter((e) => (!RL.gid || e.r.gid === RL.gid) && (!RL.mk || RL.mk === e.mid)).map((e) => ({
      c: { p: e.p, r: e.r, mid: e.mid, cur: e.cur }, note: e.note, rank: -koMs({ r: e.r }), cells: [`<b>${num(e.cur.line)}</b>`, e.note] }));
  }
  function analyzeNQB(t, wk) {
    const out = [];
    for (const e of nqbBets(true, t)) {
      const { p, r, mid, m } = e;
      if (r.wk !== wk || m.op == null || m.up == null || !["over", "under", "push"].includes(recRes(m))) continue;
      const o = recRes(m) === "push" ? "push" : recRes(m) === "under" ? "hit" : "miss";
      out.push({ p, r, mid, m, rule: t, side: "under", out: o, u: o === "hit" ? payout(m.up) : o === "miss" ? -1 : 0, odds: m.up, pl: null, pm: null, f: null, note: e.note });
    }
    return out;
  }
  // Every graded bet one rule made in one week: [{p, r, mid, m, side, out: "hit"|"miss"|"push", u, pm, pl, f}]
  function analyze(tab, wk) {
    tab = MEM(tab);
    const t = TABS.find((x) => x.id === tab), out = [];
    if (t && t.cm) return analyzeCM(t, wk);
    if (t && t.qbch) return analyzeQBCH(t, wk);
    if (t && t.nqb) return analyzeNQB(t, wk);
    if (t?.frozen) {
      for (const x of frozenEntries(tab)) {
        const { v, decision, p, r, mid } = x;
        const act = r.m?.[mid]?.act;
        if (!x.locked || r.wk !== wk || !r.final || r.played !== true || act == null) continue;
        const side = decision.side, odds = v.quote[side === "over" ? "op" : "up"];
        const result = act === v.quote.line ? "push" : act > v.quote.line ? "over" : "under";
        const o = result === "push" ? "push" : result === side ? "hit" : "miss";
        out.push({ p, r, mid, m: { ...v.quote, act }, rule: t, side, out: o,
          u: o === "hit" ? payout(odds) : o === "miss" ? -1 : 0, odds });
      }
      return out;
    }
    for (const p of D.players) {
      if (p.extra && t?.page !== "ind" && !t?.cq) continue;
      const rows = (D.rows[p.id] || []).slice().sort((a, b) => a.wk - b.wk);
      for (const r of rows) {
        if (r.wk !== wk || !r.final) continue;
        const past = rows.filter((x) => x.wk < r.wk && x.final), played = past.filter((x) => x.played === true), prev = past[past.length - 1] || null;
        for (const [mid, m] of Object.entries(r.m || {})) {
          if (m.lstat !== "ok" || m.op == null || m.up == null || !["over", "under", "push"].includes(recRes(m))) continue;
          const x = ruleHits(r, mid, m, p, past, played, prev);
          if (!x.hits.includes(tab)) continue;
          const odds = t.side === "under" ? m.up : m.op;
          const o = recRes(m) === "push" ? "push" : recRes(m) === t.side ? "hit" : "miss";
          out.push({ p, r, mid, m, rule: t, side: t.side, out: o, u: o === "hit" ? payout(odds) : o === "miss" ? -1 : 0, odds, ...x });
        }
      }
    }
    return out;
  }
  // Weeks with at least one final game (newest first), and the week's games.
  function laWeeks() { return [...new Set(Object.values(D.games).filter((g) => g.final).map((g) => g.wk))].sort((a, b) => b - a); }
  function laGames(wk) { return Object.entries(D.games).filter(([, g]) => g.wk === wk).sort((a, b) => (a[1].ko || "").localeCompare(b[1].ko || "") || a[0].localeCompare(b[0])); }
  const unitsTxt = (u) => `${u >= 0 ? "+" : "−"}${Math.abs(u).toFixed(2)} u`;
  function tally(list) {
    const W = list.filter((x) => x.out === "hit").length, L = list.filter((x) => x.out === "miss").length, P = list.filter((x) => x.out === "push").length;
    const U = list.reduce((a, x) => a + x.u, 0), n = W + L;
    return { W, L, P, U, n, hit: n ? (100 * W) / n : null, roi: n ? (100 * U) / n : null };
  }
  const recTxt = (s) => `${s.W}–${s.L}${s.P ? `–${s.P}` : ""}`;
  function why(x) {
    const line = num(x.m.line);
    switch (x.rule.id) {
      case "cqcrit": case "cqrb": { const q = ((D.coach_flags || {})[x.rule.id] || {})[`${x.r.wk}|${x.p.id}`]; return q ? `${esc(q.coach)}: “${esc(q.quote.length > 90 ? q.quote.slice(0, 90) + "…" : q.quote)}”` : ""; }
      case "qbru": return RL.opt.qbru === 3 ? `Line ${num(x.pl)} → ${line}` : "";
      case "rrwt": return `Line ${num(x.lpl)} → ${line}`;
      case "qbr2": case "sc1": case "sc2": case "sy25": case "synl": case "syc40": case "syl45": case "syypc": case "fhr30": case "fhnl": case "bl200": case "nlu20": return `Line ${num(x.pl)} → ${line}`;
      case "wx1": { const wd = obsWind(x.r.gid); if (wd != null) return `Wind ${num(wd, 0)} mph`; const pw = projWind(x.r.gid, x.r.ko); return pw == null ? "" : `Projected wind ${num(pw, 0)} mph`; }
      case "wx18": case "wxr3": { const w = wxVal(x.rule.id, x.r); return !w ? "" : `${w.proj ? "Projected " : ""}${x.rule.id === "wx18" ? "wind" : "rain"} ${wxTxt(x.rule.id, w.v)}`; }
      case "qbch": case "nqb1": case "nqb2": return esc(x.note);
      case "yacs": return esc(x.note || "");
      case "gr1d": { const st = D.games[x.r.gid] && D.games[x.r.gid].stadium, fb = favBy(x.r); return `Grass${st ? " · " + esc(st) : ""}${fb != null ? " · team " + spreadTxt(fb) : ""}`; }
      case "gr1": { const st = D.games[x.r.gid] && D.games[x.r.gid].stadium; return st ? `Grass · ${esc(st)}` : "Grass"; }
      case "sp1": case "sp2": case "sp3": case "sp4": case "sp5": case "sp6": { const fb = favBy(x.r); return fb == null ? "" : `Team ${spreadTxt(fb)}`; }
      case "cm1te": case "cm120": return `Line ${num(x.pl)} → ${line} · ${esc(x.note)}`;
      default: return "";
    }
  }
  function laRow(x) {
    const { p, r, mid, m } = x;
    const cls = x.out === "hit" ? "la-hit" : x.out === "miss" ? "la-miss" : "la-push";
    const w = why(x);
    return `<div class="rlrow ${cls}"><div class="rlhead"><span class="la-mark" aria-hidden="true">${x.out === "hit" ? "✓" : x.out === "miss" ? "✗" : "–"}</span>${LA.tab === "all" ? `<span class="rl-n" title="${esc(x.rule.title)}">${x.rule.n}</span>` : ""}<a class="pname" href="#/player/${p.id}" data-rpid="${esc(p.id)}" data-rmid="${esc(mid)}">${esc(p.name)}</a>
        <span class="rlstat">${esc(mkt[mid].label)}</span><span class="rlsize">${x.out === "push" ? "push" : unitsTxt(x.u)}</span></div>
      <div class="muted small">${esc(p.pos)} · ${esc(r.slot || "")} · ${esc(r.team)} · ${esc(rowGame(r))}</div>
      <div class="rlcells"><span><span class="muted small">${x.side === "over" ? "Over" : "Under"}</span> <b>${num(m.line)}</b> <span class="muted small">${odds(x.odds)}</span></span><span><span class="muted small">Actual</span> <b>${num(m.act)}</b></span>${w ? `<span class="muted small">${w}</span>` : ""}</div></div>`;
  }
  function analysisBody() {
    // "All leads" (Michael 2026-10-30): every visible rule together; each rule's bet counts on its own, so a player-stat
    // that fits two rules counts twice (as the rules' separate records add up).
    const isAll = LA.tab === "all", rules = isAll ? visibleTabs() : [TABS.find((x) => x.id === LA.tab)];
    const t = rules[0];
    const allWk = LA.wk === "all", wkList = allWk ? laWeeks().slice().reverse() : [LA.wk];
    const all = rules.flatMap((r) => wkList.flatMap((w) => analyze(r.id, w)));
    const games = allWk ? [] : laGames(LA.wk), nFinal = games.filter(([, g]) => g.final).length;
    const list = LA.gid ? all.filter((x) => x.r.gid === LA.gid) : all;
    const s = tally(list);
    const scope = allWk ? `All weeks (${wkList[0]}–${wkList[wkList.length - 1]})` : LA.gid ? esc(gameLabel(LA.gid)) : `Week ${LA.wk}${nFinal < games.length ? ` (${nFinal} of ${games.length} games final)` : ""}`;
    let h = `<p class="callout small">${isAll ? `<b>All ${rules.length} leads together.</b> Each signal's bet counts separately, so a player-stat that fits two signals counts twice.` : `<b>${t.n}. ${esc(t.title)}.</b> ${sideChip(t)}`}<br><span class="muted">${t.frozen && !isAll ? recLine(t) : (allWk ? `Weeks 1–7 are discovery data for original leads 1–8 (in-sample); week 8 onward is out-of-sample. Leads 9–12: only decisions recorded after the Oct 30 freeze.` : LA.wk <= 7 ? `Weeks 1–7 are discovery data for original leads 1–8.` : "Original leads 1–8: week 8 onward. Leads 9–12: only decisions after the Oct 30 freeze. Lead 13: only decisions after challenger activation; historical fits are excluded.")}</span></p>`;
    if (!isAll && t.spread && !Object.values(D.games).some((g) => (allWk || g.wk === LA.wk) && g.spread != null)) return h + `<p class="muted">No point spreads in the app's data for ${allWk ? "any week" : `week ${LA.wk}`}, so this signal can't be scored.</p>`;
    h += `<div class="la-sum"><div><span class="muted small">${scope}</span><b>${recTxt(s)}</b></div><div><span class="muted small">Hit rate</span><b>${s.hit == null ? "—" : s.hit.toFixed(1) + "%"}</b></div><div><span class="muted small">Units</span><b class="${s.U > 0 ? "la-pos" : s.U < 0 ? "la-neg" : ""}">${s.n ? unitsTxt(s.U) : "—"}</b></div><div><span class="muted small">ROI</span><b>${s.roi == null ? "—" : (s.roi > 0 ? "+" : s.roi < 0 ? "−" : "") + Math.abs(s.roi).toFixed(1) + "%"}</b></div></div>`;
    if (isAll && list.length) {
      // per-rule breakdown; tap a rule to see only it
      h += `<div class="panel la-games">${rules.map((r) => { const g = list.filter((x) => x.rule === r); if (!g.length) return ""; const st = tally(g); return `<button type="button" class="la-game" data-larule="${r.id}"><span><span class="rl-n">${r.n}</span> ${esc(r.label)}</span><span class="muted small">${recTxt(st)} · ${st.n ? unitsTxt(st.U) : "push"}</span><span class="muted">›</span></button>`; }).join("")}</div>`;
    }
    if (!allWk && !LA.gid && all.length) {
      // per-game breakdown; tap a game to see only it
      const by = new Map();
      for (const x of all) { if (!by.has(x.r.gid)) by.set(x.r.gid, []); by.get(x.r.gid).push(x); }
      h += `<div class="panel la-games">${games.filter(([g]) => by.has(g)).map(([g]) => { const st = tally(by.get(g)); return `<button type="button" class="la-game" data-lagid="${esc(g)}"><span>${esc(gameLabel(g))}</span><span class="muted small">${recTxt(st)} · ${st.n ? unitsTxt(st.U) : "push"}</span><span class="muted">›</span></button>`; }).join("")}</div>`;
    }
    if (!list.length) return h + `<p class="muted">${LA.gid && !(D.games[LA.gid] || {}).final ? "This game isn't final yet." : `No graded bets for ${isAll ? "any lead" : `signal ${t.n}`} ${LA.gid ? "in this game" : allWk ? "in any week" : `in week ${LA.wk}`}.`}</p>`;
    const sortK = (a, b) => (a.r.ko || "").localeCompare(b.r.ko || "") || a.r.gid.localeCompare(b.r.gid) || a.p.name.localeCompare(b.p.name) || a.mid.localeCompare(b.mid) || a.rule.n - b.rule.n;
    const grp = (k, title) => { const g = list.filter((x) => x.out === k).sort(sortK); return g.length ? `<h3 class="la-h ${k}">${title} (${g.length})</h3><div class="panel rlist">${g.map(laRow).join("")}</div>` : ""; };
    const foot = `<p class="muted small">Graded on the last line before kickoff (Weeks 1–15: ~3 h before) at its saved odds, 1 unit per bet; voids and lines without both saved odds are left out. Same scoring as the signal's frozen record.</p>`;
    if (!allWk) return h + grp("hit", "Hits") + grp("miss", "Misses") + grp("push", "Pushes") + foot;
    // All weeks: one expandable section per week (newest first); open one to see that week's actual players
    const sec = (k, title, g) => g.length ? `<h3 class="la-h ${k}">${title} (${g.length})</h3><div class="panel rlist">${g.map(laRow).join("")}</div>` : "";
    h += wkList.slice().reverse().map((w) => {
      const g = list.filter((x) => x.r.wk === w); if (!g.length) return "";
      const st = tally(g), sorted = g.slice().sort(sortK), key = String(w);
      return `<details class="la-wk" data-lawk="${key}" ${LA.open.has(key) ? "open" : ""}><summary><span class="la-wk-t">Week ${w}${w <= 7 ? ` <span class="muted small">in-sample</span>` : ""}</span><span class="muted small">${recTxt(st)}${st.hit == null ? "" : ` · ${st.hit.toFixed(1)}%`} · ${st.n ? unitsTxt(st.U) : "push"}</span></summary>
        ${sec("hit", "Hits", sorted.filter((x) => x.out === "hit"))}${sec("miss", "Misses", sorted.filter((x) => x.out === "miss"))}${sec("push", "Pushes", sorted.filter((x) => x.out === "push"))}</details>`;
    }).join("");
    return h + foot;
  }
  // Observational diagnostic scorecards produced by the immutable-ledger backend.
  // Keep these distinct from the bet-selection model and its forward record.
  function challengerDiagnosticsHtml() {
    if (!signedIn() || !["t12", "t13", "all"].includes(LA.tab)) return "";
    const root = D.challenger_diagnostics;
    if (!root || !root.leads) return "<p class=\"muted small\">Challenger diagnostics will appear after the next data build.</p>";
    const ids = LA.tab === "all" ? ["t12", "t13"] : [LA.tab];
    const titles = { t12: "Frozen interaction", t13: "Weekly challenger" };
    const names = {
      usage_jump: "Pregame usage increase >10",
      surprise_jump: "Previous performance surprise >50%",
      combined_jump: "Both signals",
      low_participation: "Low participation (cause unverified)",
      tiny_qb_rush: "QB rushing line at or below 1.5",
      over: "Over selections",
      receiving_yards: "Receiving-yard selections"
    };
    const stat = (b) => b ? `${b.wins}–${b.losses} · ${signed(b.units, 2)}u` : "No graded bets";
    const sections = ids.map((id) => {
      const lead = root.leads[id];
      if (!lead) return "";
      const wk = LA.wk === "all"
        ? Math.max(0, ...Object.keys(lead.weeks || {}).map(Number))
        : LA.wk;
      const w = (lead.weeks || {})[String(wk)];
      if (!w) return `<p class="muted small">${titles[id]}: no graded bets for week ${wk}.</p>`;
      const games = (w.games || []).filter((g) => !LA.gid || g.gid === LA.gid);
      const table = `<table class="la-table"><thead><tr><th>Game</th><th>W–L</th><th>Units</th></tr></thead><tbody>${games.map((g) =>
        `<tr><td>${esc(g.matchup)}</td><td>${g.record.wins}–${g.record.losses}</td><td>${signed(g.record.units, 2)}u</td></tr>`).join("")}</tbody></table>`;
      const slices = Object.entries(names).map(([key, label]) => {
        const seg = w.segments[key];
        return `<tr><td>${label}</td><td>${stat(seg?.flagged)}</td><td>${stat(seg?.other)}</td></tr>`;
      }).join("");
      const flags = (w.disruptions || []).filter((v) => !LA.gid || v.gid === LA.gid);
      return `<details class="la-wk" ${id === "t12" ? "open" : ""}>
        <summary><b>${titles[id]} — Week ${wk}</b> · ${stat(w.overall)}</summary>
        <div class="muted small">Saved prices, one unit risked. ${lead.pending} pending and ${lead.voids} void overall.</div>
        ${table}
        <h4>Exploratory conditions</h4>
        <table class="la-table"><thead><tr><th>Condition</th><th>Flagged</th><th>Other</th></tr></thead><tbody>${slices}</tbody></table>
        <p class="muted small">Conditions can overlap, and bets on one player are correlated. Postgame grouping is not proof of an edge.</p>
        ${flags.length ? `<p class="muted small">Low-participation flags: ${flags.map((v) => `${esc(v.player)} (${num(v.actual_snap_pct)}% snaps vs ${num(v.prior_snap_pct)}% prior)`).join("; ")}. Cause not verified.</p>` : ""}
      </details>`;
    }).join("");
    return `<section class="la-diagnostics"><h3>Challenger learning diagnostics</h3>
      <p class="muted small">Exploratory prospective monitoring; no adjustment to model training, thresholds, or locked bets.</p>
      ${sections}</section>`;
  }

  function thesisRegistryHtml() {
    // Display only after a successful server-side admin RPC; ordinary signed-in accounts cannot see this panel.
    if (!window.STIX_ADMIN?.isResearchAdmin?.()) return "";
    const source = D.research_theses;
    if (!source?.tracked) return '<p class="muted small">Research registry appears after the next successful data refresh.</p>';
    const stats = (v) => v ? `${v.wins}–${v.losses} · ${signed(v.units || 0, 2)}u` : "No observations";
    const items = source.tracked.map((t) => {
      const prior = (t.evidence || []).filter((x) => x.phase === "discovery");
      const future = (t.evidence || []).filter((x) => x.phase === "forward_monitoring");
      const latest = future.length ? future[future.length - 1] : prior.length ? prior[prior.length - 1] : null;
      const status = t.status === "needs_data" ? "Test not implemented"
        : t.status === "existing_frozen_lead" ? "Existing locked strategy"
        : future.length ? "Forward monitoring (descriptive)" : "Awaiting prospective evidence";
      const detail = latest ? `${latest.model.toUpperCase()} · Week ${latest.week} · Flagged: ${stats(latest.flagged)} · Others: ${stats(latest.comparison)}`
        : t.status === "existing_frozen_lead" ? "Tracked separately in existing forward lead results"
        : "No independent performance results established";
      return `<details><summary><b>${esc(t.id)} · ${esc(t.title)}</b> <span class="muted small">— ${esc(status)}</span></summary>
        <p>${esc(t.question)}</p>
        <p class="muted small">${esc(detail)}</p>
        <p class="muted small">${esc(t.notes || "")}</p></details>`;
    }).join("");
    return `<section class="la-diagnostics"><details><summary><b>Hypothesis Registry (${source.registry_count})</b> <span class="muted small">· Independent weekly tracking</span></summary>
      <p class="muted small">Each hypothesis retains a stable identifier. Week 8 discovery does not count as forward confirmation. Not-yet-implemented ideas do not have win rates or ROI. No automatic changes to T12/T13.</p>
      ${items}</details></section>`;
  }

  function analysisHtml() {
    const weeks = laWeeks();
    if (!weeks.length) return `<section id="la"></section>`;
    const tabs = visibleTabs();
    if (LA.tab !== "all" && !tabs.some((t) => t.id === LA.tab)) LA.tab = tabs[0].id;
    if (LA.wk == null || (LA.wk !== "all" && !weeks.includes(LA.wk))) LA.wk = weeks[0];
    const games = LA.wk === "all" ? [] : laGames(LA.wk);
    if (LA.gid && !games.some(([g]) => g === LA.gid)) LA.gid = "";
    let body;
    try { body = analysisBody(); } catch (e) { console.error("leads analysis failed", e); body = `<p class="muted">Leads Analysis hit an error. Try refreshing.</p>`; }
    return `<section id="la"><h2 class="gsec">Leads Analysis</h2>
      <div class="filters"><label>Lead <select id="la-tab"><option value="all" ${LA.tab === "all" ? "selected" : ""}>All leads</option>${tabs.map((t) => `<option value="${t.id}" ${t.id === LA.tab ? "selected" : ""}>${t.n}. ${esc(t.label)}</option>`).join("")}</select></label>
        <label>Week <select id="la-wk"><option value="all" ${LA.wk === "all" ? "selected" : ""}>All weeks</option>${weeks.map((w) => `<option value="${w}" ${w === LA.wk ? "selected" : ""}>Week ${w}</option>`).join("")}</select></label>
        <label>Game <select id="la-gid" ${LA.wk === "all" ? "disabled" : ""}><option value="">All games</option>${games.map(([g, x]) => `<option value="${esc(g)}" ${g === LA.gid ? "selected" : ""}>${esc(gameLabel(g))}${x.final ? "" : " (not final)"}</option>`).join("")}</select></label></div>
      ${signedIn() ? "" : `<p class="muted small">Signals 4–8 appear here after you sign in, same as the Leads above.</p>`}
      <div id="la-body">${body}</div>${challengerDiagnosticsHtml()}${thesisRegistryHtml()}</section>`;
  }
  function laRedraw() { const el = document.getElementById("la"); if (el) el.outerHTML = analysisHtml(); }
  document.addEventListener("change", (e) => {
    const id = e.target && e.target.id;
    if (id === "la-tab") { LA.tab = e.target.value; laRedraw(); }
    if (id === "la-wk") { LA.wk = e.target.value === "all" ? "all" : +e.target.value; LA.gid = ""; laRedraw(); }
    if (id === "la-gid") { LA.gid = e.target.value; laRedraw(); }
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-larule]"); if (!b) return;
    LA.tab = b.dataset.larule; laRedraw();
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-lagid]"); if (!b) return;
    LA.gid = b.dataset.lagid; laRedraw();
    const el = document.getElementById("la"); if (el) el.scrollIntoView({ block: "start" });
  });
  // remember which week sections are open across redraws (toggle doesn't bubble, so listen in the capture phase)
  document.addEventListener("toggle", (e) => { const d = e.target; if (d && d.classList && d.classList.contains("la-wk")) { d.open ? LA.open.add(d.dataset.lawk) : LA.open.delete(d.dataset.lawk); } }, true);
  function safeAnalysis() { return ""; } // folded into Signals (html) 2026-11-10
  // ---------- Guide tab setting ----------
  function settingsHtml() {
    const ms = scriptMargins();
    if (!ms.length) return "";
    const sel = (id, val, opts, suffix) => `<select id="${id}">${opts.map((v) => `<option value="${v}" ${v === val ? "selected" : ""}>${v}${suffix}</option>`).join("")}</select>`;
    const isDef = SCRIPT.margin === SCRIPT_DEFAULT.margin && SCRIPT.minutes === SCRIPT_DEFAULT.minutes;
    return `<div class="panel" id="g-script"><h3>Game script setting</h3><div class="body">
      <p class="callout">A team <b>led big</b> (or <b>trailed big</b>) in a game when it was ahead (or behind) by at least the margin below for at least the minutes below, out of 60. Used by the <b>Led big / Trailed big</b> chips in player game logs. Saved in this browser only.</p>
      <div class="filters"><label>Margin ${sel("gs-margin", SCRIPT.margin, ms, "+ points")}</label>
        <label>For at least ${sel("gs-min", SCRIPT.minutes, SCRIPT_MINUTES, " minutes")}</label>
        ${isDef ? `<span class="muted small">Default (${SCRIPT_DEFAULT.margin}+ for ${SCRIPT_DEFAULT.minutes} min)</span>` : `<button id="gs-reset" type="button">Reset to ${SCRIPT_DEFAULT.margin}+ for ${SCRIPT_DEFAULT.minutes} min</button>`}</div>
      <p class="muted small">Rule of thumb behind the colors: a team with a big lead runs more and passes less, so leading big is shown as helping RBs (green) and working against QBs, WRs and TEs (red); trailing big is the reverse. Minutes come from nflverse play-by-play (score at each play × game clock).</p>
    </div></div>`;
  }
  function saveScript() {
    try { localStorage.setItem("stix_script", JSON.stringify(SCRIPT)); } catch { /* setting just won't persist */ }
    try { render(); } catch (e) { console.error(e); }
    const el = document.getElementById("g-script"); if (el) el.scrollIntoView({ block: "center" });
  }
  document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "gs-margin") { SCRIPT.margin = +e.target.value; saveScript(); }
    if (e.target && e.target.id === "gs-min") { SCRIPT.minutes = +e.target.value; saveScript(); }
  });
  document.addEventListener("click", (e) => { if (e.target && e.target.id === "gs-reset") { Object.assign(SCRIPT, SCRIPT_DEFAULT); saveScript(); } });

  function safeSettings() { try { return settingsHtml(); } catch (e) { console.error("game script setting failed", e); return ""; } }

  // ================= Player signals page (#/search/players, Michael 2026-11-24) =================
  // 63 player-by-situation splits found in the 2026-11-24 situational-splits study (rushing and receiving yards, 2024 + 2025 + 2026 wk 1-11, every player with
  // 20+ props in a market and 6+ games on each side of the split), kept if p < 0.05 on Fisher's exact test of Over/Under rate in vs out of the situation.
  // FROZEN on 2026-11-24: the list, each definition and its side never change. By a label-shuffling test about 100 splits would clear p < 0.05 by chance on this
  // many tests, so this is a watch list, not a set of proven edges. Each signal's own forward record counts games from week 12 on (none were in the study).
  // Row: [id, player id, name, pos, market, situation, side (o/u), hits in situation, games in situation, % same side in his other games, those other games, p, same-side hits in those other games]
  const PS_FIRST_WK = 12, PS_TOP = 20, PS_FROZEN = "2026-11-24";
  const PS_COND = { home: "Home game", turf: "Turf field", dome: "Dome or roof (closed or retractable)", early: "Sunday 1 pm ET game", late: "Sunday 4 pm ET game", prime: "Prime time (night game)",
    thursday: "Thursday night", monday: "Monday night", division: "Division game", favorite: "Team favored", big_dog: "Team a 6.5+ point underdog", short_rest: "Short rest (5 days or less)",
    off_bye: "Off a bye", high_total: "Game total 47+", cold: "Cold (40°F or lower, outdoors)", windy: "Wind 15+ mph (outdoors)", west_early_away: "West Coast team, 1 pm ET road game" };
  const PS = [
    ["PS01", "00-0039880", "Malik Washington", "WR", "rec_yds", "division", "u", 10, 10, 36, 22, 0.0013, 8],
    ["PS02", "00-0034827", "DJ Moore", "WR", "rec_yds", "early", "o", 16, 23, 21, 19, 0.0023, 4],
    ["PS03", "00-0030279", "Keenan Allen", "WR", "rec_yds", "high_total", "o", 6, 6, 29, 24, 0.0029, 7],
    ["PS04", "00-0033293", "Aaron Jones Sr.", "RB", "rush_yds", "prime", "u", 9, 10, 34, 29, 0.0033, 10],
    ["PS05", "00-0039064", "Zay Flowers", "WR", "rec_yds", "prime", "u", 11, 15, 25, 28, 0.0035, 7],
    ["PS06", "00-0039067", "Rashee Rice", "WR", "rec_yds", "division", "u", 6, 7, 15, 13, 0.0044, 2],
    ["PS07", "00-0036554", "Nico Collins", "WR", "rec_yds", "early", "o", 15, 20, 21, 14, 0.0045, 3],
    ["PS08", "00-0030564", "DeAndre Hopkins", "WR", "rec_yds", "home", "o", 11, 17, 13, 15, 0.0046, 2],
    ["PS09", "00-0039064", "Zay Flowers", "WR", "rec_yds", "early", "o", 17, 21, 36, 22, 0.0051, 8],
    ["PS10", "00-0030279", "Keenan Allen", "WR", "rec_yds", "division", "o", 11, 13, 33, 27, 0.0057, 9],
    ["PS11", "00-0034827", "DJ Moore", "WR", "rec_yds", "late", "u", 7, 7, 43, 35, 0.0092, 15],
    ["PS12", "00-0037838", "Isaiah Likely", "TE", "rec_yds", "division", "o", 10, 14, 27, 26, 0.0093, 7],
    ["PS13", "00-0035228", "Kyler Murray", "QB", "rush_yds", "late", "u", 11, 16, 17, 12, 0.0093, 2],
    ["PS14", "00-0038129", "Cade Otton", "TE", "rec_yds", "turf", "u", 15, 18, 41, 22, 0.0097, 9],
    ["PS15", "00-0038618", "Xavier Hutchinson", "WR", "rec_yds", "prime", "u", 5, 6, 20, 20, 0.0097, 4],
    ["PS16", "00-0033293", "Aaron Jones Sr.", "RB", "rush_yds", "early", "o", 15, 21, 28, 18, 0.0104, 5],
    ["PS17", "00-0039738", "Blake Corum", "RB", "rush_yds", "prime", "u", 10, 13, 26, 19, 0.0105, 5],
    ["PS18", "00-0037248", "James Cook III", "RB", "rush_yds", "home", "u", 13, 21, 20, 20, 0.0109, 4],
    ["PS19", "00-0039910", "Jayden Daniels", "QB", "rush_yds", "home", "o", 10, 15, 19, 16, 0.0113, 3],
    ["PS20", "00-0038558", "Darnell Washington", "TE", "rec_yds", "home", "o", 11, 14, 29, 17, 0.0113, 5],
    ["PS21", "00-0036407", "Jerry Jeudy", "WR", "rec_yds", "big_dog", "u", 12, 15, 38, 29, 0.0114, 11],
    ["PS22", "00-0037261", "Khalil Shakir", "WR", "rec_yds", "cold", "u", 7, 8, 32, 22, 0.0121, 7],
    ["PS23", "00-0033106", "Jared Goff", "QB", "rush_yds", "division", "u", 9, 11, 35, 26, 0.0128, 9],
    ["PS24", "00-0036554", "Nico Collins", "WR", "rec_yds", "division", "o", 10, 12, 36, 22, 0.0129, 8],
    ["PS25", "00-0038618", "Xavier Hutchinson", "WR", "rec_yds", "favorite", "o", 13, 15, 36, 11, 0.0135, 4],
    ["PS26", "00-0033090", "Hunter Henry", "TE", "rec_yds", "home", "o", 15, 20, 35, 23, 0.0139, 8],
    ["PS27", "00-0037291", "Jalen Nailor", "WR", "rec_yds", "late", "u", 11, 12, 52, 31, 0.0171, 16],
    ["PS28", "00-0037291", "Jalen Nailor", "WR", "rec_yds", "big_dog", "u", 8, 8, 54, 35, 0.0175, 19],
    ["PS29", "00-0038979", "Cedric Tillman", "WR", "rec_yds", "division", "o", 6, 8, 17, 12, 0.0194, 2],
    ["PS30", "00-0038544", "Quentin Johnston", "WR", "rec_yds", "home", "u", 13, 20, 24, 17, 0.0202, 4],
    ["PS31", "00-0033857", "JuJu Smith-Schuster", "WR", "rec_yds", "prime", "o", 6, 9, 13, 15, 0.0215, 2],
    ["PS32", "00-0039338", "Brock Bowers", "TE", "rec_yds", "home", "u", 13, 18, 32, 19, 0.0217, 6],
    ["PS33", "00-0036223", "Jonathan Taylor", "RB", "rush_yds", "high_total", "u", 8, 11, 26, 19, 0.0227, 5],
    ["PS34", "00-0035676", "A.J. Brown", "WR", "rec_yds", "turf", "o", 9, 11, 33, 21, 0.0233, 7],
    ["PS35", "00-0038606", "Parker Washington", "WR", "rec_yds", "late", "o", 7, 7, 48, 23, 0.0242, 11],
    ["PS36", "00-0030061", "Zach Ertz", "TE", "rec_yds", "dome", "u", 6, 7, 32, 25, 0.0265, 8],
    ["PS37", "00-0038618", "Xavier Hutchinson", "WR", "rec_yds", "dome", "o", 14, 17, 33, 9, 0.0277, 3],
    ["PS38", "00-0036322", "Justin Jefferson", "WR", "rec_yds", "favorite", "o", 14, 24, 21, 19, 0.0281, 4],
    ["PS39", "00-0032211", "Tyler Lockett", "WR", "rec_yds", "favorite", "o", 6, 7, 33, 21, 0.0286, 7],
    ["PS40", "00-0040583", "Woody Marks", "RB", "rush_yds", "favorite", "u", 9, 14, 11, 9, 0.0288, 1],
    ["PS41", "00-0039338", "Brock Bowers", "TE", "rec_yds", "turf", "o", 8, 10, 37, 27, 0.0293, 10],
    ["PS42", "00-0037838", "Isaiah Likely", "TE", "rec_yds", "dome", "u", 6, 6, 50, 34, 0.0295, 17],
    ["PS43", "00-0035228", "Kyler Murray", "QB", "rush_yds", "favorite", "u", 10, 15, 23, 13, 0.0296, 3],
    ["PS44", "00-0037247", "George Pickens", "WR", "rec_yds", "division", "u", 8, 12, 25, 28, 0.0297, 7],
    ["PS45", "00-0037741", "Jahan Dotson", "WR", "rec_yds", "division", "o", 8, 11, 31, 29, 0.0305, 9],
    ["PS46", "00-0036358", "CeeDee Lamb", "WR", "rec_yds", "turf", "o", 18, 27, 25, 12, 0.0346, 3],
    ["PS47", "00-0032764", "Derrick Henry", "RB", "rush_yds", "turf", "o", 9, 11, 41, 34, 0.0351, 14],
    ["PS48", "00-0036139", "Rico Dowdle", "RB", "rec_yds", "division", "u", 9, 12, 35, 23, 0.0354, 8],
    ["PS49", "00-0039150", "Bryce Young", "QB", "rush_yds", "big_dog", "o", 8, 12, 28, 25, 0.036, 7],
    ["PS50", "00-0038559", "Michael Wilson", "WR", "rec_yds", "high_total", "o", 10, 14, 32, 19, 0.0366, 6],
    ["PS51", "00-0040122", "Ashton Jeanty", "RB", "rec_yds", "dome", "o", 13, 18, 25, 8, 0.0384, 2],
    ["PS52", "00-0037525", "Jordan Mason", "RB", "rush_yds", "prime", "u", 7, 8, 41, 22, 0.0395, 9],
    ["PS53", "00-0039040", "De'Von Achane", "RB", "rec_yds", "turf", "u", 10, 12, 46, 24, 0.0399, 11],
    ["PS54", "00-0026498", "Matthew Stafford", "QB", "rush_yds", "dome", "u", 15, 16, 56, 9, 0.0403, 5],
    ["PS55", "00-0038621", "DeMario Douglas", "WR", "rec_yds", "favorite", "o", 10, 13, 38, 26, 0.0407, 10],
    ["PS56", "00-0033923", "Kareem Hunt", "RB", "rec_yds", "late", "u", 6, 6, 43, 14, 0.0419, 6],
    ["PS57", "00-0036875", "Rhamondre Stevenson", "RB", "rush_yds", "cold", "o", 7, 8, 41, 29, 0.0422, 12],
    ["PS58", "00-0039165", "Zach Charbonnet", "RB", "rush_yds", "division", "o", 9, 13, 32, 22, 0.0425, 7],
    ["PS59", "00-0036309", "Darnell Mooney", "WR", "rec_yds", "division", "o", 9, 13, 33, 27, 0.0458, 9],
    ["PS60", "00-0031236", "Brandin Cooks", "WR", "rec_yds", "favorite", "u", 5, 6, 27, 15, 0.0464, 4],
    ["PS61", "00-0034829", "Mike Gesicki", "TE", "rec_yds", "home", "o", 11, 16, 32, 22, 0.0472, 7],
    ["PS62", "00-0039424", "Devaughn Vele", "WR", "rec_yds", "turf", "u", 9, 13, 23, 13, 0.0472, 3],
    ["PS63", "00-0039851", "Drake Maye", "QB", "rush_yds", "cold", "o", 7, 9, 33, 27, 0.0491, 9]
  ];
  // Same split on 2023 (bought 2026-12-14, not used to find it): [wins, losses] for the signal side. Receiving and rushing yards.
  const PS23 = {"PS02":[4,5],"PS03":[5,2],"PS04":[1,1],"PS05":[3,1],"PS06":[1,4],"PS07":[8,6],"PS08":[3,6],"PS09":[8,2],"PS10":[0,3],"PS11":[4,0],"PS13":[1,4],"PS14":[3,4],"PS16":[2,3],"PS18":[3,6],"PS21":[2,1],"PS22":[0,2],"PS23":[1,3],"PS24":[4,1],"PS26":[4,3],"PS29":[0,1],"PS30":[4,2],"PS31":[1,1],"PS33":[0,1],"PS34":[4,1],"PS35":[0,1],"PS36":[2,1],"PS38":[2,3],"PS39":[5,4],"PS42":[0,1],"PS44":[1,5],"PS45":[3,2],"PS46":[7,5],"PS47":[6,5],"PS48":[1,0],"PS49":[0,3],"PS50":[3,1],"PS53":[0,1],"PS54":[3,3],"PS55":[3,0],"PS56":[1,0],"PS58":[3,2],"PS59":[3,2],"PS60":[5,7],"PS61":[3,3]};
  const PS_DIV = { BUF: "AE", MIA: "AE", NE: "AE", NYJ: "AE", BAL: "AN", CIN: "AN", CLE: "AN", PIT: "AN", HOU: "AS", IND: "AS", JAX: "AS", TEN: "AS", DEN: "AW", KC: "AW", LV: "AW", LAC: "AW",
    DAL: "NE", NYG: "NE", PHI: "NE", WAS: "NE", CHI: "NN", DET: "NN", GB: "NN", MIN: "NN", ATL: "NS", CAR: "NS", NO: "NS", TB: "NS", ARI: "NW", LA: "NW", LAR: "NW", SF: "NW", SEA: "NW" };
  const PS_PACIFIC = new Set(["SEA", "SF", "LA", "LAR", "LAC", "LV"]);
  const psEt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "long", hour: "numeric", minute: "numeric", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" });
  function psEtParts(iso) { const o = {}; for (const x of psEt.formatToParts(new Date(iso))) o[x.type] = x.value; return { wd: o.weekday, h: +o.hour + +o.minute / 60, date: `${o.year}-${o.month}-${o.day}` }; }
  const psKick = (iso) => { const e = psEtParts(iso); return e.h >= 19 ? "prime" : e.h < 11 ? "intl" : e.wd === "Sunday" ? (e.h < 15 ? "early" : "late") : "other"; };
  // Days since the team's previous game (by Eastern calendar date); null before its first game.
  function psRest(team, gid) {
    const g = D.games[gid]; if (!g || !g.ko) return null;
    const t0 = new Date(g.ko).getTime(); let best = null;
    for (const [k, x] of Object.entries(D.games)) { if (k === gid || !x.ko || (x.home !== team && x.away !== team)) continue; const t = new Date(x.ko).getTime(); if (t < t0 && (best == null || t > best.t)) best = { t, ko: x.ko }; }
    if (!best) return null;
    return Math.round((Date.UTC(...psEtParts(g.ko).date.split("-").map((v, i) => (i === 1 ? +v - 1 : +v))) - Date.UTC(...psEtParts(best.ko).date.split("-").map((v, i) => (i === 1 ? +v - 1 : +v)))) / 864e5);
  }
  // Weather for the cold / wind situations: the ~20-minute pre-kickoff reading if the pipeline has it, else the forecast, else the observed value. Open-air stadiums only.
  function psWx(g, k) { const w = g.wx || {}; if (w.roof !== "open") return null; for (const f of ["pre_", "fc_", "obs_"]) { const v = w[f + k]; if (v != null && v !== "" && Number.isFinite(+v)) return +v; } return null; }
  // True / false for one situation in one game for this player's row; null when it can't be checked (the app has no game total, or no weather reading yet).
  function psCond(c, r) {
    const g = D.games[r.gid]; if (!g) return null;
    const kick = g.ko ? psKick(g.ko) : null, wd = g.ko ? psEtParts(g.ko).wd : null, fb = favBy(r);
    switch (c) {
      case "home": return r.ha === "home";
      case "turf": return surfaceOf(r.gid) === "turf";
      case "dome": return !!g.wx && (g.wx.roof === "dome" || g.wx.roof === "retractable");
      case "early": return kick === "early";
      case "late": return kick === "late";
      case "prime": return kick === "prime";
      case "thursday": return wd === "Thursday" && kick === "prime";
      case "monday": return wd === "Monday";
      case "division": return PS_DIV[g.home] != null && PS_DIV[g.home] === PS_DIV[g.away];
      case "favorite": return fb == null ? null : fb > 0;
      case "big_dog": return fb == null ? null : fb <= -6.5;
      case "short_rest": { const d = psRest(r.team, r.gid); return d == null ? false : d <= 5; }
      case "off_bye": { const d = psRest(r.team, r.gid); return d == null ? false : d >= 13; }
      case "cold": { if ((g.wx || {}).roof !== "open") return false; const v = psWx(g, "temp_f"); return v == null ? null : v <= 40; }
      case "windy": { if ((g.wx || {}).roof !== "open") return false; const v = psWx(g, "wind_mph"); return v == null ? null : v >= 15; }
      case "west_early_away": return PS_PACIFIC.has(r.team) && r.ha === "away" && kick === "early";
      default: return null; // high_total: Stix has no game totals for 2026
    }
  }
  const psPlayer = (id) => D.players.find((p) => p.id === id) || null;
  function psUpWeek() { const now = Date.now(); let w = null; for (const g of Object.values(D.games)) { if (g.final || !g.ko || new Date(g.ko).getTime() <= now) continue; if (w == null || g.wk < w) w = g.wk; } return w; }
  // Status of one signal for the upcoming week: { st: "fire" | "nofire" | "nodata" | "none" | "gone", r, mid, cur }
  function psStatus(s, upWk) {
    const p = psPlayer(s[1]); if (!p) return { st: "gone" };
    const now = Date.now(), mid = s[4];
    const r = (D.rows[s[1]] || []).find((x) => x.wk === upWk && !x.final && x.ko && new Date(x.ko).getTime() > now);
    if (!r) return { st: "none", p };
    if (s[5] === "high_total") return { st: "nodata", p, r };
    const c = psCond(s[5], r);
    if (c == null) return { st: "nodata", p, r };
    if (!c) return { st: "nofire", p, r };
    const cur = curLine(r.m && r.m[mid]);
    return { st: "fire", p, r, mid, cur };
  }
  // Forward record since PS_FIRST_WK: finished games where the situation held and the player played, 1 unit at the saved price, pushes refunded.
  function psRecord(s) {
    let W = 0, L = 0, P = 0, U = 0; const side = s[6] === "o" ? "over" : "under";
    for (const r of D.rows[s[1]] || []) {
      if (!r.final || r.wk < PS_FIRST_WK || r.played !== true) continue;
      const m = r.m && r.m[s[4]]; if (!m || m.lstat !== "ok" || m.line == null || m.act == null) continue;
      if (s[5] === "high_total" || psCond(s[5], r) !== true) continue;
      const res = m.act > m.line ? "over" : m.act < m.line ? "under" : "push";
      if (res === "push") { P++; continue; }
      const px = side === "over" ? m.op : m.up, pay = px == null ? 100 / 110 : px > 0 ? px / 100 : 100 / -px;
      if (res === side) { W++; U += pay; } else { L++; U -= 1; }
    }
    return { W, L, P, U, n: W + L };
  }
  // Best book for one bet: FanDuel or DraftKings, whichever shows the better number on the same side (lower line for an Over, higher for an Under; same line: better odds; tie: FanDuel).
  // Needs a usable slip link for that book from the latest pull, same game, not started.
  function psBook(pid, mid, side, gid, name) {
    const L = (((D.links || {})[pid] || {})[mid]) || {}, s = side === "over" ? "o" : "u", g = D.games[gid];
    if (!g || new Date(g.ko).getTime() <= Date.now()) return null;
    let f = null, d = null;
    const fd = L.fanduel, fo = fd && fd.gid === gid && fd[s];
    if (fo && FD_SLIP.test(fo.url || "") && fd.point != null) {
      try { const u = new URL(fo.url), m = u.searchParams.get("marketId"), sel = u.searchParams.get("selectionId"); if (/^[\d.]+$/.test(m || "") && /^\d+$/.test(sel || "")) f = { m, sel, line: fd.point, odds: fo.price, cap: fd.cap }; } catch (err) { f = null; }
    }
    const dk = L.draftkings, dko = dk && dk.gid === gid && dk[s], mm = dko && DK_SLIP.exec(dko.url || "");
    if (mm && dk.point != null) d = { oc: mm[1], line: dk.point, odds: dko.price, cap: dk.cap };
    if (!f && !d) return null;
    let pick = f ? "fd" : "dk";
    if (f && d) { const better = s === "o" ? d.line < f.line : d.line > f.line, tie = d.line === f.line && d.odds != null && f.odds != null && d.odds > f.odds; if (better || tie) pick = "dk"; }
    const base = { pid, mid, side: s, name, label: mkt[mid].label };
    const legF = f && Object.assign({}, base, { m: f.m, sel: f.sel, bet: { line: f.line, odds: f.odds, cap: f.cap, gid, book: "FanDuel", src: "Bet on FD" } });
    const legD = d && Object.assign({}, base, { dk: { oc: d.oc, line: d.line, odds: d.odds, cap: d.cap }, bet: { line: d.line, odds: d.odds, cap: d.cap, gid, book: "DraftKings", src: "Bet on DK" } });
    return { pick, f, d, leg: pick === "fd" ? legF : legD };
  }
  const psKey = (s, r) => `${s[0]}|${r.gid}`;
  const psSel = () => (RL.psSel = RL.psSel || new Set());
  // Selected signals -> bets (one per player/market/game; two selected signals on opposite sides of the same prop are both left out), split by best book.
  function psSlip(fires) {
    const sel = psSel(), by = new Map(), left = [];
    for (const x of fires) { if (!sel.has(psKey(x.s, x.r))) continue; const k = `${x.s[1]}|${x.s[4]}|${x.r.gid}`; (by.get(k) || by.set(k, []).get(k)).push(x); }
    const fd = [], dk = [], lines = [];
    for (const xs of by.values()) {
      const x = xs[0], sides = new Set(xs.map((y) => y.s[6]));
      if (sides.size > 1) { left.push(`${x.p.name} (${mkt[x.s[4]].label}): selected signals point both ways`); continue; }
      const b = psBook(x.s[1], x.s[4], x.s[6] === "o" ? "over" : "under", x.r.gid, x.p.name);
      if (!b) { left.push(`${x.p.name} (${mkt[x.s[4]].label}): no FanDuel or DraftKings link yet`); continue; }
      (b.pick === "fd" ? fd : dk).push(b.leg);
      lines.push({ x, b });
    }
    const chunks = [];
    for (let i = 0; i < fd.length; i += FD_SLIP_MAX) { const part = fd.slice(i, i + FD_SLIP_MAX); chunks.push({ book: "FanDuel", legs: part, url: slipUrl(part) }); }
    if (dk.length) chunks.push({ book: "DraftKings", legs: dk, url: dkSlipUrl(dk) });
    return { chunks, left, lines, n: fd.length + dk.length };
  }
  const psNums = (b) => `${b.f ? `FD ${num(b.f.line)} ${odds(b.f.odds)}` : "FD n/a"} · ${b.d ? `DK ${num(b.d.line)} ${odds(b.d.odds)}` : "DK n/a"}`;
  function psSlipBox(fires) {
    const sl = psSlip(fires); RL.psChunks = sl.chunks;
    const pick = `<span class="small rl-pick"><button type="button" class="linkbtn" data-psall="1">Select all firing</button> · <button type="button" class="linkbtn" data-psall="0">Clear</button> <span class="muted">${psSel().size} selected</span></span>`;
    if (!sl.chunks.length && !sl.left.length) return `<div class="betbox rl-fd" id="ps-box">${pick}<span class="betbtn rl-off" aria-disabled="true" style="opacity:.5">Check firing players to bet them at the better of FanDuel and DraftKings</span></div>`;
    const btns = sl.chunks.map((c, i) => `<a class="betbtn" href="${esc(c.url)}" target="_blank" rel="noopener" data-psbet="${i}">Bet ${c.legs.length} on ${c.book} ↗</a>`).join("");
    const caps = sl.lines.map((l) => (l.b.pick === "fd" ? l.b.f : l.b.d).cap).filter(Boolean).sort();
    const det = `<details class="small ps-det"><summary>Which book for each bet</summary><ul>${sl.lines.map((l) => `<li><b>${esc(l.x.p.name)}</b> ${esc(mkt[l.x.s[4]].label)} ${l.x.s[6] === "o" ? "Over" : "Under"} → <b>${l.b.pick === "fd" ? "FanDuel" : "DraftKings"}</b><br><span class="muted">${esc(psNums(l.b))}</span></li>`).join("")}</ul>${caps.length ? `<span class="muted">Lines as of ${esc(fmtTime(caps[0]))}. If a book moved a line since, that bet won't load.</span>` : ""}</details>`;
    const left = sl.left.length ? `<p class="muted small">Left out: ${esc(sl.left.join("; "))}</p>` : "";
    return `<div class="betbox rl-fd" id="ps-box">${pick}${btns}${saveSwitch()}${det}${left}</div>`;
  }
  // "Graded this week" (Michael 2026-11-26): the week now being played = the latest week with a game that has kicked off. Every signal whose situation held for its
  // player in a finished game of that week, graded hit / miss / push against the saved pre-game line (same rule as psRecord). Display only; no signal, list or record changes.
  function psCurWeek() { const now = Date.now(); let w = null; for (const g of Object.values(D.games)) { if (!g.ko || new Date(g.ko).getTime() > now) continue; if (w == null || g.wk > w) w = g.wk; } return w; }
  // Updated "Found" record for the graded rows (Michael 2026-11-26): the frozen study counts (through week 11) plus every finished game since week 12, same grading as psRecord
  // (saved pre-game line, pushes left out, games the situation can't be checked for left out). In situation = same-side wins vs losses; other = same-side wins in his other games.
  function psUpdated(s) {
    const side = s[6] === "o" ? "over" : "under"; let sH = 0, sN = 0, oH = 0, oN = 0;
    for (const r of D.rows[s[1]] || []) {
      if (!r.final || r.wk < PS_FIRST_WK || r.played !== true) continue;
      const m = r.m && r.m[s[4]]; if (!m || m.lstat !== "ok" || m.line == null || m.act == null) continue;
      const c = psCond(s[5], r); if (c == null) continue;
      const res = m.act > m.line ? "over" : m.act < m.line ? "under" : "push"; if (res === "push") continue;
      const w = res === side ? 1 : 0;
      if (c) { sN++; sH += w; } else { oN++; oH += w; }
    }
    const inH = s[7] + sH, inN = s[8] + sN, otH = s[12] + oH, otN = s[10] + oN;
    return { inH, inN, otH, otN, pct: otN ? Math.round(100 * otH / otN) : null };
  }
  function psDoneHtml() {
    const today = tnfOn(), wk = today ? todayWk() : psCurWeek(); if (wk == null || wk < PS_FIRST_WK) return "";
    const rows = [];
    for (const s of PS) {
      if (s[5] === "high_total") continue;
      const r = (D.rows[s[1]] || []).find((x) => x.wk === wk && x.final && x.played === true); if (!r) continue;
      if (today && !tnfGids().has(r.gid)) continue; // Today button: only games played today
      const m = r.m && r.m[s[4]]; if (!m || m.lstat !== "ok" || m.line == null || m.act == null) continue;
      if (psCond(s[5], r) !== true) continue;
      const side = s[6] === "o" ? "over" : "under", res = m.act > m.line ? "over" : m.act < m.line ? "under" : "push";
      rows.push({ s, r, m, side, out: res === "push" ? "push" : res === side ? "hit" : "miss" });
    }
    if (!rows.length) return `<h3 class="sg-sec">Graded${today ? " today" : ""}, week ${wk} (0)</h3><p class="muted small">No signal has a finished game yet ${today ? "today" : "this week"}. Results appear here once each game is over.</p>`;
    const ord = { hit: 0, miss: 1, push: 2 };
    rows.sort((a, b) => ord[a.out] - ord[b.out] || new Date(a.r.ko) - new Date(b.r.ko) || a.s[2].localeCompare(b.s[2]));
    const n = (o) => rows.filter((x) => x.out === o).length, push = n("push");
    let h = `<h3 class="sg-sec">Graded${today ? " today" : ""}, week ${wk} (${rows.length})</h3><p class="muted small">${n("hit")} hit · ${n("miss")} missed${push ? ` · ${push} push` : ""}. Signals that fired this week, graded against the line saved before kickoff, once the game is over.</p><div class="panel rlist">`;
    for (const x of rows) {
      const { s, r, m } = x, label = mkt[s[4]] ? mkt[s[4]].label : s[4], p = psPlayer(s[1]), u = psUpdated(s), rec = psRecord(s);
      const link = p ? `<a class="pname" href="#/player/${esc(s[1])}">${esc(s[2])}</a>` : `<span class="pname">${esc(s[2])}</span>`;
      h += `<div class="rlrow sg-pr ps-row"><div class="rlhead" style="flex-wrap:wrap">${link}<span class="rlstat">${esc(label)}</span><span class="chip rl-side ${x.side}">${s[6] === "o" ? "Over" : "Under"} ${num(m.line)}</span><span class="pk-res ${x.out}">${x.out === "hit" ? "Hit" : x.out === "miss" ? "Miss" : "Push"} · ${num(m.act)}</span></div>
        <div class="sg-m"><span class="small"><b>${esc(PS_COND[s[5]])}</b></span><span class="muted small">${esc(s[0])}</span></div>
        <div class="sg-m"><span class="muted small">Record now: ${s[6] === "o" ? "Over" : "Under"} ${u.inH}–${u.inN - u.inH} in this situation vs ${u.pct == null ? "n/a" : u.pct + "% (" + u.otH + "–" + (u.otN - u.otH) + ")"} in his other ${u.otN} games. Record since tracking: ${rec.W}–${rec.L}${rec.P ? `–${rec.P}` : ""}</span></div>
        <div class="sg-m"><span class="muted small">${esc(r.slot || (p && p.pos) || s[3])} · ${esc(r.team)} · ${esc(rowGame(r))} · ${esc(fmtTime(r.ko))}</span></div></div>`;
    }
    return h + `</div>`;
  }
  function psHtml() {
    const upWk = psUpWeek(), all = !!RL.psAll, onlyFire = !!RL.psFire;
    const statsAll = PS.map((s) => Object.assign({ s }, psStatus(s, upWk)));
    const today = tnfOn(), td = (x) => !today || (x.r && tnfGids().has(x.r.gid)); // Today button: only signals whose game is today
    const stats = statsAll.filter(td);
    const fires = stats.filter((x) => x.st === "fire");
    const top = statsAll.slice(0, PS_TOP).filter(td), nTop = top.filter((x) => x.st === "fire").length;
    let list = all ? stats : top; if (onlyFire) list = list.filter((x) => x.st === "fire");
    const sel = psSel();
    for (const k of [...sel]) if (!fires.some((x) => psKey(x.s, x.r) === k)) sel.delete(k); // a signal that no longer fires (game started, line gone) drops out
    const rowH = (x) => {
      const s = x.s, side = s[6] === "o" ? "over" : "under", fire = x.st === "fire", key = fire ? psKey(s, x.r) : "";
      const bk = fire ? psBook(s[1], s[4], side, x.r.gid, s[2]) : null, rec = psRecord(s);
      const status = fire ? `<span class="small ps-ok">✓ Fires week ${upWk}: ${esc(x.r.team)} · ${esc(rowGame(x.r))} · ${esc(fmtTime(x.r.ko))}${x.cur ? "" : " · line not posted yet"}${fire && !bk && x.cur ? " · no FD/DK link yet" : ""}</span>`
        : `<span class="muted small">${{ gone: "Not in the app's player list this season", none: `No game left in week ${upWk}`, nodata: "Can't check this week: " + (s[5] === "high_total" ? "Stix has no game totals for 2026" : "no weather reading yet"), nofire: `Not in this situation in week ${upWk}` }[x.st]}</span>`;
      const label = mkt[s[4]] ? mkt[s[4]].label : s[4];
      const link = x.p ? `<a class="pname" href="#/player/${esc(s[1])}">${esc(s[2])}</a>` : `<span class="pname">${esc(s[2])}</span>`;
      return `<div class="rlrow sg-pr ps-row ${fire ? "ps-fire" : "ps-off"}"><div class="rlhead">${fire ? `<input type="checkbox" class="rl-ck" data-psck="${esc(key)}" aria-label="Select ${esc(s[2])} ${esc(label)} ${s[6] === "o" ? "Over" : "Under"}" ${sel.has(key) ? "checked" : ""} ${bk ? "" : "disabled"}>` : ""}${link}
        <span class="rlstat">${esc(label)}</span><span class="chip rl-side ${side}">${s[6] === "o" ? "Over" : "Under"}${x.cur ? " " + num(x.cur.line) : ""}</span></div>
        <div class="sg-m"><span class="small"><b>${esc(PS_COND[s[5]])}</b></span><span class="muted small">${esc(s[0])} · p ${s[11]}</span></div>
        <div class="sg-m"><span class="muted small">Found: ${s[6] === "o" ? "Over" : "Under"} ${s[7]}–${s[8] - s[7]} in this situation vs ${s[9]}% (${s[12]}–${s[10] - s[12]}) in his other ${s[10]} games</span></div>
        <div class="sg-m"><span class="muted small">2023 (not used to find it): ${PS23[s[0]] ? `${PS23[s[0]][0]}–${PS23[s[0]][1]}` : "no bets"}</span></div>
        <div class="sg-m">${status}<span class="muted small">Since week ${PS_FIRST_WK}: ${rec.n ? `${rec.W}–${rec.L} · ${rec.U >= 0 ? "+" : "−"}${Math.abs(100 * rec.U / rec.n).toFixed(1)}% ROI` : "no games yet"}</span></div></div>`;
    };
    const tabs = "";
    const intro = `<p class="small"><a href="#/search">← Signals</a> · ${PS.length} player-specific splits found in the 2026-11-24 study of rushing and receiving yards, 2024 to 2026 week 11. Each row also shows 2023, which was not used to find it. They are frozen: the list and each definition never change, and each one's record below counts only games from week ${PS_FIRST_WK} on. <b>Treat this as a watch list.</b> A label-shuffling test says about 100 splits this strong would show up by pure chance, so most of these are probably noise. The top ${PS_TOP} by strength are shown; the rest are under "Show all ${PS.length}".</p>`;
    const ctl = `<div class="sg-scope"><button type="button" class="gchip ${onlyFire ? "on" : ""}" data-psfire="1">Firing in week ${upWk} only (${all ? fires.length : nTop})</button><button type="button" class="gchip ${all ? "on" : ""}" data-psmore="1">${all ? `Showing all ${PS.length}` : `Show all ${PS.length}`}</button></div>`;
    const head = `<h3 class="sg-sec">${all ? `All ${PS.length} signals` : `Top ${PS_TOP} signals`} · ${all ? fires.length : nTop} firing ${today ? "today" : "in week " + upWk}${all ? "" : ` (${fires.length} of all ${PS.length})`}</h3>`;
    const rows = list.length ? list.map(rowH).join("") : `<p class="muted">None of these fire ${today ? "today" : "in week " + upWk}.</p>`;
    return `<section id="rl" data-page="ps">${gsecRow("Signals · Player signals")}${tabs}${intro}${ctl}${head}${psSlipBox(fires)}<div class="panel rlist">${rows}</div>${psDoneHtml()}</section>`;
  }
  document.addEventListener("click", (e) => {
    const t = e.target; if (!t || !t.closest) return;
    if (t.closest("[data-psmore]")) { RL.psAll = !RL.psAll; psSel().clear(); redraw(); return; } // switching the list clears the selection so nothing hidden is bet
    if (t.closest("[data-psfire]")) { RL.psFire = !RL.psFire; redraw(); return; }
    const a = t.closest("[data-psall]");
    if (a) {
      const s = psSel(); s.clear();
      if (a.dataset.psall === "1") { const up = psUpWeek(); for (const q of (RL.psAll ? PS : PS.slice(0, PS_TOP))) { const x = psStatus(q, up); if (x.st === "fire" && (!tnfOn() || tnfGids().has(x.r.gid)) && psBook(q[1], q[4], q[6] === "o" ? "over" : "under", x.r.gid, q[2])) s.add(psKey(q, x.r)); } }
      redraw(); return;
    }
    const b = t.closest("[data-psbet]");
    if (b) { // the link opens as usual; save the bets as picks only when the save switch is on (same switch as the FanDuel slip)
      const c = (RL.psChunks || [])[+b.dataset.psbet];
      if (c && window.STIX_PICKS && fdSave()) { try { window.STIX_PICKS.recordBets(c.legs); } catch (err) { console.error("picks from player-signals slip failed", err); } }
    }
  });
  document.addEventListener("change", (e) => {
    const k = e.target && e.target.matches && e.target.matches("[data-psck]") ? e.target : null; if (!k) return;
    const s = psSel(); if (k.checked) s.add(k.dataset.psck); else s.delete(k.dataset.psck);
    const box = document.getElementById("ps-box"); if (box) { const up = psUpWeek(); box.outerHTML = psSlipBox(PS.map((q) => Object.assign({ s: q }, psStatus(q, up))).filter((x) => x.st === "fire")); }
  });

  // Frozen-ledger export (tools/ledger_export.js reads this in a headless browser; nothing on screen uses it): one graded bet as a plain row.
  const ledgerRow = (x) => { const { p, r, mid, m } = x, w = why(x);
    return [p.id, mid, p.name, mkt[mid].label, `${r.team} ${r.ha === "home" ? "vs" : "@"} ${r.opp}`, `${p.pos} · ${r.slot || ""}`, x.side === "over" ? "Over" : "Under", String(num(m.line)), String(odds(x.odds)), String(num(m.act)), x.out === "push" ? 0 : x.u, x.out === "hit" ? 1 : 0, String(w || "").replace(/<[^>]*>/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim(), r.ko || "", r.wk, x.out]; };
  // Frozen-ledger page (site/ledger.html, inside the More+ tab): open the Signals page's own info popup for one signal, set to that signal's toggle without leaving it changed.
  const ledgerInfo = (id) => { const par = TABS.find((x) => x.members && Object.values(x.members).includes(id));
    if (!par) return openInfo(id);
    const k = Object.keys(par.members).find((q) => par.members[q] === id), old = RL.opt[par.id];
    RL.opt[par.id] = +k; try { openInfo(par.id); } finally { RL.opt[par.id] = old; } };
  // Signals on the player page (Michael 2026-12-05): every Signals and Indicators signal this player currently qualifies for (games not
  // final yet, upcoming or in progress), one line per bet. Tapping a signal opens its icon pop-up, set to the toggle that hit.
  // Display only: uses the same compute() as the Signals page; no rule, list, score or number changes.
  const pgMemo = { d: null, t: 0, m: null };
  function qualifying() {
    const tick = Math.floor(Date.now() / 60000);
    if (pgMemo.d === D && pgMemo.t === tick) return pgMemo.m;
    const keep = { gid: RL.gid, mk: RL.mk, pass: LIVE_PASS }, m = new Map();
    RL.gid = ""; RL.mk = "";
    try {
      for (const live of [false, true]) {
        LIVE_PASS = live;
        for (const t of TABS.filter((x) => !x.hid && !x.challenger && onSignals(x))) { // front Signals page tiles only (Michael 2026-12-13)
          for (const v of t.opts || [null]) {
            for (const x of atToggle(t, v, () => compute(t.id))) {
              const side = x.side || t.side;
              if (side !== "over" && side !== "under") continue;
              const pid = x.c.p.id, k = `${x.c.r.gid}|${x.c.mid}|${side}`;
              const bets = m.get(pid) || m.set(pid, new Map()).get(pid);
              if (!bets.has(k)) bets.set(k, { ...x, side, live, sigs: [] });
              const b = bets.get(k);
              addSig(b, t, v);
              const g = b.sigs.find((y) => y.id === t.id);
              if (g.hit === undefined) g.hit = v; // first toggle that hit: the one the pop-up opens on
            }
          }
        }
      }
    } finally { LIVE_PASS = keep.pass; RL.gid = keep.gid; RL.mk = keep.mk; }
    pgMemo.d = D; pgMemo.t = tick; pgMemo.m = m;
    return m;
  }
  // Closed by default (Michael 2026-12-13). An opened section stays open through re-renders, and closes again on leaving the page.
  const PSIG_OPEN = new Set();
  document.addEventListener("toggle", (e) => {
    const d = e.target; if (!d || !d.dataset || d.dataset.psbox == null) return;
    if (d.open) PSIG_OPEN.add(d.dataset.psbox); else PSIG_OPEN.delete(d.dataset.psbox);
  }, true);
  window.addEventListener("hashchange", () => PSIG_OPEN.clear());
  function playerBets(pid) {
    const bets = [...((qualifying().get(pid)) || new Map()).values()];
    return bets.sort((a, b) => koMs(a.c) - koMs(b.c) || b.sigs.length - a.sigs.length || a.c.mid.localeCompare(b.c.mid));
  }
  function betRows(bets) {
    return bets.map((x) => `<div class="psig-bet"><div class="psig-h"><span class="psig-stat">${esc(mkt[x.c.mid].label)}</span><span class="chip rl-side ${x.side}">${x.side === "over" ? "Over" : "Under"} ${num(x.c.cur.line)}</span><span class="muted small">W${x.c.r.wk} · ${esc(rowGame(x.c.r))}${x.live ? " · in progress" : ""}</span></div>
      <div class="psig-chips">${x.sigs.map((t) => `<button type="button" class="psig-chip" data-psig="${t.id}|${t.hit == null ? "" : t.hit}" aria-haspopup="dialog">${chipRow(t, x)}<span class="rinfo" aria-hidden="true">i</span></button>`).join("")}</div></div>`).join("");
  }
  function playerSignals(pid) {
    try {
      const bets = playerBets(pid);
      if (!bets.length) return "";
      return `<details class="panel psig" data-psbox="${esc(pid)}"${PSIG_OPEN.has(pid) ? " open" : ""}><summary><h3>Signals</h3></summary><div class="body">${betRows(bets)}</div></details>`;
    } catch (e) { console.error("player signals failed", e); return ""; }
  }
  // Phone player page (Michael 2026-12-24): a tile with the number of bets that fit a signal; tapping it opens them in a pop-up.
  function signalsTile(pid) {
    let n = 0;
    try { n = playerBets(pid).length; } catch (e) { console.error("player signals failed", e); }
    return n ? `<button type="button" class="sigt" data-sigpop="${esc(pid)}" aria-haspopup="dialog"><span>SIGNALS</span><b>${n}</b><i aria-hidden="true">›</i></button>` : `<div><span>SIGNALS</span><span class="none">None</span></div>`;
  }
  function openSignals(pid) {
    const p = playerById[pid], bets = playerBets(pid); if (!p || !bets.length) return;
    closePop();
    const ov = document.createElement("div");
    ov.id = "scr-ov"; ov.className = "share-ov";
    ov.innerHTML = `<div class="share-box nw-box sig-box" role="dialog" aria-modal="true" aria-label="Signals for ${esc(p.name)}"><div class="sig-h"><h2>Signals<small>${esc(p.name)}</small></h2><button type="button" class="nw-x" aria-label="Close">✕</button></div>${betRows(bets)}</div>`;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest(".nw-x")) closePop(); });
  }
  document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("[data-sigpop]"); if (b) openSignals(b.dataset.sigpop); });
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-psig]"); if (!b) return;
    e.preventDefault();
    const [id, v] = b.dataset.psig.split("|"), t = TABS.find((x) => x.id === id); if (!t) return;
    if (v === "") openInfo(id); else withOpt(t, +v, () => openInfo(id));
  });

  // Speed (Michael 2026-12-05): a few seconds after the app loads, grade past weeks in small steps while nobody is touching the
  // screen, so the first open of Signals has less to do. It fills the same cache (AN) the page itself uses.
  function warm() {
    if (typeof window.matchMedia !== "function") return; // not a browser (tools)
    let touched = 0, jobs = null, seen = null;
    const mark = () => { touched = Date.now(); };
    ["pointerdown", "touchmove", "scroll", "keydown"].forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const step = () => {
      try {
        if (typeof D === "undefined" || !D || document.hidden || document.body.classList.contains("cfb-on") || Date.now() - touched < 1200) return void setTimeout(step, 700);
        if (seen !== D) { seen = D; jobs = []; const wks = laWeeks().slice().reverse(); for (const t of TABS) for (const w of wks) jobs.push([t.id, w]); }
        const t0 = performance.now();
        inPass(() => { while (jobs.length && performance.now() - t0 < 12) { const [id, w] = jobs.shift(); AN(id, w); } });
        if (jobs.length) setTimeout(step, 60);
      } catch (e) { console.warn("signal warm-up stopped", e); }
    };
    setTimeout(step, 3000);
  }
  warm();

  window.STIX_RESEARCH = { playerSignals, signalsTile, ledgerInfo, ledgerRow, livePlays, html: safeHtml, htmlFor: (pg) => { try { return inPass(() => html(pg)); } catch (e) { console.error("research page failed", e); return ""; } }, analysis: safeAnalysis, analyze, compute, TABS, badge, oppLink, settingsHtml: safeSettings };
})();
