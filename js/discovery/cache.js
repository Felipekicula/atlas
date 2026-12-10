// ATLAS — Descoberta (Fase F): cache DESCARTÁVEL de respostas externas (D-V2-47).
// Separado dos dados do usuário: usa a Cache Storage do navegador (não o IndexedDB), com nome por banco
// (produção e homologação isoladas) e prefixo diferente do cache do service worker. Pode ser apagado a qualquer momento.

/** Validade por tipo de informação. Informações temporais duram menos que as permanentes. */
export const TTL = {
  city: 30 * 864e5,        // coordenadas da cidade
  places: 7 * 864e5,       // atrações permanentes
  images: 30 * 864e5,      // créditos e licenças de imagens
  hours: 864e5,            // informações de funcionamento (reservado; nenhum provedor atual fornece)
  events: 3 * 36e5,        // eventos
  news: 3 * 36e5,          // notícias
};
export const MAX_ENTRIES = 150;

/** Armazenamento em memória (testes e navegadores sem Cache Storage). */
export function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
    async put(k, v) { m.set(k, structuredClone(v)); },
    async del(k) { m.delete(k); },
    async keys() { return [...m.keys()]; },
    async clear() { m.clear(); },
  };
}

/** Cache Storage: chaves viram URLs locais fictícias que nunca são requisitadas à rede. */
export function cacheStorageStore(name) {
  const base = `${globalThis.location?.origin || 'http://localhost'}/__atlas-descoberta__/`;
  const open = () => globalThis.caches.open(name);
  return {
    async get(k) { const r = await (await open()).match(base + encodeURIComponent(k)); return r ? r.json() : null; },
    async put(k, v) { await (await open()).put(base + encodeURIComponent(k), new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })); },
    async del(k) { await (await open()).delete(base + encodeURIComponent(k)); },
    async keys() { return (await (await open()).keys()).map(r => decodeURIComponent(r.url.slice(base.length))); },
    async clear() { await globalThis.caches.delete(name); },
  };
}

export function createCache({ store = memoryStore(), now = () => Date.now() } = {}) {
  return {
    /** { data, at, fresh, ageMs } ou null. Expirado continua legível (uso offline sinalizado), mas fresh=false. */
    async get(key) {
      try {
        const e = await store.get(key);
        if (!e || typeof e.at !== 'number') return null;
        return { data: e.data, at: e.at, fresh: now() - e.at < e.ttl, ageMs: now() - e.at };
      } catch { return null; }
    },
    async set(key, data, ttl) { try { await store.put(key, { at: now(), ttl, data }); } catch { /* cota cheia: segue sem cache */ } },
    /** Remove entradas vencidas há mais de 7 dias além da validade e mantém no máximo MAX_ENTRIES. */
    async purge({ maxEntries = MAX_ENTRIES } = {}) {
      try {
        const rows = [];
        for (const k of await store.keys()) { const e = await store.get(k); if (!e || now() - e.at > e.ttl + 7 * 864e5) await store.del(k); else rows.push([k, e.at]); }
        rows.sort((a, b) => b[1] - a[1]);
        for (const [k] of rows.slice(maxEntries)) await store.del(k);
        return Math.min(rows.length, maxEntries);
      } catch { return 0; }
    },
    clear: () => store.clear(),
    count: async () => { try { return (await store.keys()).length; } catch { return 0; } },
  };
}
