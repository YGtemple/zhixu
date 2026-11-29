/* 离线优先 Service Worker：预缓存应用外壳，静态资源缓存优先，网络回退缓存。 */
const CACHE = 'zhixu-v8';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-192.png',
  './assets/icon-maskable-512.png',
  './css/base.css',
  './css/components.css',
  './css/views.css',
  './css/responsive.css',
  './js/app.js',
  './js/core/constants.js',
  './js/core/date.js',
  './js/core/escape.js',
  './js/core/seed.js',
  './js/core/focus.js',
  './js/core/bridge.js',
  './js/core/reminder-ids.js',
  './js/core/reminder-reconciler.js',
  './js/core/paging.js',
  './js/logic/recurrence.js',
  './js/logic/nlp.js',
  './js/logic/tasks.js',
  './js/logic/io.js',
  './js/state/persistence.js',
  './js/state/store.js',
  './js/ai/client.js',
  './js/views/dom.js',
  './js/views/render.js',
  './js/views/ui.js'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
