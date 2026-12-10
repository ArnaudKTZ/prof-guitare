// Service worker minimal : cache-first pour un usage hors-ligne.
const CACHE = 'guitare-v11';
// Le numéro ?v= des fichiers dans index.html doit suivre celui du cache (évite de mélanger
// une nouvelle page avec une ancienne feuille de style gardée par le navigateur).
const ASSETS = [
  'index.html',
  'style.css?v=11',
  'data.js?v=11',
  'app.js?v=11',
  'prof.js?v=11',
  'manifest.webmanifest',
  'icon.svg'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first : toujours la dernière version quand on est en ligne,
// le cache ne sert qu'en secours (hors-ligne).
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request).then(hit => hit || caches.match('index.html')))
  );
});
