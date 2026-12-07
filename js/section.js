/*
 * SurgeLab - section.js
 * A vertical slice through the model along a line A-B: sea floor, land, the water now and the highest
 * water of the run. Heights above sea level are drawn to scale; depths below it are compressed (square
 * root), so a 200 m deep shelf and a 6 m surge fit in one picture. The axis says so.
 */
(function (root) {
  'use strict';
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  // bilinear sample of a cell-centred field; for water fields, dry cells (NaN) are left out
  function sample(G, arr, gx, gy, wet) {
    const x = gx - 0.5, y = gy - 0.5, i0 = Math.floor(x), j0 = Math.floor(y), fx = x - i0, fy = y - j0;
    let s = 0, w = 0;
    for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
      const i = clamp(i0 + di, 0, G.nx - 1), j = clamp(j0 + dj, 0, G.ny - 1), v = arr[i + G.nx * j];
      const ww = (di ? fx : 1 - fx) * (dj ? fy : 1 - fy);
      if (wet && !(v === v)) continue;
      s += v * ww; w += ww;
    }
    if (wet) return w > 0.35 ? s / w : NaN;
    return s / w;
  }

  /*
   * o: { G, a: [gx, gy], b: [gx, gy], now: Float32Array (water level above normal sea, NaN = dry) or null,
   *      max: Float32Array or null, slr (m), names: places to mark }
   * Returns a summary for the caption.
   */
  function render(cv, o) {
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext('2d'), G = o.G;
    c.clearRect(0, 0, w, h);
    if (!G || !o.a || !o.b) return null;
    const kmPer = G.dx / 1000, L = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) * kmPer;
    const n = clamp(Math.round(L / (kmPer / 3)), 40, 420);
    const S = [];
    let landTop = 0, deep = 5, wTop = 0;
    const slr = o.slr || 0;
    for (let q = 0; q <= n; q++) {
      const f = q / n, gx = o.a[0] + (o.b[0] - o.a[0]) * f, gy = o.a[1] + (o.b[1] - o.a[1]) * f;
      const i = clamp(Math.floor(gx), 0, G.nx - 1), j = clamp(Math.floor(gy), 0, G.ny - 1), k = i + G.nx * j;
      const bed = sample(G, G.b, gx, gy, false);
      const now = o.now ? sample(G, o.now, gx, gy, true) : NaN;
      const mx = o.max ? sample(G, o.max, gx, gy, true) : NaN;
      S.push({ d: f * L, bed, now, mx, land: G.cls[k] !== 0 });
      if (bed > landTop) landTop = bed;
      if (-bed > deep) deep = -bed;
      if (now === now) wTop = Math.max(wTop, now + slr);
      if (mx === mx) wTop = Math.max(wTop, mx + slr);
    }
    deep = Math.min(deep, 200);
    const top = Math.max(4, Math.ceil(Math.max(wTop, Math.min(landTop, 10)) + 1));
    const pl = 46 * dpr, pr = 12 * dpr, pt = 12 * dpr, pb = 24 * dpr;
    const H0 = pt + (h - pt - pb) * 0.58; // sea level
    const X = d => pl + (w - pl - pr) * d / Math.max(1e-9, L);
    const Y = z => (z >= 0 ? H0 - (H0 - pt) * Math.min(z, top) / top : H0 + (h - pb - H0) * Math.sqrt(Math.min(-z, deep) / deep));
    // axis
    c.font = `${11 * dpr}px Archivo, sans-serif`; c.fillStyle = '#55707f'; c.textAlign = 'right'; c.textBaseline = 'middle';
    c.strokeStyle = '#d6e2e4'; c.lineWidth = 1 * dpr;
    const ticks = [top, Math.round(top / 2), 0, -5, -20, -50, -100, -200].filter((z, q, arr) => z <= top && -z <= deep + 1e-9 && arr.indexOf(z) === q);
    for (const z of ticks) {
      const y = Y(z); c.beginPath(); c.moveTo(pl, y); c.lineTo(w - pr, y); c.stroke();
      c.fillText(z === 0 ? '0 m' : `${z > 0 ? '+' : '−'}${Math.abs(z)}`, pl - 6 * dpr, y);
    }
    // sea floor and land
    c.beginPath(); c.moveTo(X(0), h - pb);
    S.forEach(s => c.lineTo(X(s.d), Y(s.bed)));
    c.lineTo(X(L), h - pb); c.closePath();
    c.fillStyle = '#c9b98c'; c.fill();
    // darker fill below sea level for the sea floor
    c.save(); c.beginPath(); c.rect(0, H0, w, h); c.clip();
    c.beginPath(); c.moveTo(X(0), h - pb); S.forEach(s => c.lineTo(X(s.d), Y(s.bed))); c.lineTo(X(L), h - pb); c.closePath();
    c.fillStyle = '#3b4c4f'; c.fill(); c.restore();
    // water now: fill between the bed and the surface wherever the cell is wet
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        c.beginPath(); run.forEach((s, q) => (q ? c.lineTo(X(s.d), Y(s.now + slr)) : c.moveTo(X(s.d), Y(s.now + slr))));
        for (let q = run.length - 1; q >= 0; q--) c.lineTo(X(run[q].d), Y(run[q].bed));
        c.closePath(); c.fillStyle = 'rgba(46,112,150,.72)'; c.fill();
        c.beginPath(); run.forEach((s, q) => (q ? c.lineTo(X(s.d), Y(s.now + slr)) : c.moveTo(X(s.d), Y(s.now + slr))));
        c.strokeStyle = '#0f2c3d'; c.lineWidth = 1.6 * dpr; c.stroke();
      }
      run = [];
    };
    S.forEach(s => { if (s.now === s.now && s.now + slr > s.bed) run.push(s); else flush(); });
    flush();
    // normal sea level
    c.setLineDash([4 * dpr, 4 * dpr]); c.strokeStyle = 'rgba(15,44,61,.55)'; c.lineWidth = 1 * dpr;
    c.beginPath(); c.moveTo(pl, Y(slr)); c.lineTo(w - pr, Y(slr)); c.stroke();
    // highest water of the run
    c.setLineDash([2 * dpr, 3 * dpr]); c.strokeStyle = '#d3172e'; c.lineWidth = 1.6 * dpr; c.beginPath();
    let pen = false;
    S.forEach(s => { if (s.mx === s.mx && s.mx + slr > s.bed + 0.02) { const x = X(s.d), y = Y(s.mx + slr); pen ? c.lineTo(x, y) : c.moveTo(x, y); pen = true; } else pen = false; });
    c.stroke(); c.setLineDash([]);
    // ends and distance ticks
    c.fillStyle = '#0f2c3d'; c.font = `700 ${12 * dpr}px Archivo, sans-serif`; c.textBaseline = 'top';
    c.textAlign = 'left'; c.fillText('A', pl + 4 * dpr, pt);
    c.textAlign = 'right'; c.fillText('B', w - pr - 4 * dpr, pt);
    c.font = `${11 * dpr}px Archivo, sans-serif`; c.fillStyle = '#55707f'; c.textAlign = 'center'; c.textBaseline = 'bottom';
    const stp = [10, 20, 50, 100, 200].find(v => (w - pl - pr) / (L / v) > 70 * dpr) || 200;
    for (let d = 0; d <= L + 1e-9; d += stp) c.fillText(`${d} km`, clamp(X(d), pl + 14 * dpr, w - pr - 18 * dpr), h - 3 * dpr);
    // summary: where the water stands highest right now, and the coast
    let best = null;
    for (const s of S) if (s.now === s.now && (!best || s.now > best.now)) best = s;
    const coast = S.findIndex((s, q) => q > 0 && s.land !== S[q - 1].land);
    if (best && best.now > 0.2) {
      const x = X(best.d), y = Y(best.now + slr);
      c.fillStyle = '#0f2c3d'; c.beginPath(); c.arc(x, y, 3 * dpr, 0, 2 * Math.PI); c.fill();
      c.font = `700 ${12 * dpr}px Archivo, sans-serif`; c.textAlign = x > w * 0.7 ? 'right' : 'left'; c.textBaseline = 'bottom';
      c.lineWidth = 3 * dpr; c.strokeStyle = 'rgba(248,251,250,.9)';
      const t = `+${best.now.toFixed(1)} m`; c.strokeText(t, x + (x > w * 0.7 ? -6 : 6) * dpr, y - 3 * dpr); c.fillText(t, x + (x > w * 0.7 ? -6 : 6) * dpr, y - 3 * dpr);
    }
    return { L, coastKm: coast > 0 ? S[coast].d : null, best: best ? best.now : null };
  }

  root.SLSection = { render, sample };
})(typeof self !== 'undefined' ? self : this);
