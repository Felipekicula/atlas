// ATLAS — Descoberta (Fase F): orquestra provedores independentes, cache e falhas parciais.
// Cada provedor pode ser desativado/substituído sem afetar o restante. Falhas nunca impedem o app de abrir:
// a descoberta é carregada só quando usada, e erros viram avisos com o que estiver guardado.
import { createClient } from './net.js';
import { createCache, memoryStore, cacheStorageStore, TTL } from './cache.js';
import { dedupe } from './normalize.js';
import { wikipediaProvider } from './providers/wikipedia.js';
import { gdeltProvider, GDELT_MIN_INTERVAL_MS } from './providers/gdelt.js';

export const PROVIDERS = {
  wikipedia: { name: 'Wikipedia (pt) e Wikimedia Commons', kind: 'Atrações permanentes, coordenadas e imagens licenciadas', enabled: true },
  gdelt: { name: 'GDELT DOC 2.0', kind: 'Notícias e menções a eventos', enabled: true },
};

/**
 * deps: { fetch, now, online, sleep, cacheStore, enabled: { wikipedia, gdelt } }
 * Retorno de cada consulta: { items, at (ms), fromCache, stale, error? }.
 */
export function createDiscovery(deps = {}) {
  const now = deps.now || (() => Date.now());
  const enabled = { ...Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, v.enabled])), ...(deps.enabled || {}) };
  const base = { fetch: deps.fetch, now, online: deps.online, sleep: deps.sleep };
  const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const wikiClient = createClient(clean({ ...base, name: 'wikipedia', minIntervalMs: 300, timeoutMs: 12000 }));
  const gdeltClient = createClient(clean({ ...base, name: 'gdelt', minIntervalMs: GDELT_MIN_INTERVAL_MS, timeoutMs: 20000 }));
  const clock = () => new Date(now());
  const wiki = wikipediaProvider({ client: wikiClient, now: clock });
  const gdelt = gdeltProvider({ client: gdeltClient, now: clock });
  const cache = createCache({ store: deps.cacheStore || memoryStore(), now });

  /** Cache primeiro (se válido e não forçado); senão rede; se a rede falhar, devolve o guardado (mesmo vencido) com o erro. */
  async function cached(key, ttl, fetcher, { force = false } = {}) {
    const hit = await cache.get(key);
    if (hit?.fresh && !force) return { items: hit.data, at: hit.at, fromCache: true, stale: false };
    try {
      const items = await fetcher();
      await cache.set(key, items, ttl);
      return { items, at: now(), fromCache: false, stale: false };
    } catch (error) {
      if (error.code === 'aborted') throw error;
      if (hit) return { items: hit.data, at: hit.at, fromCache: true, stale: !hit.fresh, error };
      return { items: [], at: null, fromCache: false, stale: false, error };
    }
  }
  const off = provider => ({ items: [], at: null, fromCache: false, stale: false, error: { code: 'disabled', message: `${PROVIDERS[provider].name} está desativado.` } });
  const ck = (...p) => p.map(x => String(x ?? '').toLowerCase().trim()).join('|');

  async function resolveCity(name, opts = {}) {
    if (!enabled.wikipedia) return off('wikipedia');
    return cached(ck('city', name), TTL.city, () => wiki.resolveCity(name, opts), opts);
  }
  /** Atrações perto de um ponto; créditos de imagem buscados juntos e guardados com o resultado. */
  async function attractions(center, opts = {}) {
    if (!enabled.wikipedia) return off('wikipedia');
    const key = ck('places', center.lat?.toFixed(3), center.lng?.toFixed(3), center.radiusKm || 10);
    return cached(key, TTL.places, async () => {
      const raw = await wiki.nearby(center, opts);
      return dedupe(await images(raw, opts));
    }, opts);
  }
  async function search(params, opts = {}) {
    if (!enabled.wikipedia) return off('wikipedia');
    const key = ck('search', params.text, params.city);
    return cached(key, TTL.places, async () => dedupe(await images(await wiki.search(params, opts), opts)), opts);
  }
  async function images(raw, opts) {
    const files = raw.map(r => r.pendingImage?.file).filter(Boolean);
    let credit = {};
    if (files.length) {
      const key = ck('img', [...files].sort().join('|'));
      const hit = await cache.get(key);
      if (hit?.fresh) credit = hit.data;
      else {
        // Falha nos créditos não derruba a pesquisa: os resultados seguem sem imagem.
        try { credit = await wiki.credits(files, opts); await cache.set(key, credit, TTL.images); } catch (e) { if (e.code === 'aborted') throw e; credit = hit?.data || {}; }
      }
    }
    return wiki.withImages(raw, credit);
  }
  async function news(params, opts = {}) {
    if (!enabled.gdelt) return off('gdelt');
    return cached(ck('news', params.city), TTL.news, () => gdelt.news(params, opts), opts);
  }
  return {
    resolveCity, attractions, search, news, cache, enabled,
    status: () => ({ wikipedia: { ...wikiClient.state }, gdelt: { ...gdeltClient.state } }),
    purge: () => cache.purge(),
  };
}

/** Instância do navegador: cache descartável por banco (produção e homologação separadas). */
export function browserDiscovery(dbName) {
  const store = globalThis.caches ? cacheStorageStore(`descoberta:${dbName || 'atlas'}`) : memoryStore();
  return createDiscovery({ cacheStore: store });
}
