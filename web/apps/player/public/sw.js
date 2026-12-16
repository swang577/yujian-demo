/*
 * Offline fallback and build assets only. Pages, API/BFF responses, RSC payloads, media and anything
 * else that may be personal always go to the network and are never stored.
 */
/* global self, caches, Request, Response */
const PREFIX = 'ayd-player-';
const CACHE = `${PREFIX}v1`;
const OFFLINE = '/offline.html';
const ASSETS = '/_next/static/';
const LIMIT = 150;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Only responses the server marks immutable (hashed production files; never the dev server's). */
function storable(response) {
  const control = response.headers.get('cache-control') || '';
  return response.status === 200 && /\bimmutable\b/.test(control) && !/no-store|private/.test(control);
}

async function asset(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (storable(response)) {
    await cache.put(request, response.clone());
    const keys = (await cache.keys()).filter((k) => new URL(k.url).pathname.startsWith(ASSETS));
    await Promise.all(keys.slice(0, Math.max(0, keys.length - LIMIT)).map((k) => cache.delete(k)));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE)) || Response.error()));
  } else if (url.pathname.startsWith(ASSETS)) {
    event.respondWith(asset(request));
  }
});
