"use strict";
// Stix admin page (#/admin, opened by tapping the Stix logo 3 times): site traffic and site users.
// Data comes from admin-only database functions (supabase/006_admin.sql); anyone can open the page, but the
// database returns nothing unless the signed-in account is in the admins table.
(function () {
  const ACC = () => window.STIX_ACCOUNT;
  const inclKey = "stix_admin_include_me";
  const getIncl = () => { try { return localStorage.getItem(inclKey) === "1"; } catch { return false; } };
  const AD = { incl: getIncl(), days: 7, traffic: null, history: null, users: null, err: "", denied: false, loading: false, loadedFor: null, loadedAt: 0, sel: null, activity: null, actErr: "", tab: (() => { try { const t = localStorage.getItem("stix_admin_tab"); return t === "tweets" || t === "logs" || t === "flags" ? t : "traffic"; } catch { return "traffic"; } })() };
  // Read-only admin requests: give up on a hung connection after 12 s and retry once (safe to repeat). Writes never retry.
  const RD = { timeoutMs: 12000, retries: 1 };
  const STALE_MS = 120000; // coming back to the app within 2 minutes does not reload anything
  // Tweet plan tab (supabase/015_tweet_plan.sql): edits are held here until "Submit changes"; Claude acts on the request.
  const TP = { data: null, err: "", loading: false, edits: {}, adds: [], dels: {}, msg: "", sending: false, open: {}, showPast: false, imgs: {}, copied: "", busy: "", loadedAt: 0 };
  const TP_STATUS = ["Not drafted", "Drafted (chat only)", "Scheduled on X", "Posted", "Failed / skipped", "Manual"];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtN = (n) => Number(n || 0).toLocaleString("en-US");
  const dur = (s) => { s = Math.round(Number(s) || 0); if (s < 60) return `${s}s`; const m = Math.floor(s / 60); if (m < 60) return `${m}m ${s % 60}s`; return `${Math.floor(m / 60)}h ${m % 60}m`; };
  const when = (t) => t ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
  const day = (t) => t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
  // playerById is app.js's lookup (a top-level const, so shared by name between the page's scripts, not on window).
  const playerName = (id) => { try { const p = typeof playerById !== "undefined" ? playerById[id] : null; return p ? `${p.name} (${p.team} ${p.pos})` : id; } catch { return id; } };
  const SCREEN = { board: "Board", player: "Player page", search: "Research", leads: "Results", defense: "Defense", guide: "Guide", picks: "Picks", admin: "Admin", slots: "Guide (slots)", log: "Guide (log)", other: "Other" };
  const TAP = { pick: "Pick Over/Under", pick_remove: "Remove pick", bet_fd: "Bet on FanDuel", share: "Share", updates: "Player updates", game_script: "Game script", research_lead: "Research lead", filter: "Research filter", board_filter: "Board filter", search_run: "Run search", all_players: "All players switch", alerts_on: "Alerts on", alerts_off: "Alerts off", signin_start: "Sign-in started", signin_done: "Signed in", signin_later: "Sign-in pop-up: Not now",
    replay_open: "Replay opened", replay_again: "Replay: ↻ pressed again", replay_gif: "Replay: GIF tapped",
    tab_board: "Tab: Board", tab_search: "Tab: Signals", tab_leads: "Tab: Results", tab_defense: "Tab: Defense", tab_picks: "Tab: Picks", tab_arb: "Tab: Arbitrage", tab_guide: "Tab: Guide",
    week_pick: "Week chip", game_chip: "Game chip", board_search: "Board name search used", search_clear: "Board search X", open_board: "Player opened from Board", open_signals: "Player opened from Signals", open_other: "Player opened elsewhere",
    signal_tile: "Signal tile", signal_scope: "Signal time scope", signal_check: "Signal player checkbox", signal_checkall: "Signal check all/none", slip_tap: "FanDuel slip button (Signals)",
    tour_open: "Tour opened by link", tour_start: "Tour: Get started", tour_skip_board: "Tour: Skip on Board", tour_skip_player: "Tour: Skip on Player pages", tour_skip_slip: "Tour: Skip on Signal players",
    whatsnew_ok: "What's new: Got it", whatsnew_go: "What's new: button", whatsnew_closed: "What's new: closed (x/outside)", signin_closed: "Sign-in pop-up: closed (x/outside)",
    tour_board: "Seen: tour Board", tour_player: "Seen: tour Player pages", tour_slip: "Seen: tour Signal players", tour_picks: "Seen: tour My picks",
    signin_shown_pick: "Seen: sign-in (save pick)", signin_shown_signals: "Seen: sign-in (signals)", signin_shown_time: "Seen: sign-in (1 min)", whatsnew_shown: "Seen: What's new",
    signals_shown: "Seen: signal tiles", slip_shown: "Seen: FanDuel slip button", pick_shown: "Seen: Over/Under box", bet_shown: "Seen: FanDuel bet buttons", script_shown: "Seen: game script links", share_shown: "Seen: Share", alerts_shown: "Seen: Alerts switch" };
  // Funnels (Michael, 2026-11-16): each step is devices that did it, shown against the first step and the one before.
  // s:"x" = opened screen x; t:"x" = tap/seen event x. A step far below the one before it is something people saw and skipped.
  const FUNNELS = [
    ["Welcome tour", [["Saw Board page", "t", "tour_board"], ["Saw Player pages", "t", "tour_player"], ["Saw Signal players", "t", "tour_slip"], ["Saw My picks", "t", "tour_picks"], ["Tapped Get started", "t", "tour_start"]], [["Skip on Board", "tour_skip_board"], ["Skip on Player pages", "tour_skip_player"], ["Skip on Signal players", "tour_skip_slip"], ["Opened tour by link", "tour_open"]]],
    ["Board to player", [["Opened Board", "s", "board"], ["Used name search", "t", "board_search"], ["Opened a player from Board", "t", "open_board"], ["Opened Player page", "s", "player"]], [["Week chip", "week_pick"], ["Game chip", "game_chip"], ["Search X", "search_clear"]]],
    ["Player page", [["Opened Player page", "s", "player"], ["Saw Over/Under box", "t", "pick_shown"], ["Saved a pick", "t", "pick"], ["Saw FanDuel bet buttons", "t", "bet_shown"], ["Tapped a FanDuel bet", "t", "bet_fd"]], [["Saw game script links", "script_shown"], ["Opened game script", "game_script"], ["Saw Share", "share_shown"], ["Tapped Share", "share"]]],
    ["Signals to FanDuel slip", [["Opened Signals", "s", "search"], ["Saw signal tiles", "t", "signals_shown"], ["Tapped a signal tile", "t", "signal_tile"], ["Saw FanDuel slip button", "t", "slip_shown"], ["Tapped FanDuel slip button", "t", "slip_tap"]], [["Changed time scope", "signal_scope"], ["Checked a signal player", "signal_check"], ["Check all / none", "signal_checkall"], ["Opened a player from Signals", "open_signals"]]],
    ["Replay animation (NFL)", [["Opened Player page", "s", "player"], ["Opened a replay", "t", "replay_open"], ["Pressed ↻ Replay again", "t", "replay_again"]], [["Tapped GIF", "replay_gif"]]],
    ["Sign-in pop-ups", [["Saw sign-in (save pick)", "t", "signin_shown_pick"], ["Saw sign-in (signals)", "t", "signin_shown_signals"], ["Saw sign-in (1 minute)", "t", "signin_shown_time"], ["Started sign-in", "t", "signin_start"], ["Signed in", "t", "signin_done"]], [["Not now", "signin_later"], ["Closed with x/outside", "signin_closed"]]],
    ["What's new pop-up", [["Saw What's new", "t", "whatsnew_shown"], ["Tapped its button", "t", "whatsnew_go"], ["Tapped Got it", "t", "whatsnew_ok"]], [["Closed with x/outside", "whatsnew_closed"]]],
  ];
  const TABNAMES = ["tab_board", "tab_search", "tab_leads", "tab_defense", "tab_picks", "tab_arb", "tab_guide"];
  const detailText = (name, d) => {
    if (!d) return "";
    if (name === "player" || name === "share" || name === "updates" || name === "pick_remove") return playerName(d.split("|").pop());
    if (name === "replay_open" || name === "replay_again" || name === "replay_gif") { const [pid, g] = d.split("|"); return `${playerName(pid)}${g ? " · " + g : ""}`; }
    if (name === "pick" || name === "bet_fd") { const [side, mk, pid] = d.split("|"); return `${side === "o" ? "Over" : side === "u" ? "Under" : side} · ${mk} · ${playerName(pid)}`; }
    return d;
  };

  async function load(keep) {
    if (!ACC() || !ACC().signedIn() || AD.loading) return;
    AD.loading = true; AD.err = ""; AD.denied = false; if (!keep) rerender();
    // h is the same traffic call reaching 7 days further back, so the first bars also have a full 7-day average.
    const days = AD.days;
    const [t, u, h] = await Promise.all([
      ACC().db("/rest/v1/rpc/admin_traffic", { method: "POST", body: { p_days: AD.days, p_include_admins: AD.incl }, ...RD }),
      ACC().db("/rest/v1/rpc/admin_users", { method: "POST", body: {}, ...RD }),
      days > 7 ? ACC().db("/rest/v1/rpc/admin_traffic", { method: "POST", body: { p_days: days + 7, p_include_admins: AD.incl }, ...RD }) : null,
    ]);
    AD.loading = false; AD.loadedFor = `${ACC().user().id}|${AD.days}|${AD.incl}`;
    if ((!t.ok || !u.ok) && keep && AD.traffic && !AD.denied && ![t, u].some((x) => x.status === 401 || x.status === 403)) { rerender(); return; } // background refresh failed: keep showing the earlier numbers
    if (!t.ok || !u.ok) {
      const e = (!t.ok ? t : u);
      if (/not allowed|permission|42501|404/i.test(`${e.error} ${e.status}`)) AD.denied = true; else AD.err = e.error || "Couldn't load.";
      AD.traffic = null; AD.users = null;
    } else { AD.history = h && h.ok ? h.data.per_day || [] : null; AD.traffic = t.data; AD.users = u.data || []; AD.loadedAt = Date.now(); }
    rerender();
  }
  async function loadActivity(uid) {
    AD.sel = uid; AD.activity = null; AD.actErr = ""; rerender();
    const r = await ACC().db("/rest/v1/rpc/admin_user_activity", { method: "POST", body: { p_user: uid }, ...RD });
    if (AD.sel !== uid) return;
    if (r.ok) AD.activity = r.data || []; else AD.actErr = r.error || "Couldn't load.";
    rerender();
  }
  function rerender() { if ((location.hash || "").startsWith("#/admin") && typeof window.render === "function") window.render(); }
  // Verify Results-only research access using the same server-enforced admin RPC.
  // A signed-in account alone never grants access, and localStorage cannot grant it.
  const RA = { userId: null, allowed: false, pending: false, checked: false };
  function isResearchAdmin() {
    const acc = ACC(), uid = acc?.signedIn() ? acc.user()?.id : null;
    if (!uid) return false;
    if (RA.userId !== uid) { RA.userId=uid; RA.allowed=false; RA.checked=false; RA.pending=false; }
    if (!RA.checked && !RA.pending) {
      RA.pending=true;
      acc.db("/rest/v1/rpc/admin_users", { method:"POST", body:{} })
        .then((r) => {
          // Only a successful, server-authorized RPC establishes admin status.
          if (RA.userId === uid) { RA.allowed=!!r?.ok; RA.checked=true; }
        })
        .catch(() => { if (RA.userId === uid) { RA.allowed=false; RA.checked=true; } })
        .finally(() => {
          if (RA.userId !== uid) return;
          RA.pending=false;
          if ((location.hash || "").startsWith("#/leads") && typeof render === "function") render();
        });
    }
    return RA.checked && RA.allowed;
  }

  // ---------- pieces ----------
  const card = (label, value, sub) => `<div class="ad-card"><div class="ad-l">${esc(label)}</div><div class="ad-v">${value}</div>${sub ? `<div class="ad-s">${sub}</div>` : ""}</div>`;
  // Visitors per day: the whole period fits the screen width, with a 7-day average on 30 and 90 days.
  // The database only returns days that had visits, so quiet days are filled in as 0 here.
  const DAY_MS = 864e5;
  const md = (iso) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" });
  // Michael, 2026-12-12: Dec 1 was inflated by his own test browsers (no ?me=1), so it shows Dec 2's visitor count.
  // Display only: the stored visits are unchanged.
  function fixDec1(list) {
    const b = list && list.find((x) => x.day === "2026-12-02");
    return b ? list.map((x) => (x.day === "2026-12-01" && x.devices > b.devices ? { ...x, devices: b.devices, adjusted: true } : x)) : list;
  }
  function series(perDay, days, history) {
    perDay = fixDec1(perDay); history = fixDec1(history);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const end = Date.parse(today + "T12:00:00Z");
    const iso = (back) => new Date(end - back * DAY_MS).toISOString().slice(0, 10);
    const shown = new Map(perDay.map((x) => [x.day, x]));
    const past = new Map((history || []).map((x) => [x.day, x.devices]));
    // No average until there are 7 days since the first recorded visit, so days before tracking don't count as 0.
    const first = history && history.length ? history.map((x) => x.day).sort()[0] : null;
    return Array.from({ length: days }, (_, i) => {
      const back = days - 1 - i, day = iso(back), x = shown.get(day);
      let avg = null;
      if (first && iso(back + 6) >= first) { let sum = 0; for (let k = 0; k < 7; k++) sum += past.get(iso(back + k)) || 0; avg = sum / 7; }
      return { day, adjusted: !!(x && x.adjusted), devices: x ? x.devices : 0, views: x ? x.views : 0, secs: x ? x.secs : 0, avg };
    });
  }
  const barText = (x) => `${md(x.day)}: ${x.devices} visitors${x.adjusted ? " (set to 12/2's count)" : ""}, ${x.views} screen views, ${dur(x.secs)}${x.avg == null ? "" : `, 7-day avg ${x.avg.toFixed(1)}`}`;
  function bars(perDay, days, history) {
    if (!perDay.length) return `<p class="muted small">No visits recorded in this period yet.</p>`;
    const rows = series(perDay, days, history), n = rows.length, week = n <= 7, withAvg = !week;
    const max = Math.max(1, ...rows.map((x) => Math.max(x.devices, x.avg || 0)));
    const at = (i) => ((i + 0.5) / n) * 100;
    const cols = rows.map((x) => `<button type="button" class="ad-bar" data-adbar="${esc(barText(x))}" title="${esc(barText(x))}" aria-label="${esc(barText(x))}">${week ? `<span class="ad-bn">${x.devices}</span>` : ""}<i style="height:${(x.devices / max) * 100}%"></i></button>`).join("");
    const pts = rows.map((x, i) => (x.avg == null ? null : `${at(i).toFixed(2)},${(100 - (x.avg / max) * 100).toFixed(2)}`)).filter(Boolean).join(" ");
    const line = withAvg && pts ? `<svg class="ad-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>` : "";
    const step = week ? 1 : Math.ceil(n / 5);
    const labels = rows.map((x, i) => ((n - 1 - i) % step ? "" : `<span style="left:${at(i)}%">${md(x.day)}</span>`)).join("");
    const note = !withAvg ? "" : !history ? " The 7-day average couldn't load; tap Refresh." : !pts ? " The 7-day average needs 7 days of visits." : "";
    return `<div class="ad-key small muted"><span><b class="ad-k1"></b>Visitors</span>${line ? `<span><b class="ad-k2"></b>7-day average</span>` : ""}${week ? "" : `<span class="ad-peak">Top of chart: ${Math.round(max)}</span>`}</div>
      <div class="ad-chart ${week ? "wk" : n > 30 ? "dense" : ""}" role="group" aria-label="Visitors per day">
        <div class="ad-plot">${cols}${line}</div><div class="ad-axis">${labels}</div></div>
      <p class="muted small" id="ad-pick">Tap a bar for that day's numbers. Today is still in progress.${note}</p>`;
  }
  const table = (head, rows) => `<div class="ad-tw"><table class="ad-t"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${head.length}" class="muted">None yet</td></tr>`}</tbody></table></div>`;

  function funnelsHtml(t) {
    const tapDev = {}; (t.taps_by_name || []).forEach((s) => { tapDev[s.name] = s.devices; });
    const scrDev = {}; (t.screens || []).forEach((s) => { scrDev[s.name] = s.devices; });
    const dv = (kind, name) => (kind === "s" ? scrDev[name] : tapDev[name]) || 0;
    const vis = t.devices || 0;
    const pct = (n, d) => (d ? Math.round((n / d) * 100) + "%" : "—");
    const bar = (n, d) => `<span class="fn-bar"><i style="width:${d ? Math.max(n ? 2 : 0, Math.round((n / d) * 100)) : 0}%"></i></span>`;
    const cards = FUNNELS.map(([title, steps, extras]) => {
      const first = dv(steps[0][1], steps[0][2]);
      let prev = null;
      const rows = steps.map(([label, kind, name]) => {
        const n = dv(kind, name);
        const row = `<tr><td>${esc(label)}</td><td class="num">${fmtN(n)}</td><td class="num">${pct(n, first)}</td><td class="num">${prev == null ? "" : pct(n, prev)}</td><td>${bar(n, first)}</td></tr>`;
        prev = n; return row;
      });
      const ex = (extras || []).map(([label, name]) => `<tr><td class="muted">${esc(label)}</td><td class="num">${fmtN(tapDev[name] || 0)}</td><td class="num muted">${pct(tapDev[name] || 0, first)}</td><td></td><td></td></tr>`);
      return `<div class="panel"><h3>${esc(title)}</h3><div class="body">${table(["Step (visitors)", "Devices", "of first", "of previous", ""], rows.concat(ex))}</div></div>`;
    }).join("");
    // Reach: every tracked button/tab against all visitors; zero = nobody tapped it in this period.
    const reachNames = Object.keys(TAP).filter((k) => !/^(tour_(board|player|slip|picks)|signin_shown|whatsnew_shown|signals_shown|slip_shown|pick_shown|bet_shown|script_shown|share_shown|alerts_shown)/.test(k));
    const reach = reachNames.map((k) => [k, tapDev[k] || 0]).sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0]))
      .map(([k, n]) => `<tr${n ? "" : ' class="fn-zero"'}><td>${esc(TAP[k])}</td><td class="num">${fmtN(n)}</td><td class="num">${pct(n, vis)}</td><td>${n ? "" : "never tapped"}</td></tr>`);
    const tabs = TABNAMES.map((k) => [k, tapDev[k] || 0]);
    return `<h2 class="gsec">Funnels</h2>
      <p class="muted small">Devices = distinct browsers. "Saw" steps are recorded the first time something appears on a screen; a big drop to the next step means people saw it and didn't tap it. Tracking of these started when this version shipped, so earlier days read 0.</p>
      <div class="ad-grid">${cards}</div>
      <div class="panel"><h3>Reach: every tracked tap vs. all visitors (least tapped first)</h3><div class="body">${table(["Button / tab", "Devices", "of visitors", ""], reach)}</div></div>`;
  }

  function dashboard() {
    const t = AD.traffic, users = AD.users || [];
    const since = Date.now() - AD.days * 864e5;
    const newUsers = users.filter((u) => new Date(u.created_at).getTime() >= since).length;
    const avg = t.views ? t.view_secs / t.views : 0;
    const chips = [7, 30, 90].map((d) => `<button class="gchip ${AD.days === d ? "on" : ""}" data-addays="${d}">${d} days</button>`).join("");
    const screens = (t.screens || []).map((s) => `<tr><td>${esc(SCREEN[s.name] || s.name)}</td><td class="num">${fmtN(s.views)}</td><td class="num">${fmtN(s.devices)}</td><td class="num">${dur(s.secs)}</td><td class="num">${dur(s.views ? s.secs / s.views : 0)}</td></tr>`);
    // "Seen:" rows are impressions (something appeared on screen), not button presses, so they get their own table.
    const isSeen = (n) => /^Seen: /.test(TAP[n] || "");
    const taps = (t.taps_by_name || []).filter((s) => !isSeen(s.name)).map((s) => `<tr><td>${esc(TAP[s.name] || s.name)}</td><td class="num">${fmtN(s.count)}</td><td class="num">${fmtN(s.devices)}</td></tr>`);
    const seen = (t.taps_by_name || []).filter((s) => isSeen(s.name)).map((s) => `<tr><td>${esc((TAP[s.name] || s.name).replace(/^Seen: /, ""))}</td><td class="num">${fmtN(s.count)}</td><td class="num">${fmtN(s.devices)}</td></tr>`);
    const players = (t.players || []).map((s) => `<tr><td><a href="#/player/${esc(s.id)}">${esc(playerName(s.id))}</a></td><td class="num">${s.visitors == null ? "—" : fmtN(s.visitors)}</td><td class="num">${fmtN(s.visits ?? s.views)}</td><td class="num">${dur(s.secs)}</td></tr>`);
    const plats = (t.platforms || []).map((s) => `<tr><td>${esc(s.platform)}${s.home_screen ? " · home-screen app" : ""}</td><td class="num">${fmtN(s.devices)}</td></tr>`);
    const urows = users.map((u) => `<tr class="ad-u ${AD.sel === u.user_id ? "on" : ""}" data-aduser="${esc(u.user_id)}" tabindex="0">
      <td>${esc(u.email)}</td><td>${esc(u.provider)}</td><td>${day(u.created_at)}</td><td>${when(u.last_active || u.last_sign_in_at)}</td>
      <td class="num">${fmtN(u.picks)}</td><td class="num">${fmtN(u.views)}</td><td class="num">${dur(u.view_secs)}</td><td class="num">${fmtN(u.taps)}</td><td>${u.age_confirmed ? "✓" : "—"}</td></tr>`);
    let act = "";
    if (AD.sel) {
      const u = users.find((x) => x.user_id === AD.sel);
      const rows = (AD.activity || []).map((e) => `<tr><td>${when(e.at)}</td><td>${e.kind === "view" ? esc(SCREEN[e.name] || e.name) : esc(TAP[e.name] || e.name)}</td><td>${esc(detailText(e.name, e.detail))}</td><td class="num">${e.kind === "view" ? dur(e.secs) : ""}</td></tr>`);
      act = `<div class="panel"><h3>Recent activity · ${esc(u ? u.email : "")} <button class="ad-x" id="ad-close" aria-label="Close">✕</button></h3><div class="body">
        ${AD.actErr ? `<p class="pk-err small">${esc(AD.actErr)}</p>` : AD.activity ? table(["When", "Screen / tap", "Detail", "Time"], rows) : `<p class="muted small">Loading…</p>`}
        <p class="muted small">Latest 200 events.</p></div></div>`;
    }
    return `<div class="ad">
      ${tabsBar()}
      <div class="ad-head"><h2>Stix admin</h2><div class="ad-chips">${chips}<button id="ad-refresh">Refresh</button>
        <label class="ad-incl"><input type="checkbox" id="ad-incl" ${AD.incl ? "checked" : ""}> Include my activity</label></div></div>
      <p class="muted small ad-note">${AD.incl ? "Traffic includes admin accounts (you)." : "Traffic leaves out admin accounts (you), including what a device did before you signed in on it."}</p>
      <div class="ad-cards">
        ${card("Visitors", fmtN(t.devices), "browsers / devices")}
        ${card("Signed-in users active", fmtN(t.active_users), `${fmtN(t.signed_in_devices)} of ${fmtN(t.devices)} devices signed in`)}
        ${card("Accounts", fmtN(users.length), `${fmtN(newUsers)} new in ${AD.days} days`)}
        ${card("Screen views", fmtN(t.views), `avg ${dur(avg)} each`)}
        ${card("Time in app", dur(t.view_secs), "visible time")}
        ${card("Taps", fmtN(t.taps), "tracked buttons")}
      </div>
      <div class="panel"><h3>Visitors per day</h3><div class="body">${bars(t.per_day || [], AD.days, AD.history)}</div></div>
      <div class="panel"><h3>Devices</h3><div class="body">${table(["Device", "Visitors"], plats)}</div></div>
      <div class="panel"><h3>Users (${fmtN(users.length)})</h3><div class="body">
        ${table(["Email", "Sign-in", "Joined", "Last active", "Picks", "Views", "Time", "Taps", "21+"], urows)}
        <p class="muted small">Tap a user to see their recent activity. Views, time and taps are all-time (kept 6 months).</p></div></div>
      ${act}
      <div class="ad-grid">
        <div class="panel"><h3>Screens</h3><div class="body">${table(["Screen", "Views", "Visitors", "Total time", "Avg"], screens)}</div></div>
        <div class="panel"><h3>Taps (buttons pressed)</h3><div class="body">${table(["Button", "Taps", "Visitors"], taps)}</div></div>
        <div class="panel"><h3>Seen (shown on screen, not tapped)</h3><div class="body">${table(["What appeared", "Times shown", "Visitors"], seen)}<p class="muted small">Compare with Taps above: shown but not tapped means people saw it and skipped it.</p></div></div>
        <div class="panel"><h3>Most-viewed players</h3><div class="body">${table(["Player", "Visitors", "Visits", "Time"], players)}<p class="muted small">Ranked by visitors (devices), then visits. A visit = a look at the player 30+ min after the last one on the same device, so switching apps and back isn't counted again.</p></div></div>
      </div>
      ${funnelsHtml(t)}
      <p class="muted small">Last ${AD.days} days, Central time. Time on screen counts only while Stix is visible and can be undercounted when an iPhone app is closed. Browsers opened once with <code>?me=1</code> aren't tracked.
        Anonymous page counts are also in <a href="https://sharpstix.goatcounter.com" target="_blank" rel="noopener">GoatCounter</a>.</p>
    </div>`;
  }

  // ---------- Tweet plan tab ----------
  const tabsBar = () => `<div class="ad-tabs"><button class="gchip ${AD.tab === "traffic" ? "on" : ""}" data-adtab="traffic">Traffic &amp; users</button><button class="gchip ${AD.tab === "tweets" ? "on" : ""}" data-adtab="tweets">Tweet plan</button><button class="gchip ${AD.tab === "logs" ? "on" : ""}" data-adtab="logs">Pulls &amp; runs</button><button class="gchip ${AD.tab === "flags" ? "on" : ""}" data-adtab="flags">Line flags</button></div>`;

  // ---------- Line flags tab (pipeline/line_flags.py): results of lines the pop-up calls high or low. Admin only: the rows
  // live in the signal_research table and only admin_signal_research() returns them. High lines are scored as Unders, low
  // lines as Overs.
  const LF = { rows: null, err: "", loading: false, at: 0, use: "first", week: null };
  const LF_MK = { pass_yds: "Pass", rec_yds: "Rec", rush_yds: "Rush" };
  async function loadFlags() {
    if (LF.loading) return;
    LF.loading = true; LF.err = "";
    const r = await ACC().db("/rest/v1/rpc/admin_signal_research", { method: "POST", body: {}, ...RD });
    LF.loading = false; LF.at = Date.now();
    if (r.ok) LF.rows = (((r.data || []).find((x) => x.id === "line_flags") || {}).body || {}).rows || [];
    else LF.err = /not allowed|42501/i.test(`${r.error} ${r.status}`) ? "This is only for Stix admins." : r.error || "Couldn't load.";
    rerender();
  }
  // Record and units (one unit a line, at the price saved) for lines at least `cut` yards off, on one side.
  function lfRecord(rows, sign, cut) {
    const k = LF.use, bet = sign > 0 ? "Under" : "Over", col = sign > 0 ? "under" : "over";
    const got = rows.filter((r) => ["Over", "Under", "Push"].includes(r[`${k}_result`]) && sign * r[`${k}_gap`] >= cut);
    let w = 0, l = 0, p = 0, units = 0;
    for (const r of got) {
      const res = r[`${k}_result`], price = r[`${k}_${col}`];
      if (res === "Push") { p++; continue; }
      if (res === bet) { w++; if (price) units += price > 0 ? price / 100 : 100 / -price; }
      else { l++; if (price) units -= 1; }
    }
    return got.length ? `${w}-${l}${p ? `-${p}` : ""} <span class="muted">${units >= 0 ? "+" : "\u2212"}${Math.abs(units).toFixed(1)}u</span>` : "\u2014";
  }
  function flagsPage() {
    if (!LF.loading && Date.now() - LF.at > STALE_MS) setTimeout(loadFlags, 0);
    const head = `<div class="ad">${tabsBar()}<div class="ad-head"><h2>Line flags</h2><div class="ad-chips">
      <button class="gchip ${LF.use === "first" ? "on" : ""}" data-lfuse="first">First seen</button><button class="gchip ${LF.use === "last" ? "on" : ""}" data-lfuse="last">At kickoff</button></div></div>`;
    if (LF.err) return `${head}<p class="small pk-err">${esc(LF.err)}</p></div>`;
    if (!LF.rows) return `${head}<p class="muted pad">Loading\u2026</p></div>`;
    const rows = LF.rows, k = LF.use;
    const graded = rows.filter((r) => r.last_result && r.last_result !== "Void").length;
    const weeks = [...new Set(rows.map((r) => r.week))].sort((a, b) => a - b);
    const wk = weeks.includes(LF.week) ? LF.week : weeks[weeks.length - 1];
    const record = [5, 8, 12].map((c) => `<tr><td>${c}+ yds</td><td class="num">${lfRecord(rows, 1, c)}</td><td class="num">${lfRecord(rows, -1, c)}</td></tr>`);
    const list = rows.filter((r) => r.week === wk).sort((a, b) => Math.abs(b[`${k}_gap`]) - Math.abs(a[`${k}_gap`])).map((r) => {
      const gap = r[`${k}_gap`], res = r[`${k}_result`];
      return `<tr><td>${esc(r.player)}<div class="muted small">${LF_MK[r.market] || esc(r.market)}${r.new_role ? " \u00b7 new role" : r.fill_in ? " \u00b7 fill-in" : ""}</div></td>
        <td class="num">${esc(r[`${k}_line`])}</td><td class="num">${gap > 0 ? "+" : "\u2212"}${Math.round(Math.abs(gap))}${r[`${k}_flag`] ? " \u25a0" : ""}</td>
        <td class="num">${res ? `${res === "Void" ? "" : `${esc(r.act)} `}${res}` : "\u2014"}</td></tr>`;
    });
    return `${head}
      <p class="muted small">${fmtN(rows.length)} lines saved, ${fmtN(graded)} graded. Only admins can see this.</p>
      <div class="panel"><h3>Record</h3><div class="body">${table(["Gap", "High, on Under", "Low, on Over"], record)}</div></div>
      <div class="ad-chips">${weeks.map((w) => `<button class="gchip ${w === wk ? "on" : ""}" data-lfweek="${w}">Week ${w}</button>`).join("")}</div>
      <div class="panel"><h3>Lines</h3><div class="body">${table(["Player", "Line", "Gap", "Result"], list)}
        <p class="muted small">Gap: yards above (+) or below what the facts support. \u25a0 = the pop-up showed the high or low box.</p></div></div></div>`;
  }
  async function loadTweets(keep) {
    if (!ACC() || !ACC().signedIn() || TP.loading) return;
    TP.loading = true; TP.err = ""; if (!keep) rerender();
    const r = await ACC().db("/rest/v1/rpc/admin_tweet_plan", { method: "POST", body: {}, ...RD });
    TP.loading = false;
    if (r.ok) { TP.data = r.data; TP.loadedAt = Date.now(); if (!keep) TP.imgs = {}; if (/^Couldn.t refresh/.test(TP.msg)) TP.msg = ""; }
    else if (keep && TP.data) TP.msg = "Couldn't refresh (no connection?). Showing what was loaded earlier.";
    else TP.err = /404|42501|not allowed/i.test(`${r.error} ${r.status}`) ? "The tweet plan isn't set up in the database yet (run supabase/015_tweet_plan.sql)." : (r.error || "Couldn't load.");
    rerender();
  }
  async function loadDraftImages(k) {
    if (TP.imgs[k] !== undefined) return; TP.imgs[k] = null;
    const r = await ACC().db("/rest/v1/rpc/admin_tweet_draft_images", { method: "POST", body: { p_slot_key: k }, ...RD });
    TP.imgs[k] = r.ok ? (r.data || []) : []; rerender();
  }
  async function markPosted(k, posted) {
    TP.busy = k; TP.msg = ""; rerender();
    const r = await ACC().db("/rest/v1/rpc/admin_tweet_mark_posted", { method: "POST", body: { p_slot_key: k, p_posted: posted } });
    TP.busy = "";
    if (r.ok) { TP.data = null; TP.msg = posted ? "Marked posted." : "Posted mark removed."; loadTweets(); }
    else { TP.msg = `Couldn't update: ${/404|42501|not allowed/i.test(`${r.error} ${r.status}`) ? "run supabase/016_tweet_drafts.sql first" : (r.error || "try again")}`; rerender(); }
  }
  function tpImgFile(k, i) {
    const x = (TP.imgs[k] || [])[i]; if (!x) return null;
    const bin = atob(x.data), u8 = new Uint8Array(bin.length); for (let n = 0; n < bin.length; n++) u8[n] = bin.charCodeAt(n);
    return new File([u8], x.name || `tweet-${i + 1}.png`, { type: x.mime || "image/png" });
  }
  async function tpImgAct(kind, key) {
    const [k, i] = key.split("|"), f = tpImgFile(k, +i), box = document.querySelector(`[data-tpimgmsg="${key}"]`);
    const say = (t) => { if (box) box.textContent = t; };
    if (!f) { say("Image not loaded yet."); return; }
    try {
      if (kind === "share") {
        if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f] }); say("Choose Save Image to put it in Photos."); }
        else say("Sharing isn't available here. Press and hold the image to save it.");
      } else if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({ [f.type]: f })]); say("Image copied. Paste it into the X post.");
      } else say("Copy isn't available here. Press and hold the image and choose Copy.");
    } catch (e) { if (e && e.name !== "AbortError") say("Couldn't do that here. Press and hold the image to save or copy it."); }
  }
  const tpChangeCount = () => Object.values(TP.edits).reduce((n, f) => n + Object.keys(f).length, 0) + TP.adds.length + Object.keys(TP.dels).length;
  const tpBase = (row, f) => { const v = row[f]; return f === "post_time" && v ? String(v).slice(0, 5) : (v ?? ""); };
  function tweetsPage() {
    if (!TP.data && !TP.loading && !TP.err) setTimeout(loadTweets, 0);
    if (TP.err) return `<div class="ad">${tabsBar()}<div class="panel ac"><h3>Tweet plan</h3><div class="body"><p class="small pk-err">${esc(TP.err)}</p><button id="tp-reload">Try again</button></div></div></div>`;
    if (!TP.data) return `<div class="ad">${tabsBar()}<p class="muted pad">Loading tweet plan…</p></div>`;
    // Chronological: by saved date, then time; undated rows last, ties keep the database's slot order.
    const plan = (TP.data.plan || []).slice().sort((x, y) => (x.post_date ? 0 : 1) - (y.post_date ? 0 : 1) || String(x.post_date || "").localeCompare(String(y.post_date || "")) || String(x.post_time || "").localeCompare(String(y.post_time || "")) || (x.sort_order || 0) - (y.sort_order || 0));
    const reqs = TP.data.requests || [];
    const pending = {};
    const pendAdds = [];
    reqs.filter((q) => q.status === "pending").forEach((q) => (q.changes || []).forEach((c) => {
      if (c.op === "add") pendAdds.push(c); else if (c.op === "delete") pending[c.slot_key] = Object.assign(pending[c.slot_key] || {}, { delete: true }); else pending[c.slot_key] = Object.assign(pending[c.slot_key] || {}, c.fields);
    }));
    const dirty = (r, f) => !!(TP.edits[r.slot_key] && f in TP.edits[r.slot_key]);
    const val = (r, f) => dirty(r, f) ? TP.edits[r.slot_key][f] : tpBase(r, f);
    const ctl = (r, f, label, extra) => `class="tp-in ${dirty(r, f) ? "dirty" : ""}" data-tpk="${esc(r.slot_key)}" data-tpf="${f}" aria-label="${label} for ${esc(r.slot)}" ${extra || ""}`;
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const fmtD = (d) => { if (!d) return "No date"; const t = new Date(d + "T12:00:00"); return t.toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" }); };
    const fmtT = (t) => { if (!t) return ""; const [h, m] = String(t).split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
    const stCls = (s) => ({ "Scheduled on X": "st-x", "Posted": "st-p", "Drafted (chat only)": "st-d", "Failed / skipped": "st-f", "Manual": "st-m" }[s] || "st-n");
    const isPast = (r) => (r.post_date && r.post_date < today) || r.status === "Posted";
    const upcoming = plan.filter((r) => !isPast(r) || TP.open[r.slot_key] || TP.edits[r.slot_key]), earlier = plan.filter((r) => !upcoming.includes(r));
    const drafts = TP.data.drafts || {};
    const draftBlock = (r) => {
      const d = drafts[r.slot_key], k = r.slot_key, posted = r.status === "Posted";
      if (!d) return `<div class="tp-draft tp-wide"><div class="tp-dh">Draft</div><div class="muted small">No draft saved yet. Claude saves the text and screenshots here when its task runs.</div>${markBtn(r, posted)}</div>`;
      setTimeout(() => loadDraftImages(k), 0);
      const im = TP.imgs[k];
      const thumbs = im === undefined || im === null ? `<div class="muted small">Loading images…</div>` : im.map((x, i) => { const src = `data:${esc(x.mime)};base64,${esc(x.data)}`; return `<figure class="tp-img"><img src="${src}" alt="Screenshot ${i + 1} for ${esc(r.slot)}"><div class="tp-acts"><button class="tp-markbtn" data-tpshare="${esc(k)}|${i}">Save / share</button><button data-tpcopyimg="${esc(k)}|${i}">Copy image</button><a class="tp-dl" href="${src}" download="${esc(x.name || `${r.slot}-${i + 1}.png`)}">Download</a></div><div class="muted small" data-tpimgmsg="${esc(k)}|${i}"></div></figure>`; }).join("");
      return `<div class="tp-draft tp-wide"><div class="tp-dh">Draft <span class="muted small">saved ${esc(when(d.saved_at))}</span></div>
        <pre class="tp-body" id="tp-body-${esc(k)}">${esc(d.body)}</pre>
        <div class="tp-acts"><button class="tp-copy" data-tpcopy="${esc(k)}">${TP.copied === k ? "Copied" : "Copy text"}</button><span class="muted small">${[...d.body].length} characters</span></div>
        ${d.image_count ? `<div class="tp-imgs">${thumbs}</div>` : `<div class="muted small">No images saved.</div>`}${markBtn(r, posted)}</div>`;
    };
    const markBtn = (r, posted) => `<div class="tp-acts">${posted ? `<span class="tp-st st-p">Posted</span><button data-tpmark="${esc(r.slot_key)}" data-posted="0" ${TP.busy ? "disabled" : ""}>Undo posted</button>` : `<button class="tp-markbtn" data-tpmark="${esc(r.slot_key)}" data-posted="1" ${TP.busy ? "disabled" : ""}>${TP.busy === r.slot_key ? "Saving…" : "Mark posted"}</button>`}${!posted && r.x_time ? `<span class="muted small">Already on X for ${esc(r.x_time)}; posting it again would duplicate it.</span>` : ""}</div>`;
    const card = (r) => {
      const open = !!TP.open[r.slot_key], st = val(r, "status"), gone = TP.dels[r.slot_key], edited = !!TP.edits[r.slot_key];
      const sel = `<select ${ctl(r, "status", "Status")}>${TP_STATUS.map((o) => `<option ${o === st ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
      const pe = pending[r.slot_key];
      const flag = gone ? `<span class="tp-flag">Will delete</span>` : pe ? `<span class="tp-flag">${pe.delete ? "Claude deleting" : "Claude working"}</span>` : edited ? `<span class="tp-flag">Edited</span>` : "";
      const info = [r.data_ready ? `Data first available: ${esc(r.data_ready)}` : "", r.draft_run ? `Draft run: ${esc(r.draft_run)}` : "", `On X: ${esc(r.x_time || "not scheduled")}`, r.last_result ? `Claude: ${esc(r.last_result)}` : ""].filter(Boolean).map((x) => `<div>${x}</div>`).join("");
      return `<div class="tp-card ${open ? "open" : ""} ${gone ? "tp-gone" : ""} ${isPast(r) ? "tp-past" : ""}">
        <button class="tp-sum" data-tpopen="${esc(r.slot_key)}" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"} ${esc(r.slot)}">
          <span class="tp-when">${esc(fmtT(val(r, "post_time")) || "—")}</span><span class="tp-slot">${esc(r.slot)}</span><span class="tp-topic">${esc(val(r, "topic"))}</span>${flag}<span class="tp-st ${stCls(st)}">${esc(st)}</span><span class="tp-chev">${open ? "▾" : "▸"}</span></button>
        ${open ? `<div class="tp-det">
          <label class="tp-f tp-wide"><span>Tweet about</span><input ${ctl(r, "topic", "Tweet about")} value="${esc(val(r, "topic"))}"></label>
          <label class="tp-f"><span>Date</span><input type="date" ${ctl(r, "post_date", "Post date")} value="${esc(val(r, "post_date"))}"></label>
          <label class="tp-f"><span>Time (Central)</span><input type="time" ${ctl(r, "post_time", "Post time")} value="${esc(val(r, "post_time"))}"></label>
          <label class="tp-f"><span>Status</span>${sel}</label>
          <div class="tp-f"><span>&nbsp;</span><button class="tp-del ${gone ? "on" : ""}" data-tpdel="${esc(r.slot_key)}" aria-label="Delete tweet ${esc(r.slot)}">${gone ? "Undo delete" : "Delete tweet"}</button></div>
          ${draftBlock(r)}
          <div class="tp-info muted small tp-wide">${info}</div></div>` : ""}</div>`;
    };
    const dayBlocks = (list) => { let out = "", last = null; list.forEach((r) => { const key = r.post_date || r.day_label || ""; if (key !== last) { out += `<div class="tp-dayh">${esc(r.day_label || fmtD(r.post_date))}</div>`; last = key; } out += card(r); }); return out; };
    const rows = dayBlocks(upcoming) + (earlier.length ? `<button class="tp-more" id="tp-past">${TP.showPast ? "Hide" : "Show"} earlier (${earlier.length})</button>${TP.showPast ? dayBlocks(earlier) : ""}` : "");
    const addRows = TP.adds.map((a, i) => `<div class="tp-card open tp-new"><div class="tp-sum tp-sumnew"><span class="tp-slot">New tweet</span><button class="tp-del" data-tpnew-del="${i}">Remove</button></div>
        <div class="tp-det">
          <label class="tp-f tp-wide"><span>Tweet about</span><input class="tp-in dirty" data-tpnew="${i}" data-f="topic" aria-label="New tweet: tweet about" value="${esc(a.topic)}" placeholder="What is this tweet about?"></label>
          <label class="tp-f"><span>Date</span><input type="date" class="tp-in dirty" data-tpnew="${i}" data-f="post_date" aria-label="New tweet: date" value="${esc(a.post_date)}"></label>
          <label class="tp-f"><span>Time (Central)</span><input type="time" class="tp-in dirty" data-tpnew="${i}" data-f="post_time" aria-label="New tweet: time" value="${esc(a.post_time)}"></label></div></div>`).join("");
    const pendAddRows = pendAdds.map((c) => `<div class="tp-card"><div class="tp-sum tp-sumnew"><span class="tp-when">${esc(fmtT((c.fields || {}).post_time) || "—")}</span><span class="tp-slot">New</span><span class="tp-topic">${esc((c.fields || {}).topic || "")}</span><span class="tp-flag">Claude adding</span></div></div>`).join("");
    const n = tpChangeCount();
    return `<div class="ad">${tabsBar()}
      <div class="ad-head"><h2>Tweet plan</h2><div class="ad-chips"><button id="tp-reload">Refresh</button></div></div>
      <p class="muted small ad-note">Tap a tweet to open it, then edit what it is about, its date, time (Central) or status. Press Submit changes to save. Once a draft is ready, open the tweet to copy the text and images, post on X, then tap Mark posted.</p>
      <div class="tp-bar"><button id="tp-submit" class="gchip on" ${n && !TP.sending ? "" : "disabled"}>${TP.sending ? "Sending…" : `Submit changes${n ? ` (${n})` : ""}`}</button><button id="tp-discard" ${n ? "" : "disabled"}>Discard edits</button><span id="tp-msg" class="small ${/^Couldn't|^Not/.test(TP.msg) ? "pk-err" : "muted"}">${esc(TP.msg)}</span></div>
      <div class="tp-list">${rows}${pendAddRows}${addRows}</div><p><button id="tp-add">+ Add a tweet</button></p>
    </div>`;
  }
  function tpUpdateBar() {
    const n = tpChangeCount(), b = document.getElementById("tp-submit"), d = document.getElementById("tp-discard");
    if (b) { b.disabled = !n || TP.sending; b.textContent = `Submit changes${n ? ` (${n})` : ""}`; }
    if (d) d.disabled = !n;
  }
  function tweetsBind() {
    document.querySelectorAll("[data-tpk]").forEach((el) => {
      const on = () => {
        const k = el.dataset.tpk, f = el.dataset.tpf, row = (TP.data.plan || []).find((x) => x.slot_key === k); if (!row) return;
        const base = tpBase(row, f);
        if (el.value === base) { if (TP.edits[k]) { delete TP.edits[k][f]; if (!Object.keys(TP.edits[k]).length) delete TP.edits[k]; } }
        else { (TP.edits[k] = TP.edits[k] || {})[f] = el.value; }
        el.classList.toggle("dirty", el.value !== base); TP.msg = ""; const m = document.getElementById("tp-msg"); if (m) m.textContent = "";
        tpUpdateBar();
      };
      el.addEventListener(el.tagName === "SELECT" ? "change" : "input", on);
    });
    document.querySelectorAll("[data-tpnew]").forEach((el) => el.addEventListener("input", () => { TP.adds[+el.dataset.tpnew][el.dataset.f] = el.value; TP.msg = ""; }));
    document.querySelectorAll("[data-tpnew-del]").forEach((b) => b.addEventListener("click", () => { TP.adds.splice(+b.dataset.tpnewDel, 1); rerender(); }));
    document.querySelectorAll("[data-tpdel]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.tpdel; if (TP.dels[k]) delete TP.dels[k]; else TP.dels[k] = true; rerender(); }));
    document.querySelectorAll("[data-tpopen]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.tpopen; if (TP.open[k]) delete TP.open[k]; else TP.open[k] = true; rerender(); }));
    document.querySelectorAll("[data-tpshare]").forEach((b) => b.addEventListener("click", () => tpImgAct("share", b.dataset.tpshare)));
    document.querySelectorAll("[data-tpcopyimg]").forEach((b) => b.addEventListener("click", () => tpImgAct("copy", b.dataset.tpcopyimg)));
    document.querySelectorAll("[data-tpmark]").forEach((b) => b.addEventListener("click", () => markPosted(b.dataset.tpmark, b.dataset.posted === "1")));
    document.querySelectorAll("[data-tpcopy]").forEach((b) => b.addEventListener("click", async () => {
      const k = b.dataset.tpcopy, d = (TP.data.drafts || {})[k]; if (!d) return;
      try { await navigator.clipboard.writeText(d.body); } catch { const ta = document.createElement("textarea"); ta.value = d.body; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch { /* ignore */ } ta.remove(); }
      TP.copied = k; b.textContent = "Copied"; setTimeout(() => { if (TP.copied === k) { TP.copied = ""; b.textContent = "Copy text"; } }, 2000);
    }));
    const pp = document.getElementById("tp-past"); if (pp) pp.addEventListener("click", () => { TP.showPast = !TP.showPast; rerender(); });
    const ad = document.getElementById("tp-add"); if (ad) ad.addEventListener("click", () => { TP.adds.push({ topic: "", post_date: "", post_time: "" }); rerender(); });
    const rl = document.getElementById("tp-reload"); if (rl) rl.addEventListener("click", () => { TP.data = null; TP.err = ""; TP.msg = ""; loadTweets(); });
    const dc = document.getElementById("tp-discard"); if (dc) dc.addEventListener("click", () => { TP.edits = {}; TP.adds = []; TP.dels = {}; TP.msg = ""; rerender(); });
    const sb = document.getElementById("tp-submit");
    if (sb) sb.addEventListener("click", async () => {
      const changes = Object.entries(TP.edits).filter(([k]) => !TP.dels[k]).map(([slot_key, fields]) => ({ slot_key, fields }));
      Object.keys(TP.dels).forEach((slot_key) => changes.push({ op: "delete", slot_key }));
      for (const a of TP.adds) {
        if (!a.topic.trim()) { TP.msg = "Not sent: every new tweet needs a \"Tweet about\"."; rerender(); return; }
        const fields = { topic: a.topic.trim() }; ["post_date", "post_time"].forEach((f) => { if (a[f]) fields[f] = a[f]; });
        changes.push({ op: "add", slot_key: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), fields });
      }
      if (!changes.length || TP.sending) return;
      TP.sending = true; TP.msg = ""; rerender();
      const r = await ACC().db("/rest/v1/rpc/admin_tweet_submit", { method: "POST", body: { p_changes: changes } });
      TP.sending = false;
      if (r.ok) { TP.edits = {}; TP.adds = []; TP.dels = {}; TP.msg = "Saved."; TP.data = null; loadTweets(); }
      else { TP.msg = `Couldn't send: ${r.error || "try again"}`; rerender(); }
    });
  }

  function view() {
    if (!ACC()) return `<p class="pad">Admin page didn't load. Try refreshing.</p>`;
    if (!ACC().signedIn()) {
      return `<div class="panel ac"><h3>Stix admin</h3><div class="body"><p class="small">Sign in with your admin account.</p>${ACC().googleBlock("ad")}</div></div>`;
    }
    if (AD.tab === "tweets") return tweetsPage(); // the tweet plan no longer waits for the traffic numbers
    if (AD.tab === "flags") return flagsPage();
    const key = `${ACC().user().id}|${AD.days}|${AD.incl}`;
    if (AD.loadedFor !== key && !AD.loading) setTimeout(load, 0);
    if ((AD.loading && !AD.traffic) || AD.loadedFor !== key) return `<p class="muted pad">Loading admin data…</p>`;
    if (AD.denied) return `<div class="panel ac"><h3>Stix admin</h3><div class="body"><p class="small">This page is only for Stix admins. You're signed in as <b>${esc(ACC().user().email)}</b>.</p></div></div>`;
    if (AD.err) return `<div class="panel ac"><h3>Stix admin</h3><div class="body"><p class="small pk-err">${esc(AD.err)}</p><button id="ad-refresh">Try again</button></div></div>`;
    return AD.tab === "tweets" ? tweetsPage() : AD.tab === "logs" ? `${tabsBar()}${viewLog(LIVE)}` : dashboard();
  }
  function bind() {
    document.querySelectorAll("[data-adtab]").forEach((b) => b.addEventListener("click", () => { AD.tab = b.dataset.adtab; try { localStorage.setItem("stix_admin_tab", AD.tab); } catch { /* ignore */ } rerender(); }));
    if (AD.tab === "tweets") { tweetsBind(); return; }
    if (AD.tab === "flags") {
      document.querySelectorAll("[data-lfuse]").forEach((b) => b.addEventListener("click", () => { LF.use = b.dataset.lfuse; rerender(); }));
      document.querySelectorAll("[data-lfweek]").forEach((b) => b.addEventListener("click", () => { LF.week = Number(b.dataset.lfweek); rerender(); }));
      return;
    }
    if (document.getElementById("ad-gis")) ACC().bindGoogle("ad");
    document.querySelectorAll("[data-addays]").forEach((b) => b.addEventListener("click", () => { AD.days = Number(b.dataset.addays); AD.sel = null; load(); }));
    const inc = document.getElementById("ad-incl");
    if (inc) inc.addEventListener("change", () => { AD.incl = inc.checked; try { localStorage.setItem(inclKey, AD.incl ? "1" : "0"); } catch { /* ignore */ } AD.sel = null; load(); });
    document.querySelectorAll("[data-adbar]").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("[data-adbar].on").forEach((x) => x.classList.remove("on"));
      b.classList.add("on"); const p = document.getElementById("ad-pick"); if (p) p.textContent = b.dataset.adbar;
    }));
    const r = document.getElementById("ad-refresh"); if (r) r.addEventListener("click", () => { AD.loadedFor = null; load(); });
    document.querySelectorAll("[data-aduser]").forEach((tr) => {
      const go = () => loadActivity(tr.dataset.aduser);
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
    const x = document.getElementById("ad-close"); if (x) x.addEventListener("click", () => { AD.sel = null; AD.activity = null; rerender(); });
  }
  if (ACC()) ACC().onChange(() => { LF.rows = null; LF.at = 0; LF.err = ""; AD.loadedFor = null; AD.traffic = null; AD.users = null; AD.sel = null; RA.userId=null; RA.checked=false; RA.allowed=false; rerender(); });
  // Fresh numbers every time the admin page is opened (not the ones loaded on an earlier visit).
  window.addEventListener("hashchange", (e) => {
    const was = (e.oldURL || "").includes("#/admin"), now = (location.hash || "").startsWith("#/admin");
    if (now && !was) { AD.loadedFor = null; AD.sel = null; AD.activity = null; }
  });
  // Coming back to the app (or tab) while the admin page is open: refresh only if what is shown is over 2 minutes old,
  // after a short wait so the phone's connection can wake up, and keep showing the old data if the refresh fails.
  let resumeT = null;
  const onAdmin = () => (location.hash || "").startsWith("#/admin") && ACC() && ACC().signedIn();
  function refreshIfStale() {
    if (!onAdmin()) return;
    if (AD.tab === "tweets") { if (!TP.loadedAt || Date.now() - TP.loadedAt > STALE_MS) loadTweets(true); }
    else if (!AD.loadedAt || Date.now() - AD.loadedAt > STALE_MS) load(true);
  }
  document.addEventListener("visibilitychange", () => {
    clearTimeout(resumeT);
    if (document.visibilityState === "visible" && onAdmin()) resumeT = setTimeout(refreshIfStale, 800);
  });
  window.addEventListener("online", () => { clearTimeout(resumeT); resumeT = setTimeout(refreshIfStale, 500); });
  window.STIX_ADMIN = { view, bind, isResearchAdmin };
})();
