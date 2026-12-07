/*
 * SurgeLab - storm.js
 * Parametric tropical cyclone: wind and air pressure at every grid cell.
 *   pressure     p(r) = pc + dp exp(-(Rm/r)^B)                          (Holland 1980)
 *   gradient wind Vg(r) = sqrt((B dp/rho_a)(Rm/r)^B exp(-(Rm/r)^B) + (r f/2)^2) - r f/2
 *   Holland B from the maximum wind: B = rho_a e Vg_max^2 / dp, kept in [1, 2.5]
 *   surface wind = 0.8 Vg, turned 20 degrees inward, anticlockwise north of the equator and clockwise
 *                  south of it, plus forward-motion asymmetry
 *                  Vt Rm r / (Rm^2 + r^2)                                  (Jelesnianski 1965)
 *   wind stress  tau = rho_a Cd |W| W, Cd = (0.75 + 0.067 |W|) 1e-3 (Garratt 1977), capped at 3.0e-3
 *                (drag levels off in very strong winds: Powell et al. 2003 ~2.5e-3; many surge models cap at 3.5e-3)
 * Tracks are lists of { h (hours from landfall), lat, lon, pc (hPa), v (m/s, sustained surface wind), rm (km) }.
 * utc is the landfall time used as hour 0 (from the agency reports cited below) and tz the local offset in hours;
 * they only label the replay clock. Bhola 1970 has no reliable landfall hour, so it has none.
 */
(function (root) {
  'use strict';
  const RHO_A = 1.15, RHO_W = 1025, PN = 1010, KS = 0.8, BETA = 20 * Math.PI / 180, OMEGA = 7.2921e-5;
  const P = { cdMax: 3.0e-3 }; // drag cap, calibrated within the published 2.5e-3 to 3.5e-3 range (docs/SCIENCE.md)

  function lerp(a, b, f) { return a + (b - a) * f; }
  function at(track, hrs) {
    if (hrs <= track[0].h) return Object.assign({}, track[0]);
    const last = track[track.length - 1];
    if (hrs >= last.h) return Object.assign({}, last);
    let k = 0; while (track[k + 1].h < hrs) k++;
    const a = track[k], b = track[k + 1], f = (hrs - a.h) / (b.h - a.h);
    return { h: hrs, lat: lerp(a.lat, b.lat, f), lon: lerp(a.lon, b.lon, f), pc: lerp(a.pc, b.pc, f), v: lerp(a.v, b.v, f), rm: lerp(a.rm, b.rm, f) };
  }

  // Storm state at time t (s from the start of the run; landfall is at tLand seconds).
  function state(track, t, tLand, grid) {
    const hrs = (t - tLand) / 3600;
    const s = at(track, hrs), s1 = at(track, hrs + 0.5), s0 = at(track, hrs - 0.5);
    const X = (s.lon - grid.lon0) * grid.kx - grid.x0, Y = (s.lat - grid.lat0) * grid.ky - grid.y0;
    const vtx = ((s1.lon - s0.lon) * grid.kx) / 3600, vty = ((s1.lat - s0.lat) * grid.ky) / 3600;
    const dp = Math.max(100, (PN - s.pc) * 100);
    const vg = s.v / KS;
    const B = Math.max(1, Math.min(2.5, RHO_A * Math.E * vg * vg / dp));
    return { X, Y, lat: s.lat, lon: s.lon, pc: s.pc, v: s.v, rm: s.rm * 1000, dp, B, vtx, vty, hrs };
  }

  /*
   * Fill model forcing arrays for storm state S. ramp in [0,1] eases the storm in at the start.
   * Also returns nothing; writes model.tx/ty (wind stress / rho_w) and model.gx/gy (-(1/rho_w) grad p),
   * and optional wind/pressure arrays for display (wu, wv, pa).
   */
  function force(model, S, ramp, display, opt) {
    const { nx, ny, dx, dy, tx, ty, gx, gy } = model;
    // experiment switches: windScale multiplies the surface wind, noWind / noPressure switch a force off
    const ws = opt && opt.windScale ? opt.windScale : 1, useWind = !(opt && opt.noWind), usePres = !(opt && opt.noPressure);
    // Earth's rotation: |f| sets the gradient-wind balance; its sign sets the spin
    // (anticlockwise in the northern hemisphere, clockwise in the southern).
    const f0 = Math.abs(2 * OMEGA * Math.sin(S.lat * Math.PI / 180)), spin = S.lat >= 0 ? 1 : -1;
    const Rm = S.rm, B = S.B, dp = S.dp * ramp;
    const vt = Math.hypot(S.vtx, S.vty);
    for (let j = 0; j < ny; j++) {
      const yc = (j + 0.5) * dy - S.Y;
      for (let i = 0; i < nx; i++) {
        const k = i + nx * j;
        const xc = (i + 0.5) * dx - S.X;
        const r = Math.max(1000, Math.sqrt(xc * xc + yc * yc));
        const q = Math.pow(Rm / r, B), e = Math.exp(-q);
        const vg = Math.sqrt(B * dp / RHO_A * q * e + (r * f0 / 2) ** 2) - r * f0 / 2;
        const vs = KS * vg;
        const rx = xc / r, ry = yc / r;          // outward unit vector
        const txu = -ry * spin, tyu = rx * spin; // tangential direction of the spin
        let wu = vs * (Math.cos(BETA) * txu - Math.sin(BETA) * rx);
        let wv = vs * (Math.cos(BETA) * tyu - Math.sin(BETA) * ry);
        if (vt > 0) { const a = Rm * r / (Rm * Rm + r * r); wu += a * S.vtx * ramp; wv += a * S.vty * ramp; }
        if (ws !== 1) { wu *= ws; wv *= ws; }
        const W = Math.sqrt(wu * wu + wv * wv);
        const cd = Math.min(P.cdMax, (0.75 + 0.067 * W) * 1e-3);
        if (useWind) { tx[k] = RHO_A * cd * W * wu / RHO_W; ty[k] = RHO_A * cd * W * wv / RHO_W; }
        else { tx[k] = 0; ty[k] = 0; }
        if (usePres) {
          const dpdr = dp * B * q / r * e;          // d p / d r
          gx[k] = -dpdr * rx / RHO_W;
          gy[k] = -dpdr * ry / RHO_W;
        } else { gx[k] = 0; gy[k] = 0; }
        if (display) { display.wu[k] = wu; display.wv[k] = wv; display.pa[k] = S.pc * 100 + dp * e - (1 - ramp) * 0; }
      }
    }
  }

  /*
   * Historical cyclones, simplified to a few track points around landfall.
   * Landfall times, places and intensities from IMD / published accounts (see docs/SCIENCE.md).
   * v = 3-minute sustained surface wind (IMD), pc = central pressure.
   */
  const kt = k => +(k * 0.5144 * 0.95).toFixed(1);      // NHC 1-minute knots -> m/s
  const kmh = k => +(k / 3.6 * 1.05).toFixed(1);         // 10-minute km/h -> m/s
  function haiyan() {
    // straight track through Guiuan and Tolosa, heading 278 degrees at 33 km/h
    const th = 278 * Math.PI / 180, lat0 = 11.06, lon0 = 125.03, sp = 33;
    const pt = (h, pc, v, rm) => ({ h, lat: +(lat0 + Math.cos(th) * sp * h / 111.2).toFixed(3),
      lon: +(lon0 + Math.sin(th) * sp * h / (111.2 * Math.cos(lat0 * Math.PI / 180))).toFixed(3), pc, v, rm });
    return [pt(-30, 920, 60, 22), pt(-18, 900, 66, 18), pt(-6, 895, 67.5, 18), pt(0, 900, 66, 18), pt(6, 910, 60, 20), pt(12, 930, 50, 25)];
  }

  const PRESETS = {
    bhola1970: {
      region: 'bengal', deaths: '300,000 to 500,000',
      name: { en: 'Bhola cyclone, 12 Nov 1970', bn: 'ভোলা ঘূর্ণিঝড়, ১২ নভেম্বর ১৯৭০' },
      // ship report near 20.3N 89.0E (964 hPa) late morning on the 12th; landfall that evening about
      // 95 km west of Chattogram, moving rapidly NNE; peak 185 km/h
      track: [
        { h: -36, lat: 16.6, lon: 87.4, pc: 975, v: 40, rm: 45 },
        { h: -24, lat: 18.0, lon: 87.9, pc: 966, v: 51, rm: 40 },
        { h: -9, lat: 20.3, lon: 89.0, pc: 964, v: 51, rm: 40 },
        { h: 0, lat: 22.25, lon: 90.95, pc: 966, v: 48, rm: 40 },
        { h: 6, lat: 23.3, lon: 91.6, pc: 990, v: 25, rm: 50 },
        { h: 12, lat: 24.2, lon: 92.2, pc: 1000, v: 15, rm: 60 }
      ],
      reported: { en: 'Storm surge up to about 10 m on the islands, at high tide', bn: 'জোয়ারের সময় দ্বীপগুলোতে প্রায় ১০ মিটার পর্যন্ত জলোচ্ছ্বাস' },
      reportedM: [6, 10.5], landfall: 'Hatiya'
    },
    chattogram1991: {
      region: 'bengal', deaths: 'about 138,000',
      name: { en: 'Chattogram cyclone, 29 Apr 1991', bn: 'চট্টগ্রাম ঘূর্ণিঝড়, ২৯ এপ্রিল ১৯৯১' },
      // landfall 19:00 UTC about 55 km south of Chattogram, moving NE; 235 km/h, 918 hPa (IMD)
      track: [
        { h: -36, lat: 17.0, lon: 88.2, pc: 960, v: 45, rm: 40 },
        { h: -18, lat: 19.2, lon: 89.9, pc: 930, v: 60, rm: 35 },
        { h: -6, lat: 20.95, lon: 91.0, pc: 918, v: 65, rm: 35 },
        { h: 0, lat: 21.85, lon: 91.85, pc: 920, v: 64, rm: 35 },
        { h: 6, lat: 22.8, lon: 92.6, pc: 975, v: 30, rm: 45 },
        { h: 12, lat: 23.6, lon: 93.2, pc: 995, v: 15, rm: 60 }
      ],
      reported: { en: 'Storm surge about 6 m, landfall near high tide', bn: 'প্রায় ৬ মিটার জলোচ্ছ্বাস, জোয়ারের কাছাকাছি সময়ে' },
      reportedM: [5, 6.1], landfall: 'Kutubdia', utc: '1991-04-29T19:00Z', tz: 6
    },
    amphan2020: {
      region: 'bengal', deaths: '128 in total',
      name: { en: 'Cyclone Amphan, 20 May 2020', bn: 'ঘূর্ণিঝড় আম্পান, ২০ মে ২০২০' },
      // centre 21.4N 88.1E at 09:00 UTC moving NNE at ~20 km/h; crossed the coast across the Sundarbans
      // 10:00-12:00 UTC at 155-165 km/h (IMD); peak 240 km/h / 920 hPa two days earlier
      track: [
        { h: -27, lat: 16.9, lon: 86.9, pc: 935, v: 62, rm: 35 },
        { h: -15, lat: 18.9, lon: 87.4, pc: 945, v: 55, rm: 35 },
        { h: -2, lat: 21.4, lon: 88.1, pc: 960, v: 46, rm: 35 },
        { h: 0, lat: 21.75, lon: 88.25, pc: 962, v: 45, rm: 35 },
        { h: 6, lat: 22.8, lon: 88.6, pc: 980, v: 30, rm: 45 },
        { h: 12, lat: 23.8, lon: 89.3, pc: 995, v: 17, rm: 60 }
      ],
      reported: { en: 'About 5 m storm surge, flooding the Sundarbans', bn: 'প্রায় ৫ মিটার জলোচ্ছ্বাস, সুন্দরবন প্লাবিত' },
      reportedM: [4, 5], landfall: 'Sagar Island', utc: '2020-05-20T11:00Z', tz: 5.5
    },
    sidr2007: {
      region: 'bengal', deaths: '3,447 or more',
      name: { en: 'Cyclone Sidr, 15 Nov 2007', bn: 'ঘূর্ণিঝড় সিডর, ১৫ নভেম্বর ২০০৭' },
      // moved nearly north, faster in the last 12 h, recurving NE at landfall ~17:00 UTC near the
      // eastern Sundarbans (Hiron Point / Dublar Char first hit); 215 km/h, 944 hPa (IMD); small core
      track: [
        { h: -36, lat: 16.0, lon: 89.2, pc: 960, v: 45, rm: 30 },
        { h: -18, lat: 18.4, lon: 89.4, pc: 944, v: 60, rm: 25 },
        { h: -6, lat: 20.6, lon: 89.55, pc: 944, v: 60, rm: 25 },
        { h: 0, lat: 21.85, lon: 89.85, pc: 950, v: 58, rm: 25 },
        { h: 6, lat: 23.0, lon: 90.4, pc: 980, v: 30, rm: 35 },
        { h: 12, lat: 24.0, lon: 91.0, pc: 998, v: 15, rm: 50 }
      ],
      reported: { en: 'About 3 m in most places, over 5 m at Patuakhali, Barguna and Jhalokati', bn: 'বেশির ভাগ জায়গায় প্রায় ৩ মিটার, পটুয়াখালী, বরগুনা ও ঝালকাঠিতে ৫ মিটারের বেশি' },
      reportedM: [3, 5], landfall: 'Hiron Point', utc: '2007-11-15T17:00Z', tz: 6
    },
    /*
     * Other coasts. Winds are converted to the same "sustained surface wind" as the IMD values above:
     * NHC 1-minute winds x 0.95, Meteo-France and JMA 10-minute winds x 1.05.
     */
    katrina2005: {
      region: 'gulf', deaths: 'about 1,400',
      name: { en: 'Hurricane Katrina, 29 Aug 2005' },
      // NHC best track: Buras 11:10 UTC (920 hPa, 110 kt), Louisiana-Mississippi border 14:45 UTC (928 hPa, 105 kt);
      // radius of maximum wind 30-35 miles, a very large storm that had been Category 5 a day earlier
      track: [
        { h: -32.75, lat: 25.1, lon: -86.8, pc: 930, v: kt(125), rm: 35 },
        { h: -26.75, lat: 25.7, lon: -87.7, pc: 909, v: kt(145), rm: 35 },
        { h: -20.75, lat: 26.3, lon: -88.6, pc: 902, v: kt(150), rm: 40 },
        { h: -14.75, lat: 27.2, lon: -89.2, pc: 905, v: kt(140), rm: 45 },
        { h: -8.75, lat: 28.2, lon: -89.6, pc: 913, v: kt(125), rm: 50 },
        { h: -3.58, lat: 29.3, lon: -89.6, pc: 920, v: kt(110), rm: 50 },
        { h: 0, lat: 30.2, lon: -89.6, pc: 928, v: kt(105), rm: 50 },
        { h: 3.25, lat: 31.1, lon: -89.6, pc: 948, v: kt(80), rm: 60 },
        { h: 9.25, lat: 32.6, lon: -89.1, pc: 961, v: kt(50), rm: 70 },
        { h: 15, lat: 34.0, lon: -88.5, pc: 980, v: kt(30), rm: 80 }
      ],
      reported: { en: 'Up to 8.5 m at Pass Christian; 7 to 8.5 m along 30 km of the Mississippi coast' },
      reportedM: [7, 8.5], landfall: 'Waveland', utc: '2005-08-29T14:45Z', tz: -5
    },
    camille1969: {
      region: 'gulf', deaths: '259 in total',
      name: { en: 'Hurricane Camille, 18 Aug 1969' },
      // landfall at Waveland about 04:30 UTC, 900 hPa, about 150 kt (reanalysis); a very small core
      // (radius of maximum wind 6-8 n mi, widened here to 15 km so the 5 km grid can resolve it)
      track: [
        { h: -28, lat: 25.3, lon: -87.4, pc: 908, v: kt(140), rm: 15 },
        { h: -16, lat: 27.3, lon: -88.3, pc: 905, v: kt(140), rm: 15 },
        { h: -4, lat: 29.5, lon: -89.1, pc: 901, v: kt(150), rm: 15 },
        { h: 0, lat: 30.3, lon: -89.4, pc: 900, v: kt(150), rm: 15 },
        { h: 6, lat: 31.5, lon: -89.9, pc: 960, v: kt(80), rm: 25 },
        { h: 12, lat: 32.8, lon: -90.1, pc: 985, v: kt(45), rm: 40 }
      ],
      reported: { en: 'Storm tide of 7.5 m at Pass Christian' },
      reportedM: [6.5, 7.5], landfall: 'Waveland', utc: '1969-08-18T04:30Z', tz: -5
    },
    ike2008: {
      region: 'gulf', deaths: '113 in the United States',
      name: { en: 'Hurricane Ike, 13 Sep 2008' },
      // NHC best track; landfall on Galveston Island 07:00 UTC, 950 hPa, 95 kt, with a 40 n mi wide eye
      track: [
        { h: -37, lat: 25.8, lon: -88.9, pc: 952, v: kt(85), rm: 60 },
        { h: -31, lat: 26.1, lon: -90.0, pc: 954, v: kt(85), rm: 60 },
        { h: -25, lat: 26.4, lon: -91.1, pc: 954, v: kt(90), rm: 55 },
        { h: -19, lat: 26.9, lon: -92.2, pc: 954, v: kt(95), rm: 50 },
        { h: -13, lat: 27.5, lon: -93.2, pc: 954, v: kt(95), rm: 45 },
        { h: -7, lat: 28.3, lon: -94.0, pc: 952, v: kt(95), rm: 40 },
        { h: -1, lat: 29.1, lon: -94.6, pc: 951, v: kt(95), rm: 40 },
        { h: 0, lat: 29.3, lon: -94.7, pc: 950, v: kt(95), rm: 40 },
        { h: 5, lat: 30.3, lon: -95.2, pc: 959, v: kt(85), rm: 45 },
        { h: 11, lat: 31.7, lon: -95.3, pc: 974, v: kt(50), rm: 60 }
      ],
      reported: { en: '4.6 to 5.2 m on the Bolivar Peninsula, 3 to 4 m on Galveston Island' },
      reportedM: [4, 5.2], landfall: 'Galveston', utc: '2008-09-13T07:00Z', tz: -5
    },
    idai2019: {
      region: 'sofala', deaths: 'over 1,000 in Mozambique',
      name: { en: 'Cyclone Idai, 14 Mar 2019' },
      // Meteo-France La Reunion: peak 195 km/h and 940 hPa on 14 March, landfall just north of Beira at 23:30 UTC
      // with 165 km/h; slow, moving west; the dangerous left-hand eyewall crossed Beira near high tide
      track: [
        { h: -35.5, lat: -19.0, lon: 39.2, pc: 950, v: kmh(185), rm: 30 },
        { h: -23.5, lat: -19.3, lon: 37.9, pc: 940, v: kmh(195), rm: 25 },
        { h: -8.5, lat: -19.9, lon: 36.3, pc: 945, v: kmh(185), rm: 28 },
        { h: 0, lat: -19.8, lon: 34.9, pc: 955, v: kmh(165), rm: 30 },
        { h: 6, lat: -19.65, lon: 34.55, pc: 970, v: kmh(140), rm: 35 },
        { h: 12, lat: -19.55, lon: 34.25, pc: 980, v: kmh(110), rm: 45 }
      ],
      reported: { en: 'Estimates from 2.5 m to about 4.5 m around Beira, near high tide' },
      reportedM: [2.5, 4.5], landfall: 'Beira', utc: '2019-03-14T23:30Z', tz: 2
    },
    haiyan2013: {
      region: 'leyte', deaths: 'over 6,300',
      name: { en: 'Typhoon Haiyan, 8 Nov 2013' },
      // landfalls at Guiuan 20:40 UTC and Tolosa 23:00 UTC 7 Nov (8 Nov local), moving west at about 33 km/h;
      // 895 hPa; agencies differ widely on the wind (JMA 10-min 230 km/h, JTWC 1-min 315 km/h)
      track: haiyan(),
      reported: { en: '4.6 to 7 m in Tacloban and Palo, from survey high-water marks' },
      reportedM: [4.6, 7], landfall: 'Tolosa', utc: '2013-11-07T23:00Z', tz: 8
    }
  };

  // Straight-line custom storm reaching (lat, lon) at landfall from a given heading.
  function customTrack(o) {
    // o: { lat, lon, heading (deg, direction of travel, 0 = north), speed (km/h), v (m/s), pc (hPa), rm (km) }
    const th = o.heading * Math.PI / 180, kmLat = 111.2, kmLon = 111.2 * Math.cos(o.lat * Math.PI / 180);
    const pt = (hrs, pc, v, rm) => ({
      h: hrs, lat: o.lat + Math.cos(th) * o.speed * hrs / kmLat, lon: o.lon + Math.sin(th) * o.speed * hrs / kmLon, pc, v, rm
    });
    const after = (hh, frac) => [PN - (PN - o.pc) * frac, o.v * frac];
    const [p6, v6] = after(6, 0.45), [p12, v12] = after(12, 0.2);
    return [pt(-36, o.pc + 8, o.v * 0.85, o.rm * 1.2), pt(-18, o.pc, o.v, o.rm), pt(0, o.pc + 3, o.v * 0.97, o.rm),
      pt(6, p6, v6, o.rm * 1.4), pt(12, p12, v12, o.rm * 1.8)];
  }

  /*
   * Surface wind (m/s, [u east, v north]) at a point (metres, grid frame) for storm state S.
   * The same formula as force(), for drawing the wind on the map.
   */
  function windAt(S, x, y, out) {
    const f0 = Math.abs(2 * OMEGA * Math.sin(S.lat * Math.PI / 180)), spin = S.lat >= 0 ? 1 : -1;
    const xc = x - S.X, yc = y - S.Y, r = Math.max(1000, Math.sqrt(xc * xc + yc * yc));
    const q = Math.pow(S.rm / r, S.B), e = Math.exp(-q);
    const vs = KS * (Math.sqrt(S.B * S.dp / RHO_A * q * e + (r * f0 / 2) ** 2) - r * f0 / 2);
    const rx = xc / r, ry = yc / r, txu = -ry * spin, tyu = rx * spin;
    let wu = vs * (Math.cos(BETA) * txu - Math.sin(BETA) * rx), wv = vs * (Math.cos(BETA) * tyu - Math.sin(BETA) * ry);
    const a = S.rm * r / (S.rm * S.rm + r * r); wu += a * S.vtx; wv += a * S.vty;
    out = out || [0, 0]; out[0] = wu; out[1] = wv;
    return out;
  }

  // Direction of travel at landfall (radians, 0 = north, clockwise).
  function heading(track) {
    const a = at(track, -1), b = at(track, 1);
    return Math.atan2((b.lon - a.lon) * Math.cos(b.lat * Math.PI / 180), b.lat - a.lat);
  }
  // Move a whole track by (east, north) kilometres.
  function shiftTrack(track, eastKm, northKm) {
    return track.map(p => Object.assign({}, p, {
      lat: p.lat + northKm / 111.2, lon: p.lon + eastKm / (111.2 * Math.cos(p.lat * Math.PI / 180))
    }));
  }
  // Stretch time around landfall: k = 2 makes the storm move at half its speed along the same path.
  function stretchTrack(track, k) { return track.map(p => Object.assign({}, p, { h: p.h * k })); }

  /*
   * A cyclone that follows a path drawn by the user.
   * o: { pts: [{lat, lon}] resampled path, land: index of the first point over land, speed (km/h),
   *      v (m/s), pc (hPa), rm (km) }. Hour 0 is the moment the centre reaches the coast.
   * The path is extended in a straight line before its start and after its end, so the storm always
   * has 36 hours of sea before landfall and 12 hours after.
   */
  function pathTrack(o) {
    const pts = o.pts, n = pts.length, kmLat = 111.2;
    const km = (a, b) => {
      const kx = kmLat * Math.cos((a.lat + b.lat) * Math.PI / 360);
      return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * kmLat);
    };
    const s = [0];
    for (let i = 1; i < n; i++) s.push(s[i - 1] + km(pts[i - 1], pts[i]));
    const sLand = s[o.land];
    // straight-line extension along the direction of the first / last 60 km of the path
    const dirAt = (i0, i1) => {
      const a = pts[i0], b = pts[i1], d = Math.max(1e-6, km(a, b));
      return { dlat: (b.lat - a.lat) / d, dlon: (b.lon - a.lon) / d };
    };
    let j0 = 1; while (j0 < n - 1 && s[j0] < 60) j0++;
    let j1 = n - 2; while (j1 > 0 && s[n - 1] - s[j1] < 60) j1--;
    const d0 = dirAt(0, j0), d1 = dirAt(j1, n - 1);
    function pos(dist) { // dist in km along the path, measured from its start
      if (dist <= 0) return { lat: pts[0].lat + d0.dlat * dist, lon: pts[0].lon + d0.dlon * dist };
      if (dist >= s[n - 1]) { const e = dist - s[n - 1]; return { lat: pts[n - 1].lat + d1.dlat * e, lon: pts[n - 1].lon + d1.dlon * e }; }
      let i = 1; while (s[i] < dist) i++;
      const f = (dist - s[i - 1]) / Math.max(1e-9, s[i] - s[i - 1]);
      return { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * f, lon: pts[i - 1].lon + (pts[i].lon - pts[i - 1].lon) * f };
    }
    const out = [];
    for (let h = -36; h <= 12; h += 2) {
      const p = pos(sLand + h * o.speed);
      let pc = o.pc, v = o.v, rm = o.rm;
      if (h < -18) { const f = (-18 - h) / 18; pc = o.pc + 8 * f; v = o.v * (1 - 0.15 * f); rm = o.rm * (1 + 0.2 * f); }
      if (h > 0) { // decay over land, the same rates as customTrack
        const f = Math.exp(-h / 7.5);
        pc = PN - (PN - o.pc) * f; v = o.v * f; rm = o.rm * (1 + h / 15);
      }
      out.push({ h, lat: +p.lat.toFixed(4), lon: +p.lon.toFixed(4), pc: +pc.toFixed(1), v: +v.toFixed(2), rm: +rm.toFixed(1) });
    }
    return out;
  }

  const api = { RHO_A, RHO_W, PN, KS, P, at, state, force, windAt, heading, shiftTrack, stretchTrack, pathTrack, PRESETS, customTrack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SLStorm = api;
})(typeof self !== 'undefined' ? self : this);
