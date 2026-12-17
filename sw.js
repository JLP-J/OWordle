// Keeps the game on the device, so it opens straight away and works without internet.
// You don't need to change this file when you push an update: raise the version at the top of index.html, and the game
// finds it and swaps these saved files itself (see UPDATES near the end of index.html).
// Only change it if a file is added to or removed from the list.
const CACHE = 'owordle';   // the same name as in index.html

const FILES = [
  './',
  'index.html',
  'manifest.json',
  'icon-180.png',
  'icon-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // 'reload': straight from GitHub, never an older copy the browser kept
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  // clear out the caches of older versions (owordle-v24 and before)
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('owordle') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.cache === 'no-store') return;   // the update check: always from the internet
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
