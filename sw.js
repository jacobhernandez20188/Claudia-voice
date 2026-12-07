// CLAUDIA service worker — makes her live on Jacob's phone.
// Installable, offline-capable, fast: the app shell is cached on first
// visit, so she opens instantly and keeps working without a connection.
// Version the cache on every release so updates always flow through.
// Never caches her brain or voice APIs (cross-origin) — only her own pages.
// v70 — STT EAR + MIC DIAG: cache bump only (claudia-v69 → claudia-v70).
// The 4 inline H.264 clips ride inside index.html, so they cache with it.
// The 20 lazy clips are cross-origin Worker fetches — the fetch handler
// below returns early for them (cross-origin), so they are never cached
// here and never served stale; each cold open re-fetches them live.
// v62 — HER LIVING SPACE: app shell redesign — cache bump only (claudia-v61 → claudia-v63).
// v59.2 — deterministic greetings: cache bump only (claudia-v59 → claudia-v59.2). Worker-only change; the app badge follows the Worker.
// in CORE. The gate reads live files (inbox/queue/system/lessons) — those
// stay network-only (v53 rule), and there is no Worker call from this page
// at all, so nothing here can be served stale as live.
// v72 — CLIPS FIX: cache bump (claudia-v71 → claudia-v73). The 20 lazy
// clips now load DIRECT from the Worker /clips/ route (index.html HOST),
// cross-origin — the fetch handler below skips cross-origin requests,
// so they go straight to the Worker (Range 206 + CORS * verified live)
// and are deliberately NOT cached by this worker. App-shell caching
// below is unchanged; the 4 inline clips still ride inside index.html.
const CACHE = 'claudia-v75.1';
// v75 — FORCED UPDATE: the page may wake a waiting worker via SKIP_WAITING (message listener below). CACHE bump deferred to the integrator.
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

self.addEventListener('message', function (e) {
  // v75 — FORCED UPDATE: the page wakes a waiting worker directly
  // (postMessage {type:'SKIP_WAITING'}) instead of relying on the user
  // closing every tab. install already skipWaiting()s and activate
  // already clients.claim()s; this covers the waiting-worker case.
  if (e && e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});


/* v75 DIAGNOSTICS — answer the app's "which saved copy are you?" question
   with this worker's CACHE name, so the "How she's doing" readout can
   show the TRUE saved-app version (and say unknown if we never answer).
   Local message only — no network, no new route. */
self.addEventListener('message', function (e) {
  if (e && e.data && e.data.type === 'claudia-sw-version') {
    var payload = { type: 'claudia-sw-version', cache: CACHE };
    try {
      if (e.ports && e.ports[0]) { e.ports[0].postMessage(payload); return; }
    } catch (err) {}
    try { if (e.source) e.source.postMessage(payload); } catch (err2) {}
  }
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
  /* v75-REV — NETWORK-FIRST NAVIGATIONS: the old handler below was
     cache-first for EVERYTHING, so a frozen tab or an installed app
     that never re-checked kept serving the saved shell forever —
     Safari sat on V65 and the installed app on V73 while v74 was
     live on the server (Dec 6, 7:09-7:18 PM EST), and ?fresh=74
     changed nothing because the frozen surfaces never re-fetched at
     all. A navigation (the shell HTML: './', './index.html', any
     same-origin HTML page, including a ?fresh=NN URL) now goes to
     the NETWORK first and only falls back to the cache when the
     network fails, so a fresh shell always wins while she is online
     and the app still opens offline. A successful network fetch
     updates the cache with the fresh copy. Assets stay cache-first
     below (they are versioned by the CACHE name). */
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request).then(function (hit) {
        return hit || caches.match('./index.html');
      });
    }));
    return;
  }
  e.respondWith(caches.match(e.request).then(function (hit) {
    if (hit) return hit;
    return fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () { return caches.match('./index.html'); });
  }));
});
