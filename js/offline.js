/* SurgeLab - offline.js: register the service worker that keeps the site working without a connection. */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('offline-sw.js').catch(() => { /* offline mode is optional */ }); });
}
