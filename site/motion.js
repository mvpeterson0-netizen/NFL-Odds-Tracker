// Motion effects (motion.css). Visual only: nothing here changes what a tap does, and every effect is skipped when the
// phone is set to reduce motion. Uses transform and opacity so the movement keeps going while a page is being drawn.
// Timing: effects start at once, then ease slowly into place without bouncing (Michael 2026-12-05: calm, not rushed).
(function () {
  if (!Element.prototype.animate) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const fx = (cls, r) => {
    const d = document.createElement("div"); d.className = "mo-fx " + cls; d.setAttribute("aria-hidden", "true");
    if (r) Object.assign(d.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    document.body.appendChild(d); return d;
  };
  const run = (el, frames, opt, done) => { const a = el.animate(frames, opt); const end = () => { if (done) done(); else el.remove(); }; a.onfinish = end; a.oncancel = end; return a; };
  let at = { x: innerWidth / 2, y: innerHeight / 2 };

  const DRIFT = "cubic-bezier(.25,.8,.25,1)";
  // 1. Tap glow: the control swells and lights up from the finger. Waits a moment so a scroll that starts on a button doesn't flash it.
  const TAP = "button, .gchip, .betbtn, .ig-btn, .sharebtn, .wkchip, .tv-tab, .arb-switch a, #tabs a, #tabs-cfb a, .sport a, #more-menu a";
  let wait = null;
  function glow(el, x, y) {
    if (!el.isConnected) return;
    const r = el.getBoundingClientRect(); if (!r.width || r.width > innerWidth * .98 || r.height > 140) return;
    const d = fx("mo-glow", r);
    d.style.borderRadius = getComputedStyle(el).borderRadius;
    d.style.setProperty("--x", x - r.left + "px"); d.style.setProperty("--y", y - r.top + "px");
    run(d, [{ opacity: 0, transform: "scale(1)" }, { opacity: .85, transform: "scale(1.04)", offset: .16 }, { opacity: 0, transform: "scale(1.02)" }], { duration: 820, easing: "ease-out" });
    el.animate([{ scale: "1" }, { scale: "1.03", offset: .25 }, { scale: "1" }], { duration: 720, easing: "ease-out" });
  }
  const drop = () => { if (wait) { clearTimeout(wait.t); wait = null; } };
  document.addEventListener("pointerdown", (e) => {
    at = { x: e.clientX, y: e.clientY }; drop();
    const el = e.target.closest && e.target.closest(TAP);
    if (!el || el.disabled || still.matches) return;
    const go = () => { wait = null; glow(el, e.clientX, e.clientY); };
    wait = { go, t: setTimeout(go, 40) };
  }, { capture: true, passive: true });
  document.addEventListener("pointerup", () => { if (wait) { const w = wait; drop(); w.go(); } }, { capture: true, passive: true });
  document.addEventListener("pointercancel", drop, { capture: true, passive: true });

  // 2. Tab lens: a clear lens travels from the old choice to the new one and swells over what it passes.
  const GROUPS = "#tabs, #tabs-cfb, .sport, .sgview, .wkslider, .mtabs, .tv-tabs, .arb-switch, .bsw";
  const ON = ".on, [aria-selected=true]";
  // The lens flies from `a` (the old choice's box) to `to` inside `box`.
  function fly(a, to, box) {
    const items = [...box.querySelectorAll("a, button")];
    const b = to.getBoundingClientRect(); if (!a.width || !b.width) return;
    const d = fx("mo-lens", b), dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width, sy = a.height / b.height;
    box.classList.add("mo-flying");
    run(d, [
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 1 },
      { transform: `translate(${dx / 2 - b.width * .05}px, ${dy / 2 - b.height * .07}px) scale(${(sx + 1) / 2 * 1.1}, ${(sy + 1) / 2 * 1.14})`, opacity: 1, offset: .5 },
      { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1, offset: .85 },
      { transform: "translate(0px, 0px) scale(1, 1)", opacity: 0 },
    ], { duration: 800, easing: DRIFT }, () => { d.remove(); box.classList.remove("mo-flying"); });
    const x0 = a.left + a.width / 2, x1 = b.left + b.width / 2;
    items.forEach((it) => {
      const r = it.getBoundingClientRect(), c = r.left + r.width / 2;
      if (c < Math.min(x0, x1) - 1 || c > Math.max(x0, x1) + 1) return;
      const part = x1 === x0 ? 1 : (c - x0) / (x1 - x0);
      it.animate([{ scale: "1" }, { scale: "1.06" }, { scale: "1" }], { duration: 480, delay: Math.max(0, part * 340 - 100), easing: "ease-in-out" });
    });
  }
  document.addEventListener("click", (e) => {
    if (still.matches || !e.target.closest) return;
    const box = e.target.closest(GROUPS); if (!box) return;
    const to = e.target.closest("a, button"); if (!to || !box.contains(to) || to.id === "more-btn") return;
    const items = [...box.querySelectorAll("a, button")];
    const from = items.find((x) => x.matches(ON)); if (!from || from === to) return;
    const a = from.getBoundingClientRect();
    if (box.matches(".bsw")) {
      // The Board / Map / Grid pages are redrawn on tap and the switch can sit at a different height on the new page,
      // so fly to the new page's button instead of the old one.
      const idx = items.indexOf(to);
      setTimeout(() => { const nb = document.querySelector(".bsw"), t = nb && [...nb.querySelectorAll("a, button")][idx]; if (t) fly(a, t, nb); }, 90);
      return;
    }
    fly(a, to, box);
  }, true);

  // 3. More+ menu: it drips out of the button on a stretching neck and is sucked back in when it closes.
  const menu = document.getElementById("more-menu"), btn = document.getElementById("more-btn");
  if (menu && btn) {
    let last = null;
    const geo = () => {
      const m = menu.getBoundingClientRect(), b = btn.getBoundingClientRect();
      const up = m.top < b.top, ox = b.left + b.width / 2 - m.left, oy = up ? m.height : 0;
      const gapTop = up ? m.bottom - 8 : b.bottom - 8, gap = Math.max(18, (up ? b.top - m.bottom : m.top - b.bottom) + 16);
      return { up, origin: `${ox}px ${oy}px`, shift: up ? b.top - m.bottom : b.bottom - m.top, neck: { left: b.left + b.width * .2, top: gapTop, width: b.width * .6, height: gap } };
    };
    const neck = (g, out) => {
      const n = fx("mo-neck", g.neck); n.style.zIndex = 19;
      const f = [{ transform: "scale(1.25, .5)", opacity: 1 }, { transform: "scale(.7, 1.15)", opacity: .95, offset: .5 }, { transform: "scale(.08, 1)", opacity: 0 }];
      run(n, out ? f : f.slice().reverse().map((k, i) => ({ transform: k.transform, opacity: k.opacity, offset: i === 1 ? .5 : undefined })), { duration: out ? 690 : 520, easing: "ease-in-out" });
    };
    new MutationObserver(() => {
      if (still.matches) return;
      if (!menu.hidden) {
        document.querySelectorAll(".mo-ghost").forEach((x) => x.remove());
        requestAnimationFrame(() => {
          if (menu.hidden) return;
          const g = geo(); last = { g, html: menu.cloneNode(true) };
          menu.style.transformOrigin = g.origin;
          menu.animate([
            { transform: `translateY(${g.shift}px) scale(.16, .08)`, borderRadius: "999px", opacity: .4 },
            { transform: `translateY(${g.shift * .35}px) scale(.62, .72)`, borderRadius: "46px", opacity: 1, offset: .42 },
            { transform: `translateY(${g.shift * .06}px) scale(.93, .95)`, borderRadius: "26px", opacity: 1, offset: .72 },
            { transform: "translateY(0px) scale(1, 1)", opacity: 1 },
          ], { duration: 720, easing: DRIFT });
          [...menu.children].forEach((c, i) => c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 330, delay: 220 + i * 36, fill: "backwards" }));
          neck(g, true);
        });
      } else if (last) {
        const { g, html } = last; last = null;
        html.hidden = false; html.classList.add("mo-ghost"); html.setAttribute("aria-hidden", "true"); html.inert = true;
        document.body.appendChild(html); html.style.transformOrigin = g.origin;
        run(html, [
          { transform: "translateY(0px) scale(1, 1)", opacity: 1 },
          { transform: `translateY(${g.shift * .4}px) scale(.55, .68)`, borderRadius: "46px", opacity: 1, offset: .55 },
          { transform: `translateY(${g.shift}px) scale(.12, .06)`, borderRadius: "999px", opacity: 0 },
        ], { duration: 540, easing: "cubic-bezier(.45,0,.6,1)", fill: "forwards" });
        neck(g, false);
      }
    }).observe(menu, { attributes: true, attributeFilter: ["hidden"] });
  }

  // 4. Burst when a pick has been saved (picks.js sends the signal only after a save succeeds).
  let recent = 0;
  window.addEventListener("stix:pick-added", (e) => {
    if (still.matches || Date.now() - recent < 900) return;
    recent = Date.now();
    const n = (e.detail && e.detail.n) || 1;
    const x = Math.min(Math.max(at.x, 90), innerWidth - 90), y = Math.min(Math.max(at.y, 90), innerHeight - 140);
    run(fx("mo-edge"), [{ opacity: 0 }, { opacity: 1, offset: .18 }, { opacity: 0 }], { duration: 950, easing: "ease-out" });
    const ring = fx("mo-ring"); ring.style.left = x + "px"; ring.style.top = y + "px";
    const big = Math.hypot(innerWidth, innerHeight) / 60;
    run(ring, [{ transform: "scale(.25)", opacity: 1 }, { transform: `scale(${big})`, opacity: 0 }], { duration: 850, easing: "cubic-bezier(.15,.7,.3,1)" });
    const pill = fx("mo-pill"); pill.style.left = x + "px"; pill.style.top = y + "px"; pill.textContent = n > 1 ? `${n} picks saved ✓` : "Pick saved ✓";
    run(pill, [{ opacity: 0, scale: ".6" }, { opacity: 1, scale: "1.12", offset: .15 }, { opacity: 1, scale: "1", offset: .75 }, { opacity: 0, scale: ".9" }], { duration: 1300, easing: "ease-out" });
  });
})();
