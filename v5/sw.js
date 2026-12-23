/*
 * Service Worker von Eryvath (PWA): Spiel ohne Netz starten.
 * - bundle/ (Prüfsumme im Namen) und Grafiken mit ?v=<Prüfsumme> ändern sich unter ihrer Adresse nie: zuerst aus dem
 *   Zwischenspeicher, ins Netz nur beim ersten Mal. Eine geänderte Grafik hat im Manifest eine neue Prüfsumme.
 * - alles andere (Seite, Manifest, Symbole): zuerst aus dem Netz, damit neue Builds und neue Grafiken sofort gelten;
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

/** Prüfsumme einer Grafik (tools/build-webp.mjs), sonst null */
function versionOf(href) {
  return href.startsWith(`${SCOPE}assets/`) ? new URL(href).searchParams.get('v') : null;
}

/** Schlüssel im Zwischenspeicher: ohne ?… (außer der Prüfsumme); die Startseite immer unter der Ordneradresse. */
function keyOf(req) {
  const u = new URL(req.url);
  const v = versionOf(u.href);
  u.search = v ? `?v=${v}` : '';
  u.hash = '';
  return req.mode === 'navigate' || u.href === `${SCOPE}index.html` ? SCOPE : u.href;
}

async function store(key, res) {
  if (res.status !== 200) return;
  const copy = res.clone();
  // Während einer Veröffentlichung kann noch das alte Bild kommen: nur ablegen, was zur Prüfsumme passt
  const v = versionOf(key);
  if (v) {
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-1', await res.clone().arrayBuffer()));
    if (![...sum].map((b) => b.toString(16).padStart(2, '0')).join('').startsWith(v)) return;
  }
  await (await caches.open(CACHE)).put(key, copy).catch(() => undefined); // Speicher voll: Spiel läuft trotzdem
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  const key = keyOf(req);
  const immutable = key.startsWith(`${SCOPE}bundle/`) || versionOf(key) !== null;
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
        const hit = (await cache.match(key, MATCH)) ?? (await cache.match(key, { ...MATCH, ignoreSearch: true }));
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
        if (/\/bundle\/[^/]+\.(js|css)$|\/assets\/.+\.(png|webp)(\?|$)/.test(r.url) && !wanted.has(r.url)) await cache.delete(r);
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
