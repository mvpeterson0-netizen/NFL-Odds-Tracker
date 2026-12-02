"use strict";
// Signal tests (More+ menu, NFL side, #/tests). UI only: it shows site/signaltests.html, a self-contained page (its own styles and
// script, no effect on any other screen) that grades every frozen rule on the Frozen rules page against a set of statistical tests
// (gates, evidence, repeatability, robustness) with the number and the reason behind each grade. The same page opens on its own at
// /signaltests.html. Reads data/ledger.json (forward bets, rebuilt each run) and data/signal_tests.json (historical snapshot built
// by tools/signal_tests_build.py). Nothing in the pipeline, scoring, rules or stored data is touched.
(function () {
  window.STIX_SIGTESTS = {
    view() {
      return `<div class="ledger-wrap"><p class="muted small" style="margin:6px 12px">Which statistical tests each frozen rule passes, and why. <a href="signaltests.html" target="_blank" rel="noopener">Open as its own page to share</a></p>
        <iframe src="signaltests.html" title="Signal tests" style="display:block;width:100%;height:calc(100vh - 150px);min-height:520px;border:0"></iframe></div>`;
    },
  };
})();
