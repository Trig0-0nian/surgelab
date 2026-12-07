/* SurgeLab - sim-worker.js: runs scenarios off the main thread and streams frames back. One run at a time. */
importScripts('sw.js', 'storm.js', 'scenario.js');
self.postMessage({ type: 'ready' });
self.onmessage = e => {
  const msg = e.data;
  if (msg.cmd !== 'run') return;
  const region = String(msg.sc.region || 'bengal').replace(/[^a-z]/g, '');
  if (!self.SL_GRIDS || !self.SL_GRIDS[region]) importScripts('data/grid-' + region + '.js');
  const run = new self.SLScenario.Run(self.SL_GRIDS[region], msg.sc);
  const every = msg.frames === false ? 0 : 900; // a frame every 15 model minutes, or none (forecast members)
  let t = 0;
  while (!run.done) {
    t += every || 3 * 3600;
    run.advance(t);
    if (every) {
      const eta = run.snapshot();
      self.postMessage({ id: msg.id, type: 'frame', t: run.m.t, eta }, [eta.buffer]);
    } else self.postMessage({ id: msg.id, type: 'progress', t: run.m.t });
  }
  const etaMax = run.etaMax, depthMax = run.depthMax;
  self.postMessage({
    id: msg.id, type: 'done', etaMax, depthMax, summary: run.summary(),
    gauges: run.gauges.map(g => ({ t: g.t, eta: g.eta })), tLand: run.tLand, tEnd: run.tEnd
  }, [etaMax.buffer, depthMax.buffer]);
};
