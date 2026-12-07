/*
 * SurgeLab - runner.js
 * Starts simulations in Web Workers (fast, keeps the page responsive) or, where workers are not
 * allowed (a page opened from disk), on the main thread in small chunks. Same callbacks either way.
 *   start(sc, onFrame, onDone, opt)  one run; onFrame gets { t, eta } every 15 model minutes
 *   pool(list, onDone, onProgress)   many runs, spread over several workers (the forecast)
 */
(function (root) {
  'use strict';
  let nextId = 1, workerOk = null;

  function mainThread(sc, onFrame, onDone, opt) {
    const run = new root.SLScenario.Run(root.SL_GRIDS[sc.region], sc);
    const every = opt && opt.frames === false ? 0 : 900;
    let t = 0, stop = false;
    function chunk() {
      if (stop) return;
      try { step(); } catch (err) { stop = true; if (opt && opt.onError) opt.onError(err); }
    }
    function step() {
      const t0 = performance.now();
      // advance in 15-minute pieces for about 30 ms, then let the page breathe
      do {
        t += every || 1800;
        run.advance(t);
        if (every) onFrame({ t: run.m.t, eta: run.snapshot() });
        else if (onFrame) onFrame({ t: run.m.t });
      } while (!run.done && performance.now() - t0 < 30);
      if (run.done) {
        onDone({ etaMax: run.etaMax, depthMax: run.depthMax, summary: run.summary(), gauges: run.gauges, tLand: run.tLand, tEnd: run.tEnd });
      } else setTimeout(chunk, 0);
    }
    setTimeout(chunk, 0);
    return { cancel() { stop = true; } };
  }

  function start(sc, onFrame, onDone, opt) {
    opt = opt || {};
    if (workerOk !== false && typeof Worker !== 'undefined') {
      try {
        const w = new Worker('js/sim-worker.js');
        const id = nextId++;
        let alive = false, fellBack = false, h = null, cancelled = false;
        const fallback = () => {
          if (fellBack || alive || cancelled) return;
          fellBack = true; workerOk = false;
          try { w.terminate(); } catch (e) { /* already gone */ }
          h = mainThread(sc, onFrame, onDone, opt);
        };
        w.onerror = ev => {
          if (ev && ev.preventDefault) ev.preventDefault();
          if (!alive) fallback();
          else if (!cancelled) { cancelled = true; try { w.terminate(); } catch (e) { /* gone */ } if (opt.onError) opt.onError(ev); }
        };
        w.onmessage = e => {
          const m = e.data;
          if (cancelled) return;
          if (m.type === 'ready') { alive = true; workerOk = true; return; }
          alive = true;
          if (m.type === 'frame' || m.type === 'progress') { if (onFrame) onFrame(m); }
          else if (m.type === 'done') { onDone(m); w.terminate(); }
        };
        w.postMessage({ cmd: 'run', id, sc, frames: opt.frames !== false });
        // the worker says "ready" as soon as its scripts load; if it never does, run here instead
        setTimeout(() => { if (!alive) fallback(); }, 8000);
        return { cancel() { cancelled = true; if (h) h.cancel(); try { w.terminate(); } catch (e) { /* gone */ } } };
      } catch (e) { workerOk = false; }
    }
    return mainThread(sc, onFrame, onDone, opt);
  }

  // Many runs at once: up to `n` workers in parallel (fewer on small devices).
  function pool(list, onDone, onProgress) {
    const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
    // phones get at most 3 workers so they don't overheat or run out of memory
    const phone = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    const n = Math.max(1, Math.min(list.length, cores > 2 ? cores - 1 : 1, phone ? 3 : 6));
    let next = 0, stopped = false;
    const live = new Set(), prog = new Array(list.length).fill(0);
    function launch() {
      if (stopped || next >= list.length) return;
      const i = next++;
      const h = start(list[i], m => { prog[i] = m.t; if (onProgress) onProgress(prog); }, res => {
        live.delete(h); prog[i] = res.tEnd;
        if (!stopped) { onDone(i, res); if (onProgress) onProgress(prog); launch(); }
      }, { frames: false });
      live.add(h);
    }
    for (let q = 0; q < n; q++) launch();
    return { workers: n, cancel() { stopped = true; live.forEach(h => h.cancel()); live.clear(); } };
  }

  root.SLRunner = { start, pool };
})(typeof self !== 'undefined' ? self : this);
