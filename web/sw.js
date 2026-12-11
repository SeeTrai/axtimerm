// SPDX-License-Identifier: AGPL-3.0-only

// The service worker (phase 6, P6.7): keeps the app opening on weak or lost event Wi-Fi.
// vite.config.js builds it into dist/sw.js and fills in the version and the precache list (the app
// shell: index.html and the entry's scripts and styles).
//
// - App files under /assets/ have hashed names: cache first, kept once fetched.
// - Pages (navigations): network first, the cached shell when offline.
// - A few public API reads the results screens use: network first, the last answer when
//   offline. Nothing else under /api is cached (no member details on a shared laptop), and
//   socket.io is never touched.

const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = `axtime-shell-${VERSION}`;
const ASSETS = 'axtime-assets';
const API = 'axtime-api';

/**
 * Public reads the results, runs and display screens make, and the club and event pages on the
 * way to them (an installed app opens at /). Only reads that answer everyone the same: the
 * entry list is not here, because a registrar gets the full records from the same URL and a
 * cached copy would outlive their login.
 */
const CACHED_API = [
  /^\/api\/v1\/clubs$/,
  /^\/api\/v1\/clubs\/\d+\/events$/,
  /^\/api\/v1\/events\/\d+$/,
  /^\/api\/v1\/events\/\d+\/runs$/,
  /^\/api\/v1\/events\/\d+\/combined$/,
  /^\/api\/v1\/events\/\d+\/course-map$/,
  /^\/api\/v1\/clubs\/\d+\/seasons$/,
  /^\/api\/v1\/seasons\/\d+\/standings$/,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('axtime-shell-') && key !== SHELL)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/**
 * @param {Request} request
 * @param {string} cacheName
 * @param {Request | string} [fallback] What to answer from the cache when offline.
 * @param {(response: Response) => boolean} [keep] Which answers to keep (all ok ones by default).
 */
async function networkFirst(request, cacheName, fallback = request, keep = () => true) {
  try {
    const response = await fetch(request);
    if (
      response.ok &&
      keep(response) &&
      !/no-store/.test(response.headers.get('cache-control') ?? '')
    ) {
      const cache = await caches.open(cacheName);
      await cache.put(fallback, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await caches.match(fallback);
    if (cached) return cached;
    throw err;
  }
}

/** @param {Request} request */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(ASSETS);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/socket.io/')) return;
  // Downloads (exports) are navigations too; they go to the network as usual.
  if (request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    // Only an HTML answer may become the offline shell (opening /icon-192.png in a tab is a
    // navigation too).
    event.respondWith(
      networkFirst(request, SHELL, '/index.html', (r) =>
        (r.headers.get('content-type') ?? '').startsWith('text/html'),
      ),
    );
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (CACHED_API.some((re) => re.test(url.pathname))) {
    event.respondWith(networkFirst(request, API));
  }
});
