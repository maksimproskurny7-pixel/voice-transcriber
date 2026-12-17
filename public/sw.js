const CACHE = 'vt-dev';
const SHELL = ['/index.html', '/microphone.js', '/speech-models.json',
  '/manifest.json', '/icon-192.svg', '/icon-512.svg'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(path => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('vt-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!SHELL.includes(path) && path !== '/vosk-worker.js') return;
  // Do not wait for an unreachable network before drawing the saved page.
  event.respondWith((async () => {
    let cache;
    try {
      cache = await caches.open(CACHE);
      const cached = await cache.match(path);
      if (cached) return cached;
    } catch { /* Storage may be restricted in private tabs. */ }
    const response = await fetch(request);
    if (cache && response.ok) {
      event.waitUntil(cache.put(path, response.clone()).catch(() => {}));
    }
    return response;
  })());
});
