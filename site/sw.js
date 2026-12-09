// PRJ Logistics: lets the site open like an app and keep working when the signal drops.
// Stops + Skaner (the van apps) open from the phone straight away with no signal: pages, map/scanner libraries and
// the street-map pieces you have looked at are kept on the phone. Nothing waits more than a few seconds for the internet.
const CACHE = 'prj-v14', LIB = 'prj-lib-v1', TILES = 'prj-tiles-v1', MAX_TILES = 3000;
const SHELL = ['./', 'index.html', 'privacy.html', 'track.html', 'insurance.html', 'deliveries.html', 'manifest.webmanifest', 'icon-192-v2.png',
  'stops.html', 'skaner.html', 'stops.webmanifest', 'skaner.webmanifest', 'prj-logistics-logo.webp'];
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdn.jsdelivr.net/npm/leaflet.gridlayer.googlemutant@0.14.1/dist/Leaflet.GoogleMutant.js',
  'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@v5.1.1/dist/worker.min.js'
];
const LIB_HOSTS = /^(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|tessdata\.projectnaptha\.com)$/;
const TILE_HOSTS = /^(tile\.openstreetmap\.org|[abc]\.tile\.openstreetmap\.org|server\.arcgisonline\.com)$/;
const NO_SIGNAL = '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>No signal</title>' +
  '<body style="font:18px system-ui,sans-serif;background:#0E1726;color:#fff;display:grid;place-items:center;min-height:90vh;text-align:center;margin:0;padding:20px">' +
  '<div><div style="font-size:48px">📴</div><b>No signal</b><p style="color:#c9d3df">This page has not been saved on the phone yet.<br>Open it once with good signal or Wi-Fi – after that it works offline.</p>' +
  '<button onclick="location.reload()" style="font:600 18px system-ui;background:#77B72B;border:0;border-radius:12px;padding:14px 26px">Try again</button></div>';
// one missing file must not stop the rest being saved
const keep = (name, urls, mode) => caches.open(name).then(c => Promise.all(urls.map(u =>
  fetch(u, mode ? { mode } : {}).then(r => (r.ok ? c.put(u, r) : null)).catch(() => null))));

self.addEventListener('install', e => {
  e.waitUntil(Promise.all([keep(CACHE, SHELL), keep(LIB, LIBS, 'cors')]).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => ![CACHE, LIB, TILES].includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try { const c = await caches.open(TILES), ks = await c.keys(); for (let i = 0; i < ks.length - MAX_TILES; i++) await c.delete(ks[i]); } finally { trimming = false; }
}
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  // map/scanner libraries and fonts: from the phone first (they never change at a fixed version)
  if (LIB_HOSTS.test(u.hostname)) {
    e.respondWith(caches.match(r, { ignoreVary: true }).then(m => m || fetch(r).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(LIB).then(c => c.put(r, copy)); }
      return res;
    })));
    return;
  }
  // street map / satellite pieces: from the phone if seen before, otherwise download and keep
  if (TILE_HOSTS.test(u.hostname)) {
    e.respondWith(caches.open(TILES).then(c => c.match(r).then(m => m || fetch(r).then(res => {
      if (res.ok) { c.put(r, res.clone()).then(trimTiles); }
      return res;
    }).catch(() => new Response('', { status: 504 })))));
    return;
  }
  if (u.origin !== location.origin) return;   // our server, address search, Google: always live
  // our own pages: try the internet for 3.5 s (so updates show up), otherwise open the copy on the phone at once
  e.respondWith((async () => {
    const saved = await caches.match(r, { ignoreSearch: r.mode === 'navigate' });
    const net = fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
      return res;
    });
    if (!saved) {
      if (r.mode !== 'navigate') return net.catch(() => Response.error());
      // page never opened before and the signal is too weak: after 12 s show a short "no signal" page instead of loading for ever
      const slow = new Promise(res => setTimeout(() => res(new Response(NO_SIGNAL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })), 12000));
      return Promise.race([net.catch(() => caches.match('index.html').then(m => m || new Response(NO_SIGNAL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))), slow]);
    }
    net.catch(() => {});
    return Promise.race([net.catch(() => saved), new Promise(res => setTimeout(() => res(saved), 3500))]);
  })());
});

// Phone notifications for the office (turned on with the bell in the admin panel)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: 'PRJ Logistics', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'PRJ Logistics', {
    body: d.body || '', icon: 'admin-icon-192.png', badge: 'admin-icon-192.png', tag: 'prj-' + Date.now(), data: { url: d.url || 'admin.html' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || 'admin.html', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.indexOf('admin.html') >= 0 && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return clients.openWindow(url);
  }));
});
