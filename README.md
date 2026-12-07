# SurgeLab

**Storm surge, simulated live in your browser, on four real coastlines.**

SurgeLab solves the two-dimensional nonlinear shallow-water equations on real coastlines, driven by a physical model of a cyclone's wind and pressure. Pick a coast, replay a historic storm, draw your own storm's path, then change one thing: the tide, a higher sea, a cleared mangrove forest, a deeper shelf, the wind alone. Every frame is computed on your own device: a 36-hour storm takes about 4 to 12 seconds.

> Live demo: `https://trig0-0nian.github.io/surgelab/`
> Method and full results: `method.html` · Classroom activities: `teach.html`
> Demo video: `[<link>](https://youtu.be/xR1rulNUNik)`

![SurgeLab: the 1991 Chattogram cyclone two hours before landfall, with its wind and the water piling up on the coast](docs/screenshot.png)

## What you can do

- **Watch a surge build.** The map replays the storm smoothly, with the cyclone's wind drawn as moving streaks, the real local time of each moment, and a cross-section through the coast showing the water climbing the shelf.
- **See it in 3D.** A tilted model of the coast with the sea surface and the flood, heights exaggerated a few thousand times. Drag to turn it.
- **Read the water anywhere.** Hover for depth, with a human scale ("over the head of most adults"). Click to pin up to three points; their water level joins the chart.
- **Draw a storm.** Drag a path from the sea onto the land and a cyclone follows it. The path is saved in the share link.
- **Change one thing.** Fourteen experiments in four groups (the coast, the sea, the storm, the model), each with a difference map, a before-and-after table and a short explanation of the physics.
- **Plan for uncertainty.** Run 12 versions of the storm in parallel, each landing up to 60 km to either side with winds 10% weaker or stronger, and map the chance of deep flooding and the worst case.
- **Teach with it.** Nine classroom activities with one-click set-ups, questions and teacher answers, printable.
- **Share and keep.** Copy a link to any run (including experiments), save the map as an image or the replay as a video. Works offline once loaded.

## Coasts and storms

| Coast | Storms | Grid |
|---|---|---|
| Bay of Bengal (Bangladesh, India, Myanmar) | Bhola 1970, Chattogram 1991, Sidr 2007, Amphan 2020 | 5 km |
| Gulf of Mexico (Texas to Alabama) | Katrina 2005, Camille 1969, Ike 2008 | 5 km |
| Sofala coast (Beira, Mozambique) | Idai 2019 | 5 km |
| Leyte Gulf (Tacloban, Philippines) | Haiyan 2013 | 2.5 km |

The same code runs on all four. The storm spins the right way for each hemisphere, so the worst water falls right of the track in the north and left of it in the south.

## Historic replays

Each storm is replayed from its real track, with no tide and timed to high tide. The band between the two is compared with measured peaks.

| Storm | Surge alone | At high tide | Measured | Verdict |
|---|---:|---:|---:|---|
| Bhola 1970 | 4.7 m | 6.0 m | 6 to 10.5 m | within range |
| Chattogram 1991 | 6.0 m | 7.0 m | 5 to 6.1 m | within range |
| Sidr 2007 | 4.1 m | 4.8 m | 3 to 5 m | within range |
| Amphan 2020 | 3.1 m | 3.7 m | 4 to 5 m | too low |
| Katrina 2005 | 6.2 m | 6.2 m | 7 to 8.5 m | too low |
| Camille 1969 | 4.2 m | 4.3 m | 6.5 to 7.5 m | too low |
| Ike 2008 | 5.0 m | 5.2 m | 4 to 5.2 m | within range |
| Idai 2019 | 5.0 m | 5.9 m | 2.5 to 4.5 m | too high |
| Haiyan 2013 | 5.0 m | 5.4 m | 4.6 to 7 m | within range |

Five of nine land within the measured range. The misses are explained in `method.html`. In short, Camille and Katrina had small, very intense cores and wave set-up that a 5 km grid cannot hold. Amphan's Hooghly estuary is only roughly represented. The Beira shelf for Idai is simplified, and the measured surge there is sparse. Nothing was tuned per storm to hide these.

## Tests

`npm test` runs 10 exact-solution tests of the solver (lake at rest with dry islands, Stoker and Ritter dam breaks, Thacker's bowl, wind set-up, inverse barometer, inertial oscillation, mass conservation, radial symmetry) and 19 whole-model checks (wind profile, hemisphere spin, the map's wind matching the model's, shifted, slowed and hand-drawn tracks, the 1991 replay, sea-level rise, Sidr's right-side peak, Idai's left-side peak at Beira, and the pressure-only, deep-shelf and stronger-wind experiments).

## Run it

Plain HTML, CSS and JavaScript. No build step, no libraries.

```bash
python3 -m http.server 8000      # then open http://localhost:8000
npm test                         # solver tests and model tests (about 1 minute)
```

Rebuild the data (optional): `sh tools/get_data.sh`, `pip install -r tools/requirements.txt`, then
`python3 tools/build_grid.py <bengal|gulf|sofala|leyte>`, `node tools/tide_calib.js <coast>`, `node tools/hindcast.js <coast>`, `node tools/experiments.js`.

Deploy: push to a public repository and turn on **Settings, Pages, Deploy from a branch, main / root**.

## Project structure

```
index.html            the lab
method.html           method, tests, replays, experiments, forecast, limits and references
teach.html            nine classroom activities with answers
css/style.css         design
js/sw.js              2-D shallow-water solver (finite volumes, HLL, hydrostatic reconstruction, wet/dry)
js/storm.js           Holland cyclone, both hemispheres, historic tracks, custom and hand-drawn storms
js/scenario.js        grid + scenario -> model run; experiment switches; maxima, gauges
js/runner.js          Web Worker runner and worker pool, with a main-thread fallback
js/sim-worker.js      the worker
js/mapview.js         the chart: water layer, coastline, labels, wind streaks, tools
js/section.js         cross-section through the coast
js/view3d.js          3D view (WebGL)
js/coasts.js          the four coasts
js/hero.js            the animated cross-section at the top of the page
js/app.js             interface
js/offline.js         registers offline-sw.js so the site works without a connection
js/data/              generated: grids, tides, replays, experiments, test results, world map
tools/                grid builder, tide calibration, replays, experiments, world map
tests/                solver and model tests
docs/                 science notes, Devpost text, video script
```

## Limits

A teaching and planning model, not a forecast. No waves, rain or river flow. Land heights near the shore are modelled, not measured, and features smaller than a grid cell are smoothed out. The forecast mode shows how sensitive a coast is to the track, not a calibrated probability.

## Credits

Coastlines and depth contours: Natural Earth (public domain). Tracks: US National Hurricane Center, India Meteorological Department, Météo-France La Réunion, Japan Meteorological Agency, published reconstructions for the Bay of Bengal. Methods: Holland (1980), Audusse and others (2004), Garratt (1977), Powell and others (2003). An AI assistant (Claude) helped with parts of the code and writing; all results come from running the code here.
