/*
 * Service Worker von Eryvath (PWA): Spiel ohne Netz starten.
 * - bundle/ (Name enthält Prüfsumme, ändert sich nie): zuerst aus dem Zwischenspeicher
 * - alles andere (Seite, Manifest, Grafiken): zuerst aus dem Netz, damit neue Builds und neue Grafiken sofort gelten;
 *   der Zwischenspeicher springt nur ohne Netz ein.
 * Welche Dateien offline bereitliegen sollen, meldet die Seite nach dem Laden (src/app/Pwa.ts).
 */
const CACHE = 'eryvath-v1';
const SCOPE = self.registration.scope;
const MATCH = { ignoreVary: true };

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith('eryvath-') && k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);

/** Schlüssel im Zwischenspeicher: ohne ?…; die Startseite immer unter der Ordneradresse. */
function keyOf(req) {
  const u = new URL(req.url);
  u.search = '';
  u.hash = '';
  return req.mode === 'navigate' || u.href === `${SCOPE}index.html` ? SCOPE : u.href;
}

async function store(key, res) {
  if (res.status !== 200) return;
  const copy = res.clone();
  await (await caches.open(CACHE)).put(key, copy).catch(() => undefined); // Speicher voll: Spiel läuft trotzdem
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  const key = keyOf(req);
  const immutable = key.startsWith(`${SCOPE}bundle/`);
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (immutable) {
        const hit = await cache.match(key, MATCH);
        if (hit) return hit;
      }
      try {
        const res = req.mode === 'navigate' ? await fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : await fetch(req);
        e.waitUntil(store(key, res.clone()));
        return res;
      } catch (err) {
        const hit = await cache.match(key, MATCH);
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data?.type !== 'offline') return;
  const urls = e.data.urls.filter((u) => u.startsWith(SCOPE));
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const wanted = new Set(urls);
      const have = new Set();
      for (const r of await cache.keys()) {
        // Alte Programmstände und nicht mehr benutzte Grafiken entfernen
        if (/\/bundle\/[^/]+\.(js|css)$|\/assets\/.+\.(png|webp)$/.test(r.url) && !wanted.has(r.url)) await cache.delete(r);
        else have.add(r.url);
      }
      const todo = [...wanted].filter((u) => !have.has(u));
      const worker = async () => {
        for (let u = todo.shift(); u; u = todo.shift()) {
          const res = await fetch(u).catch(() => null);
          if (res) await store(u, res);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      e.source?.postMessage({ type: 'offlineReady' });
    })(),
  );
});
