/**
 * sw.js - Service Worker for offline PWA operation
 */

const CACHE_NAME = 'manuscript-studio-v22';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './db.js',
  './editor.js',
  './sync-format.js',
  './fs-sync.js',
  './github-sync.js',
  './importer.js',
  './compiler.js',
  './zip-export.js',
  './find-replace.js',
  './inspector.js',
  './diff-snapshots.js',
  './typography.js',
  './guides.js',
  './manifest.json',
  './icon.svg',
  './user-guide.md',
  './github-sync-guide.md',
  './sync-architecture.md',
  './readme.md'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;

  // Network-first so local updates take effect immediately, falling back to cache offline
  event.respondWith(
    fetch(event.request).then((networkResponse) => {
      if (networkResponse && networkResponse.status === 200) {
        const responseClone = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseClone);
        });
      }
      return networkResponse;
    }).catch(() => {
      return caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
      });
    })
  );
});
