// Guarda la interfaz para que abra sin conexión; las búsquedas siempre van a las fuentes públicas en vivo.
const CACHE = 'verificador-v2';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'apellidos.json', 'manifest.json', 'lib/leaflet.js', 'lib/leaflet.css',
  'lib/images/marker-icon.png', 'lib/images/marker-shadow.png', 'lib/images/layers.png', 'lib/images/layers-2x.png', 'icons/icon-192.png', 'icons/favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return; // datos en vivo: no se guardan
  // Red primero (para tener siempre la última versión), caché si no hay conexión
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
