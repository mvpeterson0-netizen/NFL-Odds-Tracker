"use strict";
// Stix "replay last game" as a shareable GIF (NFL side). Called by site/pace.js when the user taps GIF in the replay sheet.
// Draws the same animation frame by frame on a canvas (4:5, 540 x 675, the Stix dark look), turns the frames into a GIF with a small
// built-in encoder (no outside library, nothing leaves the phone) and hands back a Blob. All numbers come from the replay sheet's
// own data: pace.json for the curve, the app's rows for the line and the final total.
(function () {
  const W = 540, H = 675, S = 0.5;               // canvas size; drawing code uses a 1080 x 1350 design grid scaled by S
  const FRAMES = 47, DELAY = 8, HOLD = 260;       // 47 frames at 0.08 s (was 54; 15% faster), last frame held 2.6 s (GIF delays are in 1/100 s)
  const BG = [20, 21, 23];
  const COL = { ink: [241, 241, 239], muted: [195, 199, 206], grid: [46, 48, 53], accent: [122, 167, 255], over: [92, 201, 138], under: [255, 138, 128] };
  const rgb = (a) => `rgb(${a[0]},${a[1]},${a[2]})`;
  const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  const font = (px, w = 700) => `${w} ${px}px ${FONT}`;
  const fmt = (v) => (v == null ? "" : Number.isInteger(v) ? String(v) : (Math.round(v * 10) / 10).toString());

  // ---------- palette: the dark background plus 16 steps from it to each colour the picture uses (covers the anti-aliased edges) ----------
  let PAL = null, LUT = null;
  function palette() {
    if (PAL) return;
    const p = [BG.slice()];
    for (const k of Object.keys(COL)) for (let s = 1; s <= 16; s++) p.push(BG.map((b, i) => Math.round(b + (COL[k][i] - b) * s / 16)));
    while (p.length < 128) p.push(BG.slice());
    PAL = p;
    LUT = new Uint8Array(32768);                   // nearest palette colour for every 5-bit-per-channel colour
    for (let i = 0; i < 32768; i++) {
      const r = ((i >> 10) << 3) + 4, g = (((i >> 5) & 31) << 3) + 4, b = ((i & 31) << 3) + 4;
      let best = 0, bd = 1e9;
      for (let j = 0; j < 97; j++) { const q = p[j], d = (q[0] - r) ** 2 + (q[1] - g) ** 2 + (q[2] - b) ** 2; if (d < bd) { bd = d; best = j; } }
      LUT[i] = best;
    }
  }

  // ---------- GIF writer ----------
  class Out {
    constructor() { this.a = new Uint8Array(1 << 16); this.n = 0; }
    byte(b) { if (this.n === this.a.length) { const t = new Uint8Array(this.a.length * 2); t.set(this.a); this.a = t; } this.a[this.n++] = b; }
    u16(v) { this.byte(v & 255); this.byte(v >> 8); }
    str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  }
  function lzw(out, px, mcs) {
    const clear = 1 << mcs, eoi = clear + 1;
    let size = mcs + 1, next = eoi + 1, dict = new Map(), cur = 0, bits = 0, blk = [];
    const flushBlk = () => { if (blk.length) { out.byte(blk.length); for (const b of blk) out.byte(b); blk = []; } };
    const emit = (b) => { blk.push(b); if (blk.length === 255) flushBlk(); };
    const put = (code) => { cur |= code << bits; bits += size; while (bits >= 8) { emit(cur & 255); cur >>= 8; bits -= 8; } };
    put(clear);
    let prefix = px[0];
    for (let i = 1; i < px.length; i++) {
      const k = px[i], key = (prefix << 8) | k, v = dict.get(key);
      if (v !== undefined) { prefix = v; continue; }
      put(prefix);
      if (next > (1 << size) - 1 && size < 12) size++;
      if (next < 4096) dict.set(key, next++);
      else { put(clear); size = mcs + 1; next = eoi + 1; dict.clear(); }
      prefix = k;
    }
    put(prefix); put(eoi);
    if (bits > 0) emit(cur & 255);
    flushBlk(); out.byte(0);
  }

  // ---------- one frame ----------
  let ICON = null;
  function loadIcon() {
    return new Promise((res) => { if (ICON) return res(ICON); const im = new Image(); im.onload = () => { ICON = im; res(im); }; im.onerror = () => res(null); im.src = "icons/icon-192.png"; });
  }
  function drawFrame(ctx, c, t, done, icon) {
    const { ser, K, yline, cline, appTotal, maxT, ot } = c;
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.fillStyle = rgb(BG); ctx.fillRect(0, 0, 1080, 1350);
    ctx.textBaseline = "alphabetic";
    // header
    if (icon) ctx.drawImage(icon, 56, 44, 84, 84);
    ctx.fillStyle = rgb(COL.ink); ctx.font = font(46, 800); ctx.textAlign = "left"; ctx.fillText("STIX", 160, 88);
    ctx.fillStyle = rgb(COL.muted); ctx.font = font(28, 600); ctx.fillText(`${K.title} · play by play · 2026 season`, 160, 124);
    ctx.fillStyle = rgb(COL.ink); ctx.font = font(66, 800); ctx.fillText(c.name, 56, 230);
    ctx.fillStyle = rgb(COL.muted); ctx.font = font(34, 600); ctx.fillText(c.sub, 56, 284);
    // running totals up to time t
    let y = 0, n = 0;
    ser.forEach((e, i) => { if (e[0] <= t) { y = e[1]; n = i + 1; } });
    const shownY = done ? appTotal : y;
    const yc = yline != null && shownY > yline ? COL.over : COL.ink, nc = cline != null && n > cline ? COL.over : COL.ink;
    ctx.fillStyle = rgb(yc); ctx.font = font(170, 800); const yt = fmt(shownY); ctx.fillText(yt, 56, 470);
    const yw = ctx.measureText(yt).width;
    ctx.fillStyle = rgb(COL.muted); ctx.font = font(36, 700); ctx.fillText(K.yl, 56 + yw + 16, 466);
    ctx.fillStyle = rgb(nc); ctx.font = font(170, 800); const nt = String(n); ctx.fillText(nt, 640, 470);
    const nw = ctx.measureText(nt).width;
    ctx.fillStyle = rgb(COL.muted); ctx.font = font(36, 700); ctx.fillText(K.cl, 640 + nw + 16, 466);
    if (cline != null) { ctx.font = font(28, 600); ctx.fillText(`line ${fmt(cline)}`, 640 + nw + 16, 506); }
    // chart
    const L = 112, R = 1024, T = 560, B = 1160, cw = R - L, ch = B - T;
    const top = Math.max(c.total, appTotal, yline || 0, 10) * 1.1, tick = [10, 20, 25, 50, 100, 200].find((v) => top / v <= 5) || 200, maxY = Math.ceil(top / tick) * tick;
    const xs = (tt) => L + cw * Math.min(tt, maxT) / maxT, ys = (v) => T + ch * (1 - Math.max(v, 0) / maxY);
    ctx.lineWidth = 2; ctx.strokeStyle = rgb(COL.grid); ctx.fillStyle = rgb(COL.muted); ctx.font = font(26, 600); ctx.textAlign = "right";
    for (let v = 0; v <= maxY; v += tick) { ctx.beginPath(); ctx.moveTo(L, ys(v)); ctx.lineTo(R, ys(v)); ctx.stroke(); ctx.fillText(String(v), L - 14, ys(v) + 9); }
    ctx.textAlign = "center";
    const qs = ot ? [0, 900, 1800, 2700, 3600] : [0, 900, 1800, 2700];
    qs.forEach((q, i) => {
      if (i) { ctx.setLineDash([4, 8]); ctx.beginPath(); ctx.moveTo(xs(q), T); ctx.lineTo(xs(q), B); ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillText(i === 4 ? "OT" : "Q" + (i + 1), (xs(q) + xs(i === 4 ? 4200 : q + 900)) / 2, B + 44);
    });
    if (yline != null) {
      ctx.strokeStyle = rgb(COL.ink); ctx.lineWidth = 4; ctx.setLineDash([16, 10]); ctx.beginPath(); ctx.moveTo(L, ys(yline)); ctx.lineTo(R, ys(yline)); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = rgb(COL.ink); ctx.font = font(30, 800); ctx.textAlign = "left"; ctx.fillText(`line ${fmt(yline)}`, L + 10, ys(yline) - 12);
    }
    ctx.strokeStyle = rgb(COL.accent); ctx.lineWidth = 7; ctx.lineJoin = "round"; ctx.beginPath(); ctx.moveTo(xs(0), ys(0));
    let py = 0; const dots = [];
    ser.forEach((e, i) => { if (e[0] > t) return; ctx.lineTo(xs(e[0]), ys(py)); ctx.lineTo(xs(e[0]), ys(e[1])); py = e[1]; dots.push([e, i]); });
    ctx.lineTo(xs(Math.min(t, maxT)), ys(py)); ctx.stroke();
    const every = ser.length > 14 ? 5 : 1;
    dots.forEach(([e, i]) => {
      ctx.fillStyle = rgb(COL.accent); ctx.beginPath(); ctx.arc(xs(e[0]), ys(e[1]), 9, 0, 6.2832); ctx.fill();
      const crowded = i + 1 < ser.length && ser[i + 1][0] <= t && xs(ser[i + 1][0]) - xs(e[0]) < 28;
      if (!crowded && (every === 1 || (i + 1) % every === 0 || i === ser.length - 1)) { ctx.fillStyle = rgb(COL.ink); ctx.font = font(26, 800); ctx.textAlign = "center"; ctx.fillText(String(i + 1), xs(e[0]), ys(e[1]) - 18); }
    });
    // footer
    ctx.textAlign = "left"; ctx.fillStyle = rgb(COL.ink); ctx.font = font(36, 800); ctx.fillText("Research tonight's props at sharpstix.com", 56, 1266);
    ctx.fillStyle = rgb(COL.muted); ctx.font = font(26, 600);
    ctx.fillText(`${yline != null ? `Line: ${c.book || "sportsbook"} pre-game · ` : ""}Play-by-play: nflverse`, 56, 1312);
  }

  // c = { name, sub, K, ser, yline, cline, appTotal, total, maxT, ot, book }; onProgress(0..1); resolves a Blob of the GIF.
  async function make(c, onProgress) {
    palette();
    const icon = await loadIcon();
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const out = new Out();
    out.str("GIF89a"); out.u16(W); out.u16(H); out.byte(0xF6); out.byte(0); out.byte(0);
    for (const p of PAL) { out.byte(p[0]); out.byte(p[1]); out.byte(p[2]); }
    out.byte(0x21); out.byte(0xFF); out.byte(11); out.str("NETSCAPE2.0"); out.byte(3); out.byte(1); out.u16(0); out.byte(0); // loop forever
    const px = new Uint8Array(W * H);
    for (let f = 0; f <= FRAMES; f++) {
      const last = f === FRAMES, t = last ? c.maxT : (f / FRAMES) * c.maxT;
      drawFrame(ctx, c, t, last, icon);
      const d = ctx.getImageData(0, 0, W, H).data;
      for (let i = 0, j = 0; i < px.length; i++, j += 4) px[i] = LUT[((d[j] >> 3) << 10) | ((d[j + 1] >> 3) << 5) | (d[j + 2] >> 3)];
      out.byte(0x21); out.byte(0xF9); out.byte(4); out.byte(0x04); out.u16(last ? HOLD : DELAY); out.byte(0); out.byte(0);
      out.byte(0x2C); out.u16(0); out.u16(0); out.u16(W); out.u16(H); out.byte(0);
      out.byte(7); lzw(out, px, 7);
      if (onProgress) onProgress((f + 1) / (FRAMES + 1));
      await new Promise((r) => setTimeout(r, 0));   // let the page repaint the progress
    }
    out.byte(0x3B);
    return new Blob([out.a.subarray(0, out.n)], { type: "image/gif" });
  }

  window.STIX_PACEGIF = { make };
})();
