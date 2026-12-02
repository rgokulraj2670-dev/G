/* JARVIS 2.0 - offline app-shell and safe runtime caching.
 * Network APIs (weather, geocoding and AI) are deliberately never cached.
 */
'use strict';

const SW_VERSION = 'jarvis-v2.2.0';
const APP_CACHE = `${SW_VERSION}-app`;
const RUNTIME_CACHE = `${SW_VERSION}-runtime`;
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json',
  './assets/favicon-32.png',
  './assets/favicon.ico',
  './assets/apple-touch-icon.png',
  './assets/app-icon-192.png',
  './assets/app-icon-512.png',
  './assets/weather-globe-art.png'
];

const RUNTIME_HOSTS = new Set([
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'storage.googleapis.com',
  'threejs.org',
  'raw.githubusercontent.com'
]);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    // Install should not fail completely if one optional asset is unavailable.
    await Promise.all(APP_SHELL.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await cache.put(url, response);
      } catch (error) {
        console.warn('[JARVIS SW] Could not precache:', url, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([APP_CACHE, RUNTIME_CACHE]);
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => keep.has(key) ? Promise.resolve() : caches.delete(key)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(APP_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put('./index.html', response.clone());
    return response;
  } catch (error) {
    return (await cache.match(request)) ||
      (await cache.match('./index.html')) ||
      Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin === self.location.origin) {
    // Do not cache dynamic API-style requests or query-string responses.
    if (request.mode === 'navigate') {
      event.respondWith(networkFirstNavigation(request));
      return;
    }
    if (url.search) return;

    // Network first, so a new version of the app shows up right away when online.
    // The cache is only the fallback for offline use.
    event.respondWith((async () => {
      const cache = await caches.open(APP_CACHE);
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (response && response.ok) await cache.put(request, response.clone());
        return response;
      } catch (error) {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  // Cache static libraries, fonts, textures and ML model assets only.
  // Weather/geocoding/AI API responses remain network-only and fresh.
  if (RUNTIME_HOSTS.has(url.hostname) &&
      ['script', 'style', 'image', 'font', 'worker'].includes(request.destination)) {
    event.respondWith(cacheFirst(request));
  }
});
