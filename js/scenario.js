/*
 * SurgeLab - scenario.js
 * Turns the grid + a scenario (storm, mangroves, embankments, sea-level rise, tide) into a running model,
 * and records what the app shows: maximum water level everywhere, flooded land, gauge time series, frames.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const SW = isNode ? require('./sw.js') : root.SW;
  const ST = isNode ? require('./storm.js') : root.SLStorm;
  const OMEGA = 7.2921e-5;
  const MANNING = { sea: 0.015, land: 0.035, mangrove: 0.14, hills: 0.05 };
  const M2 = 2 * Math.PI / (12.4206 * 3600);

  /*
   * sc: { track, mangroves (bool), embank (bool), crest (m), slr (m), tideAmp (m at the open sea), tidePhase (rad),
   *       depthCap (m), order, hoursBefore, hoursAfter }
   */
  function build(grid, sc) {
    const { nx, ny, dx } = grid, N = nx * ny;
    const cap = sc.depthCap || 200;
    const b = new Float64Array(N), n = new Float64Array(N);
    const deep = sc.deepShelf || 0; // experiment: every sea cell at least this deep (m)
    for (let k = 0; k < N; k++) {
      let z = Math.max(grid.b[k], -cap);
      const c = grid.cls[k];
      if (deep && c === 0) z = Math.min(z, -deep);
      if (sc.embank && grid.emb && grid.emb[k]) z = Math.max(z, sc.crest || 4.5);
      b[k] = z;
      n[k] = c === 0 ? MANNING.sea : c === 2 ? (sc.mangroves === false ? MANNING.land : MANNING.mangrove) : c === 3 ? MANNING.hills : MANNING.land;
    }
    const f = new Float64Array(ny);
    if (!sc.noRotation) for (let j = 0; j < ny; j++) f[j] = 2 * OMEGA * Math.sin((((j + 0.5) * dx + grid.y0) / grid.ky + grid.lat0) * Math.PI / 180);
    const bc = Object.assign({ west: 'open', east: 'open', south: 'open', north: 'wall' }, grid.bc || {});
    const m = new SW.Model({ nx, ny, dx, dy: dx, b, n, f, order: sc.order || 2, bc });
    // sponge along the open edges (sea cells only), relaxing towards the outside sea level
    const sp = new Float64Array(N), W = 8, rate = 1 / 1800;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = i + nx * j;
      if (grid.cls[k] !== 0) continue;
      const d = Math.min(bc.west === 'open' ? i : 1e9, bc.east === 'open' ? nx - 1 - i : 1e9,
        bc.south === 'open' ? j : 1e9, bc.north === 'open' ? ny - 1 - j : 1e9);
      if (d < W) sp[k] = rate * ((W - d) / W) ** 2;
    }
    m.sponge = sp;
    // outside sea level: sea-level rise + an M2 tide that is eased in over the first 6 hours
    const slr = sc.slr || 0, amp = sc.tideAmp || 0, ph = sc.tidePhase || 0;
    m.etaExt = t => slr + amp * Math.min(1, t / 21600) * Math.cos(M2 * t - ph);
    // start: sea at the outside level; land dry unless lower than the sea (then bathtub-filled)
    m.setEta(k => (grid.cls[k] === 0 ? m.etaExt(0) : -1e9));
    return m;
  }

  /*
   * A simulation that can be advanced in chunks (for animation) or run to the end (tests).
   */
  class Run {
    constructor(grid, sc) {
      this.grid = grid; this.sc = sc;
      this.m = build(grid, sc);
      const before = sc.hoursBefore || 27, after = sc.hoursAfter || 9;
      this.tLand = before * 3600; this.tEnd = (before + after) * 3600;
      this.ramp = 4 * 3600; this.lastForce = -1e9; this.forceEvery = 300;
      this.fopt = { windScale: sc.windScale || 1, noWind: !!sc.noWind, noPressure: !!sc.noPressure };
      const N = grid.nx * grid.ny;
      this.etaMax = new Float32Array(N).fill(-99);
      this.depthMax = new Float32Array(N);
      this.base = t => sc.slr || 0; // gauges report water level above mean sea level (incl. sea-level rise offset)
      this.gauges = grid.places.map(p => ({ k: p.i + grid.nx * p.j, t: [], eta: [] }));
      this.track = [];
      // optional in-run frames (the app gets its frames from the worker instead)
      this.frames = []; this.frameEvery = 1800; this.nextFrame = sc.keepFrames ? 0 : Infinity; this.nextSample = 0;
      this.S = null;
      this.done = false;
      // the wind field is refreshed every 5 model minutes (the storm moves ~1.5 km, under a third of a cell)
      this.m.forcing = (mm, t) => {
        if (!sc.track) return; // tide-only reference run
        if (t - this.lastForce < this.forceEvery) return;
        this.lastForce = t;
        this.S = ST.state(sc.track, t + this.forceEvery / 2, this.tLand, grid);
        ST.force(mm, this.S, Math.min(1, t / this.ramp), null, this.fopt);
      };
    }
    // Advance until model time reaches tStop or the end. Returns true when finished.
    advance(tStop) {
      const m = this.m, grid = this.grid, N = grid.nx * grid.ny;
      tStop = Math.min(tStop, this.tEnd);
      while (m.t < tStop - 1e-6) {
        m.step(tStop - m.t);
        const h = m.h, b = m.b;
        for (let k = 0; k < N; k++) {
          if (h[k] > 0.01) {
            const e = h[k] + b[k];
            if (e > this.etaMax[k]) this.etaMax[k] = e;
            if (grid.cls[k] !== 0 && h[k] > this.depthMax[k]) this.depthMax[k] = h[k];
          }
        }
        if (m.t >= this.nextSample) {
          const ref = this.base(m.t);
          for (const g of this.gauges) { g.t.push(m.t); g.eta.push(h[g.k] > 0.01 ? h[g.k] + b[g.k] - ref : 0); }
          if (this.S) this.track.push({ t: m.t, X: this.S.X, Y: this.S.Y, pc: this.S.pc, v: this.S.v });
          this.nextSample += 600;
        }
        if (m.t >= this.nextFrame) { this.frames.push({ t: m.t, eta: this.snapshot() }); this.nextFrame += this.frameEvery; }
      }
      if (m.t >= this.tEnd - 1e-6) this.done = true;
      return this.done;
    }
    // water level relative to the outside sea level, in cm (dry cells = -32768)
    snapshot() {
      const m = this.m, N = m.N, out = new Int16Array(N), ref = this.base(m.t);
      for (let k = 0; k < N; k++) out[k] = m.h[k] > 0.01 ? Math.max(-32000, Math.min(32000, Math.round((m.h[k] + m.b[k] - ref) * 100))) : -32768;
      return out;
    }
    // Summary numbers for the app and the tests.
    summary() {
      const g = this.grid, N = g.nx * g.ny, cell = (g.dx / 1000) ** 2, ref = this.sc.slr || 0;
      let flooded = 0, flooded1 = 0, peak = -99, peakK = -1;
      for (let k = 0; k < N; k++) {
        if (g.cls[k] !== 0 && this.depthMax[k] > 0.3) flooded += cell;
        if (g.cls[k] !== 0 && this.depthMax[k] > 1.0) flooded1 += cell;
        if (this.etaMax[k] - ref > peak && this.etaMax[k] > -50) { peak = this.etaMax[k] - ref; peakK = k; }
      }
      const gauges = g.places.map((p, i) => ({ name: p.en, max: Math.max(0, ...this.gauges[i].eta) }));
      return { flooded, flooded1, peak, peakI: peakK % g.nx, peakJ: Math.floor(peakK / g.nx), gauges, steps: this.m.steps };
    }
  }

  const api = { MANNING, M2, build, Run };
  if (isNode) module.exports = api;
  else root.SLScenario = api;
})(typeof self !== 'undefined' ? self : this);
