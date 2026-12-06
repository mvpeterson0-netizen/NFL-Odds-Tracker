"use strict";
// "What's new" release pop-up (2026-10-29, Michael): shown once on the next app open, for everyone (signed in or not).
// Separate from whatsnew.js, which is now the sign-in pop-up (window.STIX_WHATSNEW). Closing this one (✕, Got it, the
// Research button, tapping outside, or Escape) saves RELEASE_ID in this browser so it doesn't show again.
// Not shown over a sign-in link, the Welcome page (waits until the visitor leaves it), the admin page, or an open sign-in
// pop-up. The screenshot in site/whatsnew/ comes from the real built site.
// Numbers: frozen theses baseline (claude/frozen-theses.md), weeks 1–7, in-sample. To announce a future release: change
// ITEMS — any content change shows the pop-up once more to everyone (see fingerprint below).
(function () {
  const RELEASE_ID = "2026-12-06-replay-glass-strongest";
  // 2026-12-06 (Michael): new release. Replay last game (how to open it), the new Liquid Glass look, the Strongest card on Signals, and
  // (iPhone/iPad Safari, not installed) an "Add to Home Screen" card whose button opens the install guide (install.js). The Home Screen card is
  // added at run time and is not part of the fingerprint. Screenshots in site/whatsnew/ come from the real built site.
  const ITEMS = [
    { title: "Replay a player's last game", plain: true,
      text: "Open any player page, then tap <b>▶ Replay last game</b>. You can also tap the <b>▶</b> on his latest game in the game log, or the dashed ring on that game in the by-week chart. His running yards and catches, carries or completions build play by play against his line. Tap <b>GIF</b> to save or share it.",
      after: "Play-by-play from nflverse. Shown for players with a finished game.",
      imgs: [["whatsnew/replay.jpg", 390, 0, "The replay of a player's last game"]] },
    { title: "New Liquid Glass look", plain: true,
      text: "Tabs, buttons, switches and the More+ menu now have a clear glass feel, with a floating tab bar at the bottom of your phone and a soft glow in the team's color on player pages. Same data, same picks, just easier on the eyes.",
      imgs: [["whatsnew/glass.jpg", 390, 0, "The new Liquid Glass design on a player page"]] },
    { title: "Strongest signals", plain: true,
      text: "Signals now has a <b>Strongest</b> card: the signals that Signal check lists as winning forward with no failed test. Tap one to see its tests in Signal check.",
      after: "Not proof: no signal has passed the forward test yet, and samples are small.",
      go: ["#/search", "See the Signals"] },
  ];
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent || "") || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const INSTALLED = window.navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone)").matches);
  const HOME = IOS && !INSTALLED ? { title: "Add Stix to your Home Screen", plain: true,
    text: "Open Stix like an app, full screen, with no App Store. It takes only a few taps.", install: true } : null;

  // 2026-10-29 (Michael): the pop-up shows again automatically whenever its content changes. The saved value is a
  // fingerprint of RELEASE_ID + ITEMS (text, stats, image paths, buttons), so editing any of them re-shows it once.
  // Not covered: replacing an image file under the same name — rename it or change RELEASE_ID to force a re-show.
  // Fixing a typo also re-shows it to everyone.
  function fingerprint(s) { // FNV-1a 32-bit
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
  }
  const VERSION = "c-" + fingerprint(RELEASE_ID + "\n" + JSON.stringify(ITEMS));
  // Browsers that closed the 2026-10-29 pop-up before fingerprints existed saved RELEASE_ID itself. Count that as seen
  // only while the content is still exactly what they saw (fingerprint LEGACY_VERSION).
  const LEGACY_VERSION = "c-9q2e2j"; // (no longer matches any current content)
  function seen() {
    try {
      const v = localStorage.getItem(KEY);
      return v === VERSION || (v === "2026-10-29-season-signals" && VERSION === LEGACY_VERSION);
    } catch (e) { return !!window.__stixRelSeen; }
  }
  function markSeen() { window.__stixRelSeen = true; try { localStorage.setItem(KEY, VERSION); } catch (e) { /* storage blocked: once per page load */ } }

  function close() {
    const ov = document.getElementById("wn-ov");
    if (!ov) return;
    ov.remove(); document.body.classList.remove("wn-lock"); markSeen();
  }
  function open() {
    if (document.getElementById("wn-ov") || document.getElementById("su-ov")) return;
    const NUM = ITEMS.length + (HOME ? 1 : 0) > 1;
    const card = (it, i) => `<section class="wn-card${it.plain ? " wn-plain" : ""}">
      <h3>${NUM ? `<span class="wn-num" aria-hidden="true">${i + 1}</span>` : ""}${it.title}</h3>${it.visual || ""}<p>${it.text}</p>
      ${it.stat ? `<div class="wn-stat"><div class="wn-stat-r">${it.stat.rule}</div><div class="wn-stat-n">${it.stat.rec}</div><div class="small muted">Weeks 1–7, 1 unit per bet at the saved odds</div></div>` : ""}
      ${it.after ? `<p class="small muted">${it.after}</p>` : ""}
      ${(it.imgs || []).map(([src, w, h, alt]) => `<img src="${src}" width="${w}"${h ? ` height="${h}"` : ""} alt="${alt}" loading="lazy">`).join("")}
      ${it.go ? `<a class="wn-go wn-go-btn" href="${it.go[0]}">${it.go[1]} ›</a>` : ""}
      ${it.install ? `<button type="button" class="wn-go wn-go-btn wn-install" data-install="1">Show me how ›</button>` : ""}</section>`;
    const ov = document.createElement("div");
    ov.id = "wn-ov"; ov.className = "share-ov";
    ov.innerHTML = `<div class="share-box wn-box" role="dialog" aria-modal="true" aria-labelledby="wn-title">
      <div class="wn-h"><b id="wn-title">What's new in Stix</b><button type="button" class="nw-x wn-x" aria-label="Close">✕</button></div>
      ${ITEMS.concat(HOME ? [HOME] : []).map(card).join("")}
      <button type="button" class="wn-ok">Got it</button></div>`;
    document.body.appendChild(ov); document.body.classList.add("wn-lock");
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest(".wn-x") || e.target.closest(".wn-ok") || e.target.closest(".wn-go") || e.target.closest(".wn-install")) close();
    });
    const x = ov.querySelector(".wn-x"); if (x) x.focus({ preventScroll: true });
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  function okNow() {
    const h = location.hash || "";
    if (/access_token|sign-in|error_description/i.test(h + location.search)) return false; // a sign-in link
    if (h.startsWith("#/welcome") || h.startsWith("#/admin")) return false;
    return true;
  }
  function maybeShow() {
    try {
      if (seen()) return;
      if (!okNow()) { window.addEventListener("hashchange", maybeShowSoon, { once: true }); return; }
      open();
    } catch (e) { console.error("what's new pop-up failed", e); }
  }
  function maybeShowSoon() { setTimeout(maybeShow, 600); }
  if (document.readyState === "complete") maybeShowSoon();
  else window.addEventListener("load", maybeShowSoon);
  window.STIX_RELEASE = { open, close };
})();
