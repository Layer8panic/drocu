/* Service worker: guscio dell'app sempre pronto, dati notturni freschi quando c'è rete, mappa già vista disponibile offline. */
const SHELL = 'drocu-__VERSION__', DATA = 'drocu-data', TILES = 'drocu-tiles', HOME = 'drocu-italia', MAX_TILES = 2500;
const FILES = [/*FILES*/];

addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./', ...FILES.filter((f) => f !== 'index.html').map((f) => `./${f}`)].map((u) => new Request(u, { cache: 'reload' })))).then(() => skipWaiting()));
});
addEventListener('activate', (e) => {
  // via anche le cache della prima versione (workbox, map-tiles)
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => ![SHELL, DATA, TILES, HOME].includes(n)).map((n) => caches.delete(n)))).then(() => clients.claim()));
});

/** Subito quello che c'è, e intanto si aggiorna. */
async function fresh(req, name, wait) {
  const c = await caches.open(name), old = await c.match(req, { ignoreVary: true });
  const net = fetch(req).then((r) => {
    if (r.ok) void c.put(req, r.clone());
    return r;
  });
  if (old) {
    wait(net.catch(() => {}));
    return old;
  }
  return net;
}
/** Voce e dati d'Italia: chi c'è c'è, si rinfrescano una volta alla settimana. */
async function keep(req) {
  const c = await caches.open(HOME), old = await c.match(req, { ignoreVary: true });
  if (old && Date.now() - Date.parse(old.headers.get('date') ?? 0) < 7 * 864e5) return old;
  return fetch(req).then((r) => {
    if (r.ok) void c.put(req, r.clone()).catch(() => {});
    return r.ok || r.status === 404 || !old ? r : old;
  }, (e) => {
    if (old) return old;
    throw e;
  });
}
let puts = 0;
async function tile(req) {
  const c = await caches.open(TILES), old = await c.match(req, { ignoreVary: true });
  if (old) return old;
  const r = await fetch(req);
  if (r.ok) {
    await c.put(req, r.clone()).catch(() => {});
    if (++puts % 200 === 0) {
      const k = await c.keys();
      await Promise.all(k.slice(0, Math.max(0, k.length - MAX_TILES)).map((x) => c.delete(x)));
    }
  }
  return r;
}

addEventListener('fetch', (e) => {
  const { request: q } = e, u = new URL(q.url);
  if (q.method !== 'GET') return;
  if (u.origin === location.origin && u.href.startsWith(registration.scope)) {
    if (/\/(voce|italia)\//.test(u.pathname)) return e.respondWith(keep(q));
    if (u.pathname.includes('/data/')) return e.respondWith(fresh(q, DATA, (p) => e.waitUntil(p)));
    return e.respondWith(caches.open(SHELL).then((c) => c.match(q.mode === 'navigate' ? './' : q, { ignoreSearch: true, ignoreVary: true })).then((r) => r ?? fetch(q)));
  }
  if (u.host === 'tiles.openfreemap.org') {
    // l'indice delle tessere cambia ogni settimana, le tessere no
    return e.respondWith(/\.pbf$/.test(u.pathname) ? tile(q) : fresh(q, TILES, (p) => e.waitUntil(p)));
  }
});
