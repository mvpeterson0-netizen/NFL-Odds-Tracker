"use strict";
// One-time note on the Board about the anytime TD tab (Michael 2026-12-25): a hand-drawn circle around "TD" and a small card under it.
// Everyone gets it once per browser, after 15 seconds on the Board. Tapping TD before then counts as having found it.
(function () {
  const KEY = "stix_tdtip";
  const get = (k) => { try { return !!localStorage.getItem(k); } catch (e) { return null; } };
  const mark = () => { try { localStorage.setItem(KEY, "1"); } catch (e) { /* storage blocked */ } };
  if (get(KEY) !== false) return; // already shown, or storage blocked (it could not be remembered)

  const WAIT = 15000, STEP = 250;
  let el = null, spent = 0;
  const onBoard = () => !document.body.classList.contains("cfb-on") && !!document.querySelector('#gmb .gmb-tabs [data-gbt="td"]');
  // The TD button on screen now: the one in the pinned bar once the page has scrolled, else the Board's own.
  const tab = () => {
    if (!onBoard()) return null;
    const t = document.querySelector(`${document.body.classList.contains("gmb-pinned") ? ".gmb-pin" : "#gmb"} .gmb-tabs [data-gbt="td"]`), r = t && t.getBoundingClientRect();
    return r && r.width && r.bottom > 0 && r.top < window.innerHeight ? t : null;
  };
  const busy = () => !!document.querySelector("#su-ov, .share-ov, .ol-back, #ig-ov") || document.body.classList.contains("duo-on");
  function close() { mark(); if (el) el.remove(); el = null; clearInterval(timer); window.removeEventListener("scroll", place); window.removeEventListener("resize", place); }
  function place() {
    if (!el) return;
    const t = tab();
    el.hidden = !t || busy();
    if (el.hidden) return;
    const r = t.getBoundingClientRect();
    el.style.left = r.left + r.width / 2 + "px";
    el.style.top = r.top + r.height / 2 + "px";
  }
  function open() {
    el = document.createElement("div"); el.className = "tdn";
    el.innerHTML = `<svg viewBox="0 0 80 60" aria-hidden="true"><path pathLength="1" d="M55 14C42 6 18 8 9 20C1 33 15 49 37 51C60 53 77 43 75 28C73 14 55 7 36 9C27 10 19 13 14 19"/></svg>` +
      `<div class="tdn-c" role="status"><b>New: anytime TD view</b><span>Tap TD for each player's touchdown price, recent scores and red zone work.</span><button type="button" aria-label="Close">×</button></div>`;
    el.querySelector("button").addEventListener("click", close);
    document.body.appendChild(el); mark(); place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
  }
  // Count time spent looking at the Board (not while another pop-up is up or the app is in the background).
  const timer = setInterval(() => {
    if (el) return place();
    if (!onBoard()) { spent = 0; return; }
    if (document.hidden || busy()) return;
    spent += STEP;
    if (spent >= WAIT && tab()) open();
  }, STEP);
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest('[data-gbt="td"]')) close(); }, true);
  window.addEventListener("hashchange", () => { if (el) close(); });
})();
