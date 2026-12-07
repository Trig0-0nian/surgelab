/*
 * SurgeLab - view3d.js
 * The coast as a small 3D model on a table: land, the sea surface and the flood, with heights exaggerated
 * so a 6 m surge is visible over hundreds of kilometres. Plain WebGL 1, no libraries.
 * Drag to turn it, scroll or pinch to zoom, double-click to reset. Labels are drawn on a 2D canvas on top.
 */
(function (root) {
  'use strict';
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const VEX = 0.016;  // height of 1 m in model units (the domain is about 2 units wide)
  const BASE = -0.16; // bottom of the slab

  // ---------- tiny matrix helpers (column-major, as WebGL expects) ----------
  function persp(fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), r = 1 / (n - f);
    return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (n + f) * r, -1, 0, 0, 2 * n * f * r, 0];
  }
  function lookAt(e, c, u) {
    let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
    let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
  }
  function mul(a, b) {
    const o = new Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; }
    return o;
  }

  const VS = `attribute vec3 p; attribute vec3 n; attribute vec4 c; uniform mat4 m; varying vec3 vn; varying vec4 vc; varying vec3 vp;
    void main(){ gl_Position = m * vec4(p, 1.0); vn = n; vc = c; vp = p; }`;
  const FS = `precision mediump float; varying vec3 vn; varying vec4 vc; varying vec3 vp; uniform vec3 L; uniform vec3 E; uniform float spec;
    void main(){
      vec3 N = normalize(vn); float d = max(dot(N, L), 0.0);
      vec3 col = vc.rgb * (0.5 + 0.62 * d);
      if (spec > 0.0) { vec3 H = normalize(L + normalize(E - vp)); col += spec * pow(max(dot(N, H), 0.0), 50.0); }
      gl_FragColor = vec4(col, vc.a);
    }`;
  const VL = `attribute vec3 p; uniform mat4 m; void main(){ gl_Position = m * vec4(p, 1.0); gl_PointSize = 6.0; }`;
  const FL = `precision mediump float; uniform vec4 col; void main(){ gl_FragColor = col; }`;

  function create(cv, lab) {
    let gl = null;
    try { gl = cv.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) || cv.getContext('experimental-webgl'); } catch (e) { gl = null; }
    if (!gl) return null;
    function prog(vs, fs) {
      const p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    }
    let P, PL;
    try { P = prog(VS, FS); PL = prog(VL, FL); } catch (e) { return null; }
    const A = { p: gl.getAttribLocation(P, 'p'), n: gl.getAttribLocation(P, 'n'), c: gl.getAttribLocation(P, 'c') };
    const U = { m: gl.getUniformLocation(P, 'm'), L: gl.getUniformLocation(P, 'L'), E: gl.getUniformLocation(P, 'E'), spec: gl.getUniformLocation(P, 'spec') };
    const AL = { p: gl.getAttribLocation(PL, 'p') }, UL = { m: gl.getUniformLocation(PL, 'm'), col: gl.getUniformLocation(PL, 'col') };
    const buf = () => gl.createBuffer();
    const B = { tp: buf(), tn: buf(), tc: buf(), wp: buf(), wn: buf(), wc: buf(), idx: buf(), sp: buf(), sn: buf(), sc: buf(), sidx: buf(), line: buf() };

    let G = null, cs = null, nx = 0, ny = 0, N = 0, s = 1, nIdx = 0, ty = null, wy = null, wcol = null, tnrm = null, wnrm = null, wpos = null;
    let perim = [], sidePos = null, sideNrm = null, sideCol = null, nSide = 0;
    let cam = { yaw: 0, pitch: 0.72, dist: 2.7 }, home = null, dirty = true, lastKey = '', moving = 0, onMove = null, M = null, eye = [0, 0, 0];
    let st = {}, exag = 2000, userMoved = false;

    const X = i => (i + 0.5 - nx / 2) * s, Z = j => -(j + 0.5 - ny / 2) * s;
    // low land is drawn to the same scale as the water; anything above 3 m is squeezed so hills don't hide the flood
    const landH = b => (b < 3 ? b : 3 + 3.5 * Math.tanh((b - 3) / 6));

    function setGrid(g, c) {
      G = g; cs = c; nx = g.nx; ny = g.ny; N = nx * ny; s = 2 / Math.max(nx, ny);
      ty = new Float32Array(N); wy = new Float32Array(N); wpos = new Float32Array(3 * N);
      const tpos = new Float32Array(3 * N), tcol = new Uint8Array(4 * N);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = i + nx * j, c0 = g.cls[k], b = g.b[k];
        ty[k] = c0 === 0 ? -0.014 : VEX * landH(b);
        tpos[3 * k] = X(i); tpos[3 * k + 1] = ty[k]; tpos[3 * k + 2] = Z(j);
        wpos[3 * k] = X(i); wpos[3 * k + 2] = Z(j);
        const e = clamp(b / 25, 0, 1);
        const col = c0 === 0 ? [40, 60, 70] : c0 === 2 ? [128, 160, 112] : [222 - 40 * e, 210 - 34 * e, 168 - 30 * e];
        tcol.set([col[0], col[1], col[2], 255], 4 * k);
      }
      tnrm = normals(ty);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.tp); gl.bufferData(gl.ARRAY_BUFFER, tpos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.tn); gl.bufferData(gl.ARRAY_BUFFER, tnrm, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.tc); gl.bufferData(gl.ARRAY_BUFFER, tcol, gl.STATIC_DRAW);
      const idx = new Uint16Array((nx - 1) * (ny - 1) * 6);
      let q = 0;
      for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const k = i + nx * j;
        idx[q++] = k; idx[q++] = k + 1; idx[q++] = k + nx; idx[q++] = k + 1; idx[q++] = k + nx + 1; idx[q++] = k + nx;
      }
      nIdx = q;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      wcol = new Uint8Array(4 * N); wnrm = new Float32Array(3 * N);
      // the slab's walls: walk around the edge of the grid
      perim = [];
      for (let i = 0; i < nx; i++) perim.push([i, 0, 0, 1]);
      for (let j = 0; j < ny; j++) perim.push([nx - 1, j, 1, 0]);
      for (let i = nx - 1; i >= 0; i--) perim.push([i, ny - 1, 0, -1]);
      for (let j = ny - 1; j >= 0; j--) perim.push([0, j, -1, 0]);
      nSide = perim.length;
      sidePos = new Float32Array(6 * nSide); sideNrm = new Float32Array(6 * nSide); sideCol = new Uint8Array(8 * nSide);
      const sidx = new Uint16Array(6 * (nSide - 1));
      for (let q2 = 0, w = 0; q2 < nSide - 1; q2++) {
        if (perim[q2][2] !== perim[q2 + 1][2] || perim[q2][3] !== perim[q2 + 1][3]) continue; // corner: skip the joint
        const a = 2 * q2, b2 = 2 * q2 + 2;
        sidx[w++] = a; sidx[w++] = a + 1; sidx[w++] = b2; sidx[w++] = b2; sidx[w++] = a + 1; sidx[w++] = b2 + 1;
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.sidx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sidx, gl.STATIC_DRAW);
      // look at the coast from the open sea
      let sx = 0, sz = 0, n0 = 0;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (g.cls[i + nx * j] === 0) { sx += X(i); sz += Z(j); n0++; }
      const yaw = n0 ? Math.atan2(sx / n0, sz / n0) : 0;
      home = { yaw, pitch: 0.78, dist: 3.05 };
      exag = Math.round(VEX * (Math.max(nx, ny) * g.dx / 2) / 500) * 500;
      cam = Object.assign({}, home); userMoved = false;
      lastKey = ''; dirty = true;
    }
    function normals(y) {
      const out = new Float32Array(3 * N);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = i + nx * j;
        const dx = (y[i < nx - 1 ? k + 1 : k] - y[i > 0 ? k - 1 : k]) / ((i > 0 && i < nx - 1 ? 2 : 1) * s);
        const dz = (y[j > 0 ? k - nx : k] - y[j < ny - 1 ? k + nx : k]) / ((j > 0 && j < ny - 1 ? 2 : 1) * s);
        const l = Math.hypot(dx, 1, dz);
        out[3 * k] = -dx / l; out[3 * k + 1] = 1 / l; out[3 * k + 2] = -dz / l;
      }
      return out;
    }
    // water surface: the surge palette over a sea tinted by depth
    function water(field, slr) {
      const pal = root.SLMap.PALETTES.surge, lut = pal.lut, top = pal.n - 1;
      for (let k = 0; k < N; k++) {
        const sea = G.cls[k] === 0, v = field ? field[k] : sea ? 0 : NaN;
        let r, g, b, a;
        if (v === v) {
          wy[k] = VEX * (v + slr);
          if (sea) { const f = Math.sqrt(Math.min(200, -G.b[k]) / 200); r = 110 - 80 * f; g = 160 - 90 * f; b = 180 - 75 * f; a = 250; }
          else { r = 70; g = 128; b = 156; a = 235; }
          let q = Math.round((v - pal.lo) * pal.k); q = q < 0 ? 0 : q > top ? top : q;
          const al = lut[4 * q + 3];
          if (al > 0) { r += (lut[4 * q] - r) * al; g += (lut[4 * q + 1] - g) * al; b += (lut[4 * q + 2] - b) * al; }
        } else { wy[k] = ty[k] - 0.004; r = g = b = 0; a = 0; }
        wcol[4 * k] = r; wcol[4 * k + 1] = g; wcol[4 * k + 2] = b; wcol[4 * k + 3] = a;
        wpos[3 * k + 1] = wy[k];
      }
      wnrm = normals(wy);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.wp); gl.bufferData(gl.ARRAY_BUFFER, wpos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.wn); gl.bufferData(gl.ARRAY_BUFFER, wnrm, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.wc); gl.bufferData(gl.ARRAY_BUFFER, wcol, gl.DYNAMIC_DRAW);
      // walls follow whichever is higher: the ground or the water on it
      for (let q = 0; q < nSide; q++) {
        const [i, j, ox, oz] = perim[q], k = i + nx * j, sea = G.cls[k] === 0;
        const topY = Math.max(ty[k], wcol[4 * k + 3] ? wy[k] : -1);
        const x = X(i) + ox * s * 0.5, z = Z(j) - oz * s * 0.5;
        sidePos.set([x, topY, z, x, BASE, z], 6 * q);
        sideNrm.set([ox, 0, -oz, ox, 0, -oz], 6 * q);
        const c1 = sea ? [30, 82, 108, 255] : [150, 128, 92, 255], c2 = sea ? [8, 26, 38, 255] : [70, 58, 42, 255];
        sideCol.set(c1.concat(c2), 8 * q);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, B.sp); gl.bufferData(gl.ARRAY_BUFFER, sidePos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.sn); gl.bufferData(gl.ARRAY_BUFFER, sideNrm, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, B.sc); gl.bufferData(gl.ARRAY_BUFFER, sideCol, gl.DYNAMIC_DRAW);
    }

    function attr(loc, b, size, type, norm) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, type || gl.FLOAT, !!norm, 0, 0); }
    function geo(lat, lon, hM) {
      const gx = ((lon - G.lon0) * G.kx - G.x0) / G.dx, gy = ((lat - G.lat0) * G.ky - G.y0) / G.dx;
      return [(gx - nx / 2) * s, hM, -(gy - ny / 2) * s];
    }
    function project(p) {
      const x = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], y = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
      if (w <= 0.01) return null;
      return [(x / w * 0.5 + 0.5) * cv.width, (0.5 - y / w * 0.5) * cv.height, w];
    }

    function draw() {
      if (!G) return;
      const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; lab.width = w; lab.height = h; }
      const key = st.fieldKey + '|' + (st.slr || 0);
      if (key !== lastKey) { water(st.field, st.slr || 0); lastKey = key; }
      // until someone turns or zooms the model, keep the whole coast in view whatever the screen's shape
      if (!userMoved) cam.dist = Math.max(home.dist, 1.15 / (Math.tan(0.31) * w / h));
      eye = [Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, Math.sin(cam.pitch) * cam.dist, Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist];
      M = mul(persp(0.62, w / h, 0.05, 20), lookAt(eye, [0, -0.02, 0], [0, 1, 0]));
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(P);
      gl.uniformMatrix4fv(U.m, false, new Float32Array(M));
      const L = [-0.45, 0.8, -0.4], ll = Math.hypot(...L);
      gl.uniform3f(U.L, L[0] / ll, L[1] / ll, L[2] / ll); gl.uniform3f(U.E, eye[0], eye[1], eye[2]);
      // ground
      gl.disable(gl.BLEND); gl.uniform1f(U.spec, 0);
      attr(A.p, B.tp, 3); attr(A.n, B.tn, 3); attr(A.c, B.tc, 4, gl.UNSIGNED_BYTE, true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.idx); gl.drawElements(gl.TRIANGLES, nIdx, gl.UNSIGNED_SHORT, 0);
      // walls
      attr(A.p, B.sp, 3); attr(A.n, B.sn, 3); attr(A.c, B.sc, 4, gl.UNSIGNED_BYTE, true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.sidx); gl.drawElements(gl.TRIANGLES, 6 * (nSide - 1), gl.UNSIGNED_SHORT, 0);
      // water
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.uniform1f(U.spec, 0.22);
      attr(A.p, B.wp, 3); attr(A.n, B.wn, 3); attr(A.c, B.wc, 4, gl.UNSIGNED_BYTE, true);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, B.idx); gl.drawElements(gl.TRIANGLES, nIdx, gl.UNSIGNED_SHORT, 0);
      gl.disableVertexAttribArray(A.n); gl.disableVertexAttribArray(A.c);
      // the track, just above the sea
      if (st.track && root.SLStorm) {
        const pts = [];
        const t0 = st.track[0].h, t1 = st.track[st.track.length - 1].h;
        for (let hh = t0; hh <= t1 + 1e-9; hh += 0.5) { const q = root.SLStorm.at(st.track, hh); pts.push(...geo(q.lat, q.lon, 0.012)); }
        gl.useProgram(PL);
        gl.uniformMatrix4fv(UL.m, false, new Float32Array(M));
        gl.bindBuffer(gl.ARRAY_BUFFER, B.line); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(AL.p); gl.vertexAttribPointer(AL.p, 3, gl.FLOAT, false, 0, 0);
        gl.uniform4f(UL.col, 0.95, 0.97, 0.97, 0.85);
        gl.drawArrays(gl.LINE_STRIP, 0, pts.length / 3);
      }
      labels(dpr);
    }
    function labels(dpr) {
      const c = lab.getContext('2d');
      c.clearRect(0, 0, lab.width, lab.height);
      c.textBaseline = 'middle';
      const names = cs && (lab.width / dpr < 520 ? cs.few : cs.names) || [];
      const taken = [];
      for (const nm of names) {
        const p = G.places.find(q => q.en === nm); if (!p) continue;
        const k = p.i + nx * p.j, hgt = Math.max(ty[k], wcol[4 * k + 3] ? wy[k] : -1, 0);
        const sp = project(geo(p.lat, p.lon, hgt)); if (!sp) continue;
        c.font = `600 ${12.5 * dpr}px Archivo, sans-serif`;
        const tw = c.measureText(nm).width, x = sp[0] + 7 * dpr, y = sp[1] - 12 * dpr;
        const box = [x - 2, y - 8 * dpr, tw + 4, 16 * dpr];
        if (taken.some(t => box[0] < t[0] + t[2] && box[0] + box[2] > t[0] && box[1] < t[1] + t[3] && box[1] + box[3] > t[1])) continue;
        taken.push(box);
        c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 1 * dpr;
        c.beginPath(); c.moveTo(sp[0], sp[1]); c.lineTo(sp[0] + 5 * dpr, y + 4 * dpr); c.stroke();
        c.fillStyle = '#fff'; c.beginPath(); c.arc(sp[0], sp[1], 2.4 * dpr, 0, 2 * Math.PI); c.fill();
        c.lineWidth = 3.5 * dpr; c.strokeStyle = 'rgba(11,37,51,.85)'; c.strokeText(nm, x, y); c.fillStyle = '#fff'; c.fillText(nm, x, y);
      }
      // the cyclone, hovering above the sea where its centre is
      const S = st.storm;
      if (S) {
        const gx = S.X / G.dx, gy = S.Y / G.dx;
        const base = project([(gx - nx / 2) * s, 0.02, -(gy - ny / 2) * s]), topP = project([(gx - nx / 2) * s, 0.14, -(gy - ny / 2) * s]);
        if (base && topP) {
          c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 1.5 * dpr; c.setLineDash([4 * dpr, 4 * dpr]);
          c.beginPath(); c.moveTo(base[0], base[1]); c.lineTo(topP[0], topP[1]); c.stroke(); c.setLineDash([]);
          const r0 = 7 * dpr, arm = 17 * dpr, dir = S.lat < 0 ? 1 : -1;
          for (const [col, lw] of [['rgba(11,37,51,.9)', 6 * dpr], ['#ff4d5e', 2.6 * dpr]]) {
            c.strokeStyle = col; c.lineWidth = lw;
            c.beginPath(); c.arc(topP[0], topP[1], r0, 0, 2 * Math.PI); c.stroke();
            for (const a0 of [0, Math.PI]) {
              c.beginPath();
              for (let t = 0; t <= 1.0001; t += 0.1) { const a = a0 + dir * t * 1.6, rr = r0 + t * (arm - r0); const x = topP[0] + rr * Math.cos(a), y = topP[1] + rr * Math.sin(a); t ? c.lineTo(x, y) : c.moveTo(x, y); }
              c.stroke();
            }
          }
        }
      }
      c.font = `${11 * dpr}px Archivo, sans-serif`; c.fillStyle = 'rgba(227,238,238,.7)'; c.textAlign = 'right'; c.textBaseline = 'bottom';
      c.fillText(lab.width / dpr < 560 ? `Heights ×${exag.toLocaleString('en-US')}. Drag to turn.` : `Heights exaggerated about ${exag.toLocaleString('en-US')} times. Drag to turn, scroll to zoom, double-click to reset.`, lab.width - 12 * dpr, lab.height - 10 * dpr);
      c.textAlign = 'left';
    }

    // ---------- turning and zooming ----------
    const ptrs = new Map();
    let pinch = 0;
    function changed(byUser) { if (byUser !== false) userMoved = true; moving = performance.now() + 120; if (onMove) onMove(); }
    cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } });
    cv.addEventListener('pointermove', e => {
      if (!ptrs.has(e.pointerId)) return;
      const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      if (ptrs.size === 1) {
        cam.yaw -= (e.clientX - prev[0]) * 0.008;
        cam.pitch = clamp(cam.pitch + (e.clientY - prev[1]) * 0.006, 0.18, 1.45);
      } else if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) cam.dist = clamp(cam.dist * pinch / d, 1.1, 5); pinch = d;
      }
      changed();
    });
    const up = e => { ptrs.delete(e.pointerId); pinch = 0; };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', e => { e.preventDefault(); cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 1.1, 5); changed(); }, { passive: false });
    cv.addEventListener('dblclick', () => { if (home) cam = Object.assign({}, home); userMoved = false; changed(false); });

    return {
      setGrid,
      show() { changed(false); },
      render(state) { st = state; draw(); },
      moving() { return performance.now() < moving || ptrs.size > 0; },
      onMove(fn) { onMove = fn; },
      snapshot() {
        draw();
        const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
        const c = out.getContext('2d');
        c.fillStyle = '#0f3346'; c.fillRect(0, 0, out.width, out.height);
        c.drawImage(cv, 0, 0); c.drawImage(lab, 0, 0);
        return out;
      }
    };
  }
  root.SLView3D = { create };
})(typeof self !== 'undefined' ? self : this);
