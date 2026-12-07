# The science behind SurgeLab (Bay of Bengal notes)

The full method for all four coasts, with every test and replay, is in `method.html`. This file keeps the detailed notes from the first coast.

## 1. Governing equations

The depth-averaged nonlinear shallow-water equations on a rotating Earth:

    h_t + (hu)_x + (hv)_y = 0
    (hu)_t + (hu² + ½gh²)_x + (huv)_y = −g h b_x + f hv − (h/ρ_w) p_x + τ_x/ρ_w − g n² |u| u / h^(1/3)
    (hv)_t + (huv)_x + (hv² + ½gh²)_y = −g h b_y − f hu − (h/ρ_w) p_y + τ_y/ρ_w − g n² |u| v / h^(1/3)

h water depth, (u, v) depth-averaged velocity, b bed elevation (positive up), f = 2Ω sin φ, p air pressure at the sea surface, τ wind stress, n Manning roughness, ρ_w = 1025 kg/m³, g = 9.81 m/s².

## 2. Numerical method (`js/sw.js`)

- **Finite volumes** on a uniform Cartesian grid (5 km), with fluxes from the **HLL approximate Riemann solver**. The tangential momentum is carried with the mass flux.
- **Hydrostatic reconstruction** (Audusse, Bouchut, Bristeau, Klein & Perthame 2004): at every face the bed is taken as max(b_L, b_R) and depths are reconstructed from the free surface, with a pressure correction on each side. This makes the scheme **well-balanced** (a sea at rest stays exactly at rest over any bed, including dry islands) and **positivity-preserving**, so the shoreline can move over dry land.
- **Order 1** (forward Euler) or **order 2** (MUSCL reconstruction of free surface, depth and velocities with the minmod limiter, falling back to order 1 next to dry cells, plus Heun / SSP-RK2 time stepping and the centred bed-slope term of the second-order reconstruction).
- **Time step**: dt · max[(|u|+c)/dx + (|v|+c)/dy] = 0.8, c = √(gh).
- **Manning friction** semi-implicitly: hu ← hu / (1 + dt g n² |u| / h^(4/3)).
- **Coriolis** as an exact rotation of (hu, hv) by the angle f·dt.
- **Open sea boundaries**: zero-gradient edges with an 8-cell sponge that relaxes the sea level towards the outside level (sea-level rise + tide) with a 30-minute time scale.

## 3. The cyclone (`js/storm.js`)

- Pressure: p(r) = p_c + Δp exp(−(R_m/r)^B), Δp = 1010 hPa − p_c (Holland 1980).
- Gradient wind: V_g(r) = √[(B Δp/ρ_a)(R_m/r)^B exp(−(R_m/r)^B) + (rf/2)²] − rf/2, with B = ρ_a e V_g,max² / Δp kept in [1, 2.5].
- Surface wind = 0.8 V_g, turned 20° towards the centre, plus the forward-motion asymmetry V_t R_m r / (R_m² + r²) (Jelesnianski 1965).
- Wind stress τ = ρ_a C_d |W| W, C_d = (0.75 + 0.067|W|) × 10⁻³ (Garratt 1977), capped at 3.0 × 10⁻³. Measurements show the drag levelling off in very strong winds (Powell et al. 2003, about 2.5 × 10⁻³); many surge models cap at 3.5 × 10⁻³.
- Pressure force −(h/ρ_w)∇p, computed analytically from the Holland profile. It produces the inverse barometer: about 1 cm of sea-level rise per hPa of pressure drop.
- Forcing is refreshed every 5 model minutes (the storm moves about 1.5 km, under a third of a cell). Storms are eased in over the first 4 hours.

**Historical tracks** are simplified to a few points around landfall, from India Meteorological Department reports and published accounts:

| Cyclone | Landfall | Intensity used (3-min IMD wind, central pressure) | R_m |
|---|---|---|---|
| Bhola 1970 | evening 12 Nov, about 95 km west of Chattogram, moving fast NNE; ship report 964 hPa near 20.3°N 89.0°E that morning | 185 km/h, 960–966 hPa | 40 km |
| Chattogram 1991 | 19:00 UTC 29 Apr, about 55 km south of Chattogram, moving NE | 235 km/h, 918 hPa | 35 km |
| Sidr 2007 | about 17:00 UTC 15 Nov, eastern Sundarbans / Baleshwar river, moving north then NE | 215 km/h, 944 hPa | 25 km (a small storm) |
| Amphan 2020 | 10:00–12:00 UTC 20 May across the Sundarbans, moving NNE at about 20 km/h | 155–165 km/h at landfall (peak 240 km/h, 920 hPa earlier) | 35 km |

R_m values are assumptions within the usual 20–50 km range. Custom storms get a central pressure from the Atkinson–Holliday (1977) wind–pressure relation.

## 4. The Bay (`tools/build_grid.py`)

- Grid: 162 × 135 cells of 5 km, 85.6–93.4°E, 17.5–23.6°N, equirectangular projection around 20.5°N (±3% distance error at the edges).
- **Land and coastline**: Natural Earth 1:10m land and minor islands. Water not connected to the open sea becomes low land.
- **Depth**: Natural Earth 200 m, 1000 m and 2000 m contours give the shelf break and the deep bay (depth capped at 200 m in the model, which only affects the speed of deep-water waves, not the shelf). Between the coast and the 200 m contour: h = 2 + 198 (d₀/(d₀ + d₂₀₀))^1.5, a convex profile that is shallow near the coast. The Swatch of No Ground canyon appears from the real 200 m contour. Meghna estuary water is kept at least 8 m deep to stand in for its deep tidal channels, which a 5 km grid cannot resolve.
- **Land height**: delta (87.8–91.55°E) 1 m + 2 cm per km from the coast; Odisha, Chattogram hills and Arakan 2 m + 15 cm per km; Sundarbans 1 m.
- **Roughness**: sea n = 0.015, farmland 0.035, hills 0.05, mangrove 0.14.
- **Sundarbans** outline from published extents (whole forest 21°31′–22°30′N, 88°10′–89°51′E; Bangladesh part 89°00′–89°55′E; Indian national park 21°43′–21°55′N, 88°42′–89°04′E).
- **Embankments**: the ring of Bangladesh land cells touching the sea (89.0–92.1°E, outside the Sundarbans) can be raised to a 4.5 m crest.

## 5. Tide (`tools/tide_calib.js`)

An M2 tide (period 12.42 h) of 1 m amplitude is imposed at the open sea through the sponge and eased in over 6 hours. The shelf amplifies it. Modelled ranges: Hiron Point 2.8 m (observed 2–3 m), Chattogram 3.6 m, Kutubdia 4.2 m, Cox's Bazar 4.5 m, Sandwip 3.7 m, Barguna 3.0 m (the observed coastal range is 3–6 m, largest near Noakhali). Inside the Meghna estuary (Bhola 2.2 m, Hatiya 1.9 m) the tide is too weak because the channels are not resolved.

For "landfall at high tide" the open-sea phase is chosen so that modelled high water at the landfall place arrives at landfall time (each place's high-water lag is in `js/data/tide.js`).

## 6. Calibration and checks against history (`tools/hindcast.js`)

Two physically uncertain parameters were tuned within published ranges against the reported peak surges of the four cyclones: the drag cap (tested 2.5, 3.0, 3.5 × 10⁻³) and sea-floor roughness (0.015 to 0.022). The shelf-shape exponent was also tested (1.5 to 3) and changed little, so the documented value 1.5 was kept.

| Cyclone | Surge | Timed to high tide | Reported |
|---|---:|---:|---:|
| Bhola 1970 | 4.7 m | 6.0 m | 6–10.5 m |
| Chattogram 1991 | 6.05 m | 7.0 m | about 6.1 m |
| Sidr 2007 | 4.1 m | 4.8 m | about 3 m, over 5 m in places |
| Amphan 2020 | 3.1 m | 3.7 m | about 5 m |

Amphan is under-predicted, probably because the Hooghly estuary and the Indian Sundarbans channels are not resolved.

**Mangroves.** Clearing the Sundarbans adds 12% flooded land for Amphan. Field and model studies in Florida found 18 to 50 cm of surge lost per km of mangrove (Zhang et al. 2012; Chen et al. 2021). SurgeLab represents the forest only by bottom roughness on 5 km cells, so it probably underestimates the forest's protection.

## 7. Performance

A 36-hour storm needs about 2,900 time steps of about 45 s, which takes about 5 to 6 s in Chrome on a laptop (first order) and about 13 s for second order. The run happens in a Web Worker so the page stays responsive.

## 8. Limits

No wind waves (wave set-up adds roughly 10–20% at the shore), no rain or river discharge, no wave–current interaction, one tidal constituent, idealized inner-shelf depths and land heights, 5 km resolution. It is an educational and planning model, not a forecast.

## References

- Audusse E., Bouchut F., Bristeau M.-O., Klein R., Perthame B. (2004). A fast and stable well-balanced scheme with hydrostatic reconstruction for shallow water flows. SIAM J. Sci. Comput. 25(6):2050–2065.
- Holland G.J. (1980). An analytic model of the wind and pressure profiles in hurricanes. Mon. Wea. Rev. 108:1212–1218.
- Jelesnianski C.P. (1965). A numerical calculation of storm tides induced by a tropical storm impinging on a continental shelf. Mon. Wea. Rev. 93:343–358.
- Garratt J.R. (1977). Review of drag coefficients over oceans and continents. Mon. Wea. Rev. 105:915–929.
- Powell M.D., Vickery P.J., Reinhold T.A. (2003). Reduced drag coefficient for high wind speeds in tropical cyclones. Nature 422:279–283.
- Atkinson G.D., Holliday C.R. (1977). Tropical cyclone minimum sea level pressure / maximum sustained wind relationship for the western North Pacific. Mon. Wea. Rev. 105:421–427.
- Thacker W.C. (1981). Some exact solutions to the nonlinear shallow-water wave equations. J. Fluid Mech. 107:499–508.
- Stoker J.J. (1957). Water Waves. Interscience. Ritter A. (1892). Die Fortpflanzung der Wasserwellen. Z. Ver. Deut. Ing. 36:947–954.
- Hussain M.A. et al. (2017). Impact of cyclone track features and tidal phase shift upon surge characteristics in the Bay of Bengal along the Bangladesh coast. J. Mar. Sci. Eng. 5(4):52.
- Zhang K. et al. (2012). The role of mangroves in attenuating storm surges. Estuarine, Coastal and Shelf Science 102–103:11–23.
- Chen Q. et al. (2021). Improved modeling of the role of mangroves in storm surge attenuation. Estuarine, Coastal and Shelf Science 260:107515.
- Natural Earth. 1:10m physical vectors: land, minor islands, bathymetry. naturalearthdata.com (public domain).
