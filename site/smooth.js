// Smoother taps (Michael 2026-12-04: tabs lagged, the player page jumped; CFB tabs added 2026-12-24). Visual only; to undo, remove this file.
(function () {
  const app = document.getElementById("app"), nav = document.getElementById("tabs");
  if (!app || !nav) return;
  const nfl = () => !document.body.classList.contains("cfb-on");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Pages are redrawn from scratch. This runs after a redraw and before the screen is painted.
  const pool = new Map(), known = new WeakSet(), loaded = new Set(); // headshots already on this device
  let lastPlayer = null, tabScroll = 0;
  function headshot(img) {
    if (known.has(img)) return;
    const key = img.outerHTML, list = pool.get(key) || [];
    const old = list.find((o) => !o.isConnected && o.complete && o.naturalWidth);
    if (old) { img.replaceWith(old); return; } // same picture, already drawn: no blank circle
    if (loaded.has(img.getAttribute("src"))) { img.loading = "eager"; img.decoding = "sync"; }
    known.add(img); list.push(img); pool.set(key, list);
  }
  function tidy() {
    if (!nfl()) { lastPlayer = null; return; }
    app.querySelectorAll("img.hs").forEach(headshot);
    const page = app.querySelector(".mplayer");
    if (!page) { lastPlayer = null; return; }
    if (page.dataset.sm) return;
    page.dataset.sm = "1";
    const row = page.querySelector(".mtabs");
    if (lastPlayer === location.hash) { // same player redrawn (stat tapped, data refreshed): don't slide in again
      page.style.animation = "none";
      if (row) row.scrollLeft = tabScroll;
    } else tabScroll = 0;
    lastPlayer = location.hash;
  }
  new MutationObserver(tidy).observe(app, { childList: true, subtree: true });
  app.addEventListener("load", (e) => { if (e.target.matches && e.target.matches("img.hs")) loaded.add(e.target.getAttribute("src")); }, true);
  app.addEventListener("scroll", (e) => { if (e.target.classList && e.target.classList.contains("mtabs")) tabScroll = e.target.scrollLeft; }, true);
  tidy();

  // Tabs: light the tapped tab and start the highlight moving first, then draw the new page.
  let turn = 0;
  [nav, document.getElementById("tabs-cfb")].forEach((bar) => bar && bar.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[data-tab], a[data-ctab]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const to = a.getAttribute("href"), mine = ++turn;
    if (to === location.hash) return;
    e.preventDefault();
    bar.querySelectorAll("a[data-tab], a[data-ctab], .tabbtn").forEach((x) => x.classList.toggle("on", x === a));
    const from = location.hash;
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
      if (mine !== turn || location.hash !== from) return; // another tap or link won
      window.addEventListener("hashchange", () => {
        if (!still.matches && app.animate) app.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
      }, { once: true });
      location.hash = to;
    }, 0)));
  }));
})();
