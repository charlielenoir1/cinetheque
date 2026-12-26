// App : réseau d'abord, copie locale hors ligne. Affiches : copie locale d'abord.
const APP = 'app-v12', IMG = 'img-v1', MAX_IMG = 900;
const SHELL = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'fonts/outfit.woff2', 'fonts/jost.woff2', 'fonts/instrument.woff2', 'fonts/gloock.woff2', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== APP && k !== IMG) await caches.delete(k);
  await self.clients.claim();
})()));
async function shell(req) {
  const c = await caches.open(APP);
  try {
    const r = await fetch(req);
    if (r.ok) await c.put(req, r.clone());
    return r;
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' && await c.match('./'));
    if (hit) return hit;
    throw err;
  }
}
async function image(req) {
  const c = await caches.open(IMG), hit = await c.match(req.url);
  if (hit) return hit;
  let r;
  try { r = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); } catch { return fetch(req); }
  if (r.ok) {
    try {
      await c.put(req.url, r.clone());
      const keys = await c.keys();
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_IMG))) await c.delete(k);
    } catch { /* stockage plein : l'image s'affiche quand même */ }
  }
  return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith(shell(e.request));
  else if (u.hostname === 'image.tmdb.org') e.respondWith(image(e.request));
});
