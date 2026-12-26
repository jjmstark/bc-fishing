// Keeps the app and its saved DFO data available with no signal. Network first, saved copy second.
const NAME = 'bcfish-1';
const FILES = ['./', 'index.html', 'css/app.css', 'lib/leaflet.css', 'lib/leaflet.js', 'js/geo.js', 'js/rules.js', 'js/feeds.js', 'js/app.js', 'icon.png', 'manifest.webmanifest', 'data/zones.json', 'data/closures.json', 'data/stations.json', 'data/rules.json', 'data/notices.json', 'data/insights.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== NAME && x !== 'tiles').map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(NAME).then(x => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  else if (u.hostname === 'server.arcgisonline.com') e.respondWith(caches.open('tiles').then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { c.put(e.request, r.clone()).then(() => c.keys()).then(k => k.slice(0, Math.max(0, k.length - 500)).forEach(x => c.delete(x))).catch(() => {}); return r; })));
});
