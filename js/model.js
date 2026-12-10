// ATLAS — modelo de dados (schema 3), normalização, migração e backup. Sem DOM.
import { ID_RE, TIME_RE, uid, clampStr, num, safeUrl, isValidDate, dates, normText } from './util.js';
import { isCents, legacyToCents, centsToReais } from './money.js';
import { FIN_CATS, METHODS, MAX_TRAVELERS, FIN_LIMITS, normSplit } from './finance.js';
import { normLibrary, MAX_SAVED } from './library.js';

/** Schema 3 (V2): finanças em centavos inteiros, viajantes com id, previsto/pago, divisão e acertos. */
export const SCHEMA = 3;
export const LEGACY_KEY = 'atlas.prototype.v01';
/** Configuração inicial aprovada (Fase C): duas pessoas, "Eu" e "Acompanhante"; editáveis e guardados no aparelho. */
export const DEFAULT_TRAVELER_NAMES = ['Eu', 'Acompanhante'];
export const DEFAULT_PEOPLE = 2;

export const CATEGORIES = {
  culture: ['Cultura', 'landmark'], nature: ['Natureza', 'tree'], event: ['Evento', 'music'], food: ['Gastronomia', 'food'],
  experience: ['Experiência', 'compass'], transport: ['Transporte', 'bus'], stay: ['Hospedagem', 'bed'], other: ['Outros', 'pin'],
};

const LIM = { title: 150, place: 300, text: 2000, list: 1000, photos: 20 };
const ORIGINS = ['manual', 'json', 'connect', 'discovery'];
const validId = v => (typeof v === 'string' && ID_RE.test(v) ? v : null);
const isoTs = v => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const arr = (v, max = LIM.list) => (Array.isArray(v) ? v.slice(0, max) : []);
/** Listas financeiras: nunca cortadas na normalizacao (limites so na criacao/importacao, com mensagem). */
const all = v => (Array.isArray(v) ? v : []);
/** Texto bruto de registro invalido: preservado; se exceder o limite, o corte fica explicito no proprio texto. */
const rawKeep = s => (s.length <= FIN_LIMITS.rawChars ? s : s.slice(0, FIN_LIMITS.rawChars) + ` …[truncado: ${s.length} caracteres no original]`);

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

/** Despesa antiga (schema 2)? Tem `value` em reais e não tem `cents`. */
export const isLegacyExpense = r => !!r && typeof r === 'object' && !Object.hasOwn(r, 'cents');

/**
 * Pagador de uma despesa do schema 2, sem suposições:
 * 'Eu' → 1º viajante; 'Outra pessoa' → 2º viajante só se a viagem tem exatamente 2 pessoas;
 * vazio → o único viajante em viagens individuais; nome igual ao de um viajante → esse viajante;
 * 'Dividido' e qualquer outro caso → desconhecido (null).
 */
export function legacyPayerId(payer, travelers) {
  const p = normText(clampStr(payer, 60));
  if (p === 'eu') return travelers[0]?.id ?? null;
  if (p === 'outra pessoa') return travelers.length === 2 ? travelers[1].id : null;
  if (!p) return travelers.length === 1 ? travelers[0].id : null;
  const byName = travelers.filter(x => normText(x.name) === p);
  return byName.length === 1 ? byName[0].id : null;
}

/**
 * Despesa (schema 3). Aceita também o formato antigo e o converte:
 * - valor em reais → centavos por `legacyToCents` (representação decimal, meio centavo para cima);
 * - situação "paga" (a v0.4 só registrava despesas realizadas);
 * - pagador por `legacyPayerId`; divisão NÃO é inventada: fica null (fora do acerto até revisão),
 *   exceto em viagem individual, onde a única divisão possível é o próprio viajante;
 * - valores originais preservados em `legacy: { value, payer }`.
 * ctx.travelers: viajantes da viagem (para validar pagador e divisão).
 */
/** Texto curto do valor original que não pôde ser convertido (guardado para revisão; nunca vira zero em silêncio). */
const rawText = v => (v === undefined ? '(ausente)' : clampStr(typeof v === 'string' ? v : JSON.stringify(v) ?? String(v), 40) || String(v));

export function normExpense(raw, { travelers = [] } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const tids = travelers.map(x => x.id);
  if (isLegacyExpense(r)) {
    const conv = legacyToCents(r.value);
    const cents = conv ?? 0;
    const payerId = legacyPayerId(r.payer, travelers);
    const split = travelers.length === 1 && cents > 0
      ? { mode: 'single', participants: [tids[0]], shares: { [tids[0]]: cents } } : null;
    return {
      id: validId(r.id) || uid(), title: clampStr(r.title, LIM.title) || 'Despesa', cents, cat: 'other', status: 'paid',
      date: isValidDate(r.date) ? r.date : '', paidAt: '', plannedCents: null, payerId, split, method: '', note: '',
      activityId: null, receipts: [], createdAt: null, updatedAt: null,
      legacy: { value: typeof r.value === 'number' && Number.isFinite(r.value) ? r.value : num(r.value), payer: clampStr(r.payer, 60) },
      ...(conv === null ? { invalidAmount: rawText(r.value) } : {}),
    };
  }
  const validCents = isCents(r.cents);
  const cents = validCents ? r.cents : 0;
  const status = r.status === 'planned' ? 'planned' : 'paid';
  const e = {
    id: validId(r.id) || uid(),
    title: clampStr(r.title, LIM.title) || 'Despesa',
    cents,
    cat: Object.hasOwn(FIN_CATS, r.cat) ? r.cat : 'other',
    status,
    date: isValidDate(r.date) ? r.date : '',
    paidAt: status === 'paid' && isValidDate(r.paidAt) ? r.paidAt : '',
    plannedCents: isCents(r.plannedCents) ? r.plannedCents : null,
    payerId: typeof r.payerId === 'string' && tids.includes(r.payerId) ? r.payerId : null,
    split: normSplit(r.split, cents, tids),
    method: typeof r.method === 'string' && Object.hasOwn(METHODS, r.method) ? r.method : '',
    note: clampStr(r.note, LIM.text),
    activityId: validId(r.activityId),
    receipts: [...new Set(all(r.receipts).map(validId).filter(Boolean))],
    createdAt: isoTs(r.createdAt),
    updatedAt: isoTs(r.updatedAt),
  };
  if (r.legacy && typeof r.legacy === 'object') e.legacy = { value: num(r.legacy.value), payer: clampStr(r.legacy.payer, 60) };
  // Valor inválido no arquivo: fica 0 nos cálculos, mas marcado e preservado para revisão (needsReview).
  if (!validCents) e.invalidAmount = rawText(r.cents);
  else if (cents === 0 && typeof r.invalidAmount === 'string' && r.invalidAmount) e.invalidAmount = clampStr(r.invalidAmount, 40);
  return e;
}

/**
 * Viajantes. Schema 3: lista com id estável. Schema 2: criados a partir de `people`, com ids determinísticos
 * (v1, v2…) — migrar o mesmo dado duas vezes gera o mesmo resultado. Sem `people` (viagem nova): 2 pessoas.
 */
export function normTravelers(r, names = DEFAULT_TRAVELER_NAMES) {
  const nameAt = (n, i) => clampStr(n, 40) || clampStr(names[i], 40) || `Viajante ${i + 1}`;
  if (Array.isArray(r.travelers) && r.travelers.length) {
    const seen = new Set();
    return r.travelers.slice(0, MAX_TRAVELERS).map((x, i) => {
      let id = validId(x?.id);
      if (!id || seen.has(id)) { let k = i + 1; while (seen.has(`v${k}`)) k++; id = `v${k}`; }
      seen.add(id);
      return { id, name: nameAt(x?.name, i) };
    });
  }
  const n = Math.round(num(r.people, { min: 1, max: MAX_TRAVELERS, def: DEFAULT_PEOPLE }));
  return Array.from({ length: n }, (_, i) => ({ id: `v${i + 1}`, name: nameAt('', i) }));
}

const transferProblem = (r, tids) => !tids.includes(r.fromId) || !tids.includes(r.toId) || r.fromId === r.toId || !isCents(r.cents) || r.cents <= 0;
function normTransfer(raw, tids) {
  const r = raw && typeof raw === 'object' ? raw : {};
  if (transferProblem(r, tids)) return null;
  return { id: validId(r.id) || uid(), fromId: r.fromId, toId: r.toId, cents: r.cents, date: isValidDate(r.date) ? r.date : '', note: clampStr(r.note, 300), createdAt: isoTs(r.createdAt) };
}

/** Finanças da viagem. Schema 2: orçamento em reais (0 = a definir) → centavos ou null. */
function normFinance(r, tids) {
  const f = r.finance && typeof r.finance === 'object' ? r.finance : null;
  if (!f) {
    const b = legacyToCents(r.budget);
    const out = { budgetCents: b > 0 ? b : null, limits: {}, transfers: [] };
    if (r.budget !== undefined && r.budget !== null && r.budget !== 0) out.legacy = { budget: num(r.budget) };
    if (b === null && r.budget !== undefined && r.budget !== null && r.budget !== '') out.invalidBudget = rawText(r.budget);
    return out;
  }
  const limits = {};
  if (f.limits && typeof f.limits === 'object') for (const k of Object.keys(FIN_CATS)) if (isCents(f.limits[k]) && f.limits[k] > 0) limits[k] = f.limits[k];
  const rawTransfers = all(f.transfers);
  const out = {
    budgetCents: isCents(f.budgetCents) && f.budgetCents > 0 ? f.budgetCents : null,
    limits,
    transfers: rawTransfers.map(x => normTransfer(x, tids)).filter(Boolean),
  };
  if (f.legacy && typeof f.legacy === 'object') out.legacy = { budget: num(f.legacy.budget) };
  // Inválidos são preservados (texto) e sinalizados — nunca viram zero nem desaparecem em silêncio.
  if (f.budgetCents !== undefined && f.budgetCents !== null && out.budgetCents === null) out.invalidBudget = rawText(f.budgetCents);
  else if (out.budgetCents === null && typeof f.invalidBudget === 'string' && f.invalidBudget) out.invalidBudget = clampStr(f.invalidBudget, 40);
  const bad = rawTransfers.filter(x => !x || typeof x !== 'object' || transferProblem(x, tids)).map(x => rawKeep(JSON.stringify(x) ?? String(x)));
  const keptBad = Array.isArray(f.invalidTransfers) ? f.invalidTransfers.filter(x => typeof x === 'string').map(rawKeep) : [];
  if (bad.length || keptBad.length) out.invalidTransfers = [...keptBad, ...bad];
  // Fase E: transferencias invalidas arquivadas (recuperaveis), fora de todos os calculos.
  if (Array.isArray(f.archivedTransfers)) {
    const arch = f.archivedTransfers.filter(a => a && typeof a.raw === 'string').map(a => ({ raw: rawKeep(a.raw), at: isoTs(a.at) }));
    if (arch.length) out.archivedTransfers = arch;
  }
  return out;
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

/**
 * Viagem (schema 3). Aceita schema 2 e o protótipo v0.1 (migração). Idempotente: normTrip(normTrip(x)) = normTrip(x).
 * opts.travelerNames: nomes padrão para viajantes criados a partir de `people`.
 */
export function normTrip(raw, { travelerNames = DEFAULT_TRAVELER_NAMES } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const travelers = normTravelers(r, travelerNames);
  const tids = travelers.map(x => x.id);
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
    people: travelers.length,
    travelers,
    finance: normFinance(r, tids),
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
    expenses: all(r.expenses).map(x => normExpense(x, { travelers })),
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
  [...Object.values(t.days).flat(), ...t.unscheduled, ...t.places, ...t.expenses, ...t.memories, ...t.finance.transfers].forEach(fix);
}

/** Valores financeiros inválidos preservados para revisão (despesas, orçamentos e acertos). */
export function dataIssues(trips) {
  const r = { invalidAmounts: 0, invalidBudgets: 0, invalidTransfers: 0 };
  for (const t of trips) {
    r.invalidAmounts += t.expenses.filter(e => e.invalidAmount).length;
    if (t.finance.invalidBudget) r.invalidBudgets++;
    r.invalidTransfers += (t.finance.invalidTransfers || []).length;
  }
  r.total = r.invalidAmounts + r.invalidBudgets + r.invalidTransfers;
  return r;
}

/** Fotos referenciadas pela viagem: capa, memórias e comprovantes de despesas. */
export const tripPhotoIds = t => [t.coverPhotoId, ...t.memories.flatMap(m => m.photoIds), ...(t.expenses || []).flatMap(e => e.receipts || [])].filter(Boolean);
export const allItems = t => [...Object.values(t.days).flat(), ...t.unscheduled];

const IMG_DATA_RE = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
const MAX_PHOTO_CHARS = 20 * 1024 * 1024;
const okDataUrl = d => typeof d === 'string' && d.length <= MAX_PHOTO_CHARS && IMG_DATA_RE.test(d);

/**
 * Lê um backup (protótipo v0.1, schema 2 ou schema 3) e devolve dados normalizados no schema 3.
 * photos: [{id, tripId, dataUrl}] — a conversão para Blob acontece no navegador.
 * opts.travelerNames: nomes padrão dos viajantes criados na migração de dados antigos.
 */
export function parseBackup(json, opts = {}) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.trips)) throw new Error('Arquivo sem viagens no formato do ATLAS.');
  if (json.app === 'atlas' && json.schema > SCHEMA) throw new Error('Backup criado por uma versão mais nova do ATLAS.');
  if (json.trips.length > 500) throw new Error('Backup grande demais (mais de 500 viagens).');
  const legacy = json.app !== 'atlas';
  const incomingPhotos = new Map();
  if (!legacy) for (const p of arr(json.photos, 5000)) if (p && validId(p.id) && okDataUrl(p.data)) incomingPhotos.set(p.id, p.data);
  const trips = [], photos = [], seen = new Set();
  for (const raw of json.trips) {
    if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string') continue;
    const n = k => (Array.isArray(raw[k]) ? raw[k].length : 0), nf = k => (Array.isArray(raw.finance?.[k]) ? raw.finance[k].length : 0);
    if (n('expenses') > FIN_LIMITS.expenses) throw new Error(`A viagem "${clampStr(raw.title, 60)}" tem mais de ${FIN_LIMITS.expenses} despesas: importação recusada para não perder registros.`);
    if (nf('transfers') > FIN_LIMITS.transfers) throw new Error(`A viagem "${clampStr(raw.title, 60)}" tem mais de ${FIN_LIMITS.transfers} acertos: importação recusada para não perder registros.`);
    if (nf('invalidTransfers') + nf('archivedTransfers') > FIN_LIMITS.flagged) throw new Error(`A viagem "${clampStr(raw.title, 60)}" tem mais de ${FIN_LIMITS.flagged} registros inválidos ou arquivados: importação recusada para não perder registros.`);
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
    const t = normTrip(src, opts);
    if (seen.has(t.id)) t.id = uid();
    seen.add(t.id);
    for (const pid of tripPhotoIds(t)) if (incomingPhotos.has(pid)) photos.push({ id: pid, tripId: t.id, dataUrl: incomingPhotos.get(pid) });
    // Referências a fotos ausentes no arquivo são removidas.
    const have = new Set(photos.filter(p => p.tripId === t.id).map(p => p.id));
    if (t.coverPhotoId && !have.has(t.coverPhotoId)) t.coverPhotoId = null;
    t.memories.forEach(m => { m.photoIds = m.photoIds.filter(id => have.has(id)); });
    t.expenses.forEach(e => { e.receipts = e.receipts.filter(id => have.has(id)); });
    trips.push(t);
  }
  if (!trips.length) throw new Error('Nenhuma viagem válida encontrada no arquivo.');
  // Fase F: lugares salvos independentes de viagem (opcional; backups antigos não têm).
  let library = null;
  if (!legacy && json.library && typeof json.library === 'object') {
    if (Array.isArray(json.library.places) && json.library.places.length > MAX_SAVED) throw new Error(`Backup com mais de ${MAX_SAVED} lugares salvos: importação recusada para não perder registros.`);
    library = normLibrary(json.library);
  }
  return { trips, photos, library, activeId: validId(json.active) || validId(json.activeId), schema: json.app === 'atlas' ? Number(json.schema) || 2 : 1, issues: dataIssues(trips) };
}

/** Copia uma viagem com novos ids (viagem e fotos). */
export function cloneWithNewIds(t) {
  const c = structuredClone(t);
  const map = new Map();
  const re = id => { if (!map.has(id)) map.set(id, uid()); return map.get(id); };
  c.id = uid();
  if (c.coverPhotoId) c.coverPhotoId = re(c.coverPhotoId);
  c.memories.forEach(m => { m.photoIds = m.photoIds.map(re); });
  c.expenses.forEach(e => { e.receipts = e.receipts.map(re); });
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

/**
 * Converte uma viagem schema 3 para o formato da v0.4 (schema 2) — exportação de emergência, COM PERDAS.
 * A v0.4 só conhece despesas realizadas com valor em reais e pagador em texto. Ficam de fora:
 * previsões não pagas, divisões, categorias, formas de pagamento, observações, data de pagamento e valor
 * previsto original, ligação com atividades, comprovantes, acertos, limites por categoria e nomes dos viajantes.
 * Retorna { trip, losses } — `losses` conta o que se perde, para ser mostrado antes de exportar.
 */
export function toLegacyTrip(t) {
  const n = t.travelers.length;
  const payerText = e => {
    if (!e.payerId) return e.legacy?.payer || '';
    if (e.payerId === t.travelers[0]?.id) return 'Eu';
    return n === 2 ? 'Outra pessoa' : (t.travelers.find(x => x.id === e.payerId)?.name || '');
  };
  const paid = t.expenses.filter(e => e.status === 'paid');
  const planned = t.expenses.filter(e => e.status !== 'paid');
  const losses = {
    plannedExpenses: planned.length,
    plannedCents: planned.reduce((s, e) => s + e.cents, 0),
    splits: paid.filter(e => e.split).length,
    categories: paid.filter(e => e.cat !== 'other').length,
    methods: paid.filter(e => e.method).length,
    notes: paid.filter(e => e.note).length,
    paymentDetails: paid.filter(e => e.paidAt || e.plannedCents !== null).length,
    activityLinks: paid.filter(e => e.activityId).length,
    receipts: t.expenses.reduce((s, e) => s + e.receipts.length, 0),
    transfers: t.finance.transfers.length,
    limits: Object.keys(t.finance.limits).length,
    travelerNames: n,
  };
  const { travelers, finance, ...rest } = structuredClone(t);
  const trip = {
    ...rest,
    people: n,
    budget: finance.budgetCents === null ? 0 : centsToReais(finance.budgetCents),
    expenses: paid.map(e => ({ id: e.id, title: e.title, value: centsToReais(e.cents), date: e.date, payer: payerText(e) })),
  };
  return { trip, losses };
}
