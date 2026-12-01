"use strict";
// Frozen rule ledger (More+ menu, NFL side, #/ledger). UI only: it shows site/ledger.html, a self-contained page (its own styles
// and script, no effect on any other screen) with every frozen rule's forward record by week, p-value and verdict, plus a
// week summary of front-page vs indicator signals. The same page opens on its own at /ledger.html so it can be sent to people.
// Its numbers are a static snapshot read from the app's own week panels; nothing in the pipeline or stored data is touched.
(function () {
  window.STIX_LEDGER = {
    view() {
      return `<div class="ledger-wrap"><p class="muted small" style="margin:6px 12px">Frozen rules, forward results only. <a href="ledger.html" target="_blank" rel="noopener">Open as its own page to share</a></p>
        <iframe src="ledger.html" title="Frozen rule ledger" style="display:block;width:100%;height:calc(100vh - 150px);min-height:520px;border:0"></iframe></div>`;
    },
  };
})();
