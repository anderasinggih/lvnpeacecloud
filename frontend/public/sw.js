const SHELL_CACHE = 'lvn-cloud-shell-v9';
const THUMB_CACHE = 'lvn-cloud-thumbs-v1';
const OFFLINE_CACHE = 'lvn-cloud-offline-v1';
const API_CACHE = 'lvn-cloud-api-v1';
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
  const keep = new Set([SHELL_CACHE, THUMB_CACHE, OFFLINE_CACHE, API_CACHE]);
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trimThumbCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_THUMBS) return;
  const excess = keys.length - Math.floor(MAX_CACHED_THUMBS * 0.85);
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

async function buildOfflineRangeResponse(request, cachedResp) {
  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) return cachedResp;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return cachedResp;

  const blob = await cachedResp.blob();
  const total = blob.size;
  if (total === 0) return cachedResp;

  let start = match[1] ? parseInt(match[1], 10) : 0;
  let end = match[2] ? parseInt(match[2], 10) : total - 1;
  if (!match[1] && match[2]) {
    start = Math.max(0, total - end);
    end = total - 1;
  }
  if (Number.isNaN(start) || Number.isNaN(end) || start >= total || start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }
  end = Math.min(end, total - 1);
  const sliced = blob.slice(start, end + 1);
  const headers = new Headers(cachedResp.headers);
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(sliced.size));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(sliced, { status: 206, statusText: 'Partial Content', headers });
}

let writesSinceTrim = 0;

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname === '/auth/logout') {
    Promise.all([
      caches.delete(THUMB_CACHE),
      caches.delete(OFFLINE_CACHE),
      caches.delete(API_CACHE),
    ]).catch(() => {});
    return;
  }
  if (e.request.method !== 'GET') return;

  if (url.pathname.startsWith('/api/files/') && url.pathname.endsWith('/stream')) {
    e.respondWith(
      caches.open(OFFLINE_CACHE).then(async (cache) => {
        const hit = await cache.match(e.request.url);
        if (hit) return buildOfflineRangeResponse(e.request, hit);
        return fetch(e.request);
      })
    );
    return;
  }

  if (url.pathname.startsWith('/api/files/') && url.pathname.endsWith('/thumbnail')) {
    e.respondWith(
      caches.open(THUMB_CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        if (hit) return hit;
        const offlineCache = await caches.open(OFFLINE_CACHE);
        const offHit = await offlineCache.match(e.request.url);
        if (offHit) return offHit;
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

  if (
    url.pathname === '/auth/status' ||
    url.pathname === '/api/accounts' ||
    url.pathname === '/api/files' ||
    url.pathname === '/api/files/counts'
  ) {
    e.respondWith(
      fetch(e.request)
        .then((resp) => {
          if (resp.ok && resp.status === 200) {
            const copy = resp.clone();
            caches.open(API_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.open(API_CACHE).then((c) => c.match(e.request)))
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
