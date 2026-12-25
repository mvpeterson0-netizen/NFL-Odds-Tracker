"use strict";
// Long-press a saved, still-open pick's line to change its line and price (Michael, 2026-12-07): for when you got a better
// number at another book. Shared by the NFL Picks tab (picks.js) and the CFB Picks tab (cfb-picks.js).
//  • A pick row marks the line with data-pkedit="<pick id>" data-pkedit-side="nfl|cfb". Holding it for ~0.5 s opens a small pop-up.
//  • Each side registers a lookup: STIX_PICKEDIT.register(side, (id) => null | { title, sub, line, odds, save(line, odds) }).
//    units (a number) adds a Units field and is passed to save as a third value; leave it null for no field.
//    Returning null (pick locked, saving, gone) means nothing opens. The database still refuses changes after kickoff.
//  • This file only draws the pop-up and checks the numbers; saving is done by the side that registered.
(function () {
  const HOLD_MS = 500, MOVE_PX = 10;
  const reg = {};
  let timer = null, down = null, justHeld = 0, y0 = 0;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lineTxt = (v) => (v == null ? "" : Number.isInteger(Number(v)) ? String(Number(v)) : String(Number(v)));

  // Pure checks, so they can be tested without a page.
  // Line: a positive number, up to 2 decimals, under 10,000. Price: American odds, whole number, at least 100 either way.
  function parseLine(s) {
    const t = String(s ?? "").trim();
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return null;
    const v = Number(t);
    return v > 0 ? v : null;
  }
  function parsePrice(sign, s) {
    const t = String(s ?? "").replace(/[^\d]/g, "");
    if (!t) return null;
    const v = Number(t);
    if (!isFinite(v) || v < 100 || v > 100000) return null;
    return sign === "+" ? v : -v;
  }

  // Units on a bet: more than 0, up to 99.99, at most 2 decimals.
  function parseUnits(s) {
    const t = String(s ?? "").trim();
    if (!/^(\d{1,2})?(\.\d{1,2})?$/.test(t)) return null;
    const v = Number(t);
    return v > 0 ? v : null;
  }

  function close() {
    const ov = document.getElementById("pke-ov");
    if (ov) ov.remove();
    document.body.classList.remove("wn-lock");
  }
  function open(info) {
    close();
    const od = info.odds == null ? null : Number(info.odds);
    let sign = od != null && od > 0 ? "+" : "-";
    const ov = document.createElement("div");
    ov.id = "pke-ov"; ov.className = "share-ov";
    ov.innerHTML = `<div class="share-box wn-box pke-box" role="dialog" aria-modal="true" aria-labelledby="pke-t">
      <div class="wn-h"><b id="pke-t">${info.units != null ? "Edit price and units" : info.priceOnly ? "Edit price" : "Edit line and price"}</b><button type="button" class="nw-x wn-x" aria-label="Close">✕</button></div>
      <p class="pke-who"><b>${esc(info.title)}</b>${info.sub ? `<span class="muted small">${esc(info.sub)}</span>` : ""}</p>
      <form id="pke-form" autocomplete="off" novalidate>
        <label class="pke-f"${info.priceOnly ? ' style="display:none"' : ""}><span>Line</span><input id="pke-line" type="text" inputmode="decimal" value="${esc(lineTxt(info.line))}" autocomplete="off"></label>
        <div class="pke-f"><span>Price (American odds)</span>
          <div class="pke-price"><div class="pke-sign" role="group" aria-label="Plus or minus"><button type="button" data-sign="-" class="${sign === "-" ? "on" : ""}" aria-pressed="${sign === "-"}">−</button><button type="button" data-sign="+" class="${sign === "+" ? "on" : ""}" aria-pressed="${sign === "+"}">+</button></div>
          <input id="pke-odds" type="text" inputmode="numeric" placeholder="110" value="${od == null ? "" : Math.abs(od)}" aria-label="Price number" autocomplete="off"></div></div>
        ${info.units != null ? `<label class="pke-f"><span>Units</span><input id="pke-units" type="text" inputmode="decimal" value="${esc(info.units)}" autocomplete="off"></label>` : ""}
        <p class="small pk-err" id="pke-msg" role="alert"></p>
        <div class="pke-btns"><button type="button" class="pke-cancel">Cancel</button><button type="submit" class="wn-ok pke-save">Save</button></div>
      </form></div>`;
    document.body.appendChild(ov); document.body.classList.add("wn-lock");
    const $ = (id) => document.getElementById(id);
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest(".wn-x") || e.target.closest(".pke-cancel")) { close(); return; }
      const sb = e.target.closest("[data-sign]");
      if (sb) {
        sign = sb.dataset.sign;
        ov.querySelectorAll("[data-sign]").forEach((b) => { const on = b.dataset.sign === sign; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
      }
    });
    $("pke-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const msg = $("pke-msg"), line = parseLine($("pke-line").value), raw = $("pke-odds").value.trim();
      if (line == null) { msg.textContent = "Enter the line as a number, like 24.5."; return; }
      let odds = null;
      if (raw === "") { if (od != null) { msg.textContent = "Enter the price, like 110 with − or +."; return; } }
      else {
        const typed = /^[+\-−]/.test(raw) ? (raw[0] === "+" ? "+" : "-") : sign; // a typed sign wins
        odds = parsePrice(typed, raw);
        if (odds == null) { msg.textContent = "Price must be American odds, like −110 or +105 (at least 100)."; return; }
      }
      let units = null;
      if (info.units != null) { units = parseUnits($("pke-units").value); if (units == null) { msg.textContent = "Units must be above 0 and no more than 99.99, like 0.5 or 2."; return; } }
      close();
      if (line === Number(info.line) && odds === od && (units == null || units === Number(info.units))) return; // nothing changed
      try { info.save(line, odds, units); } catch (err) { console.error("pick edit failed", err); }
    });
    setTimeout(() => { const l = $("pke-line"); if (l) { l.focus(); l.select(); } }, 50);
  }

  function lookup(el) {
    const f = reg[el.dataset.pkeditSide];
    if (!f) return null;
    try { return f(el.dataset.pkedit); } catch (err) { console.error("pick edit lookup failed", err); return null; }
  }
  function cancel() { if (timer) { clearTimeout(timer); timer = null; } down = null; }

  document.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button > 0) return;
    const el = e.target && e.target.closest ? e.target.closest("[data-pkedit]") : null;
    if (!el) return;
    cancel();
    down = { x: e.clientX, y: e.clientY }; y0 = window.scrollY;
    timer = setTimeout(() => {
      timer = null; down = null;
      const info = lookup(el);
      if (!info) return;
      justHeld = Date.now();
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (err) { /* optional */ } }
      open(info);
    }, HOLD_MS);
  });
  document.addEventListener("pointermove", (e) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVE_PX) cancel(); });
  ["pointerup", "pointercancel", "dragstart"].forEach((t) => document.addEventListener(t, cancel, true));
  // a real scroll cancels the hold; a tiny jump from the page redrawing itself does not
  document.addEventListener("scroll", () => { if (down && Math.abs(window.scrollY - y0) > MOVE_PX) cancel(); }, true);
  // the phone's own long-press menu (copy / select) must not fire on the marked line
  document.addEventListener("contextmenu", (e) => { if (e.target && e.target.closest && e.target.closest("[data-pkedit]")) e.preventDefault(); });
  // the release after a hold must not count as a tap on anything underneath
  document.addEventListener("click", (e) => { if (justHeld && Date.now() - justHeld < 600 && e.target.closest && e.target.closest("[data-pkedit]")) { e.preventDefault(); e.stopPropagation(); } }, true);
  // keyboard: Enter or Space on the focused line opens the same pop-up
  document.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || !e.target || !e.target.matches || !e.target.matches("[data-pkedit]")) return;
    const info = lookup(e.target);
    if (info) { e.preventDefault(); open(info); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.getElementById("pke-ov")) close(); });

  window.STIX_PICKEDIT = { register: (side, fn) => { reg[side] = fn; }, open, close, parseLine, parsePrice, parseUnits };
})();
