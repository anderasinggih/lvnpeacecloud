const SHELL_CACHE = 'lvn-cloud-shell-v7';
const THUMB_CACHE = 'lvn-cloud-thumbs-v1';
const MAX_CACHED_THUMBS = 1800;
const SHELL = ['/', '/manifest.webmanifest', '/icon-dark.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (e.data && e.data.type === 'CLEAR_THUMB_CACHE') {
    e.waitUntil(caches.delete(THUMB_CACHE));
  }
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== THUMB_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimThumbCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_THUMBS) return;
  const excess = keys.length - Math.floor(MAX_CACHED_THUMBS * 0.85);
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

let writesSinceTrim = 0;

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname === '/auth/logout') {
    caches.delete(THUMB_CACHE).catch(() => {});
    return;
  }
  if (e.request.method !== 'GET') return;

  if (url.pathname.startsWith('/api/files/') && url.pathname.endsWith('/thumbnail')) {
    e.respondWith(
      caches.open(THUMB_CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        const resp = await fetch(e.request);
        if (resp.ok && resp.status === 200) {
          cache.put(e.request, resp.clone()).catch(() => {});
          writesSinceTrim++;
          if (writesSinceTrim >= 80) {
            writesSinceTrim = 0;
            trimThumbCache(cache).catch(() => {});
          }
        }
        return resp;
      })
    );
    return;
  }

  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/s/')) {
    return;
  }
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request).then((r) => r || caches.match('/')))
  );
});
