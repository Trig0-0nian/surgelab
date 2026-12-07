/* SurgeLab - app.js: coast picker, live map and its tools, experiments, forecast, history and checks. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const ST = window.SLStorm, C = window.SL_COASTS, TIDES = window.SL_TIDES || {}, HC = window.SL_HINDCAST || {};
  const MV = window.SLMap, SEC = window.SLSection;
  const M2 = window.SLScenario.M2, T_LAND = 27 * 3600, T_END = 36 * 3600;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmtM = v => `${v.toFixed(1)} m`;
  const km2 = v => `${Math.round(v).toLocaleString('en-US')} km²`;
  const sgn = (v, d) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d == null ? 1 : d)}`;
  const pct = (x, y) => (x > 0 ? `${y >= x ? '+' : '−'}${Math.abs(Math.round((y - x) / x * 100))}%` : '');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // ---------- state ----------
  const S = { region: 'bengal', storm: 'chattogram1991', mang: true, emb: true, slr: 0, tide: 'none', order: 1, custom: null };
  const R = {
    frames: [], res: null, sc: null, track: null, view: 'live', time: 0, latestT: 0, playing: false, computing: false,
    handle: null, runId: 0, cur: null, curKey: '', maxField: null, S: null, pins: [], section: null, secAuto: true,
    wind: !reduceMotion, tool: 'read', is3d: false, t0: 0, recording: null
  };
  const W = { handle: null, res: null, sc: null, id: null, field: null, label: '', fromLink: false };
  const F = { handle: null, list: [], tracks: [], got: [], view: 'prob', base: null };
  let G = null, pendingExp = null;
  const newCustom = id => Object.assign({ mode: 'line', path: null, land: 0 }, C[id].custom);
  S.custom = newCustom('bengal');

  // ---------- grids load on demand ----------
  const loading = {};
  function loadGrid(id) {
    if (window.SL_GRIDS && window.SL_GRIDS[id]) return Promise.resolve(window.SL_GRIDS[id]);
    if (!loading[id]) loading[id] = new Promise((ok, bad) => {
      const s = document.createElement('script');
      s.src = `js/data/grid-${id}.js`;
      s.onload = () => ok(window.SL_GRIDS[id]);
      s.onerror = () => { delete loading[id]; bad(new Error('grid')); };
      document.head.appendChild(s);
    });
    return loading[id];
  }

  // ---------- helpers ----------
  const coast = () => C[S.region];
  const place = name => G.places.find(p => p.en === name);
  const toGrid = (lat, lon) => [((lon - G.lon0) * G.kx - G.x0) / G.dx, ((lat - G.lat0) * G.ky - G.y0) / G.dx];
  const toLL = (gx, gy) => [(gy * G.dx + G.y0) / G.ky + G.lat0, (gx * G.dx + G.x0) / G.kx + G.lon0];
  const stormName = id => (id === 'custom' ? 'Your cyclone' : ST.PRESETS[id].name.en);
  const shortName = id => (id === 'custom' ? 'Your cyclone' : ST.PRESETS[id].name.en.split(',')[0]);
  function nearestPlace(gx, gy) {
    let best = null, bd = 1e9;
    for (const p of G.places) { const d = Math.hypot(p.i + 0.5 - gx, p.j + 0.5 - gy); if (d < bd) { bd = d; best = p; } }
    return { p: best, km: bd * G.dx / 1000 };
  }
  // Atkinson and Holliday (1977): central pressure from the strongest wind
  const customPc = kmh => Math.max(880, Math.min(1000, 1010 - Math.pow(kmh / 1.852 / 6.7, 1 / 0.644)));

  function trackFor(id) {
    if (id !== 'custom') return ST.PRESETS[id].track;
    const c = S.custom, v = c.wind / 3.6, pc = customPc(c.wind);
    if (c.mode === 'path' && c.path && c.path.length > 1)
      return ST.pathTrack({ pts: c.path.map(([lat, lon]) => ({ lat, lon })), land: c.land, speed: +c.speed, v, pc, rm: +c.size });
    const p = place(c.place) || G.places[0];
    return ST.customTrack({ lat: p.lat, lon: p.lon, heading: +c.heading, speed: +c.speed, v, pc, rm: +c.size });
  }
  function landfallPlace(id) {
    if (id !== 'custom') return ST.PRESETS[id].landfall;
    const c = S.custom;
    if (c.mode === 'path' && c.path) { const [gx, gy] = toGrid(c.path[c.land][0], c.path[c.land][1]); return nearestPlace(gx, gy).p.en; }
    return c.place;
  }
  function scenario(over) {
    const o = Object.assign({ storm: S.storm, mang: S.mang, emb: S.emb, slr: S.slr, tide: S.tide, order: S.order }, over || {});
    let track = o.track || trackFor(o.storm);
    if (o.trackFn) track = o.trackFn(track);
    const sc = { region: S.region, track, mangroves: o.mang, embank: coast().embank && o.emb, slr: o.slr, order: o.order, hoursBefore: 27, hoursAfter: 9 };
    for (const k of ['deepShelf', 'windScale', 'noWind', 'noPressure', 'noRotation']) if (o[k]) sc[k] = o[k];
    if (o.tide !== 'none') {
      const list = TIDES[S.region] || [];
      const t = list.find(x => x.name === (o.lfPlace || landfallPlace(o.storm))) || list[0] || { lagH: 0 };
      sc.tideAmp = coast().tideAmp; sc.tidePhase = M2 * (T_LAND - t.lagH * 3600) + (o.tide === 'low' ? Math.PI : 0);
    }
    sc.meta = { storm: o.storm, mang: o.mang, emb: o.emb, slr: o.slr, tide: o.tide, order: o.order, lfPlace: o.lfPlace || landfallPlace(o.storm) };
    return sc;
  }

  // ---------- share link ----------
  function writeHash() {
    const q = new URLSearchParams({ c: S.region, s: S.storm, m: S.mang ? 1 : 0, e: S.emb ? 1 : 0, r: S.slr, t: S.tide, o: S.order });
    if (S.storm === 'custom') {
      const c = S.custom;
      q.set('cs', c.speed); q.set('cw', c.wind); q.set('cz', c.size);
      if (c.mode === 'path' && c.path) { q.set('cm', 'path'); q.set('pp', c.path.map(p => p.join(',')).join(';')); q.set('pl', c.land); }
      else { q.set('cp', c.place); q.set('ch', c.heading); }
    }
    if (W.id && W.res) q.set('x', W.id);
    history.replaceState(null, '', '#' + q.toString());
  }
  function readHash() {
    const q = new URLSearchParams(location.hash.slice(1));
    if (!q.has('c') || !C[q.get('c')]) return false;
    S.region = q.get('c');
    const cs = coast();
    S.custom = newCustom(S.region);
    const s = q.get('s');
    S.storm = s === 'custom' || cs.storms.includes(s) ? s : cs.storm;
    S.mang = q.get('m') !== '0'; S.emb = q.get('e') !== '0';
    S.slr = [0, 0.3, 0.5, 1].includes(+q.get('r')) ? +q.get('r') : 0;
    S.tide = ['none', 'high', 'low'].includes(q.get('t')) ? q.get('t') : 'none';
    S.order = q.get('o') === '2' ? 2 : 1;
    if (S.storm === 'custom') {
      const num = (k, lo, hi, d) => { const v = +q.get(k); return q.has(k) && Number.isFinite(v) && v >= lo && v <= hi ? v : d; };
      S.custom.speed = num('cs', 5, 45, S.custom.speed); S.custom.wind = num('cw', 90, 300, S.custom.wind); S.custom.size = num('cz', 10, 80, S.custom.size);
      if (q.get('cm') === 'path' && q.get('pp')) {
        const pts = q.get('pp').split(';').map(p => p.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) < 60 && Math.abs(p[1]) <= 180);
        const land = Math.round(+q.get('pl'));
        if (pts.length > 1 && land >= 0 && land < pts.length) { S.custom.mode = 'path'; S.custom.path = pts.slice(0, 80); S.custom.land = land; }
      } else {
        if (q.get('cp')) S.custom.place = q.get('cp');
        S.custom.heading = num('ch', -360, 360, S.custom.heading);
      }
    }
    if (q.get('x')) pendingExp = q.get('x');
    return true;
  }

  // ---------- world map and coast picks ----------
  const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, MM = Math.sqrt(3) / 2;
  function ee(lon, lat) {
    const l = lon * Math.PI / 180, t = Math.asin(MM * Math.sin(lat * Math.PI / 180)), t2 = t * t, t6 = t2 * t2 * t2;
    return [100 * 2 * Math.sqrt(3) * l * Math.cos(t) / (3 * (9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1)), -100 * t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2))];
  }
  const line = pts => 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');
  function world() {
    const svg = $('world'), Wd = window.SL_WORLD;
    if (!Wd) return;
    svg.setAttribute('viewBox', Wd.view.join(' '));
    let s = '';
    for (let lat = -60; lat <= 60; lat += 30) { const pts = []; for (let lon = -180; lon <= 180; lon += 5) pts.push(ee(lon, lat)); s += `<path class="${lat === 0 ? 'eq' : 'grat'}" d="${line(pts)}"/>`; }
    for (let lon = -180; lon <= 180; lon += 60) { const pts = []; for (let lat = -60; lat <= 84; lat += 4) pts.push(ee(lon, lat)); s += `<path class="grat" d="${line(pts)}"/>`; }
    s += `<path class="land" d="${Wd.path}"/>`;
    const oceans = [['Atlantic', -35, 12], ['Pacific', -140, 5], ['Indian Ocean', 75, -28], ['Pacific', 165, 22]];
    for (const [n, lo, la] of oceans) { const [x, y] = ee(lo, la); s += `<text class="ocean" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle">${n}</text>`; }
    const [ex, ey] = ee(-178, 0);
    s += `<text class="ocean" x="${ex.toFixed(1)}" y="${(ey - 2).toFixed(1)}">equator</text>`;
    const tagAt = { bengal: [6, -2, 'start'], gulf: [-6, -4, 'end'], sofala: [7, 4, 'start'], leyte: [6, 2, 'start'] };
    for (const [id, c] of Object.entries(C)) {
      const [w0, e0, s0, n0] = c.box, pts = [];
      for (let lo = w0; lo <= e0 + 1e-9; lo += (e0 - w0) / 6) pts.push(ee(lo, n0));
      for (let lo = e0; lo >= w0 - 1e-9; lo -= (e0 - w0) / 6) pts.push(ee(lo, s0));
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      const span = Math.max(...pts.map(p => Math.abs(p[0] - cx)));
      if (span < 5) pts.forEach(p => { p[0] = cx + (p[0] - cx) * 5 / span; p[1] = cy + (p[1] - cy) * 5 / span; });
      const [tx, ty, ta] = tagAt[id] || [6, 0, 'start'];
      const ex2 = Math.max(...pts.map(p => p[0])), wx2 = Math.min(...pts.map(p => p[0]));
      s += `<path class="dom" data-id="${id}" d="${line(pts)}Z"><title>${esc(c.name)}</title></path>`;
      s += `<text class="tag" data-id="${id}" x="${((ta === 'end' ? wx2 : ex2) + tx * 0.4).toFixed(1)}" y="${(cy + ty).toFixed(1)}" text-anchor="${ta}">${esc(c.name)}</text>`;
    }
    svg.innerHTML = s;
    svg.onclick = e => { const d = e.target.closest('.dom'); if (d) pickCoast(d.dataset.id, true); };
  }
  function picks() {
    $('picks').innerHTML = Object.entries(C).map(([id, c]) => {
      const n = c.storms.length;
      return `<button class="pick" type="button" data-id="${id}" aria-pressed="${id === S.region}">
        <b>${esc(c.name)}</b><span class="w">${esc(c.where)}</span>
        <span class="r"><strong class="num">${n}</strong>${n === 1 ? 'storm' : 'storms'}</span>
        <span class="why">${esc(c.why)} Worst on record: ${esc(c.worst)}.</span></button>`;
    }).join('');
    $('picks').onclick = e => { const b = e.target.closest('.pick'); if (b) pickCoast(b.dataset.id, true); };
    $('world').querySelectorAll('.dom,.tag').forEach(el => el.classList.toggle('on', el.dataset.id === S.region));
  }
  function scrollToLab() { $('lab').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' }); }
  async function pickCoast(id, scroll) {
    if (!C[id]) return;
    const same = id === S.region;
    S.region = id; S.storm = coast().storm; S.custom = newCustom(id); S.tide = 'none';
    picks();
    if (scroll) scrollToLab();
    if (!same || !R.res) await enterCoast(true);
  }

  // ---------- controls ----------
  function seg(el, items, cur, onPick) {
    el.innerHTML = items.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}">${esc(l)}</button>`).join('');
    el.onclick = e => { const b = e.target.closest('button'); if (b) onPick(b.dataset.v); };
  }
  function controls() {
    const c = coast(), cu = S.custom;
    $('coastSel').innerHTML = Object.entries(C).map(([id, x]) => `<option value="${id}"${id === S.region ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
    $('storm').innerHTML = c.storms.map(id => `<option value="${id}"${id === S.storm ? ' selected' : ''}>${esc(stormName(id))}</option>`).join('') +
      `<option value="custom"${S.storm === 'custom' ? ' selected' : ''}>Your own cyclone</option>`;
    if (G) $('cPlace').innerHTML = G.places.map(p => `<option${p.en === cu.place ? ' selected' : ''}>${esc(p.en)}</option>`).join('');
    $('cHeading').innerHTML = c.headings.map(([v, l]) => `<option value="${v}"${+v === +cu.heading ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('cSpeed').value = cu.speed; $('cWind').value = cu.wind; $('cSize').value = cu.size;
    $('cPc').textContent = `${Math.round(customPc(cu.wind))} hPa`;
    seg($('cModeSeg'), [['line', 'Straight line'], ['path', 'Draw it']], cu.mode, v => { cu.mode = v; S.storm = 'custom'; controls(); if (v === 'path' && !cu.path) setTool('path'); else changed(); });
    $('cLine').hidden = cu.mode !== 'line'; $('cPath').hidden = cu.mode !== 'path';
    if (cu.mode === 'path' && cu.path && G) {
      const [gx, gy] = toGrid(cu.path[cu.land][0], cu.path[cu.land][1]), np = nearestPlace(gx, gy);
      $('pathInfo').textContent = `Your path reaches the coast ${np.km < 12 ? 'at' : `${Math.round(np.km)} km from`} ${np.p.en}. Drag a new one to change it.`;
      $('pathBtn').textContent = 'Draw a new path';
    } else { $('pathInfo').textContent = 'Drag on the map from the open sea onto the coast. The storm follows your line.'; $('pathBtn').textContent = 'Draw the path on the map'; }
    $('mangField').hidden = !c.forest;
    if (c.forest) { $('mangLbl').textContent = `${c.forest} mangrove forest`; seg($('mangSeg'), [['1', 'Standing'], ['0', 'Cleared']], S.mang ? '1' : '0', v => { S.mang = v === '1'; controls(); changed(); }); }
    $('embField').hidden = !c.embank;
    if (c.embank) seg($('embSeg'), [['1', 'In place'], ['0', 'None']], S.emb ? '1' : '0', v => { S.emb = v === '1'; controls(); changed(); });
    seg($('slrSeg'), [['0', 'Today'], ['0.3', '+0.3 m'], ['0.5', '+0.5 m'], ['1', '+1 m']], S.slr, v => { S.slr = +v; controls(); changed(); });
    seg($('tideSeg'), [['none', 'Leave out'], ['high', 'High tide'], ['low', 'Low tide']], S.tide, v => { S.tide = v; controls(); changed(); });
    seg($('orderSeg'), [['1', 'Fast'], ['2', 'Sharper (2nd order)']], S.order, v => { S.order = +v; controls(); changed(); });
    viewSeg();
    if (S.storm === 'custom') $('customBox').open = true;
  }
  function viewSeg() { seg($('viewSeg'), [['live', 'Water level now'], ['max', 'Highest water reached']], R.view, v => setView(v)); }
  // tell people that the map still shows the old set-up
  function changed() {
    if (!R.sc || R.computing) return;
    const m = R.sc.meta;
    const same = m.storm === S.storm && m.mang === S.mang && m.emb === S.emb && m.slr === S.slr && m.tide === S.tide && m.order === S.order && S.storm !== 'custom';
    $('runBtn').classList.toggle('due', !same);
    if (!same) status('You changed the set-up. Press Run to see what it does.');
  }
  $('coastSel').onchange = e => pickCoast(e.target.value, false);
  $('storm').onchange = e => {
    S.storm = e.target.value;
    if (S.storm === 'custom') { $('customBox').open = true; controls(); if (S.custom.mode === 'path' && !S.custom.path) { setTool('path'); return; } }
    run();
  };
  const cIn = (id, key) => {
    $(id).onchange = e => {
      let v = e.target.value;
      if (e.target.type === 'number') { const lo = +e.target.min, hi = +e.target.max; v = clamp(Number.isFinite(+v) ? +v : S.custom[key], lo, hi); }
      S.custom[key] = v; S.storm = 'custom'; controls(); changed();
    };
  };
  cIn('cPlace', 'place'); cIn('cHeading', 'heading'); cIn('cSpeed', 'speed'); cIn('cWind', 'wind'); cIn('cSize', 'size');
  $('pathBtn').onclick = () => setTool('path');

  // ---------- the live map ----------
  const map = new MV.SLMap($('map'), { fig: $('mapFig') });
  const V3 = window.SLView3D ? window.SLView3D.create($('map3d'), $('map3dLabels')) : null;
  if (!V3) { $('btn3d').disabled = true; $('btn3d').title = '3D needs WebGL, which this browser does not offer'; }

  function liveField(t) {
    const Fr = R.frames, N = G.nx * G.ny;
    if (!Fr.length) return null;
    const key = `${R.runId}:${t.toFixed(1)}`;
    if (key === R.curKey && R.cur) return R.cur;
    if (!R.cur || R.cur.length !== N) R.cur = new Float32Array(N);
    let lo = 0, hi = Fr.length - 1;
    if (t <= Fr[0].t) hi = 0;
    else if (t >= Fr[hi].t) lo = hi;
    else while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Fr[m].t <= t) lo = m; else hi = m; }
    const a = Fr[lo].eta, b = Fr[hi].eta, f = hi === lo ? 0 : (t - Fr[lo].t) / (Fr[hi].t - Fr[lo].t), out = R.cur;
    for (let k = 0; k < N; k++) {
      const va = a[k], vb = b[k];
      if (va !== -32768 && vb !== -32768) out[k] = (va + (vb - va) * f) / 100;
      else if (va !== -32768 && f < 0.5) out[k] = va / 100;
      else if (vb !== -32768 && f >= 0.5) out[k] = vb / 100;
      else out[k] = NaN;
    }
    R.curKey = key;
    return out;
  }
  function maxFieldOf(res, sc) {
    const N = G.nx * G.ny, out = new Float32Array(N), ref = sc.slr || 0;
    for (let k = 0; k < N; k++) out[k] = res.etaMax[k] > -50 && (G.cls[k] === 0 || res.depthMax[k] > 0.05) ? res.etaMax[k] - ref : NaN;
    return out;
  }
  const windFn = (x, y, out) => ST.windAt(R.S, x, y, out);
  const isLive = () => R.view === 'live' || !R.res;
  const firstT = () => (R.frames.length ? R.frames[0].t : 0);
  const lastT = () => (R.frames.length ? R.frames[R.frames.length - 1].t : 0);

  function drawMap(animate) {
    if (!G) return;
    const live = isLive(), fig = $('mapFig').getBoundingClientRect();
    map.avoid = [[0, 0, 250, 96], [fig.width - 58, 0, 58, 242]];
    let field = null, key = 'none';
    if (!live) { field = R.maxField; key = `max${R.runId}`; }
    else if (R.frames.length) { field = liveField(R.time); key = R.curKey; }
    R.S = live && R.track && R.frames.length ? ST.state(R.track, R.time, T_LAND, G) : null;
    map.setWind(R.wind && R.S && !R.is3d ? windFn : null);
    if (R.is3d && V3) {
      V3.render({ field, fieldKey: key, slr: R.sc ? R.sc.slr || 0 : 0, storm: R.S, track: R.track });
    } else {
      if (animate && R.S && R.wind) map.windStep(R.S);
      map.render({
        field, fieldKey: key, pal: 'surge', track: R.track,
        trackT: live && R.frames.length ? (R.time - T_LAND) / 3600 : null, storm: R.S, pins: R.recording ? null : R.pins, section: R.recording ? null : R.section,
        caption: R.recording ? { title: `${shortName(R.sc.meta.storm)}, ${coast().name}`, sub: live ? `${clockText()}${localTime() ? ' · ' + localTime() : ''}` : 'Highest water reached' } : null
      });
    }
    hud(); scrubUI();
  }
  function drawAll() { drawMap(false); drawSection(); chartNow(); }

  // ---------- one animation loop for playback, computing and the wind ----------
  let raf = 0, lastFrame = 0, labVis = true;
  const speedH = () => +$('speed').value;
  function needLoop() {
    if (document.hidden || !labVis || !G) return false;
    return R.playing || R.computing || !!R.recording || map.fading() || (R.wind && isLive() && R.frames.length > 0 && !R.is3d) || (R.is3d && V3 && V3.moving());
  }
  function loop(now) {
    raf = 0;
    const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000)); lastFrame = now;
    if (R.playing) {
      R.time += dt * speedH() * 3600;
      if (R.time >= lastT()) { R.time = lastT(); endPlay(); }
    } else if (R.computing && R.view === 'live' && R.followLive) {
      // glide towards the newest frame so the computed storm moves smoothly
      if (R.time < R.latestT) R.time = Math.min(R.latestT, R.time + Math.max((R.latestT - R.time) * Math.min(1, dt * 4), dt * 2 * 3600));
    }
    if (dt > 0 && R.wind && R.S && !R.is3d && !R.recording) map.adapt(dt);
    drawMap(true); drawSection(); chartNow();
    if (needLoop()) raf = requestAnimationFrame(loop);
  }
  function kick() { if (!raf && needLoop()) { lastFrame = performance.now(); raf = requestAnimationFrame(loop); } }
  new IntersectionObserver(es => { labVis = es[0].isIntersecting; kick(); }).observe($('mapFig'));
  document.addEventListener('visibilitychange', kick);

  // ---------- clock, HUD, scrub ----------
  function clockText() {
    if (!isLive()) return 'Highest water';
    if (!R.frames.length) return R.sc ? 'Starting' : 'Ready';
    const hrs = (R.time - T_LAND) / 3600;
    return hrs < -0.5 ? `${Math.round(-hrs)} h before landfall` : hrs < 0.5 ? 'Landfall' : `${Math.round(hrs)} h after landfall`;
  }
  function localTime() {
    if (!R.sc || R.sc.meta.storm === 'custom' || !R.frames.length) return '';
    const p = ST.PRESETS[R.sc.meta.storm];
    if (!p.utc) return '';
    const d = new Date(Date.parse(p.utc) + (R.time - T_LAND) * 1000 + p.tz * 3600e3);
    const mm = Math.floor(d.getUTCMinutes() / 15) * 15;
    return `${DAY[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(mm).padStart(2, '0')} local time`;
  }
  let hudHtml = '';
  function hud() {
    $('clock').textContent = clockText();
    let h = '';
    if (R.sc) {
      const name = esc(shortName(R.sc.meta.storm));
      if (!isLive()) h = `<b>${name}</b><span class="t">Highest water</span>over the whole storm`;
      else if (!R.S) h = `<b>${name}</b><span class="t">${esc(clockText())}</span>${R.computing ? '<span class="live">Computing live</span>' : ''}`;
      else {
        const lt = localTime();
        h = `<b>${name}</b><span class="t num">${esc(clockText())}</span>${lt ? `<span class="num">${esc(lt)}</span><br>` : ''}<span class="num">${Math.round(R.S.pc)} hPa, wind ${Math.round(R.S.v * 3.6 / 5) * 5} km/h</span>${R.computing ? '<br><span class="live">Computing live</span>' : ''}`;
      }
    }
    if (h !== hudHtml) { $('hud').innerHTML = h; hudHtml = h; }
  }
  function scrubUI() {
    const sc = $('scrub');
    sc.value = Math.round((isLive() ? R.time : lastT()) / 60);
    sc.max = T_END / 60;
    const r = sc.getBoundingClientRect(), th = 16, x = th / 2 + (r.width - th) * T_LAND / T_END;
    $('lfTick').style.left = `${x}px`;
  }
  function setView(v) {
    if (v === 'max' && !R.res) return;
    if (v !== R.view) map.beginFade();
    R.view = v; stopPlay(); viewSeg();
    if (v === 'live' && R.frames.length && R.time >= lastT()) R.time = lastT();
    drawAll(); kick();
  }
  $('scrub').oninput = e => {
    if (!R.frames.length) return;
    stopPlay(); R.followLive = false;
    if (R.view !== 'live') { R.view = 'live'; viewSeg(); }
    R.time = clamp(+e.target.value * 60, firstT(), R.computing ? R.latestT : lastT());
    drawAll(); kick();
  };

  // ---------- playback ----------
  const PLAY = '<path d="M4 2.5v11l9-5.5z" fill="currentColor"/>', PAUSE = '<path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor"/>';
  function stopPlay() { R.playing = false; $('playIcon').innerHTML = PLAY; $('playBtn').setAttribute('aria-label', 'Play the replay'); }
  function play() {
    if (!R.res || !R.frames.length) return;
    if (!isLive() || R.time >= lastT() - 60) R.time = firstT();
    R.view = 'live'; viewSeg();
    R.playing = true; $('playIcon').innerHTML = PAUSE; $('playBtn').setAttribute('aria-label', 'Pause the replay');
    kick();
  }
  function endPlay() {
    stopPlay();
    if (R.recording) { R.recording.stop(); return; }
    setTimeout(() => { if (!R.playing && R.res && R.time >= lastT() && R.view === 'live') setView('max'); }, 900);
  }
  $('playBtn').onclick = () => (R.playing ? stopPlay() : play());

  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (e.altKey || e.ctrlKey || e.metaKey || ['input', 'select', 'textarea', 'button', 'summary'].includes(tag) && e.key === ' ') return;
    if (['input', 'select', 'textarea'].includes(tag)) return;
    if (e.key === 'Escape' && R.tool !== 'read') { setTool('read'); return; }
    const r = $('mapFig').getBoundingClientRect();
    if (r.bottom < 80 || r.top > innerHeight - 80 || !R.res) return;
    if (e.key === ' ') { e.preventDefault(); R.playing ? stopPlay() : play(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); stopPlay();
      if (R.view !== 'live') { R.view = 'live'; viewSeg(); }
      R.time = clamp(R.time + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 6 : 1) * 3600, firstT(), lastT());
      drawAll(); kick();
    } else if (e.key === 'm' || e.key === 'M') setView(R.view === 'max' ? 'live' : 'max');
  });

  // ---------- map tools ----------
  const HINTS = {
    section: 'Drag across the map to cut a cross-section, for example from the open sea onto land.',
    path: 'Drag from the open sea onto the coast. Your cyclone will follow the line.'
  };
  function setTool(t) {
    if (t !== 'read' && R.is3d) set3d(false);
    R.tool = t; map.setMode(t);
    document.querySelectorAll('.maptools [data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
    $('hint').hidden = t === 'read';
    $('hintText').textContent = HINTS[t] || '';
    if (t === 'path') { $('customBox').open = true; }
    hideProbe();
  }
  document.querySelector('.maptools').addEventListener('click', e => {
    const b = e.target.closest('[data-tool]');
    if (b) setTool(b.dataset.tool === R.tool && b.dataset.tool !== 'read' ? 'read' : b.dataset.tool);
  });
  $('hintClose').onclick = () => setTool('read');
  $('windBtn').setAttribute('aria-pressed', String(R.wind));
  $('windBtn').onclick = () => { R.wind = !R.wind; $('windBtn').setAttribute('aria-pressed', String(R.wind)); if (!R.wind) map.setWind(null); drawAll(); kick(); };
  function set3d(on) {
    if (!V3) return;
    R.is3d = on;
    $('btn3d').setAttribute('aria-pressed', String(on));
    $('map').hidden = on; $('map3d').hidden = !on; $('map3dLabels').hidden = !on;
    document.querySelectorAll('.maptools [data-tool="section"],.maptools [data-tool="path"]').forEach(b => { b.disabled = on; });
    if (on) { setTool('read'); V3.show(); }
    hideProbe(); drawAll(); kick();
  }
  $('btn3d').onclick = () => set3d(!R.is3d);
  if (V3) V3.onMove(kick);

  // probe: what is under the pointer
  function human(d) {
    if (d < 0.3) return 'ankle to shin deep';
    if (d < 0.6) return 'knee deep; moving water this deep can float a car';
    if (d < 1.2) return 'waist to chest deep on an adult';
    if (d < 1.8) return 'over the head of most adults';
    if (d < 3) return 'up to the roof of a one-storey house';
    return 'over the roof of a one-storey house';
  }
  const llText = (i, j) => { const [la, lo] = toLL(i + 0.5, j + 0.5); return `${Math.abs(la).toFixed(2)}°${la >= 0 ? 'N' : 'S'} ${Math.abs(lo).toFixed(2)}°${lo >= 0 ? 'E' : 'W'}`; };
  function showProbe(el, fig, e, html) {
    const fr = fig.getBoundingClientRect();
    el.innerHTML = html; el.style.display = 'block';
    el.style.left = `${e.clientX - fr.left}px`; el.style.top = `${e.clientY - fr.top}px`;
    const x = e.clientX - fr.left, y = e.clientY - fr.top;
    el.style.transform = `translate(${x > fr.width * 0.6 ? 'calc(-100% - 14px)' : '14px'},${y < 60 ? '0' : y > fr.height - 60 ? '-100%' : '-50%'})`;
  }
  function probe(k, i, j, e) {
    if (!R.sc) return hideProbe();
    const land = G.cls[k] !== 0;
    let txt;
    if (!isLive()) {
      const v = R.maxField[k];
      txt = land ? (R.res.depthMax[k] > 0.05 ? `Flooded up to <b>${fmtM(R.res.depthMax[k])}</b> deep<br><span>${human(R.res.depthMax[k])}</span>` : `Stayed dry, ${Math.max(0, G.b[k]).toFixed(1)} m above sea`) : v !== v ? 'Sea' : `Sea rose up to <b>${fmtM(v)}</b>`;
    } else {
      const v = R.frames.length && R.cur ? R.cur[k] : NaN;
      const d = v - G.b[k] + (R.sc.slr || 0);
      txt = v !== v ? (land ? `Dry land, ${Math.max(0, G.b[k]).toFixed(1)} m above sea` : 'Sea') : land ? `Under <b>${fmtM(d)}</b> of water<br><span>${human(d)}</span>` : `Sea level <b>${sgn(v)} m</b>`;
    }
    const np = nearestPlace(i + 0.5, j + 0.5);
    const near = np.km < 25 ? `near ${esc(np.p.en)}, ` : '';
    const pinTip = R.tool === 'read' && e.pointerType !== 'touch' ? `<br><span class="tip">Click to pin this point</span>` : '';
    showProbe($('probe'), $('mapFig'), e, `${txt}<br><span>${near}${llText(i, j)}</span>${pinTip}`);
    clearTimeout(probe.timer);
    if (e.pointerType === 'touch') probe.timer = setTimeout(hideProbe, 3500);
  }
  function hideProbe() { $('probe').style.display = 'none'; }
  function tapPin(g) {
    if (!R.sc || R.tool !== 'read' || !G) return;
    const i = Math.floor(g[0]), j = Math.floor(g[1]);
    if (i < 0 || j < 0 || i >= G.nx || j >= G.ny) return;
    const near = R.pins.findIndex(p => Math.hypot((p.gx - g[0]) * map.cssW / G.nx, (p.gy - g[1]) * map.cssH / G.ny) < 16);
    if (near >= 0) R.pins.splice(near, 1);
    else { if (R.pins.length >= 3) R.pins.shift(); R.pins.push({ gx: i + 0.5, gy: j + 0.5, i, j, k: i + G.nx * j }); }
    drawAll(); drawChart();
  }
  map.on('probe', probe).on('hideProbe', hideProbe).on('tap', tapPin).on('redraw', () => drawMap(false))
    .on('sectionDraft', (a, b) => { R.section = { a, b }; drawMap(false); drawSection(); })
    .on('section', (a, b) => {
      if (a) { R.section = { a, b }; R.secAuto = false; $('secNote').textContent = 'along your line'; }
      else autoSection();
      setTool('read'); drawAll();
    })
    .on('path', gotPath);
  $('secDraw').onclick = () => { if (R.secAuto) setTool('section'); else { autoSection(); drawAll(); } };

  // ---------- cross-section ----------
  function autoSection() {
    R.secAuto = true;
    if (!G || !R.track) { R.section = null; return; }
    const L = ST.at(R.track, 0), th = ST.heading(R.track);
    const [gx, gy] = toGrid(L.lat, L.lon), ux = Math.sin(th), uy = Math.cos(th), km = 1000 / G.dx;
    const inside = (x, y) => [clamp(x, 0.5, G.nx - 0.5), clamp(y, 0.5, G.ny - 0.5)];
    R.section = { a: inside(gx - ux * 170 * km, gy - uy * 170 * km), b: inside(gx + ux * 60 * km, gy + uy * 60 * km) };
    $('secNote').textContent = 'along the storm\'s path, through landfall';
    $('secDraw').textContent = 'Draw your own';
  }
  function drawSection() {
    if (!G) return;
    $('secDraw').textContent = R.secAuto ? 'Draw your own' : 'Back to the storm\'s path';
    const live = isLive() && R.frames.length;
    SEC.render($('secCanvas'), { G, a: R.section && R.section.a, b: R.section && R.section.b, now: live ? R.cur : R.res ? R.maxField : null, max: R.maxField, slr: R.sc ? R.sc.slr || 0 : 0 });
  }

  // ---------- a storm path drawn on the map ----------
  function gotPath(gpts) {
    setTool('read');
    const kmG = G.dx / 1000;
    let pts = gpts.map(([x, y]) => [clamp(x, 0, G.nx - 0.01), clamp(y, 0, G.ny - 0.01)]);
    // resample every 8 km along the line, then smooth the hand-drawn wobble
    const out = [pts[0]];
    let acc = 0;
    for (let q = 1; q < pts.length; q++) {
      const [x0, y0] = pts[q - 1], [x1, y1] = pts[q], d = Math.hypot(x1 - x0, y1 - y0) * kmG;
      let s = 8 - acc;
      while (s <= d) { const f = s / d; out.push([x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]); s += 8; }
      acc = (acc + d) % 8;
    }
    out.push(pts[pts.length - 1]);
    for (let pass = 0; pass < 3; pass++) for (let q = 1; q < out.length - 1; q++) out[q] = [(out[q - 1][0] + 2 * out[q][0] + out[q + 1][0]) / 4, (out[q - 1][1] + 2 * out[q][1] + out[q + 1][1]) / 4];
    const isLand = p => G.cls[Math.floor(p[0]) + G.nx * Math.floor(p[1])] !== 0;
    let cross = -1;
    for (let q = 1; q < out.length; q++) if (isLand(out[q]) && !isLand(out[q - 1])) { cross = q; break; }
    const lengthKm = out.length * 8;
    if (cross < 0 || lengthKm < 40) {
      status(cross < 0 ? 'A storm path has to cross from the sea onto land. Try again.' : 'That path is too short. Drag a longer line from the sea onto land.');
      setTool('path');
      return;
    }
    // keep a point every ~24 km, with the landfall point itself in the list
    const lf = [(out[cross - 1][0] + out[cross][0]) / 2, (out[cross - 1][1] + out[cross][1]) / 2];
    const keep = [];
    for (let q = 0; q < cross; q += 3) keep.push(out[q]);
    const land = keep.length; keep.push(lf);
    for (let q = cross + 2; q < out.length; q += 3) keep.push(out[q]);
    if (keep[keep.length - 1] !== out[out.length - 1] && out.length - 1 > cross) keep.push(out[out.length - 1]);
    S.custom.mode = 'path'; S.custom.land = land;
    S.custom.path = keep.map(([x, y]) => toLL(x, y).map(v => +v.toFixed(3)));
    S.storm = 'custom';
    controls(); run();
  }

  // ---------- running ----------
  const status = t => { $('status').textContent = t; };
  const meter = f => { $('meter').style.width = `${Math.round(100 * f)}%`; };
  function run() {
    if (!G) return;
    if (S.storm === 'custom' && S.custom.mode === 'path' && !S.custom.path) { setTool('path'); status('Draw the path on the map first.'); return; }
    if (R.handle) R.handle.cancel();
    cancelExperiment(); cancelForecast();
    stopPlay();
    R.runId++; R.frames = []; R.res = null; R.view = 'live'; R.sc = scenario(); R.track = R.sc.track; R.maxField = null;
    R.cur = null; R.curKey = ''; R.time = 0; R.latestT = 0; R.computing = true; R.followLive = true;
    if (R.secAuto) autoSection();
    W.res = null; W.id = null;
    $('runBtn').classList.remove('due');
    controls(); writeHash();
    $('runBtn').disabled = true; $('playBtn').disabled = true; $('scrub').disabled = true; $('saveBtn').disabled = true; $('videoBtn').disabled = true;
    $('readings').innerHTML = ''; benchButtons(); cmpIdle(); drawCmp(); forecastIdle(); drawChart();
    R.t0 = performance.now();
    status('Computing. The sea starts calm, 27 hours before landfall.'); meter(0);
    const id = R.runId;
    R.handle = window.SLRunner.start(R.sc, f => {
      if (id !== R.runId) return;
      R.frames.push(f); R.latestT = f.t;
      if (R.frames.length === 1) { R.time = f.t; $('scrub').disabled = false; }
      meter(f.t / T_END);
      if (R.frames.length % 4 === 0) drawChart();
      if (!raf) drawAll();
      kick();
    }, res => {
      if (id !== R.runId) return;
      R.res = res; R.handle = null; R.computing = false; R.maxField = maxFieldOf(res, R.sc);
      $('runBtn').disabled = false; $('playBtn').disabled = false; $('saveBtn').disabled = false; $('videoBtn').disabled = !canRecord();
      meter(1);
      status(`Finished: ${res.summary.steps.toLocaleString('en-US')} time steps in ${((performance.now() - R.t0) / 1000).toFixed(1)} s on this device. Press play to watch it again.`);
      R.time = lastT(); map.beginFade(); R.view = 'max'; viewSeg();
      drawAll(); readings(); benchButtons(); cmpIdle(); drawCmp(); drawChart(); historyTable(); forecastIdle();
      if (pendingExp) { const x = pendingExp; pendingExp = null; if (EXP.some(e => e.id === x && e.avail(coast()))) { W.fromLink = true; runExperiment(x); } }
      kick();
    }, { onError: () => {
      if (id !== R.runId) return;
      R.handle = null; R.computing = false; $('runBtn').disabled = false;
      status('Something went wrong in this run. Press Run to try again; if it happens again, reload the page.');
    } });
    kick();
  }
  $('runBtn').onclick = () => {
    run();
    // on a phone the map is above the controls: bring it into view so the storm can be watched
    if (matchMedia('(max-width: 980px)').matches) {
      const r = $('mapFig').getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) $('mapFig').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }
  };

  function riseRate(g) { // fastest rise over one hour in a gauge record sampled every 10 minutes
    let best = 0;
    for (let a = 0; a < g.t.length; a++) for (let b = a + 1; b < g.t.length && g.t[b] - g.t[a] <= 3600; b++) best = Math.max(best, g.eta[b] - g.eta[a]);
    return best;
  }
  function readings() {
    const s = R.res.summary, meta = R.sc.meta;
    const np = nearestPlace(s.peakI + 0.5, s.peakJ + 0.5);
    const gi = s.gauges.map((g, i) => Object.assign({ i }, g)).sort((a, b) => b.max - a.max)[0];
    const rise = riseRate(R.res.gauges[gi.i]);
    const preset = meta.storm !== 'custom' ? ST.PRESETS[meta.storm] : null;
    const r = (k, v, sub, hot) => `<div class="reading${hot ? ' hot' : ''}"><div class="k">${esc(k)}</div><div class="v num">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`;
    $('readings').innerHTML =
      r(meta.tide === 'none' ? 'Highest surge' : 'Highest storm tide', fmtM(s.peak), `near ${np.p.en}${np.km > 15 ? `, ${Math.round(np.km)} km away` : ''}`, true) +
      r('Land under water', km2(s.flooded), `${km2(s.flooded1)} of it deeper than 1 m`) +
      r('Highest at a town', fmtM(gi.max), `${gi.name}${rise > 0.3 ? `; it rose ${rise.toFixed(1)} m in the worst hour` : ''}`) +
      r('Measured after the storm', preset ? `${preset.reportedM[0]} to ${preset.reportedM[1]} m` : 'None', preset ? `peak water, ${preset.landfall} area` : 'your storm has no record');
    $('readings').querySelectorAll('.v').forEach((el, q) => { if (q < 3) countUp(el); });
  }
  // numbers roll up to their value, keeping their format ("6.1 m", "2,050 km²")
  function countUp(el) {
    const txt = el.textContent, m = txt.match(/[\d,]+(\.\d+)?/);
    if (!m || reduceMotion) return;
    const end = parseFloat(m[0].replace(/,/g, '')), dec = m[1] ? m[1].length - 1 : 0, t0 = performance.now();
    const fmt = v => (dec ? v.toFixed(dec) : Math.round(v).toLocaleString('en-US'));
    const tick = now => {
      const f = clamp((now - t0) / 750, 0, 1), e = 1 - Math.pow(1 - f, 3);
      el.textContent = txt.replace(m[0], fmt(end * e));
      if (f < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ---------- gauge chart ----------
  const chart = $('chart');
  let CH = null;
  function chartSeries() {
    const out = [], cols = ['#d3172e', '#0f2c3d', '#d98a1c'];
    if (R.res) {
      R.res.summary.gauges.map((g, i) => Object.assign({ i }, g)).sort((a, b) => b.max - a.max).slice(0, 3)
        .forEach((g, q) => out.push({ name: g.name, t: R.res.gauges[g.i].t, e: R.res.gauges[g.i].eta, col: cols[q], w: q ? 1.8 : 2.6 }));
    } else if (R.frames.length) {
      const ks = G.places.map(p => p.i + G.nx * p.j);
      const series = G.places.map(() => []);
      for (const f of R.frames) ks.forEach((k, q) => series[q].push(f.eta[k] === -32768 ? 0 : f.eta[k] / 100));
      G.places.map((p, q) => ({ q, max: Math.max(...series[q]) })).sort((a, b) => b.max - a.max).slice(0, 3)
        .forEach((g, q) => out.push({ name: G.places[g.q].en, t: R.frames.map(f => f.t), e: series[g.q], col: cols[q], w: q ? 1.8 : 2.6 }));
    }
    R.pins.forEach((p, q) => {
      if (!R.frames.length) return;
      const land = G.cls[p.k] !== 0, ref = R.sc.slr || 0;
      const e = R.frames.map(f => (f.eta[p.k] === -32768 ? (land ? NaN : 0) : f.eta[p.k] / 100));
      const np = nearestPlace(p.gx, p.gy);
      out.push({ name: `Point ${q + 1}${np.km < 20 ? ` (near ${np.p.en})` : ''}`, t: R.frames.map(f => f.t), e, col: MV.PIN_COLS[q % 3], w: 2, pin: true, land, ref, k: p.k });
    });
    return out;
  }
  function drawChart() {
    const Wd = chart.clientWidth, Hd = chart.clientHeight;
    const series = G ? chartSeries() : [];
    if (!Wd || !series.length) {
      CH = null;
      chart.innerHTML = `<text x="${Wd / 2 || 200}" y="${Hd / 2 || 150}" text-anchor="middle" class="serif" font-style="italic" fill="var(--muted)" font-size="16">The chart fills in as the model runs.</text>`;
      return;
    }
    const narrow = Wd < 600, pl = 46, pr = narrow ? 12 : 210, pt = narrow ? 14 + 17 * Math.ceil(series.length / 2) : 14, pb = 30;
    const tmin = -24, tmax = 9;
    let lo = -1, hi = 1;
    series.forEach(s => s.e.forEach(v => { if (v === v) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
    hi = Math.ceil(hi + 0.2); lo = Math.floor(lo);
    const step = hi - lo > 8 ? 2 : 1;
    const X = t => pl + (Wd - pl - pr) * (t - tmin) / (tmax - tmin), Y = v => pt + (Hd - pt - pb) * (hi - v) / (hi - lo);
    let s = '';
    for (let v = lo; v <= hi; v += step) s += `<line x1="${pl}" x2="${Wd - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? 'rgba(15,44,61,.45)' : 'var(--line)'}"/><text x="${pl - 8}" y="${Y(v) + 4}" font-size="12.5" text-anchor="end" fill="var(--muted)">${v} m</text>`;
    for (let t = -24; t <= 6; t += narrow ? 12 : 6) s += `<text x="${X(t)}" y="${Hd - 9}" font-size="12.5" text-anchor="middle" fill="var(--muted)">${t === 0 ? 'landfall' : (t > 0 ? '+' : '−') + Math.abs(t) + ' h'}</text>`;
    s += `<line x1="${X(0)}" x2="${X(0)}" y1="${pt}" y2="${Hd - pb}" stroke="rgba(15,44,61,.5)" stroke-dasharray="4 4"/>`;
    const labels = [];
    series.forEach(se => {
      let d = '', pen = false, mx = -Infinity;
      se.t.forEach((t, k) => {
        const h = (t - T_LAND) / 3600, v = se.e[k];
        if (h < tmin || v !== v) { pen = false; return; }
        d += (pen ? 'L' : 'M') + X(h).toFixed(1) + ',' + Y(v).toFixed(1); pen = true;
        if (v > mx) mx = v;
      });
      s += `<path d="${d}" fill="none" stroke="${se.col}" stroke-width="${se.w}" stroke-linejoin="round"${se.pin ? ' stroke-dasharray="7 3"' : ''}/>`;
      const val = se.pin && R.maxField ? (se.land ? (R.res.depthMax[se.k] > 0.05 ? `${R.res.depthMax[se.k].toFixed(1)} m deep` : 'stayed dry') : `${(R.maxField[se.k] || 0).toFixed(1)} m`) : `${(mx > -Infinity ? mx : 0).toFixed(1)} m`;
      labels.push({ y: Y(mx > -Infinity ? mx : 0), text: `${se.name} ${val}`, col: se.col });
    });
    if (narrow) s += labels.map((l, q) => `<text x="${pl + (q % 2) * (Wd - pl) / 2}" y="${14 + Math.floor(q / 2) * 17}" font-size="12.5" font-weight="600" fill="${l.col}">${esc(l.text)}</text>`).join('');
    else {
      labels.sort((a, b) => a.y - b.y); let prev = -1e9;
      labels.forEach(l => { l.y = Math.max(l.y, prev + 18, pt + 10); prev = l.y; });
      s += labels.map(l => `<text x="${Wd - pr + 10}" y="${l.y + 4}" font-size="13.5" font-weight="600" fill="${l.col}">${esc(l.text)}</text>`).join('');
    }
    s += `<line class="now" id="chartNow" x1="0" x2="0" y1="${pt}" y2="${Hd - pb}" visibility="hidden"/>`;
    chart.innerHTML = s;
    CH = { X, tmin, tmax, pl, pr, Wd };
    chartNow();
  }
  function chartNow() {
    const el = document.getElementById('chartNow');
    if (!el || !CH) return;
    const h = (R.time - T_LAND) / 3600;
    if (!isLive() || !R.frames.length || h < CH.tmin) { el.setAttribute('visibility', 'hidden'); return; }
    const x = CH.X(Math.min(h, CH.tmax)).toFixed(1);
    el.setAttribute('x1', x); el.setAttribute('x2', x); el.setAttribute('visibility', 'visible');
  }
  chart.addEventListener('click', e => {
    if (!CH || !R.frames.length) return;
    const r = chart.getBoundingClientRect(), x = e.clientX - r.left;
    const h = CH.tmin + (x - CH.pl) / (CH.Wd - CH.pl - CH.pr) * (CH.tmax - CH.tmin);
    stopPlay(); R.followLive = false;
    if (R.view !== 'live') { R.view = 'live'; viewSeg(); }
    R.time = clamp(T_LAND + h * 3600, firstT(), R.computing ? R.latestT : lastT());
    drawAll(); kick();
  });

  // ---------- experiments: change one thing ----------
  const GROUPS = [['coast', 'The coast'], ['sea', 'The sea'], ['storm', 'The storm'], ['model', 'The model']];
  function rightOfTrack(km) { // shift towards the storm's right, perpendicular to its path at landfall
    const th = ST.heading(R.track);
    return tr => ST.shiftTrack(tr, km * Math.cos(th), -km * Math.sin(th));
  }
  function compass(dx, dy) {
    const a = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
  }
  const sideDir = sgnS => {
    const tr = R.track || (G ? trackFor(S.storm) : null);
    if (!tr) return sgnS > 0 ? 'to the right' : 'to the left';
    const th = ST.heading(tr); return compass(sgnS * Math.cos(th), -sgnS * Math.sin(th));
  };
  const pkTxt = (a, b) => `The highest water goes from ${fmtM(a.peak)} to ${fmtM(b.peak)}`;
  const flTxt = (a, b) => `the flooded land from ${km2(a.flooded)} to ${km2(b.flooded)}`;
  const topTown = s => s.gauges.slice().sort((x, y) => y.max - x.max)[0];
  // experiments start from the run on screen, even if the panel has been changed since
  const B0 = () => (R.sc ? R.sc.meta : S);
  const EXP = [
    { id: 'mang', g: 'coast', metric: 'flood', avail: c => !!c.forest, label: c => (B0().mang ? `Clear the ${c.forest}` : `Restore the ${c.forest}`), over: () => ({ mang: !B0().mang }),
      why: () => 'In this model the forest only adds friction to water crossing it (Manning n of 0.14 instead of 0.035 for farmland). Real mangroves also break waves, so their real protection is larger than this.' },
    { id: 'emb', g: 'coast', metric: 'flood', avail: c => !!c.embank, label: () => (B0().emb ? 'Remove the embankments' : 'Build the embankments'), over: () => ({ emb: !B0().emb }),
      why: (a, b) => `The embankments are 4.5 m high. Water lower than the crest is held back; higher water pours over and can be trapped behind them. ${a.flooded === b.flooded ? 'Here they made no difference to the area that flooded: the water that reached them was either too low to matter or high enough to overtop them.' : ''}` },
    { id: 'deep', g: 'coast', metric: 'flood', avail: () => true, label: () => 'Make the shelf 40 m deep', over: () => ({ deepShelf: 40 }),
      why: (a, b) => `${pkTxt(a, b)}. Wind tilts the sea until gravity balances its push, and the tilt is larger in shallow water (Δη ≈ τL / ρgh). A wide, shallow shelf is what turns a strong wind into a deadly surge.` },
    { id: 'slr', g: 'sea', metric: 'flood', avail: () => B0().slr < 1, label: () => `Raise the sea ${B0().slr === 0 ? '0.5' : '1'} m`, over: () => ({ slr: B0().slr === 0 ? 0.5 : 1 }),
      why: (a, b) => `A higher sea lifts the starting line, so the same surge reaches land that was out of reach before. The flooded area includes low land the higher sea covers anyway. ${pkTxt(a, b)} above the new sea level.` },
    { id: 'high', g: 'sea', metric: 'peak', avail: () => B0().tide !== 'high', label: () => 'Strike at high tide', over: () => ({ tide: 'high' }),
      why: () => `A surge rides on top of the tide. ${coast().tideNote} The difference between high and low tide can matter as much as the storm's strength.` },
    { id: 'low', g: 'sea', metric: 'peak', avail: () => B0().tide !== 'low', label: () => 'Strike at low tide', over: () => ({ tide: 'low' }),
      why: () => `At low tide the same surge starts from a lower sea. ${coast().tideNote}` },
    { id: 'wind', g: 'storm', metric: 'peak', avail: () => true, label: () => 'Wind only, no low pressure', over: () => ({ noPressure: true }),
      why: (a, b) => (b.peak > 0.8 * a.peak ? `The wind alone gives ${fmtM(b.peak)} of the ${fmtM(a.peak)}. On a shallow coast the wind does most of the work; the low pressure adds the rest.` : `Without the low pressure the peak falls from ${fmtM(a.peak)} to ${fmtM(b.peak)}. Here the pressure dome matters a lot.`) },
    { id: 'pres', g: 'storm', metric: 'peak', avail: () => true, label: () => 'Low pressure only, no wind', over: () => ({ noWind: true }),
      why: (a, b) => {
        const dp = Math.round(1010 - ST.at(R.track, 0).pc), ib = dp / 100;
        return `A pressure drop of ${dp} hPa lifts the sea about ${ib.toFixed(1)} m on its own (1 cm per hPa). ${b.peak > ib * 1.25 ? `The model gives ${fmtM(b.peak)}, more than that: a low moving across a shallow shelf drags a wave of water along with it.` : `The model gives ${fmtM(b.peak)}, close to that.`} The wind and pressure parts do not simply add up.`;
      } },
    { id: 'strong', g: 'storm', metric: 'peak', avail: () => true, label: () => 'Winds 10% stronger', over: () => ({ windScale: 1.1 }),
      why: (a, b) => `Wind stress grows with the square of the wind speed, so 10% more wind pushes at least 21% harder. ${pkTxt(a, b)} (${pct(a.peak, b.peak)}) and ${flTxt(a, b)} (${pct(a.flooded, b.flooded)}).` },
    { id: 'slow', g: 'storm', metric: 'peak', avail: () => true, label: () => 'Move at half the speed', over: () => ({ trackFn: tr => ST.stretchTrack(tr, 2) }),
      why: (a, b) => `A slower storm spends longer pushing water onto the coast, but its forward motion adds less to the wind on its strong side. ${pkTxt(a, b)} and ${flTxt(a, b)}.` },
    { id: 'right', g: 'storm', metric: 'flood', avail: () => true, label: () => `Land 40 km further ${sideDir(1)}`, over: () => ({ trackFn: rightOfTrack(40) }), track: true,
      why: (a, b) => `The strongest onshore wind moves with the track. The hardest-hit town changes from ${topTown(a).name} to ${topTown(b).name}. A forecast a day ahead can easily be this far off, which is why warnings cover a long stretch of coast.` },
    { id: 'left', g: 'storm', metric: 'flood', avail: () => true, label: () => `Land 40 km further ${sideDir(-1)}`, over: () => ({ trackFn: rightOfTrack(-40) }), track: true,
      why: (a, b) => `The strongest onshore wind moves with the track. The hardest-hit town changes from ${topTown(a).name} to ${topTown(b).name}. A forecast a day ahead can easily be this far off, which is why warnings cover a long stretch of coast.` },
    { id: 'order', g: 'model', metric: 'peak', avail: () => B0().order === 1, label: () => 'Use the sharper scheme', over: () => ({ order: 2 }),
      why: (a, b) => `The second-order scheme resolves fronts and peaks more sharply. The peak changed by ${sgn(b.peak - a.peak)} m. A small change means the answer is limited by the grid, not by the scheme.` },
    { id: 'norot', g: 'model', metric: 'peak', avail: () => true, label: () => 'Switch off Earth\'s rotation', over: () => ({ noRotation: true }),
      why: (a, b) => `Earth's rotation turns moving water to the ${coast().hemi === 'south' ? 'left' : 'right'} in this hemisphere. Along a coast that can pile water up or hold it off. Without it the peak changed by ${sgn(b.peak - a.peak)} m and the flooded land by ${pct(a.flooded, b.flooded) || '0%'}.` }
  ];
  function benchButtons() {
    const c = coast();
    $('whatBtns').innerHTML = GROUPS.map(([g, title]) => {
      const list = EXP.filter(e => e.g === g && e.avail(c));
      if (!list.length) return '';
      return `<div class="grp"><h4>${title}</h4><div>${list.map(e => `<button type="button" data-id="${e.id}" aria-pressed="${W.id === e.id}"${R.res ? '' : ' disabled'}>${esc(e.label(c))}</button>`).join('')}</div></div>`;
    }).join('');
  }
  $('whatBtns').onclick = e => {
    const btn = e.target.closest('button'); if (!btn || !R.res) return;
    W.fromLink = false; runExperiment(btn.dataset.id);
  };
  function cancelExperiment() { if (W.handle) { W.handle.cancel(); W.handle = null; } }
  function cmpIdle() {
    $('cmpText').innerHTML = R.res ? '<p class="empty">Pick a change above. The map shows the highest water of your run until then.</p>' : '<p class="empty">Run a storm first, then pick a change.</p>';
    $('cmpCap').textContent = R.res ? 'Your run: highest water' : '';
  }
  function runExperiment(id) {
    const e = EXP.find(x => x.id === id);
    if (!e || !R.res) return;
    cancelExperiment();
    W.id = id; W.res = null; W.label = e.label(coast()); W.e = e;
    W.sc = scenario(Object.assign({ storm: R.sc.meta.storm, mang: R.sc.meta.mang, emb: R.sc.meta.emb, slr: R.sc.meta.slr, tide: R.sc.meta.tide, order: R.sc.meta.order, track: R.track, lfPlace: R.sc.meta.lfPlace }, e.over()));
    benchButtons(); drawCmp();
    const btn = $('whatBtns').querySelector(`[data-id="${id}"]`);
    if (btn) btn.classList.add('busy');
    $('cmpText').innerHTML = `<p><b>${esc(W.label)}</b></p><p class="empty" id="wProg">Computing…</p>`;
    $('cmpCap').textContent = 'Your run: highest water';
    if (W.fromLink) $('whatif').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
    const t0 = performance.now(), runId = R.runId;
    W.handle = window.SLRunner.start(W.sc, f => {
      const el = $('wProg'), p = Math.round(100 * f.t / T_END);
      if (el) el.textContent = `Computing… ${p}%`;
      const b2 = $('whatBtns').querySelector(`[data-id="${id}"]`); if (b2) b2.style.setProperty('--p', `${p}%`);
    }, res => {
      if (runId !== R.runId || W.id !== id) return;
      W.res = res; W.handle = null; W.field = diffField(); writeHash();
      benchButtons(); drawCmp(); cmpText((performance.now() - t0) / 1000);
    }, { frames: false });
  }
  function diffField() {
    const A = R.res, B = W.res, N = G.nx * G.ny, out = new Float32Array(N), ra = R.sc.slr || 0, rb = W.sc.slr || 0;
    for (let k = 0; k < N; k++) {
      out[k] = G.cls[k] === 0 ? (B.etaMax[k] > -50 ? B.etaMax[k] - rb : 0) - (A.etaMax[k] > -50 ? A.etaMax[k] - ra : 0) : B.depthMax[k] - A.depthMax[k];
      if (Math.abs(out[k]) < 0.05) out[k] = NaN;
    }
    return out;
  }
  const cmp = new MV.SLMap($('cmpMap'), { fig: $('cmpFig') });
  function drawCmp() {
    if (!G) return;
    const diff = !!W.res;
    cmp.render({ field: diff ? W.field : R.maxField, fieldKey: diff ? `d${R.runId}:${W.id}` : `m${R.runId}`, pal: diff ? 'diff' : 'surge', track: R.track, plume: W.e && W.e.track && W.sc ? [W.sc.track] : null });
    $('cmpCap').textContent = diff ? `${W.label}: difference from your run` : R.res ? 'Your run: highest water' : '';
  }
  function cmpText(secs) {
    const a = R.res.summary, b = W.res.summary, e = W.e;
    const ta = topTown(a), tb = topTown(b);
    let big;
    if (e.metric === 'flood' && a.flooded >= 25) big = `<span class="big num">${pct(a.flooded, b.flooded) || '±0%'}</span><p>Land under more than 30 cm of water: ${km2(a.flooded)} becomes <b>${km2(b.flooded)}</b>.</p>`;
    else big = `<span class="big num">${sgn(b.peak - a.peak)} m</span><p>Highest water: ${fmtM(a.peak)} becomes <b>${fmtM(b.peak)}</b>.</p>`;
    const row = (k, x, y) => `<tr><td>${k}</td><td class="n num">${x}</td><td class="n num"><b>${y}</b></td></tr>`;
    $('cmpText').innerHTML = `<p><b>${esc(W.label)}</b></p>${big}
      <table><thead><tr><th></th><th class="n">Your run</th><th class="n">With the change</th></tr></thead><tbody>
      ${row('Highest water', fmtM(a.peak), fmtM(b.peak))}
      ${row('Land flooded', km2(a.flooded), km2(b.flooded))}
      ${row('Deeper than 1 m', km2(a.flooded1), km2(b.flooded1))}
      ${row('Hardest-hit town', `${esc(ta.name)}, ${fmtM(ta.max)}`, `${esc(tb.name)}, ${fmtM(tb.max)}`)}
      </tbody></table>
      <p class="why">${esc(e.why(a, b))}</p>
      <div class="key"><span><i style="background:#d3172e"></i>higher than your run</span><span><i style="background:#2e66aa"></i>lower</span></div><p class="small muted" style="margin-top:10px">Computed in ${secs.toFixed(1)} s.</p>`;
  }
  cmp.on('probe', (k, i, j, e) => {
    if (!R.res) return;
    const land = G.cls[k] !== 0;
    let txt;
    if (W.res) {
      const v = W.field[k];
      txt = v !== v ? 'About the same' : `${land ? 'Floods' : 'Sea'} <b>${sgn(v)} m</b> ${v > 0 ? 'higher' : 'lower'}${land ? ' (depth)' : ''}`;
    } else {
      const v = R.maxField[k];
      txt = land ? (R.res.depthMax[k] > 0.05 ? `Flooded up to <b>${fmtM(R.res.depthMax[k])}</b>` : 'Stayed dry') : v !== v ? 'Sea' : `Sea rose up to <b>${fmtM(v)}</b>`;
    }
    const np = nearestPlace(i + 0.5, j + 0.5);
    showProbe($('cmpProbe'), $('cmpFig'), e, `${txt}${np.km < 25 ? `<br><span>near ${esc(np.p.en)}</span>` : ''}`);
  }).on('hideProbe', () => { $('cmpProbe').style.display = 'none'; });

  // ---------- forecast: many versions of the storm ----------
  const fc = new MV.SLMap($('fcMap'), { fig: $('fcFig') });
  function cancelForecast() { if (F.handle) { F.handle.cancel(); F.handle = null; } }
  function forecastIdle() {
    cancelForecast();
    F.got = []; F.list = []; F.tracks = []; F.base = null;
    $('fcBtn').disabled = !R.res; $('fcBtn').textContent = 'Run 12 versions';
    $('fcMeter').style.width = '0%';
    $('fcStatus').textContent = R.res ? `Ready to run 12 versions of ${shortName(R.sc.meta.storm)} with the same set-up.` : 'Run a storm in the lab first.';
    $('fcSide').innerHTML = '<p class="empty">The towns most at risk will be listed here.</p>';
    drawForecast();
  }
  function forecastRun() {
    if (!R.res) return;
    cancelForecast();
    const m = R.sc.meta, offs = [-60, 60, -12, 12, -36, 36], scales = [0.9, 1.1];
    F.list = []; F.tracks = []; F.got = []; F.desc = [];
    F.base = { res: R.res, sc: R.sc };
    for (const s of scales) for (const o of offs) {
      const sc = scenario({ storm: m.storm, mang: m.mang, emb: m.emb, slr: m.slr, tide: m.tide, order: m.order, track: R.track, lfPlace: m.lfPlace, trackFn: rightOfTrack(o), windScale: s });
      F.list.push(sc); F.tracks.push(sc.track); F.desc.push({ o, s });
    }
    $('fcBtn').disabled = true; $('fcBtn').textContent = 'Running…';
    const t0 = performance.now(), runId = R.runId;
    F.handle = window.SLRunner.pool(F.list, (i, res) => {
      if (runId !== R.runId) return;
      F.got[i] = res;
      const n = F.got.filter(Boolean).length;
      $('fcStatus').textContent = `${n} of ${F.list.length} versions done${n < F.list.length ? `, using ${F.handle ? F.handle.workers : 1} parallel worker${F.handle && F.handle.workers > 1 ? 's' : ''}` : ` in ${((performance.now() - t0) / 1000).toFixed(0)} s`}.`;
      aggregate(); drawForecast(); forecastSide();
      if (n === F.list.length) { F.handle = null; $('fcBtn').disabled = false; $('fcBtn').textContent = 'Run them again'; }
    }, prog => {
      const done = prog.reduce((a, t) => a + t, 0) / (F.list.length * T_END);
      $('fcMeter').style.width = `${Math.round(100 * done)}%`;
    });
    $('fcStatus').textContent = `Running on ${F.handle.workers} parallel worker${F.handle.workers > 1 ? 's' : ''}…`;
  }
  $('fcBtn').onclick = forecastRun;
  function aggregate() {
    const N = G.nx * G.ny, runs = [F.base.res].concat(F.got.filter(Boolean)), slr = F.base.sc.slr || 0;
    const prob = new Float32Array(N), env = new Float32Array(N).fill(NaN), dEnv = new Float32Array(N);
    for (const r of runs) for (let k = 0; k < N; k++) {
      if (G.cls[k] !== 0 && r.depthMax[k] > 1) prob[k] += 1;
      if (r.depthMax[k] > dEnv[k]) dEnv[k] = r.depthMax[k];
      if (r.etaMax[k] > -50) { const v = r.etaMax[k] - slr; if (!(env[k] >= v)) env[k] = v; }
    }
    for (let k = 0; k < N; k++) {
      prob[k] = G.cls[k] === 0 ? NaN : prob[k] / runs.length;
      if (G.cls[k] !== 0 && dEnv[k] <= 0.05) env[k] = NaN;
    }
    F.prob = prob; F.env = env; F.dEnv = dEnv; F.n = runs.length; F.runs = runs;
  }
  function drawForecast() {
    if (!G) return;
    const have = F.base && F.prob;
    const field = have ? (F.view === 'prob' ? F.prob : F.env) : null;
    fc.render({ field, fieldKey: have ? `${F.view}${R.runId}:${F.n}` : 'none', pal: F.view === 'prob' ? 'prob' : 'surge', track: R.track, plume: F.tracks.filter((t, i) => F.got[i]) });
    $('fcLegLbl').textContent = F.view === 'prob' ? 'Chance that land floods deeper than 1 m' : 'Highest water in any version';
    seg($('fcSeg'), [['prob', 'Chance of deep flooding'], ['env', 'Worst case']], F.view, v => { F.view = v; drawForecast(); fcRamp(); });
  }
  function forecastSide() {
    if (!F.runs) return;
    const runs = F.runs, n = runs.length;
    const rows = G.places.map((p, q) => {
      const v = runs.map(r => r.summary.gauges[q].max).sort((a, b) => a - b);
      return { name: p.en, worst: v[n - 1], mid: v[Math.floor(n / 2)], ch: v.filter(x => x >= 2).length / n };
    }).filter(r => r.worst >= 0.5).sort((a, b) => b.worst - a.worst).slice(0, 7);
    const fl = runs.map(r => r.summary.flooded1).sort((a, b) => a - b);
    $('fcSide').innerHTML = `<h3>${n} versions of ${esc(shortName(R.sc.meta.storm))}</h3>
      <p class="small">Land flooded deeper than 1 m: from <b>${km2(fl[0])}</b> in the mildest version to <b>${km2(fl[n - 1])}</b> in the worst. Your run: ${km2(R.res.summary.flooded1)}.</p>
      <table><thead><tr><th>Town</th><th class="n">Typical</th><th class="n">Worst</th><th>Chance of 2 m or more</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.name)}</td><td class="n num">${fmtM(r.mid)}</td><td class="n num"><b>${fmtM(r.worst)}</b></td><td class="num"><span class="bar-in" style="width:${Math.round(60 * r.ch)}px"></span>${Math.round(100 * r.ch)}%</td></tr>`).join('')}
      </tbody></table>
      <p class="small muted">"Typical" is the middle of the ${n} results. A warning service would tell every town with a real chance to get ready, not only the one the best guess points at.</p>`;
  }
  fc.on('probe', (k, i, j, e) => {
    if (!F.prob) return;
    const land = G.cls[k] !== 0, np = nearestPlace(i + 0.5, j + 0.5);
    let txt;
    if (F.view === 'prob') txt = land ? `Deeper than 1 m in <b>${Math.round(F.prob[k] * F.n)} of ${F.n}</b> versions` : 'Sea';
    else txt = F.env[k] === F.env[k] ? `${land ? `Up to <b>${fmtM(F.dEnv[k])}</b> deep` : `Sea up to <b>${fmtM(F.env[k])}</b>`} in the worst version` : land ? 'Dry in every version' : 'Sea';
    showProbe($('fcProbe'), $('fcFig'), e, `${txt}${np.km < 25 ? `<br><span>near ${esc(np.p.en)}</span>` : ''}`);
  }).on('hideProbe', () => { $('fcProbe').style.display = 'none'; });

  // ---------- legends ----------
  function rampHtml(items) { return items.map(([l, c]) => `<div><i style="background:${c}"></i><span>${l}</span></div>`).join(''); }
  $('ramp').innerHTML = rampHtml([['−1 m', MV.cssColor('surge', -1)], ['0', '#dfeaec'], ['0.5', MV.cssColor('surge', 0.5)], ['1', MV.cssColor('surge', 1)], ['2', MV.cssColor('surge', 2)], ['3', MV.cssColor('surge', 3)], ['4.5', MV.cssColor('surge', 4.5)], ['6 m+', MV.cssColor('surge', 6)]]);
  function fcRamp() {
    $('fcRamp').innerHTML = F.view === 'prob'
      ? rampHtml([['10%', MV.cssColor('prob', 0.1)], ['25%', MV.cssColor('prob', 0.25)], ['40%', MV.cssColor('prob', 0.4)], ['55%', MV.cssColor('prob', 0.55)], ['70%', MV.cssColor('prob', 0.7)], ['85%', MV.cssColor('prob', 0.85)], ['100%', MV.cssColor('prob', 1)], ['', 'transparent']])
      : $('ramp').innerHTML;
  }
  fcRamp();

  // ---------- history and notes ----------
  function historyTable() {
    const c = coast(), H = HC[S.region] || { storms: {}, experiments: {} };
    const n = c.storms.length;
    $('histLede').textContent = `The model replayed ${n === 1 ? 'the storm' : `all ${n} storms`} below from their real tracks, once with the surge alone and once timed to high tide. Measured peaks come from survey marks and gauges. Click a storm to replay it.`;
    $('histTable').querySelector('tbody').innerHTML = c.storms.map(id => {
      const p = ST.PRESETS[id], h = H.storms[id];
      if (!h) return '';
      return `<tr${R.sc && R.sc.meta.storm === id ? ' class="cur"' : ''}><td data-l="Storm"><button type="button" class="replay" data-id="${id}">${esc(p.name.en)}</button></td><td class="n num" data-l="Model: surge">${fmtM(h.surgePeak)}</td><td class="n num" data-l="Model: high tide">${fmtM(h.highTidePeak)}</td><td class="n num" data-l="Reported">${h.reported[0]} to ${h.reported[1]} m</td><td data-l="Deaths">${esc(p.deaths)}</td></tr>`;
    }).join('');
    const e = H.experiments || {}, pc = (a, b) => `${b >= a ? '+' : '−'}${Math.abs(Math.round((b - a) / a * 100))}%`;
    const notes = [];
    if (e.sundarbans) notes.push(['The forest as a shield', `Amphan crossed the Sundarbans. With the forest, ${km2(e.sundarbans.withForest)} of land flooded; with it cleared, ${km2(e.sundarbans.withoutForest)} (${pc(e.sundarbans.withForest, e.sundarbans.withoutForest)}). The model treats mangroves only as rough ground, so this is a lower bound.`]);
    if (e.sealevel) notes.push(['A higher sea', `${shortName(e.sealevel.storm)} on a sea 0.5 m higher floods ${km2(e.sealevel.slr05)} instead of ${km2(e.sealevel.slr0)} (${pc(e.sealevel.slr0, e.sealevel.slr05)}). With 1 m, ${km2(e.sealevel.slr10)} (${pc(e.sealevel.slr0, e.sealevel.slr10)}).`]);
    for (const id of c.storms) {
      const h = H.storms[id]; if (!h) continue;
      const [lo, hi] = h.reported, p = ST.PRESETS[id].name.en.split(',')[0];
      if (h.highTidePeak < lo) notes.push([`${p}: the model is low`, `It reaches ${fmtM(h.highTidePeak)} against ${lo} to ${hi} m measured. Cells of ${G.dx / 1000} km cannot resolve a small, very intense core or the waves that rode on top, so expect low peaks for compact storms.`]);
      else if (h.surgePeak > hi) notes.push([`${p}: the model is high`, `It reaches ${fmtM(h.surgePeak)} against ${lo} to ${hi} m measured. The real tide and river flow at landfall are not known well enough here, and the coastline is smoothed into ${G.dx / 1000} km cells.`]);
    }
    $('notes').innerHTML = notes.slice(0, 3).map(([b, p]) => `<div class="note"><b>${esc(b)}</b><p>${esc(p)}</p></div>`).join('');
  }
  $('histTable').addEventListener('click', e => {
    const b = e.target.closest('.replay'); if (!b) return;
    S.storm = b.dataset.id; S.tide = 'none'; controls(); scrollToLab(); run();
  });

  // ---------- trust ----------
  function checks() {
    const T = window.SL_SOLVER || [], ok = T.filter(t => t.ok).length;
    $('factTests').textContent = `${ok} of ${T.length}`;
    let inRange = 0, total = 0;
    for (const r of Object.values(HC)) for (const h of Object.values(r.storms || {})) { total++; if (h.highTidePeak >= h.reported[0] && h.surgePeak <= h.reported[1]) inRange++; }
    const sup = x => { const [m, e] = x.toExponential(0).split('e'); return `${m}×10${e.replace(/[-0-9]/g, d => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(d)])}`; };
    const mass = T.find(t => /mass/i.test(t.name)), rest = T.find(t => /rest/i.test(t.name));
    const rows = [
      [`${ok}/${T.length}`, 'exact-solution tests passed: still water stays still, dam breaks, a bowl that sloshes, wind set-up, the pressure bulge.'],
      rest ? [sup(rest.value), 'm/s of false current in a lake at rest with dry islands. A good scheme gives zero up to rounding.'] : null,
      mass ? [sup(mass.value || 1e-16), 'change in the total amount of water over a storm with flooding and drying. No water is made or lost.'] : null,
      [`${inRange}/${total}`, 'historic storms land within the range of what was measured. The others are shown and explained, not hidden.']
    ].filter(Boolean);
    $('checks').innerHTML = rows.map(([b, p]) => `<div class="check"><b class="num">${esc(b)}</b><p>${esc(p)}</p></div>`).join('');
  }

  // ---------- save image, share link, video ----------
  $('saveBtn').onclick = () => {
    const m = R.is3d && V3 ? V3.snapshot() : $('map');
    if (!m) return;
    const pad = Math.round(m.width * 0.04), head = Math.round(m.width * 0.09), foot = Math.round(m.width * 0.07);
    const out = document.createElement('canvas'); out.width = m.width + 2 * pad; out.height = m.height + head + foot + pad * 2;
    const c = out.getContext('2d');
    c.fillStyle = '#f8fbfa'; c.fillRect(0, 0, out.width, out.height);
    c.fillStyle = '#0f2c3d'; c.font = `800 ${Math.round(head * 0.42)}px Archivo, sans-serif`; c.textBaseline = 'alphabetic';
    c.fillText(`${shortName(R.sc.meta.storm)}, ${coast().name}`, pad, pad + head * 0.5);
    c.font = `${Math.round(head * 0.24)}px Archivo, sans-serif`; c.fillStyle = '#5b7180';
    const lt = isLive() ? localTime() : '';
    c.fillText(`${isLive() ? clockText() : 'Highest water reached'}${lt ? `, ${lt}` : ''}. SurgeLab, a teaching model, not a forecast.`, pad, pad + head * 0.88);
    c.drawImage(m, pad, pad + head);
    // legend
    const stops = [-1, 0, 0.5, 1, 2, 3, 4.5, 6], lw = Math.min(out.width - 2 * pad, m.width * 0.6) / stops.length, ly = pad + head + m.height + foot * 0.25;
    c.font = `${Math.round(foot * 0.24)}px Archivo, sans-serif`; c.textBaseline = 'top';
    stops.forEach((v, q) => {
      c.fillStyle = v === 0 ? '#dfeaec' : MV.cssColor('surge', v); c.fillRect(pad + q * lw, ly, lw, foot * 0.16);
      c.fillStyle = '#5b7180'; c.fillText(v === 6 ? '6 m+' : v === -1 ? '−1 m' : String(v), pad + q * lw, ly + foot * 0.22);
    });
    c.fillText('Water above normal sea level', pad + stops.length * lw + pad * 0.6, ly);
    const a = document.createElement('a'); a.download = `surgelab-${S.region}-${R.sc.meta.storm}.png`; a.href = out.toDataURL('image/png'); a.click();
  };
  $('shareBtn').onclick = async () => {
    writeHash();
    const lbl = $('shareBtn').querySelector('span'), old = 'Copy link to this run';
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: `SurgeLab: ${R.sc ? shortName(R.sc.meta.storm) : 'storm surge'}`, url: location.href }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(location.href); lbl.textContent = 'Link copied'; } catch (e) { lbl.textContent = 'Copy the address bar'; }
    setTimeout(() => { lbl.textContent = old; }, 2200);
  };
  function recMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return null;
    return ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t)) || null;
  }
  const canRecord = () => !!(recMime() && $('map').captureStream);
  $('videoBtn').onclick = () => {
    if (R.recording) { R.recording.stop(); return; }
    const mime = recMime(), cv = R.is3d && V3 ? $('map3d') : $('map');
    if (!mime || !cv.captureStream) return;
    const stream = cv.captureStream(30), rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8e6 }), chunks = [];
    const lbl = $('videoBtn').querySelector('span');
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      R.recording = null; lbl.textContent = 'Save as a video';
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      const a = document.createElement('a'); a.download = `surgelab-${S.region}-${R.sc.meta.storm}.${mime.includes('mp4') ? 'mp4' : 'webm'}`;
      a.href = URL.createObjectURL(blob); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      stopPlay(); drawAll();
    };
    R.recording = rec; lbl.textContent = 'Recording… click to stop';
    rec.start(250);
    R.time = firstT(); play();
  };

  // ---------- coast switching ----------
  async function enterCoast(go) {
    const c = coast();
    if (R.handle) R.handle.cancel();
    cancelExperiment(); cancelForecast();
    $('loading').hidden = false; $('labLede').textContent = `${c.name}: loading the coast…`;
    try { G = await loadGrid(S.region); }
    catch (e) { $('loading').textContent = 'This coast could not be loaded. Check your connection and reload.'; return; }
    $('loading').hidden = true;
    map.setGrid(G, c); cmp.setGrid(G, c); fc.setGrid(G, c);
    if (V3) V3.setGrid(G, c);
    const ar = (G.nx / G.ny).toFixed(3);
    ['mapFig', 'cmpFig', 'fcFig'].forEach(id => $(id).style.setProperty('--ar', ar));
    R.frames = []; R.res = null; R.sc = null; R.track = null; R.pins = []; R.secAuto = true; R.section = null; R.cur = null;
    W.res = null; W.id = null; F.base = null; F.prob = null;
    $('labLede').textContent = `${c.where}. ${G.nx * G.dx / 1000} by ${G.ny * G.dx / 1000} km of sea and land in ${G.dx / 1000} km cells, computed now on this device. ${c.tideNote}`;
    controls(); picks(); drawAll(); benchButtons(); cmpIdle(); drawCmp(); forecastIdle(); historyTable(); drawChart();
    if (go) run();
  }

  const ro = new ResizeObserver(entries => {
    for (const en of entries) {
      const id = en.target.id;
      if (id === 'mapFig' || id === 'secBox') drawAll();
      if (id === 'cmpFig') drawCmp();
      if (id === 'fcFig') drawForecast();
      if (id === 'chartFig') drawChart();
    }
  });
  ['mapFig', 'cmpFig', 'fcFig', 'chartFig', 'secBox'].forEach(id => ro.observe($(id)));
  if (document.fonts) document.fonts.ready.then(() => { map.statKey = ''; cmp.statKey = ''; fc.statKey = ''; drawAll(); drawCmp(); drawForecast(); });

  // ---------- full-screen map ----------
  function setFull(on) {
    const box = document.querySelector('.mapbox');
    if (on === box.classList.contains('full')) return;
    box.classList.toggle('full', on); document.body.classList.toggle('noscroll', on);
    $('fullBtn').setAttribute('aria-pressed', String(on));
    $('fullBtn').title = on ? 'Leave full screen' : 'Full screen';
    try {
      if (on && box.requestFullscreen && !document.fullscreenElement) box.requestFullscreen().catch(() => {});
      if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } catch (e) { /* the CSS full screen still works */ }
    map.statKey = ''; drawAll(); kick();
  }
  $('fullBtn').onclick = () => setFull(!document.querySelector('.mapbox').classList.contains('full'));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFull(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.querySelector('.mapbox.full')) setFull(false); });

  // ---------- install as an app (Android and desktop Chrome) ----------
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('installBtn').hidden = false; });
  $('installBtn').onclick = async () => {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch (e) { /* dismissed */ }
    installEvt = null; $('installBtn').hidden = true;
  };
  window.addEventListener('appinstalled', () => { $('installBtn').hidden = true; });

  // ---------- gentle reveal of content as it scrolls into view ----------
  if (!reduceMotion && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.band h2, .band .lede, .mech article, .check, .pick, .note, .fchead .fcrun, .coasts .world')
      .forEach((el, q) => { el.classList.add('rv'); el.style.transitionDelay = `${(q % 3) * 70}ms`; io.observe(el); });
  }

  // ---------- start ----------
  readHash();
  world(); picks(); checks(); controls(); cmpIdle(); benchButtons();
  enterCoast(true);
})();
