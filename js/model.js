// ATLAS — modelo de dados (schema 2), normalização, migração e backup. Sem DOM.
import { ID_RE, TIME_RE, uid, clampStr, num, safeUrl, isValidDate, dates, normText } from './util.js';

export const SCHEMA = 2;
export const LEGACY_KEY = 'atlas.prototype.v01';

export const CATEGORIES = {
  culture: ['Cultura', 'landmark'], nature: ['Natureza', 'tree'], event: ['Evento', 'music'], food: ['Gastronomia', 'food'],
  experience: ['Experiência', 'compass'], transport: ['Transporte', 'bus'], stay: ['Hospedagem', 'bed'], other: ['Outros', 'pin'],
};

const LIM = { title: 150, place: 300, text: 2000, list: 1000, photos: 20 };
const ORIGINS = ['manual', 'json', 'connect'];
const validId = v => (typeof v === 'string' && ID_RE.test(v) ? v : null);
const isoTs = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const arr = (v, max = LIM.list) => (Array.isArray(v) ? v.slice(0, max) : []);

function safeMapsUrl(u) {
  const s = safeUrl(u);
  if (!s) return '';
  const h = new URL(s).hostname.replace(/^www\./, '');
  return /(^|\.)google\.[a-z.]+$/.test(h) || h === 'maps.app.goo.gl' || h === 'goo.gl' ? s : '';
}

/** Atividade do roteiro ou destino/sugestão. Só o título é exigido. */
export function normItem(raw, { place = false } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let lat = num(r.lat, { min: -90, max: 90 }), lng = num(r.lng, { min: -180, max: 180 });
  if (lat === null || lng === null) lat = lng = null;
  const it = {
    id: validId(r.id) || uid(),
    title: clampStr(r.title, LIM.title) || 'Sem título',
    cat: Object.hasOwn(CATEGORIES, r.cat) ? r.cat : 'other',
    time: TIME_RE.test(r.time || '') ? r.time : '',
    place: clampStr(r.place, LIM.place),
    note: clampStr(r.note, LIM.text),
    cost: num(r.cost, { min: 0, max: 1e7 }),
    currency: typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency) ? r.currency : 'BRL',
    lat, lng,
    mapsUrl: safeMapsUrl(r.mapsUrl),
    durationMin: num(r.durationMin, { min: 0, max: 10080 }),
    infoUrl: safeUrl(r.infoUrl),
    ticketUrl: safeUrl(r.ticketUrl),
    source: clampStr(r.source, 200),
    verifiedAt: isValidDate(r.verifiedAt) ? r.verifiedAt : '',
    origin: ORIGINS.includes(r.origin) ? r.origin : 'manual',
    extId: typeof r.extId === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(r.extId) ? r.extId : '',
  };
  if (place) {
    it.suggestedDay = isValidDate(r.suggestedDay) ? r.suggestedDay : '';
    it.suggestedTime = TIME_RE.test(r.suggestedTime || '') ? r.suggestedTime : '';
  } else {
    it.status = r.status === 'done' ? 'done' : 'planned';
    it.fromPlaceId = validId(r.fromPlaceId);
  }
  return it;
}

export function normExpense(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    id: validId(r.id) || uid(),
    title: clampStr(r.title, LIM.title) || 'Despesa',
    value: num(r.value, { min: 0, max: 1e9, def: 0 }),
    date: isValidDate(r.date) ? r.date : '',
    payer: clampStr(r.payer, 60),
  };
}

export function normMemory(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    id: validId(r.id) || uid(),
    title: clampStr(r.title, LIM.title) || 'Memória',
    date: isValidDate(r.date) ? r.date : '',
    rating: Math.round(num(r.rating, { min: 0, max: 5, def: 0 })),
    note: clampStr(r.note, LIM.text),
    again: r.again === true,
    photoIds: arr(r.photoIds, LIM.photos).map(validId).filter(Boolean),
  };
}

/** Move atividades de dias fora do período para "Sem dia". Retorna quantas foram movidas. */
export function rebucketDays(t) {
  const valid = new Set(dates(t.start, t.end));
  let moved = 0;
  for (const [k, list] of Object.entries(t.days)) {
    if (!valid.has(k)) {
      moved += list.length;
      t.unscheduled.push(...list);
      delete t.days[k];
    }
  }
  return moved;
}

export function normTrip(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let start = isValidDate(r.start) ? r.start : null, end = isValidDate(r.end) ? r.end : null;
  if (start && !end) end = start;
  if (end && !start) start = end;
  if (start && end && end < start) [start, end] = [end, start];
  if (start && dates(start, end).at(-1) !== end) end = dates(start, end).at(-1);
  const now = new Date().toISOString();
  const t = {
    id: validId(r.id) || uid(),
    title: clampStr(r.title, 100) || 'Viagem sem nome',
    city: clampStr(r.city, 150),
    start, end,
    status: r.status === 'past' ? 'past' : 'planning',
    people: Math.round(num(r.people, { min: 1, max: 100, def: 1 })),
    budget: num(r.budget, { min: 0, max: 1e9, def: 0 }),
    stay: clampStr(r.stay, LIM.place),
    notes: clampStr(r.notes, LIM.text),
    coverPhotoId: validId(r.coverPhotoId),
    interests: arr(r.interests, 20).map(s => clampStr(s, 60)).filter(Boolean),
    createdAt: isoTs(r.createdAt) || now,
    updatedAt: isoTs(r.updatedAt) || now,
    rev: Math.round(num(r.rev, { min: 0, max: 1e9, def: 0 })),
    days: {},
    unscheduled: arr(r.unscheduled).map(x => normItem(x)),
    places: arr(r.places).map(x => normItem(x, { place: true })),
    expenses: arr(r.expenses).map(normExpense),
    memories: arr(r.memories).map(normMemory),
  };
  const days = r.days && typeof r.days === 'object' && !Array.isArray(r.days) ? r.days : {};
  for (const [k, list] of Object.entries(days)) {
    const items = arr(list).map(x => normItem(x));
    if (isValidDate(k)) t.days[k] = items;
    else t.unscheduled.push(...items);
  }
  rebucketDays(t);
  dedupeIds(t);
  return t;
}

/** Garante ids únicos dentro da viagem (backups editados à mão podem repetir). */
function dedupeIds(t) {
  const seen = new Set();
  const fix = x => { if (seen.has(x.id)) x.id = uid(); seen.add(x.id); };
  [...Object.values(t.days).flat(), ...t.unscheduled, ...t.places, ...t.expenses, ...t.memories].forEach(fix);
}

export const tripPhotoIds = t => [t.coverPhotoId, ...t.memories.flatMap(m => m.photoIds)].filter(Boolean);
export const allItems = t => [...Object.values(t.days).flat(), ...t.unscheduled];

const IMG_DATA_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
const MAX_PHOTO_CHARS = 20 * 1024 * 1024;
const okDataUrl = d => typeof d === 'string' && d.length <= MAX_PHOTO_CHARS && IMG_DATA_RE.test(d);

/**
 * Lê um backup (formato do protótipo v0.1 ou schema 2) e devolve dados normalizados.
 * photos: [{id, tripId, dataUrl}] — a conversão para Blob acontece no navegador.
 */
export function parseBackup(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.trips)) throw new Error('Arquivo sem viagens no formato do ATLAS.');
  if (json.app === 'atlas' && json.schema > SCHEMA) throw new Error('Backup criado por uma versão mais nova do ATLAS.');
  if (json.trips.length > 500) throw new Error('Backup grande demais (mais de 500 viagens).');
  const legacy = json.app !== 'atlas';
  const incomingPhotos = new Map();
  if (!legacy) for (const p of arr(json.photos, 5000)) if (p && validId(p.id) && okDataUrl(p.data)) incomingPhotos.set(p.id, p.data);
  const trips = [], photos = [], seen = new Set();
  for (const raw of json.trips) {
    if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string') continue;
    const src = { ...raw };
    // v0.1: foto da memória era base64 dentro do próprio registro.
    if (Array.isArray(raw.memories)) {
      src.memories = raw.memories.map(m => {
        if (!m || typeof m !== 'object') return m;
        if (okDataUrl(m.photo)) {
          const id = uid();
          incomingPhotos.set(id, m.photo);
          return { ...m, photo: undefined, photoIds: [id] };
        }
        return m;
      });
    }
    const t = normTrip(src);
    if (seen.has(t.id)) t.id = uid();
    seen.add(t.id);
    for (const pid of tripPhotoIds(t)) if (incomingPhotos.has(pid)) photos.push({ id: pid, tripId: t.id, dataUrl: incomingPhotos.get(pid) });
    // Referências a fotos ausentes no arquivo são removidas.
    const have = new Set(photos.filter(p => p.tripId === t.id).map(p => p.id));
    if (t.coverPhotoId && !have.has(t.coverPhotoId)) t.coverPhotoId = null;
    t.memories.forEach(m => { m.photoIds = m.photoIds.filter(id => have.has(id)); });
    trips.push(t);
  }
  if (!trips.length) throw new Error('Nenhuma viagem válida encontrada no arquivo.');
  return { trips, photos, activeId: validId(json.active) || validId(json.activeId) };
}

/** Copia uma viagem com novos ids (viagem e fotos). */
export function cloneWithNewIds(t) {
  const c = structuredClone(t);
  const map = new Map();
  const re = id => { if (!map.has(id)) map.set(id, uid()); return map.get(id); };
  c.id = uid();
  if (c.coverPhotoId) c.coverPhotoId = re(c.coverPhotoId);
  c.memories.forEach(m => { m.photoIds = m.photoIds.map(re); });
  return { trip: c, photoIdMap: map };
}

/**
 * Mesclagem segura: nunca sobrescreve. Viagem nova entra; idêntica é ignorada;
 * mesma id com conteúdo diferente entra como cópia "(importada)".
 */
export function planMerge(existing, incoming) {
  const byId = new Map(existing.map(t => [t.id, t]));
  const add = [], copies = [], skipped = [];
  for (const t of incoming.trips) {
    const cur = byId.get(t.id);
    if (!cur) add.push({ trip: t, photoIdMap: null });
    else if (cur.updatedAt === t.updatedAt && JSON.stringify(cur) === JSON.stringify({ ...t, rev: cur.rev })) skipped.push(t);
    else {
      const c = cloneWithNewIds(t);
      c.trip.title = (c.trip.title + ' (importada)').slice(0, 100);
      c.trip.rev = 0;
      copies.push({ ...c, originalId: t.id });
    }
  }
  return { add, copies, skipped };
}

/** Extrai nome e coordenadas de um link do Google Maps. Sem rede: links curtos ficam só como link. */
export function parseMapsLink(input) {
  const s = String(input || '').trim();
  if (!/^https?:\/\//i.test(s) || s.length > 4000) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.replace(/^www\./, '');
  const short = host === 'maps.app.goo.gl' || (host === 'goo.gl' && u.pathname.startsWith('/maps'));
  const google = /(^|\.)google\.[a-z.]+$/.test(host) && (u.pathname.startsWith('/maps') || host.startsWith('maps.'));
  if (!short && !google) return null;
  let title = '', lat = null, lng = null, path = u.pathname;
  try { path = decodeURIComponent(u.pathname.replace(/\+/g, ' ')); } catch { /* mantém */ }
  const m = path.match(/\/maps\/(?:place|search)\/([^/]+)/);
  if (m && !m[1].startsWith('@')) title = m[1].trim();
  const COORD = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;
  let c = s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) || s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const q = u.searchParams.get('q') || u.searchParams.get('query') || u.searchParams.get('destination') || '';
  if (COORD.test(title)) { c = c || title.match(COORD); title = ''; }
  if (q) {
    if (COORD.test(q)) c = c || q.match(COORD);
    else if (!title) title = q.trim();
  }
  if (c) {
    lat = num(c[1], { min: -90, max: 90 });
    lng = num(c[2], { min: -180, max: 180 });
    if (lat === null || lng === null) lat = lng = null;
  }
  title = clampStr(title, LIM.title);
  return { title, place: title || (lat !== null ? `${lat},${lng}` : ''), lat, lng, mapsUrl: safeMapsUrl(u.href), short };
}

/** Sugestões coladas como JSON (lista de objetos com title). */
export function parseSuggestions(text, existing = []) {
  let a;
  try { a = JSON.parse(text); } catch { throw new Error('JSON inválido: confira vírgulas, aspas e colchetes.'); }
  if (a && !Array.isArray(a) && Array.isArray(a.items)) a = a.items;
  if (!Array.isArray(a) || !a.length) throw new Error('Cole uma lista JSON, por exemplo: [{"title":"Museu"}].');
  if (a.length > 200) throw new Error('Máximo de 200 sugestões por vez.');
  const seen = new Set(existing.map(p => normText(p.title)));
  const items = [];
  let dupes = 0, invalid = 0;
  for (const p of a) {
    if (!p || typeof p.title !== 'string' || !p.title.trim()) { invalid++; continue; }
    const key = normText(p.title);
    if (seen.has(key)) { dupes++; continue; }
    seen.add(key);
    items.push(normItem({ ...p, id: undefined, origin: 'json' }, { place: true }));
  }
  return { items, dupes, invalid };
}
