// App et affiches : copie locale d'abord. Changer APP à chaque version publiée.
const APP = 'app-v17', IMG = 'img-v1', MAX_IMG = 900;
const SHELL = ['./', 'style.css', 'app.js', 'manifest.webmanifest', 'fonts/outfit.woff2', 'fonts/jost.woff2', 'fonts/instrument.woff2', 'fonts/gloock.woff2', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (/^(app|img)-/.test(k) && k !== APP && k !== IMG) await caches.delete(k);
  await self.clients.claim();
})()));
async function shell(req) { // la copie locale s'ouvre tout de suite ; une nouvelle version arrive avec un nouveau sw.js
  const c = await caches.open(APP), hit = await c.match(req.mode === 'navigate' ? './' : req, { ignoreSearch: true });
  return hit || fetch(req);
}
let writes = 0;
async function keep(url, r) { // en arrière-plan : l'affiche n'attend jamais l'enregistrement
  try {
    const c = await caches.open(IMG);
    await c.put(url, r);
    if (writes++ % 60) return;
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_IMG))) await c.delete(k);
  } catch { /* stockage plein : l'image s'affiche quand même */ }
}
async function image(e) {
  const url = e.request.url, hit = await caches.match(url, { cacheName: IMG });
  if (hit) return hit;
  let r;
  try { r = await fetch(url, { mode: 'cors', credentials: 'omit' }); } catch { return fetch(e.request); }
  if (r.ok) e.waitUntil(keep(url, r.clone()));
  return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.href.startsWith(new URL('heures/', self.registration.scope).href)) return; // autre application, avec son propre sw.js
  if (u.origin === location.origin) e.respondWith(shell(e.request));
  else if (u.hostname === 'image.tmdb.org') e.respondWith(image(e));
});
