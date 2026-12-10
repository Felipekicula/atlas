// ATLAS — Lugares salvos independentes de viagem (Fase F, D-V2-43).
// Dados PERMANENTES do usuário: ficam no store `meta` do IndexedDB (chave "library"), entram no backup completo
// e nunca se misturam com o cache descartável da descoberta. Sem novo store → sem migração de banco.
import { uid, clampStr, isValidDate, normText } from './util.js';
import { DISC_CATS, plainText, extUrl, validCoords, validISODate, IMAGE_HOSTS, titleKey } from './discovery/normalize.js';

export const LIBRARY_KEY = 'library';
export const MAX_SAVED = 5000;   // limite na criação/importação (nunca corte silencioso na normalização)
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const EXT = /^[A-Za-z0-9_.:\/-]{1,300}$/;

export function normSaved(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const lat = Number(r.lat), lng = Number(r.lng), xy = validCoords(lat, lng);
  const img = r.image && typeof r.image === 'object' ? r.image : null;
  const imgUrl = img ? extUrl(img.url, { https: true, hosts: IMAGE_HOSTS }) : '';
  const start = validISODate(r.start), end = validISODate(r.end);
  return {
    id: typeof r.id === 'string' && ID.test(r.id) ? r.id : uid(),
    kind: r.kind === 'event' ? 'event' : 'place',
    title: clampStr(r.title, 150) || 'Sem título',
    cat: Object.hasOwn(DISC_CATS, r.cat) ? r.cat : 'other',
    description: clampStr(r.description, 400),
    city: clampStr(r.city, 80),
    address: clampStr(r.address, 200),
    lat: xy ? lat : null, lng: xy ? lng : null,
    start, end: start && end >= start ? end : start,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time || '') ? r.time : '',
    status: ['cancelled', 'postponed'].includes(r.status) ? r.status : null,
    sourceName: clampStr(r.sourceName, 80),
    sourceUrl: extUrl(r.sourceUrl),
    extId: typeof r.extId === 'string' && EXT.test(r.extId) ? r.extId : '',
    officialUrl: extUrl(r.officialUrl),
    ticketUrl: extUrl(r.ticketUrl),
    image: imgUrl && img.license ? { url: imgUrl, author: clampStr(img.author, 120), license: clampStr(img.license, 80), licenseUrl: extUrl(img.licenseUrl), page: extUrl(img.page) } : null,
    note: clampStr(r.note, 1000),
    savedAt: typeof r.savedAt === 'string' && !Number.isNaN(Date.parse(r.savedAt)) ? new Date(r.savedAt).toISOString() : new Date().toISOString(),
    fetchedAt: typeof r.fetchedAt === 'string' && !Number.isNaN(Date.parse(r.fetchedAt)) ? new Date(r.fetchedAt).toISOString() : '',
    visited: !!r.visited,
    visitedAt: r.visited && isValidDate(r.visitedAt) ? r.visitedAt : '',   // vazio = data não lembrada (sem inventar)
    manual: !!r.manual,
  };
}

export function normLibrary(raw) {
  const list = Array.isArray(raw?.places) ? raw.places : [];
  const seen = new Set(), places = [];
  for (const p of list) { const n = normSaved(p); if (seen.has(n.id)) continue; seen.add(n.id); places.push(n); }
  return { v: 1, places };
}

/** Já salvo? Mesmo id de origem, ou mesmo nome na mesma cidade. */
export const findSaved = (lib, r) => lib.places.find(p => (r.extId && p.extId === r.extId) || (titleKey(p.title) === titleKey(r.title) && titleKey(p.city) === titleKey(r.city || '')));

/** Resultado de descoberta → registro salvo, preservando a origem (fonte, id, consulta, imagem e licença). */
export function fromResult(r) {
  return normSaved({
    kind: r.kind === 'event' ? 'event' : 'place', title: r.title, cat: r.cat, description: r.description, city: r.city, address: r.address,
    lat: r.lat, lng: r.lng, start: r.start, end: r.end, time: r.time, status: r.status,
    sourceName: r.source?.name, sourceUrl: r.source?.url, extId: r.id, officialUrl: r.links?.official, ticketUrl: r.links?.tickets,
    image: r.image, fetchedAt: r.fetchedAt,
  });
}

export function addSaved(lib, rec) {
  const dup = findSaved(lib, rec);
  if (dup) return { added: false, item: dup };
  if (lib.places.length >= MAX_SAVED) throw new Error(`Limite de ${MAX_SAVED} lugares salvos atingido. Nada foi apagado.`);
  const item = normSaved(rec);
  lib.places.unshift(item);
  return { added: true, item };
}

/** Marca como visitado (data opcional; sem data = "data não informada"). Registrar visitas antigas não cria atividade. */
export function markVisited(lib, id, { date = '', note } = {}) {
  const p = lib.places.find(x => x.id === id);
  if (!p) throw new Error('Lugar não encontrado. Recarregue a página.');
  if (date && !isValidDate(date)) throw new Error('Data inválida.');
  p.visited = true;
  p.visitedAt = date || '';
  if (note !== undefined) p.note = clampStr(note, 1000);
  return p;
}
export function unmarkVisited(lib, id) {
  const p = lib.places.find(x => x.id === id);
  if (p) { p.visited = false; p.visitedAt = ''; }
  return p;
}
export function removeSaved(lib, id) {
  const i = lib.places.findIndex(x => x.id === id);
  return i < 0 ? null : lib.places.splice(i, 1)[0];
}

/** Importação: mescla sem sobrescrever registros existentes (mesmo id → mantém o local). Recusa acima do limite. */
export function mergeLibrary(current, incoming, mode = 'merge') {
  const inc = normLibrary(incoming);
  if (mode === 'replace') { if (inc.places.length > MAX_SAVED) throw new Error('Backup com lugares salvos demais.'); return inc; }
  const out = normLibrary(current), ids = new Set(out.places.map(p => p.id));
  let added = 0;
  for (const p of inc.places) {
    if (ids.has(p.id) || findSaved(out, p)) continue;
    out.places.push(p); ids.add(p.id); added++;
  }
  if (out.places.length > MAX_SAVED) throw new Error(`A importação passaria de ${MAX_SAVED} lugares salvos: recusada para não perder registros.`);
  return Object.assign(out, { added });
}

/** Busca simples nos salvos (texto + cidade). */
export function filterSaved(lib, { q = '', city = '' } = {}) {
  const nq = normText(q), nc = titleKey(city);
  return lib.places.filter(p => (!nq || normText(`${p.title} ${p.description} ${p.city}`).includes(nq)) && (!nc || !p.city || titleKey(p.city) === nc));
}

export const savedLabel = p => plainText(p.title, 150);
