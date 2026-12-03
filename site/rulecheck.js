"use strict";
// Rule check (More+ menu, NFL side, #/rules). UI only: it shows site/rulecheck.html, a self-contained page that sorts every frozen
// rule into a status bucket with a tap-to-open detail sheet. Verdicts and test grades are read from the Frozen rules page and
// signaltests.html (the test engine, not shown to users on its own); nothing in the pipeline, scoring, rules or stored data is touched.
(function () {
  window.STIX_RULECHECK = {
    view() {
      return `<div class="ledger-wrap"><p class="muted small" style="margin:6px 12px">Where each frozen signal stands. <a href="rulecheck.html" target="_blank" rel="noopener">Open as its own page to share</a></p>
        <iframe src="rulecheck.html" title="Signal check" style="display:block;width:100%;height:calc(100vh - 150px);min-height:520px;border:0"></iframe></div>`;
    },
  };
})();
