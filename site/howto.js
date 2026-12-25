"use strict";
// "How to read a player" (Michael 2026-12-24): one card that explains a Board row, drawn from a real player on the Board right now.
// It opens by itself once, for someone who has used Stix before and never saw the welcome page: a first visit gets the welcome page instead, and it never shares a visit with What's new or the sign-in pop-up.
(function () {
  const KEY = "stix_howto";
  const seen = () => { try { return !!localStorage.getItem(KEY); } catch (e) { return true; } };
  const mark = () => { try { localStorage.setItem(KEY, "1"); } catch (e) { /* storage blocked: never opens by itself */ } };
  const first = () => !!(window.STIX_WELCOME && window.STIX_WELCOME.firstVisit());
  let busy = first() || !!document.getElementById("wn-ov"); // another first-open screen showed on this visit
  if (first()) mark();

  function close() { const o = document.getElementById("ht-ov"); if (o) o.remove(); document.body.classList.remove("wn-lock"); }
  function open() {
    const x = window.STIX_BOARD && window.STIX_BOARD.example(); if (!x || document.getElementById("ht-ov")) return;
    mark();
    const line = (cls, k, t) => (k == null ? "" : `<div class="ht-l"><span class="${cls}">${k}</span><span>${t}</span></div>`);
    const ov = document.createElement("div");
    ov.id = "ht-ov"; ov.className = "share-ov ht-ov";
    ov.innerHTML = `<div class="share-box ht" role="dialog" aria-modal="true" aria-labelledby="ht-t"><h2 id="ht-t">How to read a player</h2><div class="gmb ht-row">${x.html}</div>
      ${line("ht-now", x.now, "This week's line")}${line("ht-past", x.past, "Past lines, last five weeks")}${line(`ht-act ${x.over ? "o" : "u"}`, x.act, "What he did. Green beat the line, red did not")}
      ${line(`ht-mv${x.amber ? " am" : ""}`, x.move, "Moved since open. Amber is unusual, tap for why")}${line("ht-sh", x.share, "His share of team targets each week")}
      <button type="button" class="ht-ok">Got it</button></div>`;
    document.body.appendChild(ov); document.body.classList.add("wn-lock");
    ov.addEventListener("click", (e) => { if (e.target.closest(".ht-row")) { e.preventDefault(); return; } if (e.target === ov || e.target.closest(".ht-ok")) close(); });
    ov.querySelector(".ht-ok").focus({ preventScroll: true });
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  window.addEventListener("hashchange", close);

  let tries = 0;
  const t = setInterval(() => {
    if (document.querySelector("#wn-ov, #su-ov")) busy = true;
    if (busy || seen() || ++tries > 40) return clearInterval(t);
    if (tries > 5 && window.matchMedia("(max-width: 760px)").matches && document.querySelector("#gmb .gmb-r") && !document.querySelector(".share-ov, .ol-back, #ig-ov") && window.scrollY < 40) { clearInterval(t); open(); }
  }, 400);
})();
