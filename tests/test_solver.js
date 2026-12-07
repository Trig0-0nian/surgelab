/*
 * SurgeLab solver validation against exact solutions.  Run:  node tests/test_solver.js
 * Every test compares the numerical solution with a known analytical answer.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const SW = require('../js/sw.js');
const G = SW.G;
const results = [];
let failed = 0;
function record(name, what, value, tol, extra) {
  const ok = value <= tol;
  if (!ok) failed++;
  results.push(Object.assign({ name, what, value, tol, ok }, extra || {}));
}
const bisect = (f, a, b) => { let fa = f(a); for (let i = 0; i < 200; i++) { const m = 0.5 * (a + b), fm = f(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } } return 0.5 * (a + b); };

// 1-D helper: ny = 1, walls north and south
function model1D(N, L, bed, opts) {
  const dx = L / N;
  const b = new Float64Array(N);
  for (let i = 0; i < N; i++) b[i] = bed((i + 0.5) * dx);
  return new SW.Model(Object.assign({ nx: N, ny: 1, dx, dy: dx, b, n: 0, f: 0, order: 2 }, opts || {}));
}
const xc = (m, i) => (i + 0.5) * m.dx;

// ---------- 1. Lake at rest with dry islands (well-balancing) ----------
for (const order of [1, 2]) {
  const nx = 60, ny = 50, dx = 100, b = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const r1 = ((i - 20) ** 2 + (j - 25) ** 2) * dx * dx, r2 = ((i - 42) ** 2 + (j - 18) ** 2) * dx * dx;
    b[i + nx * j] = -3 + 4 * Math.exp(-r1 / 4e5) + 2.6 * Math.exp(-r2 / 9e4);
  }
  const m = new SW.Model({ nx, ny, dx, dy: dx, b, n: 0.03, f: 5e-5, order });
  m.setEta(0);
  for (let s = 0; s < 500; s++) m.step();
  let umax = 0, emax = 0;
  for (let k = 0; k < m.N; k++) if (m.h[k] > 0) { umax = Math.max(umax, Math.hypot(m.hu[k], m.hv[k]) / m.h[k]); emax = Math.max(emax, Math.abs(m.h[k] + m.b[k])); }
  record(`Lake at rest with dry islands (order ${order})`, 'max speed after 500 steps (m/s)', umax, 1e-10, { eta: emax });
}

// ---------- 2. Dam break on a wet bed (Stoker) ----------
function stoker(hL, hR) {
  const cL = Math.sqrt(G * hL);
  const f = hm => 2 * (cL - Math.sqrt(G * hm)) - (hm - hR) * Math.sqrt(G * (hm + hR) / (2 * hm * hR));
  const hm = bisect(f, hR, hL), um = 2 * (cL - Math.sqrt(G * hm)), S = hm * um / (hm - hR), cm = Math.sqrt(G * hm);
  return xi => (xi < -cL ? hL : xi < um - cm ? (2 * cL - xi) ** 2 / (9 * G) : xi < S ? hm : hR);
}
function ritter(hL) { const cL = Math.sqrt(G * hL); return xi => (xi < -cL ? hL : xi < 2 * cL ? (2 * cL - xi) ** 2 / (9 * G) : 0); }
function damBreak(N, hL, hR, exact, T) {
  const L = 1000, x0 = 500;
  const m = model1D(N, L, () => -10);
  m.setEta(k => (xc(m, k) < x0 ? hL : hR) - 10);
  m.run(T);
  let e = 0;
  for (let i = 0; i < N; i++) e += Math.abs(m.h[i] - exact((xc(m, i) - x0) / T)) * m.dx;
  return e / L;
}
for (const [name, hR, ex] of [['Dam break, wet bed (Stoker)', 1, stoker(2, 1)], ['Dam break, dry bed (Ritter)', 0, ritter(2)]]) {
  const errs = [100, 200, 400, 800].map(N => damBreak(N, 2, hR, ex, 50));
  const rate = Math.log2(errs[2] / errs[3]);
  record(name, 'mean |h error| on 800 cells (m)', errs[3], 5e-3, { errs, rate });
}

// ---------- 3. Thacker's oscillation in a parabolic bowl (moving shoreline) ----------
// bed b(x) = D0 (x^2/a^2 - 1); exact: u = U cos(wt), eta = s(t) x + c(t),
// s = (U w / g) sin(wt), c = U^2/(4g) (cos 2wt - 1), w^2 = 2 g D0 / a^2.
{
  const D0 = 10, a = 3000, U = 1, L = 8000, w = Math.sqrt(2 * G * D0) / a, T = 2 * Math.PI / w;
  const exactH = (x, t) => Math.max(0, (U * w / G) * Math.sin(w * t) * x + (U * U / (4 * G)) * (Math.cos(2 * w * t) - 1) - D0 * (x * x / (a * a) - 1));
  const errs = [100, 200, 400, 800].map(N => {
    const m = model1D(N, L, x => D0 * (((x - L / 2) ** 2) / (a * a) - 1));
    m.setEta(0);
    for (let i = 0; i < N; i++) if (m.h[i] > 0) m.hu[i] = m.h[i] * U;
    m.run(T);
    let e = 0;
    for (let i = 0; i < N; i++) e += Math.abs(m.h[i] - exactH(xc(m, i) - L / 2, T)) * m.dx;
    return e / (2 * a);
  });
  record("Thacker's parabolic bowl, one period", 'mean |h error| on 800 cells (m)', errs[3], 0.02, { errs, rate: Math.log2(errs[2] / errs[3]), period: T });
}

// ---------- 4. Wind set-up in a closed basin ----------
// steady state: g h h_x = tau/rho  ->  h^2 = hw^2 + 2 (tau/rho) x / g, with the basin's water volume fixed.
{
  const L = 100e3, N = 100, h0 = 5, tau = 1e-3;
  const m = model1D(N, L, () => -h0, { n: 0.1 });
  m.setEta(0);
  m.forcing = mm => mm.tx.fill(tau);
  m.run(10 * 86400);
  const vol = hw => { let s = 0; for (let i = 0; i < N; i++) s += Math.sqrt(hw * hw + 2 * tau * xc(m, i) / G) * m.dx; return s - h0 * L; };
  const hw = bisect(vol, 0.5, h0);
  let e = 0, setup = 0;
  for (let i = 0; i < N; i++) { const he = Math.sqrt(hw * hw + 2 * tau * xc(m, i) / G); e = Math.max(e, Math.abs(m.h[i] - he)); }
  setup = m.h[N - 1] - m.h[0];
  record('Wind set-up, closed basin (steady)', 'max |water level error| (m)', e, 0.01, { setup });
}

// ---------- 5. Inverse barometer ----------
// steady state under a low-pressure dome: eta = -(p - mean p)/(rho g)
{
  const L = 400e3, N = 200, h0 = 20, rho = 1025, dp = 5000, wdt = 40e3, x0 = L / 2;
  const m = model1D(N, L, () => -h0, { n: 0.25 });
  m.setEta(0);
  const p = x => -dp * Math.exp(-(((x - x0) / wdt) ** 2));
  m.forcing = mm => { for (let i = 0; i < N; i++) { const x = xc(mm, i), s = (x - x0) / wdt; mm.gx[i] = -(1 / rho) * (2 * dp * s * Math.exp(-s * s) / wdt); } };
  m.run(6 * 86400);
  let pm = 0; for (let i = 0; i < N; i++) pm += p(xc(m, i)) / N;
  let e = 0, peak = 0;
  for (let i = 0; i < N; i++) { const ex = -(p(xc(m, i)) - pm) / (rho * G); e = Math.max(e, Math.abs(m.h[i] - h0 - ex)); peak = Math.max(peak, m.h[i] - h0); }
  record('Inverse barometer, 50 hPa low', 'max |water level error| (m)', e, 0.005, { peak });
}

// ---------- 6. Inertial oscillation (Coriolis) ----------
{
  const nx = 12, ny = 10, f = 1e-4, U = 1;
  const m = new SW.Model({ nx, ny, dx: 1000, dy: 1000, b: new Float64Array(nx * ny).fill(-10), n: 0, f, order: 2, bc: { west: 'open', east: 'open', south: 'open', north: 'open' } });
  m.setEta(0); for (let k = 0; k < m.N; k++) m.hu[k] = 10 * U;
  m.run(3 * 3600);
  let e = 0;
  for (let k = 0; k < m.N; k++) e = Math.max(e, Math.abs(m.hu[k] / 10 - U * Math.cos(f * m.t)), Math.abs(m.hv[k] / 10 + U * Math.sin(f * m.t)));
  record('Inertial oscillation (Coriolis)', 'max |velocity error| (m/s)', e, 1e-10);
}

// ---------- 7. Mass conservation with wetting, drying, wind and rotation ----------
{
  const nx = 50, ny = 40, dx = 200, b = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) b[i + nx * j] = -2 + 3 * Math.sin(i / 6) * Math.cos(j / 5) + 0.06 * i;
  const m = new SW.Model({ nx, ny, dx, dy: dx, b, n: 0.025, f: 5e-5, order: 2 });
  m.setEta(0.3);
  m.forcing = mm => { mm.tx.fill(2e-3); mm.ty.fill(-1e-3); };
  const v0 = m.volume();
  for (let s = 0; s < 3000; s++) m.step();
  record('Mass conservation (wet/dry, wind, rotation)', 'relative volume change', Math.abs(m.volume() - v0) / v0, 1e-12);
}

// ---------- 8. Symmetry of a radial dam break (checks x and y treated alike) ----------
{
  const n = 61, dx = 10, b = new Float64Array(n * n).fill(-1);
  const m = new SW.Model({ nx: n, ny: n, dx, dy: dx, b, n: 0, f: 0, order: 2 });
  m.setEta(k => { const i = k % n, j = (k / n) | 0; return Math.hypot(i - 30, j - 30) < 10 ? 1.5 : 0; });
  m.run(6);
  let e = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    e = Math.max(e, Math.abs(m.h[i + n * j] - m.h[j + n * i]), Math.abs(m.h[i + n * j] - m.h[(n - 1 - i) + n * j]), Math.abs(m.hu[i + n * j] - m.hv[j + n * i]));
  }
  record('Radial dam break symmetry', 'max asymmetry (m or m2/s)', e, 1e-12);
}

// ---------- report ----------
const fmt = x => (x === 0 ? '0' : Math.abs(x) < 1e-3 ? x.toExponential(1) : x.toFixed(4));
console.log('\nSurgeLab solver validation\n');
for (const r of results) {
  let line = `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}: ${r.what} = ${fmt(r.value)} (tolerance ${r.tol})`;
  if (r.errs) line += `\n      errors on 100/200/400/800 cells: ${r.errs.map(fmt).join(', ')}; observed order ${r.rate.toFixed(2)}`;
  if (r.setup != null) line += `\n      set-up across basin ${r.setup.toFixed(3)} m`;
  if (r.peak != null) line += `\n      peak rise ${r.peak.toFixed(4)} m (exact ${(5000 / (1025 * G)).toFixed(4)} m before mass correction)`;
  console.log(line);
}
fs.writeFileSync(path.join(__dirname, 'solver_results.json'), JSON.stringify(results, null, 1));
fs.writeFileSync(path.join(__dirname, '..', 'js', 'data', 'solver.js'),
  '/* Generated by tests/test_solver.js. Do not edit. */\n(typeof self !== "undefined" ? self : globalThis).SL_SOLVER = ' +
  JSON.stringify(results.map(r => ({ name: r.name, what: r.what, value: r.value, tol: r.tol, ok: r.ok, rate: r.rate, errs: r.errs }))) + ';\n');
console.log(failed ? `\n${failed} test(s) failed` : '\nAll solver tests passed.');
process.exit(failed ? 1 : 0);
