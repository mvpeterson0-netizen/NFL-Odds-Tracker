// Team color for the player page glow, icons for the phone tab bar (glass.css). Visual only.
(function () {
  // Approximate team colors, picked to show on a dark background. Typed by hand; not checked against official brand guides.
  const T = { ARI:["#97233F","#FFB612"], ATL:["#A71930","#5a5f66"], BAL:["#4b2a9e","#9E7C0C"], BUF:["#00479c","#C60C30"], CAR:["#0085CA","#5a6b78"],
    CHI:["#C83803","#1d3a6e"], CIN:["#FB4F14","#a8360c"], CLE:["#FF3C00","#5c2e0e"], DAL:["#1d4f9e","#869397"], DEN:["#FB4F14","#1d3a6e"],
    DET:["#0076B6","#B0B7BC"], GB:["#2c6e49","#FFB612"], HOU:["#A71930","#163a6b"], IND:["#1b5fb0","#5a7fb0"], JAX:["#006778","#D7A22A"],
    KC:["#E31837","#FFB81C"], LA:["#1b52c4","#FFA300"], LAC:["#0080C6","#FFC20E"], LV:["#8a9096","#4a4f55"], MIA:["#008E97","#FC4C02"],
    MIN:["#6b3fb0","#FFC62F"], NE:["#1f4a86","#C60C30"], NO:["#b9975b","#6e5a33"], NYG:["#1648a6","#A71930"], NYJ:["#1c7a52","#5a8f75"],
    PHI:["#006f78","#8a9ba0"], PIT:["#FFB612","#8a6a10"], SEA:["#3a7d2c","#1d4a7a"], SF:["#c0101c","#B3995D"], TB:["#D50A0A","#FF7900"],
    TEN:["#3f86d6","#C8102E"], WAS:["#8a2432","#FFB612"] };
  window.STIX_TEAM_COLORS = T; // also read by the outlier pop-up (outlier.js)
  const I = {
    board: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M7.5 9v6M16.5 9v6"/>',
    map: '<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5zM9 4v13.5M15 6.5V20"/>',
    search: '<g fill="currentColor" stroke="none"><rect x="3" y="13" width="4.6" height="8" rx="1.5"/><rect x="9.7" y="8" width="4.6" height="13" rx="1.5"/><rect x="16.4" y="3" width="4.6" height="18" rx="1.5"/></g>',
    picks: '<path d="M4 20C2.5 11 11 2.5 20 4c1.5 9-7 17.5-16 16zM9 15l6-6M9.5 11.5l3 3M11.5 9.5l3 3"/>',
    arb: '<path d="M12 4v16M5 7h14M7 20h10M5 7l-3 6h6zM19 7l-3 6h6z"/>',
    more: '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',
    results: '<path d="M4 6.5l1.5 1.5L8.5 5M4 12.5l1.5 1.5 3-3M4 18.5l1.5 1.5 3-3M12 7h8M12 13h8M12 19h8"/>' };
  const svg = (k) => '<svg class="gl-ic" viewBox="0 0 24 24" aria-hidden="true">' + I[k] + '</svg>';
  document.querySelectorAll("#tabs a").forEach((a) => a.insertAdjacentHTML("afterbegin", svg(a.dataset.tab)));
  document.querySelectorAll("#tabs-cfb a").forEach((a) => a.insertAdjacentHTML("afterbegin", svg(a.dataset.ctab === "signals" ? "search" : a.dataset.ctab)));
  const mb = document.getElementById("more-btn"); if (mb) { mb.innerHTML = svg("more") + '<span>More<span class="gl-plus">+</span></span>'; }
  let last = null;
  // On the Board the color is that of the last team heading to have scrolled under the top bar.
  function boardTeam() {
    const teams = document.querySelectorAll(".gmb-team"), top = document.querySelector("header.top");
    const edge = (top ? top.getBoundingClientRect().bottom : 0) + window.innerHeight * 0.3;
    let t = teams.length ? teams[0].dataset.t : "";
    for (const x of teams) { if (x.getBoundingClientRect().top > edge) break; t = x.dataset.t; }
    return t === "LAR" ? "LA" : t;
  }
  function sync() {
    const el = document.querySelector(".mp-h .mp-info .muted, .ph .chip");
    const cfb = document.body.classList.contains("cfb-on");
    const team = cfb ? "" : el ? el.textContent.split("·")[0].trim() : boardTeam();
    const col = cfb ? document.querySelector("#app [data-glow]") : null; // college player page: cfb.js puts the team color on the header
    const key = col ? col.dataset.glow : T[team] ? team : "";
    if (key === last) return;
    last = key;
    const s = document.body.style;
    if (key) { const c = col ? key : T[key][0]; s.setProperty("--glow", c); s.setProperty("--glow2", c); } else { s.removeProperty("--glow"); s.removeProperty("--glow2"); }
    document.body.classList.toggle("gl-player", !!key);
  }
  new MutationObserver(sync).observe(document.getElementById("app"), { childList: true, subtree: true });
  sync();
  const scrolled = () => { document.body.classList.toggle("gl-scrolled", window.scrollY > 8); if (document.querySelector(".gmb")) sync(); };
  window.addEventListener("scroll", scrolled, { passive: true });
  scrolled();
  // Phone tab bar: keep it out of the sticky header. A fixed bar nested inside a sticky, blurred header
  // can drift up the screen while scrolling on iPhone, so on phones the bar in use (NFL or CFB) lives directly under <body>.
  const hdr = document.querySelector("header.top"), tabs = document.getElementById("tabs"), menu = document.getElementById("more-menu");
  const cfbNav = document.getElementById("tabs-cfb"), phone = window.matchMedia("(max-width: 760px)");
  function place() {
    if (!hdr || !tabs || !menu || !cfbNav) return;
    const b = document.body, out = phone.matches && !b.classList.contains("duo-on"), cfb = b.classList.contains("cfb-on");
    const status = document.getElementById("status");
    if (out && !cfb) { if (cfbNav.parentNode !== hdr) hdr.insertBefore(cfbNav, status); if (tabs.parentNode !== b) { b.appendChild(tabs); b.appendChild(menu); } }
    else {
      if (tabs.parentNode !== hdr) { if (cfbNav.parentNode !== hdr) hdr.insertBefore(cfbNav, status); hdr.insertBefore(tabs, cfbNav); hdr.insertBefore(menu, cfbNav); }
      if (out) { if (cfbNav.parentNode !== b) b.appendChild(cfbNav); }
      else if (cfbNav.parentNode !== hdr) hdr.insertBefore(cfbNav, status);
    }
  }
  new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  (phone.addEventListener ? phone.addEventListener("change", place) : phone.addListener(place));
  // Keyboard guard (2026-12-06): on iPhone, opening the keyboard or a picker (Mortal Locks form, search boxes) can leave the
  // fixed bottom bar stranded mid-screen after it closes. While a field is focused the bar is hidden; when focus leaves, it is
  // shown again after a forced re-layout and a one-pixel scroll nudge so iOS recomputes where "bottom" is.
  const isField = (el) => el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|range)$/.test(el.type || "");
  let kbT = 0, kbAt = 0;
  document.addEventListener("focusin", (e) => { if (isField(e.target) && phone.matches) { clearTimeout(kbT); kbAt = Date.now(); document.body.classList.add("kb-open"); } });
  document.addEventListener("focusout", () => {
    clearTimeout(kbT);
    kbT = setTimeout(() => {
      if (isField(document.activeElement)) return;
      document.body.classList.remove("kb-open");
      [tabs, cfbNav].forEach((n) => { if (n) { n.style.display = "none"; void n.offsetHeight; n.style.display = ""; } });
      const y = window.scrollY; window.scrollTo(0, y + 1); window.scrollTo(0, y);
    }, 250);
  });
  // Stuck-height guard (2026-12-06): after the keyboard closes, iPhone (mostly the Home Screen app) can keep the screen height
  // short, so anything fixed to the bottom, like the tab bar, sits one keyboard-height too high on EVERY page until a reload.
  // We remember the tallest screen height seen while no field was focused (per screen width, so turning the phone resets it).
  // If the height is now shorter by 120 px or more and no field is focused, the shortfall goes into --kb-stuck, and the bottom
  // offsets in glass.css subtract it. Global: it follows the whole app, so every current and future page gets it.
  // Home Screen app: the tallest height seen is also saved on the phone (per screen width), so the right bottom is known even if
  // the app is opened already stuck. In that app anything 30 px or more short counts as stuck; in a Safari tab 120 px (Safari's
  // own toolbar changes the height by about 40 px). Long-press the "Last updated" text for 0.6 s to show or hide the readout.
  const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  let maxH = 0, maxW = 0;
  const lsGet = (k) => { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) {} };
  const dbgOn = () => /[?&]dbg\b/.test(location.search) || lsGet("stix_dbg") === 1;
  function calib() {
    if (!phone.matches) { document.documentElement.style.setProperty("--kb-stuck", "0px"); return; }
    const w = window.innerWidth, h = window.innerHeight, typing = isField(document.activeElement), sa = standalone();
    const key = "stix_maxh_" + w;
    // Bad saved height (2026-12-11): a phone had saved 1278 px as its "tallest screen" (real screen 932), so the bar was pushed 405 px down on every
    // launch, even after a restart. A height taller than the screen is impossible, so it is never saved, and one already saved is thrown away.
    const sh = screen.height || 0, okH = (v) => !sh || v <= sh + 2;
    if (w !== maxW) { maxW = w; maxH = sa ? lsGet(key) : 0; }
    if (!okH(maxH)) { maxH = 0; if (sa) lsSet(key, 0); }
    if (!typing && h > maxH && okH(h)) { maxH = h; if (sa) lsSet(key, h); }
    // Self-heal (2026-12-11): the bar was gone after a half-height sheet (replay GIF share sheet). (1) A shortfall of 45% of the screen or more is a
    // smaller window or sheet, not a keyboard stuck open, so it is ignored (before, the bar was pushed 400+ px below the screen). (2) If the keyboard
    // flag is still on but no field has focus (iPhone can skip the focusout when the field's page is closed), it is cleared.
    const cap = 0.45 * Math.max(maxH, h);
    if (!typing && Date.now() - kbAt > 600 && document.body.classList.contains("kb-open")) document.body.classList.remove("kb-open");
    let off = !typing && maxH - h >= (sa ? 30 : 120) ? maxH - h : 0;
    if (off > cap) off = 0;
    document.documentElement.style.setProperty("--kb-stuck", off + "px");
    // A zero-size fixed probe at bottom:0 shows where the bottom of the "fixed" area really is. If iPhone has shrunk that area
    // (seen: inner 873 but fixed area 528 after the keyboard closed), the bar is moved down by the shortfall. 0 normally.
    let probe = document.getElementById("kb-probe");
    if (!probe) { probe = document.createElement("div"); probe.id = "kb-probe"; probe.setAttribute("aria-hidden", "true"); probe.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:0;visibility:hidden;pointer-events:none"; document.body.appendChild(probe); }
    let dv = typing ? 0 : Math.round(h - probe.getBoundingClientRect().bottom);
    if (dv < 3 || dv > 700) dv = 0; // no 45% cap here: after the keyboard iPhone can strand the fixed area by more than half the screen; a half-height sheet shrinks h too, so dv stays 0
    document.documentElement.style.setProperty("--vv-off", dv + "px");
    if (dbgOn()) dbg(off, sa);
    else { const d = document.getElementById("kb-dbg"); if (d) d.remove(); }
  }
  let worst = null, nSamples = 0;
  function dbg(off, sa) {
    let d = document.getElementById("kb-dbg");
    if (!d) { d = document.createElement("div"); d.id = "kb-dbg"; d.style.cssText = "position:fixed;left:4px;top:calc(env(safe-area-inset-top) + 2px);z-index:99;font:10px/1.2 monospace;color:#fff;background:rgba(0,0,0,.7);padding:2px 4px;pointer-events:none"; document.body.appendChild(d); }
    let p = document.getElementById("kb-log");
    if (!p) { p = document.createElement("pre"); p.id = "kb-log"; p.style.cssText = "position:absolute;left:4px;top:calc(env(safe-area-inset-top) + 26px);z-index:99;margin:0;font:10px/1.25 monospace;color:#fff;background:rgba(0,0,0,.75);padding:3px 5px;white-space:pre-wrap;max-width:92vw;pointer-events:none"; document.body.appendChild(p); }
    const v = window.visualViewport, r = tabs && tabs.getBoundingClientRect();
    const f = (x) => (x == null ? "-" : Math.round(x));
    const line = "inner " + innerHeight + " vv " + f(v && v.height) + " vvTop " + f(v && v.offsetTop) + " vvPage " + f(v && v.pageTop) + " scrollY " + f(scrollY) + " max " + maxH + " stuck " + off + " fixedShort " + document.documentElement.style.getPropertyValue("--vv-off") + " probe " + f((document.getElementById("kb-probe") || { getBoundingClientRect: () => ({}) }).getBoundingClientRect().bottom) + " scr " + screen.height + " bar " + (r ? f(r.top) + "-" + f(r.bottom) : "-");
    nSamples++;
    d.textContent = "g5 " + (sa ? "app" : "tab") + " " + line;
    const dev = (parseInt(document.documentElement.style.getPropertyValue("--vv-off")) || 0) + Math.abs(maxH - innerHeight);
    if (!worst || dev > worst.dev) worst = { dev, line, at: new Date().toLocaleTimeString() };
    p.textContent = "g5 log (scroll to top to read) samples " + nSamples + "\nnow:   " + line + "\nworst: " + worst.line + " @ " + worst.at;
  }
  (function () {
    const st = document.getElementById("status"); let t = 0;
    if (!st) return;
    const stop = () => clearTimeout(t);
    st.addEventListener("touchstart", () => { t = setTimeout(() => { lsSet("stix_dbg", dbgOn() ? 0 : 1); calib(); }, 600); }, { passive: true });
    ["touchend", "touchmove", "touchcancel"].forEach((ev) => st.addEventListener(ev, stop, { passive: true }));
  })();
  ["resize", "scroll", "focusin", "focusout", "pageshow", "focus", "orientationchange"].forEach((ev) => window.addEventListener(ev, () => setTimeout(calib, ev === "focusout" ? 400 : 60), { passive: true }));
  // Self-heal triggers (2026-12-11): re-measure when the app comes back from a sheet or another app, and on a touch (at most every 300 ms),
  // so a leftover correction from a sheet can't stay until a reload.
  let touchAt = 0;
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { setTimeout(calib, 60); setTimeout(calib, 700); } });
  window.addEventListener("touchstart", () => { const n = Date.now(); if (n - touchAt > 300) { touchAt = n; setTimeout(calib, 60); } }, { passive: true });
  if (window.visualViewport) visualViewport.addEventListener("resize", () => setTimeout(calib, 60));
  window.addEventListener("scroll", () => { if (dbgOn()) calib(); }, { passive: true });
  new MutationObserver(() => setTimeout(calib, 60)).observe(document.getElementById("app") || document.body, { childList: true });
  new MutationObserver(() => setTimeout(calib, 120)).observe(document.body, { childList: true }); // a sheet or pop-up opened or closed
  calib();
  place();
  window.dispatchEvent(new Event("resize"));
})();
