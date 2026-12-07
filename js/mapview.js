/*
 * SurgeLab - mapview.js
 * One chart of a coast on a canvas. Used for the live map, the experiment map and the forecast map.
 *
 * Layers, bottom to top:
 *   1. water field: one pixel per model cell, coloured through a lookup table and scaled up smoothly
 *   2. static chart: coastline, graticule, sea names, towns (placed so that labels never overlap), scale bar
 *   3. wind: short-lived streaks carried by the cyclone's wind (their own canvas, faded every frame)
 *   4. dynamic marks: track, the cyclone symbol, pinned points, a cross-section line, a path being drawn
 *
 * Coordinates: "grid units" are continuous cell coordinates (cell i spans [i, i+1)), y grows to the north.
 * Metres in the model frame are grid units times dx.
 */
(function (root) {
  'use strict';
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const INK = '#0f2c3d', HALO = 'rgba(248,251,250,.92)';
  const PIN_COLS = ['#7b3fa0', '#1f7a5a', '#b5651d'];

  // ---------- palettes: value -> [r, g, b, alpha] through a lookup table ----------
  function palette(lo, hi, n, fn) {
    const lut = new Float32Array(n * 4);
    for (let q = 0; q < n; q++) {
      const c = fn(lo + (hi - lo) * q / (n - 1));
      lut[4 * q] = c[0]; lut[4 * q + 1] = c[1]; lut[4 * q + 2] = c[2]; lut[4 * q + 3] = c[3];
    }
    return { lo, hi, n, lut, k: (n - 1) / (hi - lo) };
  }
  function stops(list, v) {
    if (v <= list[0][0]) return list[0][1];
    for (let s = 0; s < list.length - 1; s++) {
      const [a, A] = list[s], [b, B] = list[s + 1];
      if (v <= b) { const f = (v - a) / (b - a); return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, A[2] + (B[2] - A[2]) * f]; }
    }
    return list[list.length - 1][1];
  }
  // water above normal sea level: blue below, clear near zero, then yellow, orange, red, violet
  const SURGE_STOPS = [[0.15, [247, 224, 160]], [0.5, [247, 224, 160]], [1, [242, 163, 58]], [2, [226, 92, 38]], [3, [211, 23, 46]], [4.5, [138, 15, 40]], [6, [58, 10, 38]]];
  const SURGE = palette(-2, 8, 1001, v => {
    if (v < -0.3) { const a = clamp((-0.3 - v) / 0.7, 0, 1); return [61 + (150 - 61) * (1 - a), 109 + (182 - 109) * (1 - a), 168 + (212 - 168) * (1 - a), clamp(0.35 + a, 0, 1)]; }
    if (v < 0.15) return [0, 0, 0, 0];
    const c = stops(SURGE_STOPS, v);
    return [c[0], c[1], c[2], clamp((v - 0.15) / 0.35, 0, 1)];
  });
  const DIFF = palette(-3, 3, 601, v => {
    const a = Math.abs(v);
    if (a < 0.05) return [0, 0, 0, 0];
    const f = 0.25 + 0.75 * Math.min(1, a / 1.5);
    return v > 0 ? [211, 23, 46, f] : [46, 102, 170, f];
  });
  const PROB_STOPS = [[0, [232, 222, 242]], [0.3, [190, 160, 220]], [0.6, [136, 86, 184]], [0.9, [84, 34, 130]], [1, [58, 16, 96]]];
  const PROB = palette(0, 1, 201, v => {
    if (v < 0.04) return [0, 0, 0, 0];
    const c = stops(PROB_STOPS, v);
    return [c[0], c[1], c[2], clamp(0.55 + v, 0, 1)];
  });
  const PALETTES = { surge: SURGE, diff: DIFF, prob: PROB };
  function cssColor(pal, v) {
    const p = PALETTES[pal], q = clamp(Math.round((v - p.lo) * p.k), 0, p.n - 1), l = p.lut;
    const a = l[4 * q + 3], bg = [223, 234, 236];
    return `rgb(${[0, 1, 2].map(c => Math.round(bg[c] + (l[4 * q + c] - bg[c]) * a)).join(',')})`;
  }

  // ---------- chart base colours with a little relief shading ----------
  function baseColours(G) {
    const N = G.nx * G.ny, out = new Float32Array(3 * N), nx = G.nx, ny = G.ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = i + nx * j, c = G.cls[k], b = G.b[k];
      let r, g, bl;
      if (c === 0) {
        const f = Math.sqrt(Math.min(200, -b) / 200);
        r = 226 - 52 * f; g = 236 - 36 * f; bl = 238 - 26 * f;
      } else {
        const e = clamp(b / 25, 0, 1);
        if (c === 2) { r = 190; g = 206; bl = 180; }
        else { r = 237 - 22 * e; g = 234 - 20 * e; bl = 222 - 26 * e; }
        // light from the north-west
        const bw = i > 0 && G.cls[k - 1] !== 0 ? G.b[k - 1] : b, bn = j < ny - 1 && G.cls[k + nx] !== 0 ? G.b[k + nx] : b;
        const s = clamp(((b - bw) - (bn - b)) * 0.9, -14, 14);
        r -= s; g -= s; bl -= s;
      }
      out[3 * k] = r; out[3 * k + 1] = g; out[3 * k + 2] = bl;
    }
    return out;
  }

  // ---------- the map ----------
  class SLMap {
    constructor(canvas, opt) {
      this.cv = canvas; this.ctx = canvas.getContext('2d');
      this.opt = Object.assign({ names: true, interactive: true }, opt || {});
      this.fig = this.opt.fig || canvas.parentElement;
      this.water = document.createElement('canvas'); this.wctx = this.water.getContext('2d');
      this.stat = document.createElement('canvas'); this.sctx = this.stat.getContext('2d');
      this.trail = document.createElement('canvas'); this.tctx = this.trail.getContext('2d');
      this.G = null; this.cs = null; this.base = null; this.img = null;
      this.statKey = ''; this.mode = 'read'; this.parts = []; this.windFn = null;
      this.w = 1; this.h = 1; this.dpr = 1;
      this.drag = null; this.cb = {};
      this.avoid = []; // css-pixel rectangles kept clear of town labels (HUD, buttons)
      this.partScale = matchMedia('(pointer: coarse)').matches ? 0.6 : 1; // fewer streaks on phones; adjusted by frame rate
      this.fadeCv = null; this.fadeT0 = 0;
      if (this.opt.interactive) this.bind();
    }
    on(name, fn) { this.cb[name] = fn; return this; }

    setGrid(G, cs) {
      this.G = G; this.cs = cs;
      this.base = baseColours(G);
      this.water.width = G.nx; this.water.height = G.ny;
      this.img = this.wctx.createImageData(G.nx, G.ny);
      this.statKey = ''; this.parts = [];
      this.fieldKey = null;
    }
    // grid <-> geography <-> canvas
    toGrid(lat, lon) { const G = this.G; return [((lon - G.lon0) * G.kx - G.x0) / G.dx, ((lat - G.lat0) * G.ky - G.y0) / G.dx]; }
    toLatLon(gx, gy) { const G = this.G; return [(gy * G.dx + G.y0) / G.ky + G.lat0, (gx * G.dx + G.x0) / G.kx + G.lon0]; }
    X(gx) { return gx * this.w / this.G.nx; }
    Y(gy) { return this.h - gy * this.h / this.G.ny; }
    fromCss(cx, cy) { // css pixels inside the canvas -> grid units
      const r = this.cv.getBoundingClientRect();
      return [(cx - r.left) / r.width * this.G.nx, (1 - (cy - r.top) / r.height) * this.G.ny];
    }

    fit() {
      const r = this.cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (this.cv.width !== w || this.cv.height !== h) {
        this.cv.width = w; this.cv.height = h;
        this.trail.width = w; this.trail.height = h;
      }
      this.w = w; this.h = h; this.dpr = dpr; this.cssW = r.width; this.cssH = r.height;
    }

    // ---------- layer 1: the water field ----------
    paint(field, pal) {
      const G = this.G, d = this.img.data, nx = G.nx, ny = G.ny, base = this.base;
      const P = PALETTES[pal || 'surge'], lut = P.lut, lo = P.lo, kk = P.k, top = P.n - 1;
      for (let j = 0; j < ny; j++) {
        const row = 4 * nx * (ny - 1 - j);
        for (let i = 0; i < nx; i++) {
          const k = i + nx * j, p = row + 4 * i;
          let r = base[3 * k], g = base[3 * k + 1], b = base[3 * k + 2];
          const v = field ? field[k] : NaN;
          if (v === v) { // not NaN
            let q = Math.round((v - lo) * kk); q = q < 0 ? 0 : q > top ? top : q;
            const a = lut[4 * q + 3];
            if (a > 0) { r += (lut[4 * q] - r) * a; g += (lut[4 * q + 1] - g) * a; b += (lut[4 * q + 2] - b) * a; }
          }
          d[p] = r; d[p + 1] = g; d[p + 2] = b; d[p + 3] = 255;
        }
      }
      this.wctx.putImageData(this.img, 0, 0);
    }

    // ---------- layer 2: static chart ----------
    staticLayer() {
      const key = `${this.w}x${this.h}|${this.G.id}|${this.names ? this.names.join() : ''}|${this.avoid.map(a => a.join()).join(';')}`;
      if (key === this.statKey) return;
      this.statKey = key;
      const c = this.sctx, w = this.w, h = this.h, dpr = this.dpr, G = this.G, cs = this.cs;
      this.stat.width = w; this.stat.height = h;
      c.clearRect(0, 0, w, h);
      c.lineJoin = 'round'; c.lineCap = 'round';
      // graticule, chart style: thin lines with labels just inside the edges
      const [lat0, lon0] = this.toLatLon(0, 0), [lat1, lon1] = this.toLatLon(G.nx, G.ny);
      const span = Math.max(lon1 - lon0, lat1 - lat0), stp = span > 6 ? 2 : span > 3 ? 1 : 0.5;
      const deg = (v, pos, neg) => {
        const a = Math.abs(v), d = Math.floor(a + 1e-9), m = Math.round((a - d) * 60);
        return `${d}°${m ? String(m).padStart(2, '0') + '′' : ''}${v >= 0 ? pos : neg}`;
      };
      c.strokeStyle = 'rgba(15,44,61,.10)'; c.lineWidth = 1 * dpr;
      c.font = `${10.5 * dpr}px Archivo, sans-serif`; c.fillStyle = 'rgba(15,44,61,.5)';
      for (let lo = Math.ceil(lon0 / stp) * stp; lo < lon1; lo += stp) {
        const x = this.X(this.toGrid(lat0, lo)[0]);
        c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke();
        c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillText(deg(lo, 'E', 'W'), x + 3 * dpr, h - 3 * dpr);
      }
      for (let la = Math.ceil(lat0 / stp) * stp; la < lat1; la += stp) {
        const y = this.Y(this.toGrid(la, lon0)[1]);
        c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
        c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillText(deg(la, 'N', 'S'), 3 * dpr, y - 2 * dpr);
      }
      // coastline
      c.lineWidth = 0.9 * dpr; c.strokeStyle = 'rgba(15,44,61,.55)';
      for (const ring of G.coast) { c.beginPath(); ring.forEach(([x, y], q) => (q ? c.lineTo(this.X(x), this.Y(y)) : c.moveTo(this.X(x), this.Y(y)))); c.stroke(); }
      // sea names
      c.font = `italic ${13 * dpr}px "Source Serif 4", Georgia, serif`; c.fillStyle = 'rgba(15,44,61,.45)'; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (const [n, lon, lat] of cs.water) { const [gx, gy] = this.toGrid(lat, lon); c.fillText(n, this.X(gx), this.Y(gy)); }
      // towns, with labels placed where they do not collide
      if (this.opt.names) {
        const narrow = this.cssW < 520, names = this.names || (narrow ? cs.few : cs.names);
        const taken = this.avoid.map(([x, y, ww, hh]) => [x * dpr, y * dpr, ww * dpr, hh * dpr]);
        const hit = r => taken.some(t => r[0] < t[0] + t[2] && r[0] + r[2] > t[0] && r[1] < t[1] + t[3] && r[1] + r[3] > t[1]);
        c.font = `500 ${12.5 * dpr}px Archivo, sans-serif`; c.textBaseline = 'middle';
        const pts = [];
        for (const nm of names) {
          const p = G.places.find(q => q.en === nm); if (!p) continue;
          const [gx, gy] = this.toGrid(p.lat, p.lon);
          pts.push({ nm, x: this.X(gx), y: this.Y(gy) });
        }
        for (const p of pts) taken.push([p.x - 3 * dpr, p.y - 3 * dpr, 6 * dpr, 6 * dpr]);
        for (const p of pts) {
          const tw = c.measureText(p.nm).width, th = 14 * dpr, g = 6 * dpr;
          const right = p.x < w * 0.72;
          const cands = [
            [right ? p.x + g : p.x - g - tw, p.y - th / 2, right ? 'left' : 'right'],
            [right ? p.x - g - tw : p.x + g, p.y - th / 2, right ? 'right' : 'left'],
            [p.x - tw / 2, p.y - th - 4 * dpr, 'center'],
            [p.x - tw / 2, p.y + 4 * dpr, 'center'],
            [p.x + g * 0.6, p.y - th - 1 * dpr, 'left'],
            [p.x + g * 0.6, p.y + 1 * dpr, 'left'],
            [p.x - g * 0.6 - tw, p.y - th - 1 * dpr, 'right'],
            [p.x - g * 0.6 - tw, p.y + 1 * dpr, 'right']
          ];
          let ok = null;
          for (const cd of cands) {
            const r = [cd[0] - 2 * dpr, cd[1], tw + 4 * dpr, th];
            if (r[0] < 2 * dpr || r[0] + r[2] > w - 2 * dpr || r[1] < 2 * dpr || r[1] + r[3] > h - 22 * dpr) continue;
            if (!hit(r)) { ok = cd; taken.push(r); break; }
          }
          c.fillStyle = INK; c.beginPath(); c.arc(p.x, p.y, 2.6 * dpr, 0, 2 * Math.PI); c.fill();
          if (!ok) continue;
          const tx = ok[2] === 'left' ? ok[0] : ok[2] === 'right' ? ok[0] + tw : ok[0] + tw / 2, ty = ok[1] + th / 2;
          c.textAlign = ok[2]; c.lineWidth = 3.2 * dpr; c.strokeStyle = HALO;
          c.strokeText(p.nm, tx, ty); c.fillStyle = INK; c.fillText(p.nm, tx, ty);
        }
      }
      // scale bar
      const kmPx = 1000 / G.dx * (w / G.nx), bar = [25, 50, 100, 200].find(v => v * kmPx > 60 * dpr) || 200;
      const bx = w - 16 * dpr - bar * kmPx, by = h - 16 * dpr;
      c.fillStyle = INK; c.fillRect(bx, by, bar * kmPx, 3 * dpr);
      c.fillRect(bx, by - 4 * dpr, 1.5 * dpr, 7 * dpr); c.fillRect(bx + bar * kmPx - 1.5 * dpr, by - 4 * dpr, 1.5 * dpr, 7 * dpr);
      c.font = `${11.5 * dpr}px Archivo, sans-serif`; c.textAlign = 'right'; c.textBaseline = 'bottom';
      c.lineWidth = 3 * dpr; c.strokeStyle = HALO; c.strokeText(`${bar} km`, w - 16 * dpr, by - 5 * dpr); c.fillStyle = INK; c.fillText(`${bar} km`, w - 16 * dpr, by - 5 * dpr);
    }

    // ---------- layer 3: wind streaks ----------
    setWind(fn) {
      if (!fn && this.windFn) { this.parts = []; this.tctx.clearRect(0, 0, this.trail.width, this.trail.height); }
      this.windFn = fn;
    }
    spawn(p, S) {
      const G = this.G, W = G.nx * G.dx, H = G.ny * G.dx;
      if (S && Math.random() < 0.7) {
        const a = Math.random() * 2 * Math.PI, r = Math.sqrt(Math.random()) * Math.min(Math.max(W, H) * 0.45, 9 * S.rm + 60e3);
        p.x = S.X + r * Math.cos(a); p.y = S.Y + r * Math.sin(a);
      } else { p.x = Math.random() * W; p.y = Math.random() * H; }
      p.age = 0; p.life = 30 + Math.floor(Math.random() * 60);
    }
    windStep(S) {
      if (!this.windFn || !this.G) return;
      const G = this.G, W = G.nx * G.dx, H = G.ny * G.dx, c = this.tctx, w = this.w, h = this.h, dpr = this.dpr;
      const want = clamp(Math.round(this.cssW * this.cssH / 280 * this.partScale), 150, 2200);
      while (this.parts.length < want) { const p = {}; this.spawn(p, S); p.age = Math.floor(Math.random() * p.life); this.parts.push(p); }
      if (this.parts.length > want) this.parts.length = want;
      c.globalCompositeOperation = 'destination-in'; c.fillStyle = 'rgba(0,0,0,0.9)'; c.fillRect(0, 0, w, h);
      c.globalCompositeOperation = 'source-over'; c.lineCap = 'round'; c.lineWidth = 1.15 * dpr;
      const mPerPx = W / w, step = 0.07 * dpr * mPerPx, out = [0, 0], sx = w / W, sy = h / H;
      // three alpha buckets so each frame needs only three strokes
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      for (const p of this.parts) {
        this.windFn(p.x, p.y, out);
        const sp = Math.sqrt(out[0] * out[0] + out[1] * out[1]);
        const nx = p.x + out[0] * step, ny = p.y + out[1] * step;
        if (sp > 4) {
          const b = sp > 40 ? 2 : sp > 18 ? 1 : 0;
          paths[b].moveTo(p.x * sx, h - p.y * sy); paths[b].lineTo(nx * sx, h - ny * sy);
        }
        p.x = nx; p.y = ny; p.age++;
        if (p.age > p.life || p.x < 0 || p.y < 0 || p.x > W || p.y > H) this.spawn(p, S);
      }
      const al = [0.28, 0.5, 0.75];
      for (let b = 0; b < 3; b++) { c.strokeStyle = `rgba(14,38,52,${al[b]})`; c.stroke(paths[b]); }
    }

    // ---------- render everything ----------
    /*
     * st: { field, pal, fieldKey, track, storm (S at the shown time), trackT (hours from landfall shown),
     *       pins: [{gx, gy}], section: {a:[gx,gy], b:[gx,gy]}, plume: [tracks], caption: {title, sub} }
     */
    render(st) {
      if (!this.G) return;
      this.fit();
      if (st.fieldKey == null || st.fieldKey !== this.fieldKey) { this.paint(st.field, st.pal); this.fieldKey = st.fieldKey; }
      this.staticLayer();
      const c = this.ctx, w = this.w, h = this.h, dpr = this.dpr;
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
      c.clearRect(0, 0, w, h);
      c.drawImage(this.water, 0, 0, w, h);
      c.drawImage(this.stat, 0, 0);
      if (this.windFn) c.drawImage(this.trail, 0, 0);
      const pt = (lat, lon) => { const [gx, gy] = this.toGrid(lat, lon); return [this.X(gx), this.Y(gy)]; };
      // forecast plume: every member's track, thin
      if (st.plume) {
        c.lineWidth = 1 * dpr; c.strokeStyle = 'rgba(15,44,61,.35)';
        for (const tr of st.plume) { c.beginPath(); tr.forEach((p, q) => { const [x, y] = pt(p.lat, p.lon); q ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke(); }
      }
      if (st.track) {
        c.setLineDash([6 * dpr, 5 * dpr]); c.lineWidth = 1.5 * dpr; c.strokeStyle = 'rgba(15,44,61,.75)';
        c.beginPath(); st.track.forEach((p, q) => { const [x, y] = pt(p.lat, p.lon); q ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke(); c.setLineDash([]);
        // the part already travelled, solid
        if (st.trackT != null && root.SLStorm) {
          const ST = root.SLStorm, t0 = st.track[0].h, t1 = Math.min(st.trackT, st.track[st.track.length - 1].h);
          if (t1 > t0) {
            c.lineWidth = 2.6 * dpr; c.strokeStyle = INK; c.beginPath();
            for (let hh = t0, q = 0; hh <= t1 + 1e-9; hh = Math.min(t1, hh + 0.5), q++) {
              const s = ST.at(st.track, hh), [x, y] = pt(s.lat, s.lon);
              q ? c.lineTo(x, y) : c.moveTo(x, y);
              if (hh >= t1) break;
            }
            c.stroke();
          }
        }
        // landfall mark
        const L = root.SLStorm ? root.SLStorm.at(st.track, 0) : null;
        if (L) { const [x, y] = pt(L.lat, L.lon); c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 1.5 * dpr; c.beginPath(); c.arc(x, y, 3.6 * dpr, 0, 2 * Math.PI); c.fill(); c.stroke(); }
      }
      if (st.storm) this.cyclone(st.storm);
      if (st.section) this.sectionLine(st.section.a, st.section.b);
      if (st.pins) st.pins.forEach((p, q) => this.pin(p, q));
      if (this.drag && this.drag.kind === 'path') this.pathLine(this.drag.pts);
      if (st.caption) this.burnCaption(st.caption);
      // cross-fade from the previous picture when the view changes
      if (this.fadeCv) {
        const f = (performance.now() - this.fadeT0) / 320;
        if (f >= 1 || this.fadeCv.width !== w || this.fadeCv.height !== h) this.fadeCv = null;
        else { c.save(); c.globalAlpha = 1 - f * f * (3 - 2 * f); c.drawImage(this.fadeCv, 0, 0); c.restore(); }
      }
    }
    beginFade() {
      if (!this.G || !this.cv.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const f = document.createElement('canvas'); f.width = this.cv.width; f.height = this.cv.height;
      f.getContext('2d').drawImage(this.cv, 0, 0);
      this.fadeCv = f; this.fadeT0 = performance.now();
    }
    fading() { return !!this.fadeCv && performance.now() - this.fadeT0 < 340; }
    // keep the frame rate up on slow devices by thinning the wind streaks
    adapt(dt) {
      this.ema = this.ema == null ? dt : this.ema * 0.92 + dt * 0.08;
      if (this.ema > 1 / 42 && this.partScale > 0.3) { this.partScale *= 0.93; this.ema = 1 / 50; }
      else if (this.ema < 1 / 57 && this.partScale < 1) this.partScale = Math.min(1, this.partScale * 1.01);
    }
    cyclone(S) {
      const c = this.ctx, dpr = this.dpr, G = this.G;
      const cx = this.X(S.X / G.dx), cy = this.Y(S.Y / G.dx), rr = Math.max(9 * dpr, S.rm / G.dx * (this.w / G.nx));
      const dir = S.lat < 0 ? 1 : -1; // canvas y points down: anticlockwise on the chart is clockwise in canvas
      c.save();
      c.fillStyle = 'rgba(15,44,61,.18)'; c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 1.5 * dpr;
      c.beginPath(); c.arc(cx, cy, rr, 0, 2 * Math.PI); c.fill(); c.stroke();
      // the meteorological cyclone symbol: a ring with two curved arms, turning with the spin
      const r0 = 6 * dpr, arm = 15 * dpr;
      const drawSym = (col, lw) => {
        c.strokeStyle = col; c.lineWidth = lw;
        c.beginPath(); c.arc(cx, cy, r0, 0, 2 * Math.PI); c.stroke();
        for (const a0 of [0, Math.PI]) {
          c.beginPath();
          for (let s = 0; s <= 1.0001; s += 0.1) {
            const a = a0 + dir * s * 1.6, r = r0 + s * (arm - r0);
            const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
            s ? c.lineTo(x, y) : c.moveTo(cx + r0 * Math.cos(a0), cy + r0 * Math.sin(a0));
          }
          c.stroke();
        }
      };
      drawSym('rgba(255,255,255,.95)', 5 * dpr);
      drawSym('#d3172e', 2.4 * dpr);
      c.restore();
    }
    pin(p, q) {
      const c = this.ctx, dpr = this.dpr, x = this.X(p.gx), y = this.Y(p.gy);
      c.fillStyle = PIN_COLS[q % 3]; c.strokeStyle = '#fff'; c.lineWidth = 2 * dpr;
      c.beginPath(); c.arc(x, y - 13 * dpr, 8.5 * dpr, 0, 2 * Math.PI); c.moveTo(x - 4 * dpr, y - 6 * dpr); c.lineTo(x, y); c.lineTo(x + 4 * dpr, y - 6 * dpr); c.fill(); c.stroke();
      c.beginPath(); c.arc(x, y - 13 * dpr, 8.5 * dpr, 0, 2 * Math.PI); c.fill();
      c.fillStyle = '#fff'; c.font = `700 ${11 * dpr}px Archivo, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(q + 1), x, y - 12.5 * dpr);
    }
    sectionLine(a, b) {
      const c = this.ctx, dpr = this.dpr, ax = this.X(a[0]), ay = this.Y(a[1]), bx = this.X(b[0]), by = this.Y(b[1]);
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 3.5 * dpr; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
      c.strokeStyle = 'rgba(15,44,61,.7)'; c.lineWidth = 1.3 * dpr; c.setLineDash([2 * dpr, 3 * dpr]); c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke(); c.setLineDash([]);
      for (const [x, y, t] of [[ax, ay, 'A'], [bx, by, 'B']]) {
        c.fillStyle = 'rgba(15,44,61,.85)'; c.beginPath(); c.arc(x, y, 7.5 * dpr, 0, 2 * Math.PI); c.fill();
        c.fillStyle = '#fff'; c.font = `700 ${10 * dpr}px Archivo, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(t, x, y + 0.5 * dpr);
      }
    }
    pathLine(pts) {
      if (!pts || pts.length < 2) return;
      const c = this.ctx, dpr = this.dpr;
      c.lineCap = 'round'; c.lineJoin = 'round';
      c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 6 * dpr; c.beginPath(); pts.forEach((p, q) => (q ? c.lineTo(this.X(p[0]), this.Y(p[1])) : c.moveTo(this.X(p[0]), this.Y(p[1])))); c.stroke();
      c.strokeStyle = '#d3172e'; c.lineWidth = 2.6 * dpr; c.stroke();
    }
    burnCaption(cap) {
      const c = this.ctx, dpr = this.dpr, pad = 10 * dpr;
      c.font = `700 ${15 * dpr}px Archivo, sans-serif`; const w1 = c.measureText(cap.title).width;
      c.font = `800 ${22 * dpr}px Archivo, sans-serif`; const w2 = c.measureText(cap.sub).width;
      const bw = Math.max(w1, w2) + 2 * pad, bh = 58 * dpr;
      c.fillStyle = 'rgba(248,251,250,.94)'; c.fillRect(12 * dpr, 12 * dpr, bw, bh);
      c.strokeStyle = '#c9d8db'; c.lineWidth = 1 * dpr; c.strokeRect(12 * dpr, 12 * dpr, bw, bh);
      c.fillStyle = INK; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
      c.font = `700 ${15 * dpr}px Archivo, sans-serif`; c.fillText(cap.title, 12 * dpr + pad, 33 * dpr);
      c.font = `800 ${22 * dpr}px Archivo, sans-serif`; c.fillText(cap.sub, 12 * dpr + pad, 59 * dpr);
      c.font = `${11 * dpr}px Archivo, sans-serif`; c.fillStyle = 'rgba(15,44,61,.6)'; c.textAlign = 'right';
      c.fillText('SurgeLab, a teaching model, not a forecast', this.w - 16 * dpr, 20 * dpr);
    }

    // ---------- pointer: probe, pin, cross-section, drawn path ----------
    setMode(m) {
      this.mode = m; this.drag = null;
      this.cv.style.touchAction = m === 'read' ? 'pan-y' : 'none';
      this.cv.style.cursor = m === 'read' ? 'crosshair' : m === 'path' ? 'copy' : 'cell';
    }
    bind() {
      const cv = this.cv;
      cv.addEventListener('pointerdown', e => {
        if (!this.G || e.button > 0) return;
        const g = this.fromCss(e.clientX, e.clientY);
        if (this.mode === 'read') { this.drag = { kind: 'tap', x: e.clientX, y: e.clientY }; return; }
        cv.setPointerCapture(e.pointerId);
        e.preventDefault();
        if (this.mode === 'section') this.drag = { kind: 'section', a: g, b: g };
        if (this.mode === 'path') this.drag = { kind: 'path', pts: [g], last: [e.clientX, e.clientY] };
        if (this.cb.hideProbe) this.cb.hideProbe();
      });
      cv.addEventListener('pointermove', e => {
        if (!this.G) return;
        const g = this.fromCss(e.clientX, e.clientY);
        const d = this.drag;
        if (d && d.kind === 'section') { d.b = g; if (this.cb.sectionDraft) this.cb.sectionDraft(d.a, d.b); return; }
        if (d && d.kind === 'path') {
          if (Math.hypot(e.clientX - d.last[0], e.clientY - d.last[1]) >= 5) { d.pts.push(g); d.last = [e.clientX, e.clientY]; if (this.cb.redraw) this.cb.redraw(); }
          return;
        }
        if (d && d.kind === 'tap' && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) this.drag = null;
        if (this.mode === 'read' && e.pointerType !== 'touch' && this.cb.probe) this.probeAt(g, e);
      });
      const end = e => {
        const d = this.drag; this.drag = null;
        if (!d || !this.G) return;
        const g = this.fromCss(e.clientX, e.clientY);
        if (d.kind === 'tap') {
          if (e.type === 'pointercancel') return;
          if (e.pointerType === 'touch' && this.cb.probe) this.probeAt(g, e);
          if (this.cb.tap) this.cb.tap(g);
        }
        if (d.kind === 'section') {
          d.b = g;
          const px = Math.hypot((d.b[0] - d.a[0]) * this.cssW / this.G.nx, (d.b[1] - d.a[1]) * this.cssH / this.G.ny);
          if (this.cb.section) this.cb.section(px > 14 ? d.a : null, px > 14 ? d.b : null);
        }
        if (d.kind === 'path') { d.pts.push(g); if (this.cb.path) this.cb.path(d.pts); }
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && this.cb.hideProbe) this.cb.hideProbe(); });
    }
    probeAt(g, e) {
      const G = this.G, i = Math.floor(g[0]), j = Math.floor(g[1]);
      if (i < 0 || j < 0 || i >= G.nx || j >= G.ny) { if (this.cb.hideProbe) this.cb.hideProbe(); return; }
      this.cb.probe(i + G.nx * j, i, j, e);
    }
  }

  root.SLMap = { SLMap, palette, PALETTES, cssColor, PIN_COLS, SURGE_STOPS };
})(typeof self !== 'undefined' ? self : this);
