// ATLAS — service worker.
// Estratégia: precache versionado + cache-first, somente para os arquivos estáticos listados abaixo.
// - Nada é cacheado em tempo de execução: dados pessoais (IndexedDB) nunca vão para o cache.
// - Requisições de outros domínios (tiles do OpenStreetMap, Google Maps, ChatGPT) não são interceptadas.
// - A nova versão fica "esperando" até o usuário tocar em "Atualizar" (sem recarregar formulários abertos).
// - Ao ativar, remove só os caches antigos do ATLAS deste mesmo escopo (não toca em outros apps nem no IndexedDB).
const VERSION = '0.5.2+a5d55fdee1de';
const SCOPE = new URL(self.registration.scope).pathname;
const PREFIX = `atlas-static:${SCOPE}:`;
const CACHE = PREFIX + VERSION;

// Mantenha em sincronia com tools/build-dist.mjs (verificado por tests/unit/pwa.test.mjs).
const ASSETS = [
  'index.html',
  'manifest.webmanifest',
  'css/atlas.css',
  'js/app.js',
  'js/splash.js',
  'js/backup.js',
  'js/connect.js',
  'js/archive-ui.js',
  'js/finance-ui.js',
  'js/finance.js',
  'js/journey.js',
  'js/maps.js',
  'js/model.js',
  'js/money.js',
  'js/pwa.js',
  'js/store.js',
  'js/travel-ui.js',
  'js/explore-ui.js',
  'js/library.js',
  'js/discovery/index.js',
  'js/discovery/net.js',
  'js/discovery/cache.js',
  'js/discovery/normalize.js',
  'js/discovery/temporal.js',
  'js/discovery/rank.js',
  'js/discovery/providers/wikipedia.js',
  'js/discovery/providers/gdelt.js',
  'js/discovery/providers/agendas.js',
  'js/ui.js',
  'js/util.js',
  'vendor/leaflet/leaflet.js',
  'vendor/leaflet/leaflet.css',
  'vendor/leaflet/images/layers.png',
  'vendor/leaflet/images/layers-2x.png',
  'vendor/leaflet/images/marker-icon.png',
  'vendor/leaflet/images/marker-icon-2x.png',
  'vendor/leaflet/images/marker-shadow.png',
  'icons/atlas-192.png',
  'icons/atlas-512.png',
  'icons/atlas-maskable-512.png',
  'icons/atlas-apple-180.png',
  'icons/atlas-favicon-32.png',
  'icons/atlas-splash.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    // Mesmo nome de cache entre builds de desenvolvimento: remove entradas que saíram da lista (ex.: ícones antigos).
    const keep = new Set(ASSETS.map(u => new URL(u, self.registration.scope).href));
    const cur = await caches.open(CACHE);
    for (const req of await cur.keys()) if (!keep.has(req.url.split('?')[0])) await cur.delete(req);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'VERSION') event.source?.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;
  if (req.mode === 'navigate') {
    // Qualquer abertura do app (inclusive com #import=…) usa o index.html desta versão.
    event.respondWith(caches.match(new URL('index.html', self.registration.scope).href, { cacheName: CACHE }).then(r => r || fetch(req)));
    return;
  }
  event.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true }).then(r => r || fetch(req)));
});
