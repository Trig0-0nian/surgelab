/*
 * SurgeLab - sw.js
 * Two-dimensional nonlinear shallow-water equations on a Cartesian grid:
 *
 *   h_t + (hu)_x + (hv)_y = 0
 *   (hu)_t + (hu^2 + g h^2/2)_x + (huv)_y = -g h b_x + f hv - (h/rho) p_x + tau_x/rho - g n^2 |u| u / h^(1/3)
 *   (hv)_t + (huv)_x + (hv^2 + g h^2/2)_y = -g h b_y - f hu - (h/rho) p_y + tau_y/rho - g n^2 |u| v / h^(1/3)
 *
 * Finite volumes with the HLL Riemann solver and the hydrostatic reconstruction of
 * Audusse et al. (2004), which keeps a lake at rest exactly at rest and keeps depths
 * non-negative, so the shoreline can move over dry land (wetting and drying).
 * Order 1 (forward Euler) or order 2 (MUSCL with minmod limiter + Heun / SSP-RK2).
 * Manning friction is semi-implicit; Coriolis is an exact rotation of the momentum.
 */
(function (root) {
  'use strict';
  const G = 9.81;
  // Scratch output of the Riemann solver. A typed array keeps the three doubles unboxed, which avoids
  // allocating a heap number on every face (this alone cut the run time by about a quarter).
  const OUT = new Float64Array(3);

  // HLL flux in the direction normal to a face. un = normal velocity, ut = tangential.
  function hll(hL, unL, utL, hR, unR, utR) {
    if (hL <= 0 && hR <= 0) { OUT[0] = 0; OUT[1] = 0; OUT[2] = 0; return; }
    const cL = Math.sqrt(G * hL), cR = Math.sqrt(G * hR);
    let sL, sR;
    if (hL <= 0) { sL = unR - 2 * cR; sR = unR + cR; }
    else if (hR <= 0) { sL = unL - cL; sR = unL + 2 * cL; }
    else { sL = Math.min(unL - cL, unR - cR); sR = Math.max(unL + cL, unR + cR); }
    const qL = hL * unL, qR = hR * unR;
    const fL = qL * unL + 0.5 * G * hL * hL, fR = qR * unR + 0.5 * G * hR * hR;
    let f0, f1;
    if (sL >= 0) { f0 = qL; f1 = fL; }
    else if (sR <= 0) { f0 = qR; f1 = fR; }
    else {
      const d = 1 / (sR - sL);
      f0 = (sR * qL - sL * qR + sL * sR * (hR - hL)) * d;
      f1 = (sR * fL - sL * fR + sL * sR * (qR - qL)) * d;
    }
    OUT[0] = f0; OUT[1] = f1;
    OUT[2] = f0 > 0 ? f0 * utL : f0 * utR; // tangential momentum carried with the mass flux
  }
  const minmod = (a, b) => (a * b <= 0 ? 0 : Math.abs(a) < Math.abs(b) ? a : b);

  class Model {
    /*
     * o: { nx, ny, dx, dy, b: bed elevation (m, positive up, length nx*ny), n: Manning n (number or array),
     *      f: Coriolis (number or array of length ny), order: 1|2, cfl,
     *      bc: { west, east, south, north }: 'wall' | 'open' }
     */
    constructor(o) {
      const nx = this.nx = o.nx, ny = this.ny = o.ny, N = this.N = nx * ny;
      this.dx = o.dx; this.dy = o.dy;
      this.b = Float64Array.from(o.b);
      this.h = new Float64Array(N); this.hu = new Float64Array(N); this.hv = new Float64Array(N);
      this.n2 = new Float64Array(N);
      if (typeof o.n === 'number') this.n2.fill(o.n * o.n); else for (let k = 0; k < N; k++) this.n2[k] = o.n[k] * o.n[k];
      this.fRow = new Float64Array(ny);
      if (typeof o.f === 'number' || o.f == null) this.fRow.fill(o.f || 0); else this.fRow.set(o.f);
      this.order = o.order || 2;
      this.cfl = o.cfl || 0.8;
      this.bc = Object.assign({ west: 'wall', east: 'wall', south: 'wall', north: 'wall' }, o.bc || {});
      this.hDry = o.hDry || 1e-3;
      this.hWind = o.hWind || 0.3;
      // forcing (accelerations): wind stress / rho_w and pressure gradient term -(1/rho_w) grad p
      this.tx = new Float64Array(N); this.ty = new Float64Array(N);
      this.gx = new Float64Array(N); this.gy = new Float64Array(N);
      this.forcing = null; // function(model, t) that fills tx, ty, gx, gy
      // sponge: relaxation rate (1/s) per cell towards an outside sea level etaExt(t)
      this.sponge = null; this.etaExt = () => 0;
      // work arrays
      this.u = new Float64Array(N); this.v = new Float64Array(N);
      this.sEx = new Float64Array(N); this.sHx = new Float64Array(N); this.sUx = new Float64Array(N); this.sVx = new Float64Array(N);
      this.sEy = new Float64Array(N); this.sHy = new Float64Array(N); this.sUy = new Float64Array(N); this.sVy = new Float64Array(N);
      const NX = (nx + 1) * ny, NY = nx * (ny + 1);
      this.xh = new Float64Array(NX); this.xn = new Float64Array(NX); this.xt = new Float64Array(NX); this.xcl = new Float64Array(NX); this.xcr = new Float64Array(NX);
      this.yh = new Float64Array(NY); this.yn = new Float64Array(NY); this.yt = new Float64Array(NY); this.ycl = new Float64Array(NY); this.ycr = new Float64Array(NY);
      this.h0 = new Float64Array(N); this.hu0 = new Float64Array(N); this.hv0 = new Float64Array(N);
      this.t = 0; this.steps = 0;
    }

    setEta(eta) {
      for (let k = 0; k < this.N; k++) {
        const e = typeof eta === 'function' ? eta(k) : eta;
        this.h[k] = Math.max(0, e - this.b[k]); this.hu[k] = 0; this.hv[k] = 0;
      }
    }
    volume() { let s = 0; for (let k = 0; k < this.N; k++) s += this.h[k]; return s * this.dx * this.dy; }

    velocities() {
      const { h, hu, hv, u, v, N, hDry } = this;
      for (let k = 0; k < N; k++) {
        if (h[k] > hDry) { u[k] = hu[k] / h[k]; v[k] = hv[k] / h[k]; } else { u[k] = 0; v[k] = 0; }
      }
    }

    // Stable time step: dt * max((|u|+c)/dx + (|v|+c)/dy) = cfl  (cfl 0.8, i.e. 0.4 per direction)
    timeStep() {
      const { h, u, v, N, dx, dy } = this;
      let m = 1e-12;
      for (let k = 0; k < N; k++) {
        if (h[k] <= 0) continue;
        const c = Math.sqrt(G * h[k]);
        const a = (Math.abs(u[k]) + c) / dx + (Math.abs(v[k]) + c) / dy;
        if (a > m) m = a;
      }
      return this.cfl / m;
    }

    slopes() {
      const { nx, ny, h, b, u, v, hDry, sEx, sHx, sUx, sVx, sEy, sHy, sUy, sVy } = this;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const k = i + nx * j;
          sEx[k] = sHx[k] = sUx[k] = sVx[k] = sEy[k] = sHy[k] = sUy[k] = sVy[k] = 0;
          if (h[k] <= hDry) continue;
          if (i > 0 && i < nx - 1 && h[k - 1] > hDry && h[k + 1] > hDry) {
            const e = h[k] + b[k];
            sEx[k] = minmod(e - h[k - 1] - b[k - 1], h[k + 1] + b[k + 1] - e);
            sHx[k] = minmod(h[k] - h[k - 1], h[k + 1] - h[k]);
            sUx[k] = minmod(u[k] - u[k - 1], u[k + 1] - u[k]);
            sVx[k] = minmod(v[k] - v[k - 1], v[k + 1] - v[k]);
          }
          if (j > 0 && j < ny - 1 && h[k - nx] > hDry && h[k + nx] > hDry) {
            const e = h[k] + b[k];
            sEy[k] = minmod(e - h[k - nx] - b[k - nx], h[k + nx] + b[k + nx] - e);
            sHy[k] = minmod(h[k] - h[k - nx], h[k + nx] - h[k]);
            sUy[k] = minmod(u[k] - u[k - nx], u[k + nx] - u[k]);
            sVy[k] = minmod(v[k] - v[k - nx], v[k + nx] - v[k]);
          }
        }
      }
    }

    // Fluxes across all faces for the current state.
    fluxes() {
      const { nx, ny, h, b, u, v, order, bc } = this;
      const two = order === 2;
      const { sEx, sHx, sUx, sVx, sEy, sHy, sUy, sVy, xh, xn, xt, xcl, xcr, yh, yn, yt, ycl, ycr } = this;
      // x faces: face index f = i + (nx+1)*j sits between cells (i-1, j) and (i, j)
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i <= nx; i++) {
          const f = i + (nx + 1) * j;
          if ((i === 0 || h[i - 1 + nx * j] <= 0) && (i === nx || h[i + nx * j] <= 0)) { xh[f] = xn[f] = xt[f] = xcl[f] = xcr[f] = 0; continue; }
          let hl = 0, el = 0, ul = 0, vl = 0, hr = 0, er = 0, ur = 0, vr = 0;
          if (i > 0) {
            const k = i - 1 + nx * j;
            if (two) { hl = Math.max(0, h[k] + 0.5 * sHx[k]); el = h[k] + b[k] + 0.5 * sEx[k]; ul = u[k] + 0.5 * sUx[k]; vl = v[k] + 0.5 * sVx[k]; }
            else { hl = h[k]; el = h[k] + b[k]; ul = u[k]; vl = v[k]; }
          }
          if (i < nx) {
            const k = i + nx * j;
            if (two) { hr = Math.max(0, h[k] - 0.5 * sHx[k]); er = h[k] + b[k] - 0.5 * sEx[k]; ur = u[k] - 0.5 * sUx[k]; vr = v[k] - 0.5 * sVx[k]; }
            else { hr = h[k]; er = h[k] + b[k]; ur = u[k]; vr = v[k]; }
          }
          if (i === 0) { hl = hr; el = er; vl = vr; ul = bc.west === 'wall' ? -ur : ur; }
          if (i === nx) { hr = hl; er = el; vr = vl; ur = bc.east === 'wall' ? -ul : ul; }
          if (hl <= 0 && hr <= 0) { xh[f] = xn[f] = xt[f] = xcl[f] = xcr[f] = 0; continue; }
          const bl = el - hl, br = er - hr, bs = Math.max(bl, br);
          const hls = Math.max(0, el - bs), hrs = Math.max(0, er - bs);
          hll(hls, ul, vl, hrs, ur, vr);
          xh[f] = OUT[0]; xn[f] = OUT[1]; xt[f] = OUT[2];
          xcl[f] = 0.5 * G * (hl * hl - hls * hls);
          xcr[f] = 0.5 * G * (hr * hr - hrs * hrs);
        }
      }
      // y faces: face index f = i + nx*j sits between cells (i, j-1) and (i, j)
      for (let j = 0; j <= ny; j++) {
        for (let i = 0; i < nx; i++) {
          const f = i + nx * j;
          if ((j === 0 || h[i + nx * (j - 1)] <= 0) && (j === ny || h[i + nx * j] <= 0)) { yh[f] = yn[f] = yt[f] = ycl[f] = ycr[f] = 0; continue; }
          let hl = 0, el = 0, ul = 0, vl = 0, hr = 0, er = 0, ur = 0, vr = 0; // here "n" velocity is v, "t" velocity is u
          if (j > 0) {
            const k = i + nx * (j - 1);
            if (two) { hl = Math.max(0, h[k] + 0.5 * sHy[k]); el = h[k] + b[k] + 0.5 * sEy[k]; vl = v[k] + 0.5 * sVy[k]; ul = u[k] + 0.5 * sUy[k]; }
            else { hl = h[k]; el = h[k] + b[k]; vl = v[k]; ul = u[k]; }
          }
          if (j < ny) {
            const k = i + nx * j;
            if (two) { hr = Math.max(0, h[k] - 0.5 * sHy[k]); er = h[k] + b[k] - 0.5 * sEy[k]; vr = v[k] - 0.5 * sVy[k]; ur = u[k] - 0.5 * sUy[k]; }
            else { hr = h[k]; er = h[k] + b[k]; vr = v[k]; ur = u[k]; }
          }
          if (j === 0) { hl = hr; el = er; ul = ur; vl = bc.south === 'wall' ? -vr : vr; }
          if (j === ny) { hr = hl; er = el; ur = ul; vr = bc.north === 'wall' ? -vl : vl; }
          if (hl <= 0 && hr <= 0) { yh[f] = yn[f] = yt[f] = ycl[f] = ycr[f] = 0; continue; }
          const bl = el - hl, br = er - hr, bs = Math.max(bl, br);
          const hls = Math.max(0, el - bs), hrs = Math.max(0, er - bs);
          hll(hls, vl, ul, hrs, vr, ur);
          yh[f] = OUT[0]; yn[f] = OUT[1]; yt[f] = OUT[2];
          ycl[f] = 0.5 * G * (hl * hl - hls * hls);
          ycr[f] = 0.5 * G * (hr * hr - hrs * hrs);
        }
      }
    }

    // One forward-Euler stage: (h, hu, hv) <- (h, hu, hv) + dt * L(h, hu, hv)
    stage(dt) {
      this.velocities();
      if (this.order === 2) this.slopes();
      this.fluxes();
      const { nx, ny, h, hu, hv, dx, dy, order, tx, ty, gx, gy, hWind } = this;
      const { sEx, sHx, sEy, sHy, xh, xn, xt, xcl, xcr, yh, yn, yt, ycl, ycr } = this;
      const ax = dt / dx, ay = dt / dy;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const k = i + nx * j;
          const fw = i + (nx + 1) * j, fe = fw + 1, fs = i + nx * j, fn = fs + nx;
          const hk = h[k];
          if (hk <= 0 && xh[fw] === 0 && xh[fe] === 0 && yh[fs] === 0 && yh[fn] === 0) continue;
          let dh = -ax * (xh[fe] - xh[fw]) - ay * (yh[fn] - yh[fs]);
          let dqu = -ax * ((xn[fe] + xcl[fe]) - (xn[fw] + xcr[fw])) - ay * (yt[fn] - yt[fs]);
          let dqv = -ax * (xt[fe] - xt[fw]) - ay * ((yn[fn] + ycl[fn]) - (yn[fs] + ycr[fs]));
          if (order === 2 && hk > 0) {
            // centred bed-slope term of the second-order hydrostatic reconstruction
            dqu -= ax * G * hk * (sEx[k] - sHx[k]);
            dqv -= ay * G * hk * (sEy[k] - sHy[k]);
          }
          if (hk > this.hDry) {
            const w = hk < hWind ? hk / hWind : 1;
            dqu += dt * (hk * gx[k] + w * tx[k]);
            dqv += dt * (hk * gy[k] + w * ty[k]);
          }
          let hn = hk + dh;
          if (hn < 1e-10) { h[k] = Math.max(0, hn); hu[k] = 0; hv[k] = 0; continue; }
          h[k] = hn; hu[k] += dqu; hv[k] += dqv;
        }
      }
    }

    // Friction, Coriolis, sponge, tidy-up after a full step of length dt.
    after(dt) {
      const { nx, ny, h, hu, hv, n2, fRow, hDry, b, sponge } = this;
      const etaOut = sponge ? this.etaExt(this.t + dt) : 0;
      for (let j = 0; j < ny; j++) {
        const th = fRow[j] * dt, c = Math.cos(th), s = Math.sin(th);
        for (let i = 0; i < nx; i++) {
          const k = i + nx * j;
          const hk = h[k];
          if (hk <= hDry) { hu[k] = 0; hv[k] = 0; if (!sponge || !sponge[k]) continue; }
          else {
            if (n2[k] > 0) {
              const sp = Math.sqrt(hu[k] * hu[k] + hv[k] * hv[k]) / hk;
              const d = 1 + dt * G * n2[k] * sp / (hk * Math.cbrt(hk)); // h^(4/3)
              hu[k] /= d; hv[k] /= d;
            }
            if (th !== 0) { const a = hu[k], q = hv[k]; hu[k] = a * c + q * s; hv[k] = -a * s + q * c; }
          }
          if (sponge && sponge[k] > 0) {
            const r = Math.min(1, sponge[k] * dt);
            const eta = h[k] + b[k];
            h[k] = Math.max(0, h[k] - r * (eta - etaOut));
            hu[k] *= 1 - r; hv[k] *= 1 - r;
          }
        }
      }
    }

    // Advance one step (dt limited by CFL and by dtMax). Returns dt.
    step(dtMax) {
      this.velocities();
      let dt = this.timeStep();
      if (dtMax && dt > dtMax) dt = dtMax;
      if (this.forcing) this.forcing(this, this.t);
      if (this.order === 2) {
        this.h0.set(this.h); this.hu0.set(this.hu); this.hv0.set(this.hv);
        this.stage(dt);
        this.stage(dt);
        const { h, hu, hv, h0, hu0, hv0, N } = this;
        for (let k = 0; k < N; k++) {
          h[k] = 0.5 * (h0[k] + h[k]); hu[k] = 0.5 * (hu0[k] + hu[k]); hv[k] = 0.5 * (hv0[k] + hv[k]);
          if (h[k] < 1e-10) { h[k] = Math.max(0, h[k]); hu[k] = 0; hv[k] = 0; }
        }
      } else this.stage(dt);
      this.after(dt);
      this.t += dt; this.steps++;
      return dt;
    }

    run(tEnd, onStep) {
      while (this.t < tEnd - 1e-9) {
        this.step(tEnd - this.t);
        if (onStep) onStep(this);
      }
    }
  }

  const api = { G, Model, hll: (a, b, c, d, e, f) => { hll(a, b, c, d, e, f); return [OUT[0], OUT[1], OUT[2]]; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SW = api;
})(typeof self !== 'undefined' ? self : this);
