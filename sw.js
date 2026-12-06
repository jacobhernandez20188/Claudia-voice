// CLAUDIA service worker — makes her live on Jacob's phone.
// Installable, offline-capable, fast: the app shell is cached on first
// visit, so she opens instantly and keeps working without a connection.
// Version the cache on every release so updates always flow through.
// Never caches her brain or voice APIs (cross-origin) — only her own pages.
// v70 — STT EAR + MIC DIAG: cache bump only (claudia-v69 → claudia-v70).
// The 4 inline H.264 clips ride inside index.html, so they cache with it.
// The 20 lazy clips in ./clips/ are same-origin GETs — the fetch handler
// below caches each one on its first fetch (never precached, never stale JSON).
// v62 — HER LIVING SPACE: app shell redesign — cache bump only (claudia-v61 → claudia-v63).
// v59.2 — deterministic greetings: cache bump only (claudia-v59 → claudia-v59.2). Worker-only change; the app badge follows the Worker.
// in CORE. The gate reads live files (inbox/queue/system/lessons) — those
// stay network-only (v53 rule), and there is no Worker call from this page
// at all, so nothing here can be served stale as live.
// v71 — THE EAR: cache bump (claudia-v70 → claudia-v71) + ear files in CORE.
const CACHE = 'claudia-v71';
// v65.1 — THE CODEC FIX: cache bump only (claudia-v64 → claudia-v65.1).
const CORE = ['./', './index.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png', './assets/claudia-portrait.jpg', './first-words.mp3', './alien/index.html', './mind/index.html', './gate/index.html', './measure.html', './stt-ear.js', './stt-worker.js', './stt-ear-worklet.js', './hybrid-echo.js', './stt/transformers.web.js'];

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
