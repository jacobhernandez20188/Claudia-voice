// CLAUDIA service worker — makes her live on Jacob's phone.
// Installable, offline-capable, fast: the app shell is cached on first
// visit, so she opens instantly and keeps working without a connection.
// Version the cache on every release so updates always flow through.
// Never caches her brain or voice APIs (cross-origin) — only her own pages.
// v56 — THE FIRST: cache bump only (claudia-v55 → claudia-v56) + mind/index.html
// joins CORE. Live data (.json, capri/, heartbeat/) stays network-only
// (v53 rule), so her loop readout and dispatch are always fresh, never
// stale-as-live. /dispatch is a cross-origin GET to her Worker — the fetch
// handler only touches same-origin GETs, so her decisions can never be
// served from the cache.
const CACHE = 'claudia-v56';
const CORE = ['./', './index.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png', './assets/claudia-portrait.jpg', './first-words.mp3', './alien/index.html', './mind/index.html'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // her brain/voice live elsewhere
  /* v53: live data is network-only — never read from the cache, never
     written to it. A stale heartbeat.json or capri/*.json served as if
     live would lie to him about her health; offline, the fetch fails
     and the app answers STANDBY honestly, as designed. */
  if (/\.json$/i.test(url.pathname) || url.pathname.indexOf('/capri/') !== -1 || url.pathname.indexOf('/heartbeat/') !== -1) return;
  e.respondWith(caches.match(e.request).then(function (hit) {
    if (hit) return hit;
    return fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () { return caches.match('./index.html'); });
  }));
});
