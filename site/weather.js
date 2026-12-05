// More+ > Weather (2026-12-05, Michael): one flat row per game of the current week with hourly charts; tap a game for
// labeled hourly bars. Data: D.games[gid].wxh (pipeline/weather.py): five hours, the one before the kickoff hour plus four
// game hours. Totals and peaks use the four game hours only. Thresholds for yellow numbers are WX_RULES in app.js.
(function () {
  "use strict";
  const open = new Set(); // games left open, kept across re-renders
  const SCALE = { wind: 45, rain: 0.35, snow: 0.25 }; // shared by every game so rows compare by eye
  const FEELS_GAP = 7; // show feels-like only when it is at least this far from the temperature
  const SKY = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain", 71: "Light snow",
    73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Showers", 81: "Showers", 82: "Heavy showers",
    85: "Snow showers", 86: "Snow showers", 95: "Thunderstorm", 96: "Storm, hail", 99: "Storm, hail" };
  const has = (v) => v !== null && v !== undefined;
  const dash = (v, f) => (has(v) ? (f ? f(v) : v) : "–");
  const hourLabel = (t) => { const h = new Date(t).getHours(); return `${h % 12 || 12}${h < 12 ? "a" : "p"}`; };
  const px = (v, max, h) => (!has(v) || v <= 0 ? 0 : Math.max(3, Math.round(Math.min(v / max, 1) * h)));
  const feels = (h) => (has(h.feel) && has(h.temp) && Math.abs(h.feel - h.temp) >= FEELS_GAP ? ` <span class="wxp-feel">(${h.feel}°)</span>` : "");
  const sum = (hs, k) => (hs.some((h) => has(h[k])) ? hs.reduce((a, h) => a + (h[k] || 0), 0) : null);
  const peak = (hs, k) => { const v = hs.map((h) => h[k]).filter(has); return v.length ? Math.max(...v) : null; };
  const inches = (v, d) => (!has(v) ? "–" : v < 0.005 ? "0" : v.toFixed(d) + '"');

  function lines(hs) {
    const path = (k) => hs.map((h, i) => (has(h[k]) ? `${10 + 20 * i},${(30 - Math.min(h[k] / SCALE.wind, 1) * 28).toFixed(1)}` : "")).filter(Boolean).join(" ");
    return `<svg class="wxp-line" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><rect class="wxp-pre" x="0" y="0" width="20" height="32"/>` +
      `<polyline class="wxp-sus" points="${path("wind")}"/><polyline class="wxp-gst" points="${path("gust")}"/></svg>`;
  }
  const miniBars = (hs, k) => `<span class="wxp-mini" aria-hidden="true">${hs.map((h, i) => `<span class="${i ? "" : "pre"}"><i class="${k}" style="height:${px(h[k], SCALE[k], 24)}px"></i></span>`).join("")}</span>`;

  function detail(g, hs) {
    const cls = (i) => (i === 1 ? ' class="ko"' : "");
    const cells = (f) => hs.map((h, i) => `<div${cls(i)}>${f(h)}</div>`).join("");
    const bars = (label, k) => `<div class="wxp-g wxp-chart"><div class="wxp-lab">${label}</div>${cells((h) =>
      `<b>${!has(h[k]) || h[k] < 0.005 ? "–" : h[k].toFixed(k === "rain" ? 2 : 1)}</b><i class="${k}" style="height:${px(h[k], SCALE[k], 48)}px"></i>`)}</div>`;
    const wind = `<div class="wxp-g wxp-chart wxp-wind"><div class="wxp-lab"><div><span class="gc">Gust</span> /<br><span class="sc">Sustained</span></div></div>${cells((h) =>
      `<b class="gc">${dash(h.gust)}</b><i class="gust" style="height:${px(h.gust, SCALE.wind, 80)}px"><i class="sus" style="height:${px(h.wind, SCALE.wind, 80)}px">${h.wind}</i></i>`)}</div>`;
    const row = (label, f, extra) => `<div class="wxp-g wxp-row${extra || ""}"><div class="wxp-lab">${label}</div>${cells(f)}</div>`;
    const game = hs.slice(1), r = sum(game, "rain"), s = sum(game, "snow"), p = peak(game, "gust");
    const line = [has(r) ? (r < 0.005 ? "no rain" : `${r.toFixed(2)}" rain`) : "", s >= 0.05 ? `${s.toFixed(1)}" snow` : "", has(p) ? `peak gust ${p} mph` : ""].filter(Boolean).join(", ");
    const roof = (g.wx && g.wx.roof) === "retractable" ? "Retractable roof, status unknown" : "Open air";
    return `<p class="wxp-sum">In game: ${line}.</p>` +
      `<div class="wxp-g wxp-head"><div></div>${cells((h) => hourLabel(h.t))}</div>` +
      wind + bars("Rain<br>inches", "rain") + (sum(hs, "snow") > 0 ? bars("Snow<br>inches", "snow") : "") +
      `<div>` + row("Temp °F", (h) => `${dash(h.temp)}°${feels(h)}`) + row("Chance", (h) => dash(h.pp, (v) => v + "%")) +
      row("Visibility mi", (h) => dash(h.vis, (v) => (v >= 10 ? "10+" : v.toFixed(1)))) +
      row("Sky", (h) => (has(h.code) ? SKY[h.code] || "–" : "–"), " sky") + `</div>` +
      `<p class="wxp-note">${esc(g.stadium)} · ${roof} · forecast fetched ${fmtTime(g.wxh.fetched_utc)}</p>`;
  }

  function gameRow(gid, g) {
    const wx = g.wx || {}, hs = g.wxh && g.wxh.hours, ko = new Date(g.ko);
    const when = ko.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
    const name = `${esc(g.away)} @ ${esc(g.home)}`;
    if (!hs || hs.length < 2) {
      return `<div class="wxp-g1 wxp-none"><span><b>${name}</b><small>${esc(when)}</small></span><span>No hourly forecast ${ko < new Date() ? "saved for this game" : "yet"}</span></div>`;
    }
    const R = WX_RULES, game = hs.slice(1), kick = hs[1];
    const r = sum(game, "rain"), s = sum(game, "snow"), p = peak(game, "gust"), lowVis = game.concat(hs[0]).some((h) => has(h.vis) && h.vis < 1);
    const sub = [esc(when), lowVis ? "low vis" : "", wx.roof === "retractable" ? "roof ?" : ""].filter(Boolean).join(" · ");
    const hot = (c) => (c ? " hot" : "");
    const isOpen = open.has(gid);
    return `<div><button type="button" class="wxp-g1" data-wx="${esc(gid)}" aria-expanded="${isOpen}">` +
      `<span><b>${name}</b><small>${sub}</small></span>` +
      `<span class="wxp-temp"><em class="${hot(kick.temp <= R.coldF)}">${kick.temp}°</em><small>${feels(kick)}</small></span>` +
      `<span>${lines(hs)}<small class="v${hot(kick.wind >= R.windMph || p >= R.gustMph)}">${kick.wind} / ${dash(p)}</small></span>` +
      `<span>${miniBars(hs, "rain")}<small class="v${hot(r >= R.rainIn)}">${inches(r, 2)}</small></span>` +
      `<span>${miniBars(hs, "snow")}<small class="v${hot(s >= 0.05)}">${inches(s, 1)}</small></span></button>` +
      `<div class="wxp-detail"${isOpen ? "" : " hidden"}>${detail(g, hs)}</div></div>`;
  }

  function view() {
    const wk = D.current_week;
    const list = Object.entries(D.games).filter(([, g]) => g.wk === wk).sort((a, b) => (a[1].ko || "").localeCompare(b[1].ko || "") || a[0].localeCompare(b[0]));
    if (!list.length) return `<p class="pad muted">No games to show.</p>`;
    const dome = list.filter(([, g]) => g.wx && g.wx.roof === "dome");
    const rest = list.filter(([, g]) => !(g.wx && g.wx.roof === "dome"));
    return `<div class="wxp"><h2>Week ${esc(wk)} weather</h2><p class="wxp-note">Hourly forecast at each stadium. Tap a game for hour by hour.</p>` +
      `<div class="wxp-table"><div class="wxp-g1 wxp-th"><span>Game</span><span>Temp<br>(feels)</span><span><span class="sc">Wind</span> / <span class="gc">gust</span><br>kick / peak</span><span>Rain<br>in game</span><span>Snow<br>in game</span></div>` +
      rest.map(([id, g]) => gameRow(id, g)).join("") +
      (dome.length ? `<div class="wxp-dome">Indoors: ${dome.map(([, g]) => `${esc(g.away)} @ ${esc(g.home)}`).join(" · ")}</div>` : "") + `</div>` +
      `<p class="wxp-note">Each chart shows five hours: the shaded one before the kickoff hour, then four game hours. Totals and peaks use the four game hours. Wind (0–45 mph), rain (0–0.35 in) and snow (0–0.25 in) share one scale across games.</p>` +
      `<p class="wxp-note">Yellow: wind ${WX_RULES.windMph}+ or gust ${WX_RULES.gustMph}+, rain ${WX_RULES.rainIn}+ in, snow 0.05+ in, ${WX_RULES.coldF}°F or colder. Feels-like shows only when it differs by ${FEELS_GAP}° or more. "roof ?" = retractable roof, status unknown. The weather labels on the Board use a slightly different hour window, so totals can differ. This source has no sleet field. Weather: Open-Meteo (CC-BY 4.0).</p></div>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("button[data-wx]");
    if (!b) return;
    const id = b.dataset.wx, show = !open.has(id);
    show ? open.add(id) : open.delete(id);
    b.setAttribute("aria-expanded", String(show));
    b.nextElementSibling.hidden = !show;
  });

  window.STIX_WEATHER = { view };
})();
