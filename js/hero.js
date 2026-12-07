/*
 * SurgeLab - hero.js
 * The opening scene: a cross-section from the deep ocean, over the continental shelf, to a low coast.
 * A cyclone crosses from left to right. Its low pressure lifts a dome of sea, its wind piles water up
 * the shallow shelf, and the sea comes ashore. It is an illustration, not the model.
 */
(function () {
  'use strict';
  const cv = document.getElementById('heroSea');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1, running = false, raf = 0, visible = true;
  const CYCLE = 17000, COAST = 0.78;

  const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const lerp = (a, b, f) => a + (b - a) * f;
  // surge colour scale shared with the lab map (metres stand-in: 0..1 of the scene's peak)
  const STOPS = [[0, [159, 188, 198]], [0.18, [253, 230, 138]], [0.38, [250, 204, 21]], [0.58, [249, 115, 22]], [0.8, [220, 38, 38]], [1, [159, 18, 57]]];
  function col(f) {
    f = Math.max(0, Math.min(1, f));
    for (let i = 0; i < STOPS.length - 1; i++) {
      const [a, A] = STOPS[i], [b, B] = STOPS[i + 1];
      if (f <= b) { const t = (f - a) / (b - a); return `rgb(${A.map((v, k) => Math.round(v + (B[k] - v) * t)).join(',')})`; }
    }
    return 'rgb(159,18,57)';
  }

  function size() {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!running) draw(reduce ? 0.7 * CYCLE : 0.5 * CYCLE);
  }

  // geometry (u: 0..1 across the scene)
  const y0 = () => H * 0.5;                       // normal sea level
  function bed(u) {
    const s = y0();
    if (u < 0.3) return H * 1.08;
    if (u < 0.44) return lerp(H * 1.08, s + H * 0.26, sm(0.3, 0.44, u));
    if (u <= COAST) return s + H * 0.26 * Math.pow(1 - (u - 0.44) / (COAST - 0.44), 1.7) + 3;
    return s - (u - COAST) * W * 0.03 - 4;        // low land, rising gently inland
  }

  // the storm's position and the water it raises
  function state(t) {
    const p = (t % CYCLE) / CYCLE;
    const us = lerp(-0.25, 1.25, p);
    const atCoast = Math.exp(-((((COAST + 0.04) - us) / 0.2) ** 2)) * (us < COAST + 0.04 ? 1 : 0.55 + 0.45 * Math.exp(-(((us - COAST - 0.04) / 0.1) ** 2)));
    return { p, us, atCoast };
  }
  function eta(u, S) {
    const k = H / 400;
    const dome = 12 * k * Math.exp(-(((u - S.us) / 0.07) ** 2));
    const shelf = sm(0.44, COAST, Math.min(u, COAST));
    let setup = 74 * k * S.atCoast * Math.pow(shelf, 2.4);
    if (u > COAST) setup = 74 * k * S.atCoast - (u - COAST) * W * 0.12 * (1 - 0.35 * S.atCoast);
    return dome + setup;
  }
  function wind(u, S) { return Math.exp(-(((u - S.us) / 0.16) ** 2)); }

  function draw(t) {
    const S = state(t), s0 = y0(), k = H / 400, time = t / 1000;
    ctx.clearRect(0, 0, W, H);

    // cloud mass of the cyclone, seen side on, with its clear eye
    const cx = S.us * W, cw = W * 0.2;
    if (S.us > -0.3 && S.us < 1.3) {
      ctx.save();
      for (const side of [-1, 1]) {
        const g = ctx.createLinearGradient(0, s0 - 200 * k, 0, s0 - 20 * k);
        g.addColorStop(0, 'rgba(227,238,238,0.10)'); g.addColorStop(1, 'rgba(227,238,238,0.02)');
        ctx.fillStyle = g;
        ctx.beginPath();
        const inner = cx + side * 16 * k, outer = cx + side * cw;
        ctx.moveTo(inner, s0 - 30 * k);
        ctx.bezierCurveTo(inner + side * 4 * k, s0 - 150 * k, inner + side * 30 * k, s0 - 190 * k, inner + side * 70 * k, s0 - 188 * k);
        ctx.bezierCurveTo(outer - side * 40 * k, s0 - 186 * k, outer, s0 - 120 * k, outer + side * 30 * k, s0 - 70 * k);
        ctx.lineTo(outer + side * 30 * k, s0 - 40 * k);
        ctx.lineTo(inner, s0 - 30 * k);
        ctx.fill();
      }
      // rain under the cloud
      ctx.strokeStyle = 'rgba(159,188,198,0.16)'; ctx.lineWidth = 1;
      for (let i = 0; i < 46; i++) {
        const r = ((i * 97.3) % 100) / 100, side = i % 2 ? 1 : -1;
        const x = cx + side * (22 * k + r * cw * 0.95);
        const y = s0 - 40 * k + (((time * 260 + i * 37) % (60 * k + 40)) - 20);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 5 * k, y + 13 * k); ctx.stroke();
      }
      // wind streaks low over the sea
      for (let i = 0; i < 7; i++) {
        const yy = s0 - (14 + i * 11) * k;
        const off = ((time * 120 + i * 53) % (cw * 2)) - cw;
        const x1 = cx + off - 40 * k;
        const a = 0.35 * Math.exp(-((off / cw) ** 2) * 1.5);
        ctx.strokeStyle = `rgba(227,238,238,${a.toFixed(3)})`; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(x1, yy); ctx.quadraticCurveTo(x1 + 30 * k, yy - 3 * k, x1 + 60 * k, yy); ctx.stroke();
      }
      ctx.restore();
    }

    // sea surface
    const N = Math.ceil(W / 3) + 1, xs = [], ys = [], es = [];
    let shore = COAST;
    for (let n = 0; n < N; n++) {
      const u = n / (N - 1);
      const e = eta(u, S);
      const w = wind(u, S);
      const wave = (1.4 + 3.2 * w) * k * Math.sin(u * 70 - time * 3.1) + (0.8 + 1.6 * w) * k * Math.sin(u * 151 - time * 4.7 + 1.3);
      const y = s0 - e + wave;
      if (u > COAST && y > bed(u) - 0.5) { shore = Math.min(shore === COAST ? u : shore, u); }
      xs.push(u * W); ys.push(y); es.push(e);
    }
    // where the flood stops: first land point above the water
    let last = N - 1;
    for (let n = 0; n < N; n++) { const u = n / (N - 1); if (u > COAST && ys[n] >= bed(u) - 0.5) { last = n; break; } }
    const flood = last / (N - 1);

    // water body
    const gw = ctx.createLinearGradient(0, s0 - 80 * k, 0, H);
    gw.addColorStop(0, '#1e5b76'); gw.addColorStop(0.45, '#123f56'); gw.addColorStop(1, '#0a2533');
    ctx.fillStyle = gw;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let n = 0; n <= last; n++) ctx.lineTo(xs[n], ys[n]);
    ctx.lineTo(flood * W, bed(flood));
    for (let n = last; n >= 0; n -= 2) ctx.lineTo(xs[n], Math.min(H + 2, bed(n / (N - 1))));
    ctx.closePath(); ctx.fill();

    // sea floor and land
    ctx.fillStyle = '#07161e';
    ctx.beginPath(); ctx.moveTo(0, H + 2);
    for (let n = 0; n < N; n += 2) { const u = n / (N - 1); ctx.lineTo(u * W, Math.min(H + 2, bed(u))); }
    ctx.lineTo(W, H + 2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(201,185,140,0.55)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let n = Math.floor(COAST * (N - 1)); n < N; n += 1) { const u = n / (N - 1); n === Math.floor(COAST * (N - 1)) ? ctx.moveTo(u * W, bed(u)) : ctx.lineTo(u * W, bed(u)); }
    ctx.stroke();

    // the town: houses with lit windows, a raised cyclone shelter, trees
    const houses = [0.815, 0.835, 0.86, 0.885, 0.915, 0.94, 0.965, 0.99];
    for (let q = 0; q < houses.length; q++) {
      const u = houses[q], x = u * W, g = bed(u), hw = (9 + (q % 3) * 3) * k, hh = (10 + (q % 2) * 5) * k;
      if (q === 3) { // shelter on stilts
        ctx.fillStyle = '#0d2a38'; ctx.fillRect(x - 15 * k, g - 46 * k, 30 * k, 16 * k);
        ctx.fillRect(x - 13 * k, g - 30 * k, 3 * k, 30 * k); ctx.fillRect(x + 10 * k, g - 30 * k, 3 * k, 30 * k);
        ctx.fillStyle = 'rgba(242,163,58,0.85)'; for (let w = 0; w < 4; w++) ctx.fillRect(x - 11 * k + w * 6.5 * k, g - 41 * k, 3 * k, 4 * k);
        continue;
      }
      ctx.fillStyle = '#0d2a38';
      ctx.beginPath(); ctx.moveTo(x - hw, g); ctx.lineTo(x - hw, g - hh); ctx.lineTo(x, g - hh - 7 * k); ctx.lineTo(x + hw, g - hh); ctx.lineTo(x + hw, g); ctx.closePath(); ctx.fill();
      const under = u < flood && ys[Math.round(u * (N - 1))] < g - hh * 0.4;
      ctx.fillStyle = under ? 'rgba(242,163,58,0.15)' : 'rgba(242,163,58,0.8)';
      ctx.fillRect(x - 3 * k, g - hh * 0.62, 4 * k, 4 * k);
    }
    for (const u of [0.825, 0.9, 0.955]) {
      const x = u * W, g = bed(u);
      ctx.strokeStyle = '#0d2a38'; ctx.lineWidth = 2 * k; ctx.beginPath(); ctx.moveTo(x, g); ctx.lineTo(x + 2 * k, g - 26 * k); ctx.stroke();
      ctx.fillStyle = '#0d2a38'; ctx.beginPath(); ctx.ellipse(x + 2 * k, g - 28 * k, 8 * k, 5 * k, 0, 0, Math.PI * 2); ctx.fill();
    }
    // water over the flooded part of the town (drawn again so it covers the houses)
    if (flood > COAST + 0.005) {
      ctx.fillStyle = 'rgba(30,91,118,0.72)';
      ctx.beginPath();
      const n0 = Math.floor(COAST * (N - 1));
      ctx.moveTo(xs[n0], ys[n0]);
      for (let n = n0; n <= last; n++) ctx.lineTo(xs[n], ys[n]);
      for (let n = last; n >= n0; n--) ctx.lineTo(xs[n], bed(n / (N - 1)));
      ctx.closePath(); ctx.fill();
    }

    // surface line, coloured by how high the water stands
    const peak = 80 * k;
    ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    // one path per colour band instead of one stroke per segment: far cheaper on phones
    const BANDS = 14, paths = [];
    for (let n = 0; n < last; n++) {
      const b = Math.max(0, Math.min(BANDS - 1, Math.round(es[n] / peak * (BANDS - 1))));
      (paths[b] || (paths[b] = new Path2D())).moveTo(xs[n], ys[n]);
      paths[b].lineTo(xs[n + 1], ys[n + 1]);
    }
    paths.forEach((pa, b) => { if (pa) { ctx.strokeStyle = col(b / (BANDS - 1)); ctx.stroke(pa); } });

    // normal sea level and chart-style names
    ctx.setLineDash([4, 5]); ctx.strokeStyle = 'rgba(159,188,198,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, s0); ctx.lineTo(flood * W, s0); ctx.stroke(); ctx.setLineDash([]);
    ctx.font = `italic ${Math.round(13 * Math.max(0.85, k))}px "Source Serif 4", Georgia, serif`;
    ctx.fillStyle = 'rgba(159,188,198,0.75)';
    ctx.fillText('normal sea level', 14, s0 + 16 * k);
    if (H * 1.08 > s0 + 120 * k) ctx.fillText('deep ocean', 0.1 * W, s0 + 120 * k);
    ctx.fillText('continental shelf', 0.52 * W, s0 + 0.2 * H + 18 * k);

    // the three moments of a surge
    const notes = [
      { a: 0.04, b: 0.42, u: S.us, text: 'Low pressure lifts a dome of sea' },
      { a: 0.44, b: 0.68, u: Math.min(0.72, Math.max(0.55, S.us)), text: 'Wind drives the water up the shallow shelf' },
      { a: 0.7, b: 1.06, u: COAST + 0.02, text: 'The sea comes ashore' }
    ];
    for (const nt of notes) {
      const f = sm(nt.a, nt.a + 0.05, S.us) * (1 - sm(nt.b - 0.05, nt.b, S.us));
      if (f <= 0.01) continue;
      const x = nt.u * W, yS = s0 - eta(nt.u, S) - 6 * k;
      const yT = s0 - 150 * k - (nt.u > 0.7 ? 20 * k : 0);
      ctx.globalAlpha = f;
      ctx.strokeStyle = 'rgba(227,238,238,0.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, yS); ctx.lineTo(x, yT + 8 * k); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, yS, 2.5, 0, Math.PI * 2); ctx.fillStyle = '#e3eeee'; ctx.fill();
      ctx.font = `italic ${Math.round(17 * Math.max(0.8, k))}px "Source Serif 4", Georgia, serif`;
      ctx.fillStyle = '#e3eeee';
      const tw = ctx.measureText(nt.text).width;
      const tx = Math.max(12, Math.min(W - tw - 12, x - tw / 2));
      ctx.fillText(nt.text, tx, yT);
      ctx.globalAlpha = 1;
    }
  }

  function frame(t) {
    if (!running) return;
    draw(t);
    raf = requestAnimationFrame(frame);
  }
  function start() { if (running || reduce || !visible || document.hidden) return; running = true; raf = requestAnimationFrame(frame); }
  function stop() { running = false; cancelAnimationFrame(raf); }

  new ResizeObserver(size).observe(cv);
  new IntersectionObserver(es => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(cv);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  if (document.fonts) document.fonts.ready.then(() => { if (!running) draw(reduce ? 0.7 * CYCLE : 0.5 * CYCLE); });
  size(); start();
})();
