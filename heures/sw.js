// Copie locale d'abord : l'app s'ouvre sans réseau. Changer APP à chaque version publiée.
// Le cache est partagé avec la cinémathèque (même domaine) : ne toucher qu'aux noms « heures- ».
const APP = 'heures-v1';
const SHELL = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', '../fonts/instrument.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('heures-') && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(APP);
    return await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }) || fetch(e.request);
  })());
});
