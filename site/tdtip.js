"use strict";
// One-time note on the Board about the anytime TD tab (Michael 2026-12-25): a hand-drawn circle around "TD" and a small card under it.
// It shows once per browser. Not on a first visit (welcome page) or a visit that opens "How to read a player" (howto.js).
(function () {
  const KEY = "stix_tdtip";
  const get = (k) => { try { return !!localStorage.getItem(k); } catch (e) { return null; } };
  const mark = () => { try { localStorage.setItem(KEY, "1"); } catch (e) { /* storage blocked */ } };
  const phone = window.matchMedia("(max-width: 760px)");
  const first = !!(window.STIX_WELCOME && window.STIX_WELCOME.firstVisit());
  if (get(KEY) !== false || first || (phone.matches && get("stix_howto") === false)) return;

  let el = null;
  const tab = () => (document.body.classList.contains("cfb-on") ? null : document.querySelector('#gmb .gmb-tabs [data-gbt="td"]'));
  const busy = () => !!document.querySelector("#su-ov, .share-ov, .ol-back, #ig-ov");
  function close() { mark(); if (el) el.remove(); el = null; clearInterval(timer); window.removeEventListener("resize", place); }
  function place() {
    const t = el && tab(); if (!el) return;
    const r = t && t.getBoundingClientRect();
    el.hidden = !r || !r.width || busy() || document.body.classList.contains("duo-on");
    if (el.hidden) return;
    el.style.left = r.left + window.scrollX + r.width / 2 + "px";
    el.style.top = r.top + window.scrollY + r.height / 2 + "px";
  }
  function open() {
    el = document.createElement("div"); el.className = "tdn";
    el.innerHTML = `<svg viewBox="0 0 80 60" aria-hidden="true"><path pathLength="1" d="M55 14C42 6 18 8 9 20C1 33 15 49 37 51C60 53 77 43 75 28C73 14 55 7 36 9C27 10 19 13 14 19"/></svg>` +
      `<div class="tdn-c" role="status"><b>New: anytime TD view</b><span>Tap TD for each player's touchdown price, recent scores and red zone work.</span><button type="button" aria-label="Close">×</button></div>`;
    el.querySelector("button").addEventListener("click", close);
    document.body.appendChild(el); mark(); place();
    window.addEventListener("resize", place);
  }
  // Wait for the Board, then keep the note on the tab while the Board redraws (live scores, new data).
  let tries = 0;
  const timer = setInterval(() => {
    if (el) return place();
    if (++tries > 40) return clearInterval(timer);
    if (tries > 3 && tab() && !busy() && window.scrollY < 40) open();
  }, 400);
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest('[data-gbt="td"]')) close(); }, true);
  window.addEventListener("hashchange", () => { if (el) close(); });
})();
