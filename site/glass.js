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
  const I = {
    board: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M7.5 9v6M16.5 9v6"/>',
    search: '<g fill="currentColor" stroke="none"><rect x="3" y="13" width="4.6" height="8" rx="1.5"/><rect x="9.7" y="8" width="4.6" height="13" rx="1.5"/><rect x="16.4" y="3" width="4.6" height="18" rx="1.5"/></g>',
    picks: '<path d="M4 20C2.5 11 11 2.5 20 4c1.5 9-7 17.5-16 16zM9 15l6-6M9.5 11.5l3 3M11.5 9.5l3 3"/>',
    arb: '<path d="M12 4v16M5 7h14M7 20h10M5 7l-3 6h6zM19 7l-3 6h6z"/>',
    more: '<path d="M4 7h16M4 12h16M4 17h16"/>' };
  const svg = (k) => '<svg class="gl-ic" viewBox="0 0 24 24" aria-hidden="true">' + I[k] + '</svg>';
  document.querySelectorAll("#tabs a").forEach((a) => a.insertAdjacentHTML("afterbegin", svg(a.dataset.tab)));
  const mb = document.getElementById("more-btn"); if (mb) { mb.innerHTML = svg("more") + '<span>More<span class="gl-plus">+</span></span>'; }
  let last = null;
  function sync() {
    const el = document.querySelector(".mp-h .mp-info .muted, .ph .chip");
    const team = el && !document.body.classList.contains("cfb-on") ? el.textContent.split("·")[0].trim() : "";
    const key = T[team] ? team : "";
    if (key === last) return;
    last = key;
    const s = document.body.style;
    if (key) { s.setProperty("--glow", T[key][0]); s.setProperty("--glow2", T[key][0]); } else { s.removeProperty("--glow"); s.removeProperty("--glow2"); }
    document.body.classList.toggle("gl-player", !!key);
  }
  new MutationObserver(sync).observe(document.getElementById("app"), { childList: true, subtree: true });
  sync();
  const scrolled = () => document.body.classList.toggle("gl-scrolled", window.scrollY > 8);
  window.addEventListener("scroll", scrolled, { passive: true });
  scrolled();
  // Phone tab bar: keep it out of the sticky header. A fixed bar nested inside a sticky, blurred header
  // can drift up the screen while scrolling on iPhone, so on phones (NFL side) it lives directly under <body>.
  const hdr = document.querySelector("header.top"), tabs = document.getElementById("tabs"), menu = document.getElementById("more-menu");
  const cfbNav = document.getElementById("tabs-cfb"), phone = window.matchMedia("(max-width: 760px)");
  function place() {
    if (!hdr || !tabs || !menu || !cfbNav) return;
    const b = document.body, out = phone.matches && !b.classList.contains("cfb-on") && !b.classList.contains("duo-on");
    if (out && tabs.parentNode !== b) { b.appendChild(tabs); b.appendChild(menu); }
    else if (!out && tabs.parentNode !== hdr) { hdr.insertBefore(tabs, cfbNav); hdr.insertBefore(menu, cfbNav); }
  }
  new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  (phone.addEventListener ? phone.addEventListener("change", place) : phone.addListener(place));
  // Keyboard guard (2026-12-06): on iPhone, opening the keyboard or a picker (Mortal Locks form, search boxes) can leave the
  // fixed bottom bar stranded mid-screen after it closes. While a field is focused the bar is hidden; when focus leaves, it is
  // shown again after a forced re-layout and a one-pixel scroll nudge so iOS recomputes where "bottom" is.
  const isField = (el) => el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio|button|submit|range)$/.test(el.type || "");
  let kbT = 0;
  document.addEventListener("focusin", (e) => { if (isField(e.target) && phone.matches) { clearTimeout(kbT); document.body.classList.add("kb-open"); } });
  document.addEventListener("focusout", () => {
    clearTimeout(kbT);
    kbT = setTimeout(() => {
      if (isField(document.activeElement)) return;
      document.body.classList.remove("kb-open");
      if (tabs) { tabs.style.display = "none"; void tabs.offsetHeight; tabs.style.display = ""; }
      const y = window.scrollY; window.scrollTo(0, y + 1); window.scrollTo(0, y);
    }, 250);
  });
  place();
  window.dispatchEvent(new Event("resize"));
})();
