'use strict';
// Service Worker do nano-app. Suba CACHE_VERSION a cada release para renovar o pré-cache offline.
const CACHE_VERSION = 'nano-app-v4';
const PRECACHE = [
  './', './index.html', './nano-water.html', './nano-weight.html', './nano-meds.html', './nano-pdv.html',
  './manifest.webmanifest', './manifest-water.webmanifest', './manifest-weight.webmanifest', './manifest-meds.webmanifest', './manifest-pdv.webmanifest',
  './icons/index-192.png', './icons/index-512.png', './icons/index-maskable-512.png', './icons/apple-touch-icon-index.png',
  './icons/water-192.png', './icons/water-512.png', './icons/water-maskable-512.png', './icons/apple-touch-icon-water.png',
  './icons/weight-192.png', './icons/weight-512.png', './icons/weight-maskable-512.png', './icons/apple-touch-icon-weight.png',
  './icons/meds-192.png', './icons/meds-512.png', './icons/meds-maskable-512.png', './icons/apple-touch-icon-meds.png',
  './icons/pdv-192.png', './icons/pdv-512.png', './icons/pdv-maskable-512.png', './icons/apple-touch-icon-pdv.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Rede primeiro, cache como reserva: evita servir HTML velho quando há conexão.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') return cache.match('./index.html');
    return Response.error();
  }
}
