// Liquid Glass sliding highlight for the top tabs, the NFL/CFB toggle and two-way toggles (liquid.css).
// Visual only: it adds one decorative span and never changes what a tap does.
(function () {
  const SEL = "#tabs, #tabs-cfb, .sport, .sgview";
  function place(box) {
    let lens = box.querySelector(":scope > .lg-lens");
    const on = box.querySelector(":scope > .on");
    if (!on || !on.offsetWidth) {
      if (lens) lens.remove();
      if (box.classList.contains("lg-has-lens")) box.classList.remove("lg-has-lens");
      return;
    }
    const fresh = !lens;
    if (fresh) { lens = document.createElement("span"); lens.className = "lg-lens"; lens.setAttribute("aria-hidden", "true"); box.appendChild(lens); }
    lens.style.width = on.offsetWidth + "px";
    lens.style.height = on.offsetHeight + "px";
    lens.style.transform = "translate(" + on.offsetLeft + "px," + on.offsetTop + "px)";
    if (!box.classList.contains("lg-has-lens")) box.classList.add("lg-has-lens");
    if (fresh) requestAnimationFrame(() => lens.classList.add("lg-move"));
  }
  let queued = false;
  function sync() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; document.querySelectorAll(SEL).forEach(place); });
  }
  new MutationObserver(sync).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
  window.addEventListener("resize", sync);
  window.addEventListener("load", sync);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(sync);
  sync();
})();
