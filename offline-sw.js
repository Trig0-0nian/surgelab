/*
 * SurgeLab - offline-sw.js (a service worker; not to be confused with js/sw.js, the shallow-water solver)
 * Network first, cache as a fallback: online visitors always get the newest files, and once the site
 * has loaded it keeps working without a connection, which helps classrooms with patchy internet.
 */
const CACHE = 'surgelab-v3-1';
const CORE = ['./', 'index.html', 'method.html', 'teach.html', 'css/style.css', 'manifest.webmanifest', 'icons/icon-512.png',
  'js/sw.js', 'js/storm.js', 'js/scenario.js', 'js/coasts.js', 'js/runner.js', 'js/sim-worker.js', 'js/mapview.js', 'js/section.js',
  'js/view3d.js', 'js/hero.js', 'js/app.js', 'js/offline.js',
  'js/data/tide.js', 'js/data/hindcast.js', 'js/data/solver.js', 'js/data/world.js',
  'js/data/grid-bengal.js', 'js/data/grid-gulf.js', 'js/data/grid-sofala.js', 'js/data/grid-leyte.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  const same = url.origin === self.location.origin, font = /(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!same && !font) return;
  e.respondWith(fetch(r).then(res => {
    if (res && (res.ok || res.type === 'opaque')) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
