/*
 * SurgeLab cyclone-model and whole-model tests.  Run:  node tests/test_model.js  (about 1 minute)
 */
'use strict';
const SW = require('../js/sw.js');
const ST = require('../js/storm.js');
const SC = require('../js/scenario.js');
const grid = require('../js/data/grid-bengal.js');
const sofala = require('../js/data/grid-sofala.js');
let fails = 0, n = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.log('FAIL', m); } else console.log('PASS', m); };

// ---------- Holland storm on a flat test grid at the equator (no Coriolis) ----------
{
  const nx = 121, ny = 121, dx = 2000;
  const m = new SW.Model({ nx, ny, dx, dy: dx, b: new Float64Array(nx * ny).fill(-20), n: 0, f: 0 });
  const vmax = 50, pc = 950, rm = 30e3, dp = (ST.PN - pc) * 100;
  const vg = vmax / 0.8, B = Math.max(1, Math.min(2.5, ST.RHO_A * Math.E * vg * vg / dp));
  const S = { X: 60.5 * dx, Y: 60.5 * dx, lat: 0, pc, v: vmax, rm, dp, B, vtx: 0, vty: 0 };
  const disp = { wu: new Float64Array(nx * ny), wv: new Float64Array(nx * ny), pa: new Float64Array(nx * ny) };
  ST.force(m, S, 1, disp);
  let wmax = 0;
  for (let k = 0; k < nx * ny; k++) wmax = Math.max(wmax, Math.hypot(disp.wu[k], disp.wv[k]));
  ok(Math.abs(wmax - vmax) / vmax < 0.03, `Holland profile reaches the set maximum wind (${wmax.toFixed(1)} vs ${vmax} m/s)`);
  // anticlockwise: east of the centre the wind blows towards the north
  const kE = 90 + nx * 60;
  ok(disp.wv[kE] > 0, 'Winds turn anticlockwise (northern hemisphere)');
  // the same storm south of the equator spins the other way
  const SS = Object.assign({}, S, { lat: -15 });
  ST.force(m, SS, 1, disp);
  ok(disp.wv[kE] < 0, 'Winds turn clockwise (southern hemisphere)');
  ST.force(m, S, 1, disp);
  // pressure gradient term matches a finite difference of the pressure field
  const p = k => disp.pa[k];
  const k0 = 75 + nx * 64;
  const fd = -(p(k0 + 1) - p(k0 - 1)) / (2 * dx) / ST.RHO_W;
  ok(Math.abs(m.gx[k0] - fd) < 0.02 * Math.abs(fd) + 1e-7, 'Pressure-gradient force matches the pressure field');
}

// ---------- Track interpolation ----------
{
  const tr = ST.PRESETS.chattogram1991.track;
  const s = ST.at(tr, 0);
  ok(Math.abs(s.lat - 21.85) < 1e-9 && Math.abs(s.lon - 91.85) < 1e-9, '1991 track passes the landfall point at hour 0');
  const c = ST.customTrack({ lat: 22, lon: 90, heading: 0, speed: 20, v: 50, pc: 950, rm: 30 });
  const at0 = ST.at(c, 0), atm18 = ST.at(c, -18);
  ok(Math.abs(at0.lat - 22) < 1e-9 && Math.abs((at0.lat - atm18.lat) * 111.2 - 360) < 1, 'Custom track: right landfall and forward speed');
}

// ---------- The wind drawn on the map is the wind that drives the model ----------
{
  const nx = 61, ny = 61, dx = 4000;
  const m = new SW.Model({ nx, ny, dx, dy: dx, b: new Float64Array(nx * ny).fill(-20), n: 0, f: 0 });
  const tr = ST.PRESETS.sidr2007.track, g = { lon0: 89.8, lat0: 21.0, kx: 104000, ky: 110900, x0: -122000, y0: -122000 };
  const S = ST.state(tr, 25 * 3600, 27 * 3600, g);
  const disp = { wu: new Float64Array(nx * ny), wv: new Float64Array(nx * ny), pa: new Float64Array(nx * ny) };
  ST.force(m, S, 1, disp);
  let e = 0;
  for (const k of [10 + nx * 10, 30 + nx * 31, 45 + nx * 20, 5 + nx * 55]) {
    const w = ST.windAt(S, (k % nx + 0.5) * dx, (Math.floor(k / nx) + 0.5) * dx);
    e = Math.max(e, Math.abs(w[0] - disp.wu[k]), Math.abs(w[1] - disp.wv[k]));
  }
  ok(e < 1e-9, `Map wind streaks use the model's own wind field (max difference ${e.toExponential(1)} m/s)`);
}

// ---------- Tracks for the experiments and for paths drawn by hand ----------
{
  const tr = ST.PRESETS.chattogram1991.track, th = ST.heading(tr);
  const moved = ST.shiftTrack(tr, 40 * Math.cos(th), -40 * Math.sin(th)), a = ST.at(tr, 0), b = ST.at(moved, 0);
  const km = Math.hypot((b.lat - a.lat) * 111.2, (b.lon - a.lon) * 111.2 * Math.cos(a.lat * Math.PI / 180));
  ok(Math.abs(km - 40) < 0.5 && b.lon > a.lon, `Shifting a north-east-moving track 40 km to its right moves landfall ${km.toFixed(1)} km to the south-east`);
  const slow = ST.stretchTrack(tr, 2), s1 = ST.at(tr, -6), s2 = ST.at(slow, -12);
  ok(Math.abs(s1.lat - s2.lat) < 1e-9 && Math.abs(s1.lon - s2.lon) < 1e-9, 'Half-speed storm follows the same path, twice as slowly');
  const pts = [{ lat: 19.0, lon: 90.0 }, { lat: 20.0, lon: 90.4 }, { lat: 21.0, lon: 90.8 }, { lat: 22.0, lon: 91.2 }];
  const p = ST.pathTrack({ pts, land: 2, speed: 20, v: 50, pc: 940, rm: 30 }), L = ST.at(p, 0), L1 = ST.at(p, -1), L6 = ST.at(p, 6);
  const step = Math.hypot((L.lat - L1.lat) * 111.2, (L.lon - L1.lon) * 111.2 * Math.cos(L.lat * Math.PI / 180));
  ok(Math.abs(L.lat - 21.0) < 1e-3 && Math.abs(L.lon - 90.8) < 1e-3 && Math.abs(step - 20) < 0.5 && L6.v < 0.5 * L.v,
    `Drawn path: landfall at the coast point at hour 0, moving ${step.toFixed(1)} km/h, weakening over land`);
}

// ---------- Whole model: historical replay and physical what-ifs ----------
function run(sc) { const r = new SC.Run(grid, Object.assign({ mangroves: true, embank: true, order: 1 }, sc)); r.advance(1e9); return r.summary(); }
{
  const t0 = Date.now();
  const a = run({ track: ST.PRESETS.chattogram1991.track });
  ok(a.peak > 5 && a.peak < 7, `1991 cyclone: modelled peak surge ${a.peak.toFixed(2)} m, reported about 6 m`);
  const top = a.gauges.slice().sort((x, y) => y.max - x.max)[0];
  ok(top.name === "Cox's Bazar" || top.name === 'Kutubdia', `1991: highest water on the Chattogram-Cox's Bazar coast (${top.name})`);
  const b = run({ track: ST.PRESETS.chattogram1991.track, slr: 0.5 });
  ok(b.flooded > a.flooded, `Sea-level rise floods more land (${a.flooded} -> ${b.flooded} km2, incl. the 0.5 m higher sea)`);
  const s = run({ track: ST.PRESETS.sidr2007.track });
  const right = s.gauges.find(g => g.name === 'Barguna').max, left = s.gauges.find(g => g.name === 'Hiron Point').max;
  ok(right > left, `Sidr: higher surge right of the track (Barguna ${right.toFixed(2)} m) than left (Hiron Point ${left.toFixed(2)} m)`);
  const m1 = run({ track: ST.PRESETS.amphan2020.track }), m0 = run({ track: ST.PRESETS.amphan2020.track, mangroves: false });
  ok(m0.flooded >= m1.flooded, `Amphan: clearing the Sundarbans does not reduce flooding (${m1.flooded} -> ${m0.flooded} km2)`);
  const pr = run({ track: ST.PRESETS.chattogram1991.track, noWind: true });
  ok(pr.peak > 0.7 && pr.peak < 2.5 && pr.flooded1 === 0, `1991, low pressure only: ${pr.peak.toFixed(2)} m, near the 0.9 m inverse barometer, no deep flooding`);
  const dp = run({ track: ST.PRESETS.chattogram1991.track, deepShelf: 40 });
  ok(dp.peak < 0.7 * a.peak && dp.flooded < 0.2 * a.flooded, `1991 over a 40 m deep shelf: ${a.peak.toFixed(2)} -> ${dp.peak.toFixed(2)} m, ${a.flooded} -> ${dp.flooded} km2`);
  const sw = run({ track: ST.PRESETS.chattogram1991.track, windScale: 1.1 });
  ok(sw.peak > a.peak && sw.flooded > a.flooded, `1991 with 10% stronger winds: ${a.peak.toFixed(2)} -> ${sw.peak.toFixed(2)} m`);
  const i = new SC.Run(sofala, { track: ST.PRESETS.idai2019.track, order: 1 }); i.advance(1e9);
  const is = i.summary(), itop = is.gauges.slice().sort((x, y) => y.max - x.max)[0];
  ok(itop.name === 'Beira' || itop.name === 'Nova Sofala', `Idai: highest water at Beira, left of the track in the southern hemisphere (${itop.name} ${itop.max.toFixed(2)} m)`);
  console.log(`(whole-model runs took ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
console.log(`\n${n - fails} of ${n} checks passed.`);
process.exit(fails ? 1 : 0);
