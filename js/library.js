// ATLAS — Lugares salvos independentes de viagem (Fase F, D-V2-43).
// Dados PERMANENTES do usuário: ficam no store `meta` do IndexedDB (chave "library"), entram no backup completo
// e nunca se misturam com o cache descartável da descoberta. Sem novo store → sem migração de banco.
import { uid, clampStr, isValidDate, normText } from './util.js';
import { DISC_CATS, plainText, extUrl, validCoords, validISODate, IMAGE_HOSTS, titleKey, distanceKm } from './discovery/normalize.js';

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
    // 0.6.0 (Fase 1): lugar importado por link do Google Maps. Link original guardado como colado (validado); a chave de
    // duplicata é recalculada do próprio link; coordenadas e cidade guardam a origem (nada presumido).
    ...importFields(r, xy),
  };
}

function importFields(r, xy) {
  const info = mapsLinkInfo(r.link);
  const links = [];
  for (const u of Array.isArray(r.links) ? r.links : []) {
    const i = mapsLinkInfo(u);
    if (i && i.key !== info?.key && !links.some(x => mapsLinkInfo(x).key === i.key) && links.length < 10) links.push(i.link);
  }
  return {
    link: info ? info.link : '',
    linkKind: info ? info.kind : '',
    linkKey: info ? info.key : '',
    links: info ? links : [],
    coordsFrom: xy && ['link', 'user'].includes(r.coordsFrom) ? r.coordsFrom : '',
    cityFrom: clampStr(r.city, 80) && ['trip', 'user'].includes(r.cityFrom) ? r.cityFrom : '',
  };
}

// ---------------------------------------------------------------- importação de links do Google Maps (0.6.0, Fase 1)
// Tudo local: nenhum link é aberto, resolvido ou consultado pelo app (sem rede, sem scraping, sem proxy). Do link curto
// (maps.app.goo.gl) só se conhece o código. Coordenadas só quando o link afirma o lugar (!3d…!4d…) ou o ponto pedido
// (q=/query=lat,lng); "@lat,lng" é o centro da tela do mapa e NUNCA vira localização do lugar.
export const MAX_SHARED = 4000;
const MAX_LINK = 2000;
/** Parâmetros de compartilhamento/rastreamento ignorados na comparação de duplicatas (lista fechada). */
export const SHARE_PARAMS = ['g_st', 'entry', 'shorturl', 'ucbcb', 'hl', 'gl'];
const ignoredParam = k => SHARE_PARAMS.includes(k) || /^utm_/i.test(k);
const SHORT_CODE = /^[A-Za-z0-9_-]{4,64}$/;
/**
 * Domínios do Google aceitos: lista oficial e fechada (https://www.google.com/supported_domains, 187 domínios, consultada
 * em 10/12/2026), sem padrão textual. O host precisa ser exatamente google.<sufixo da lista>, com "www." ou "maps."
 * opcionais. Links curtos: só maps.app.goo.gl e goo.gl/maps/…
 */
export const GOOGLE_SUFFIXES = Object.freeze((
  'com ad ae com.af com.ag al am co.ao com.ar as at com.au az ba com.bd be bf bg com.bh bi bj com.bn com.bo ' +
  'com.br bs bt co.bw by com.bz ca cd cf cg ch ci co.ck cl cm cn com.co co.cr com.cu cv com.cy cz de dj dk dm ' +
  'com.do dz com.ec ee com.eg es com.et fi com.fj fm fr ga ge gg com.gh com.gi gl gm gr com.gt gy com.hk hn hr ' +
  'ht hu co.id ie co.il im co.in iq is it je com.jm jo co.jp co.ke com.kh ki kg co.kr com.kw kz la com.lb li lk ' +
  'co.ls lt lu lv com.ly co.ma md me mg mk ml com.mm mn com.mt mu mv mw com.mx com.my co.mz com.na com.ng ' +
  'com.ni ne nl no com.np nr nu co.nz com.om com.pa com.pe com.pg com.ph com.pk pl pn com.pr ps pt com.py ' +
  'com.qa ro ru rw com.sa com.sb sc se com.sg sh si sk com.sl sn so sm sr st com.sv td tg co.th com.tj tl tm tn ' +
  'to com.tr tt com.tw co.tz com.ua co.ug co.uk com.uy co.uz com.vc co.ve co.vi com.vn vu ws rs co.za co.zm ' +
  'co.zw cat'
).split(' '));
const GOOGLE_HOSTS = new Set(GOOGLE_SUFFIXES.flatMap(s => ['google.' + s, 'www.google.' + s, 'maps.google.' + s]));
export const isGoogleHost = h => GOOGLE_HOSTS.has(h);
const COORD = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;   // faixa conferida por validCoords
export const LINK_KIND_LABEL = { short: 'Link curto do Google Maps', place: 'Link do lugar no Google Maps', search: 'Link de pesquisa do Google Maps', coords: 'Link de coordenadas do Google Maps', dir: 'Link de rota do Google Maps', other: 'Link do Google Maps' };

const decodePart = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s.replace(/\+/g, ' '); } };
const coords = s => {
  const m = COORD.exec(s || '');
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return validCoords(lat, lng) ? { lat, lng } : null;
};

/**
 * Link do Google Maps → { link (como colado), kind, key, extId, name, nameFrom, lat, lng, warning } ou null.
 * Recusa: outro site, http:, credenciais, porta, IDN (xn--), espaços/controles, tamanho acima do limite.
 */
export function mapsLinkInfo(raw) {
  if (typeof raw !== 'string') return null;
  const link = raw.trim();
  if (!link || link.length > MAX_LINK || /[\s\u0000-\u001f\u007f-\u009f]/.test(link) || !/^https:\/\//i.test(link)) return null;
  let u;
  try { u = new URL(link); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname;
  if (host.split('.').some(p => p.startsWith('xn--'))) return null;
  const path = u.pathname;
  // Link curto: só o código é conhecido.
  let code = '';
  if (host === 'maps.app.goo.gl') code = path.replace(/^\/|\/$/g, '');
  else if (host === 'goo.gl' && /^\/maps\/[^/]+\/?$/.test(path)) code = path.replace(/^\/maps\/|\/$/g, '');
  if (host === 'maps.app.goo.gl' || host === 'goo.gl') {
    if (!SHORT_CODE.test(code)) return null;
    return { link, kind: 'short', key: 'short:' + code, extId: '', name: '', nameFrom: '', lat: null, lng: null, warning: '' };
  }
  if (!isGoogleHost(host) || !(host.startsWith('maps.') || path === '/maps' || path.startsWith('/maps/'))) return null;
  const q = u.searchParams;
  let kind = 'other', name = '', nameFrom = '', xy = null, warning = '';
  const seg = path.split('/').filter(Boolean).map(decodePart);   // ['maps', 'place', 'Nome', '@…', 'data=…']
  if (seg[1] === 'place' && seg[2] && !seg[2].startsWith('@')) {
    kind = 'place';
    const c = coords(seg[2]);
    if (c) xy = c; else { name = seg[2].trim(); nameFrom = 'link'; }
  } else if (seg[1] === 'search' && seg[2] && !seg[2].startsWith('@')) {
    kind = 'search';
    const c = coords(seg[2]);
    if (c) { xy = c; kind = 'coords'; } else { name = seg[2].trim(); nameFrom = 'search'; }
  } else if (seg[1] === 'dir') {
    kind = 'dir';
    warning = 'Link de rota: só o destino é considerado.';
    const dest = q.get('destination') || seg.slice(2).filter(s => !s.startsWith('@') && !s.startsWith('data=')).at(-1) || '';
    const c = coords(dest);
    if (c) xy = c; else if (dest) { name = dest.trim(); nameFrom = 'search'; }
  }
  // O lugar em si (!3d…!4d…) tem precedência; "@" (centro da tela) é ignorado de propósito.
  const pin = /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(link);
  if (pin && kind !== 'dir') { const lat = Number(pin[1]), lng = Number(pin[2]); if (validCoords(lat, lng)) xy = { lat, lng }; }
  const qp = q.get('q') || q.get('query') || '';
  if (qp && kind !== 'dir') {
    const c = coords(qp);
    if (c) { xy = xy || c; if (kind === 'other') kind = 'coords'; } else if (!name) { name = qp.trim(); nameFrom = 'search'; if (kind === 'other') kind = 'search'; }
  }
  // Identificador do lugar (para duplicatas): place_id, ftid ou cid.
  const pid = q.get('query_place_id') || '', ftid = /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i.exec(link)?.[1] || q.get('ftid') || '', cid = q.get('cid') || '';
  const extId = /^[A-Za-z0-9_-]{10,200}$/.test(pid) ? 'gplace:' + pid : /^0x[0-9a-f]+:0x[0-9a-f]+$/i.test(ftid) ? 'gftid:' + ftid.toLowerCase() : /^\d{1,25}$/.test(cid) ? 'gcid:' + cid : '';
  const params = [...q.entries()].filter(([k]) => !ignoredParam(k)).sort(([a, x], [b, y]) => (a + '=' + x).localeCompare(b + '=' + y));
  const key = 'url:' + host.replace(/^www\./, '') + path.replace(/\/+$/, '') + (params.length ? '?' + new URLSearchParams(params) : '');
  return { link, kind, key, extId, name: clampStr(name, 150), nameFrom: name ? nameFrom : '', lat: xy ? xy.lat : null, lng: xy ? xy.lng : null, warning };
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi;
const ADDRESS_HINT = /\d|,|\b(r\.|rua|av\.?|avenida|al\.|alameda|rod\.|rodovia|pra[cç]a|travessa|estrada|largo|street|st\.|road|rd\.|avenue)\b/i;

/**
 * Conteúdo colado (ou compartilhado) → { ok, error, info, name, nameFrom, address, addressFrom }.
 * Nome e endereço só vêm do link (nome do lugar ou termo pesquisado) ou de linhas do próprio texto — nunca inventados.
 */
export function parseShared(input) {
  const text = typeof input === 'string' ? input : '';
  if (!text.trim()) return { ok: false, error: 'empty' };
  if (text.length > MAX_SHARED) return { ok: false, error: 'long' };
  const urls = (text.match(URL_IN_TEXT) || []).map(s => s.replace(/[).,;:!?\]}»”']+$/, ''));
  const info = urls.map(mapsLinkInfo).find(Boolean) || null;
  if (!info) return { ok: false, error: urls.length ? 'notmaps' : 'nolink' };
  const lines = text.replace(URL_IN_TEXT, '\n').split(/\r?\n/).map(s => s.replace(/[\u0000-\u001f\u007f]/g, '').trim()).filter(Boolean);
  let name = info.name, nameFrom = info.nameFrom, address = '', addressFrom = '';
  if (lines[0]) {
    if (!name || nameFrom === 'search') { name = clampStr(lines[0], 150); nameFrom = 'text'; }
    if (lines[1] && ADDRESS_HINT.test(lines[1])) { address = clampStr(lines[1], 200); addressFrom = 'text'; }
  }
  return { ok: true, error: '', info, name, nameFrom, address, addressFrom };
}

/** Chaves de duplicata exata de um registro (link original, links adicionais e identificador do lugar). */
const exactKeys = p => [p.linkKey, ...(p.links || []).map(u => mapsLinkInfo(u)?.key), mapsLinkInfo(p.mapsUrl || '')?.key, p.extId && /^g(place|ftid|cid):/.test(p.extId) ? p.extId : ''].filter(Boolean);
const NEAR_M = 75;
const metres = (a, b) => distanceKm(a, b) * 1000;

/**
 * Duplicatas de uma importação. `exact`: mesmo link (código curto, URL normalizada) ou mesmo identificador — bloqueia.
 * `possible`: mesmo nome no mesmo destino, ou ≤ 75 m — só aviso; nunca mescla. Fontes: salvos e a viagem de contexto
 * (sugestões e roteiro). Nomes iguais em cidades diferentes não são duplicata.
 */
export function findImportDuplicates(lib, cand, { trip = null, city = '', excludeId = '' } = {}) {
  const keys = new Set([cand.key, cand.extId].filter(Boolean));
  const pool = [
    ...lib.places.filter(p => p.id !== excludeId).map(p => ({ where: 'saved', item: p, city: p.city })),
    ...(trip ? [...trip.places.map(p => ({ where: 'trip', item: p })), ...Object.values(trip.days).flat().concat(trip.unscheduled).map(p => ({ where: 'roteiro', item: p }))].map(x => ({ ...x, city: trip.city || '' })) : []),
  ];
  const exact = [], possible = [];
  const name = titleKey(cand.name || ''), here = titleKey(city || '');
  for (const x of pool) {
    if (exactKeys(x.item).some(k => keys.has(k))) { exact.push(x); continue; }
    const sameName = name && titleKey(x.item.title) === name;
    const sameDest = here ? titleKey(x.city || '') === here : !x.city;
    const xy = validCoords(cand.lat, cand.lng) && validCoords(x.item.lat, x.item.lng) && metres(cand, x.item) <= NEAR_M;
    if ((sameName && sameDest) || xy) possible.push(x);
  }
  return { exact, possible };
}

/** Grava um lugar importado. Recusa o mesmo link (duplicata exata); "possível duplicata" já foi decidida pelo usuário. */
export function addImported(lib, rec) {
  const item = normSaved({ ...rec, extId: rec.extId || mapsLinkInfo(rec.link)?.extId || '', sourceName: 'Google Maps', kind: 'place' });
  if (!item.link) throw new Error('Link do Google Maps inválido.');
  if (lib.places.some(p => exactKeys(p).includes(item.linkKey))) throw new Error('Este link já está nos seus lugares.');
  if (lib.places.length >= MAX_SAVED) throw new Error(`Limite de ${MAX_SAVED} lugares salvos atingido. Nada foi apagado.`);
  lib.places.unshift(item);
  return item;
}

/** Completa um lugar existente: só preenche o que está vazio; links novos entram como adicionais. Nunca sobrescreve. */
export function completeSaved(lib, id, add) {
  const p = lib.places.find(x => x.id === id);
  if (!p) throw new Error('Lugar não encontrado. Recarregue a página.');
  const merged = { ...p };
  for (const k of ['address', 'note']) if (!merged[k] && add[k]) merged[k] = add[k];
  if (!p.city && add.city) Object.assign(merged, { city: add.city, cityFrom: add.cityFrom });
  if (merged.cat === 'other' && add.cat && add.cat !== 'other') merged.cat = add.cat;
  if (!validCoords(p.lat, p.lng) && validCoords(add.lat, add.lng)) Object.assign(merged, { lat: add.lat, lng: add.lng, coordsFrom: add.coordsFrom });
  if (!merged.extId && add.extId) merged.extId = add.extId;
  const info = mapsLinkInfo(add.link || '');
  if (info) { if (!merged.link) merged.link = info.link; else if (!exactKeys(p).includes(info.key)) merged.links = [...(p.links || []), info.link]; }
  const n = normSaved(merged);
  Object.assign(p, n);
  return p;
}

/** Edição do próprio usuário (Completar informações): campos editáveis; link original e origem preservados. */
export function updateSaved(lib, id, patch) {
  const p = lib.places.find(x => x.id === id);
  if (!p) throw new Error('Lugar não encontrado. Recarregue a página.');
  const n = normSaved({ ...p, ...patch, id: p.id, link: p.link, links: [...(p.links || []), ...(patch.addLinks || [])], savedAt: p.savedAt });
  Object.assign(p, n);
  return p;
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
    // Importados por link: só o mesmo link é o mesmo registro (o usuário pode ter decidido manter dois lugares de mesmo
    // nome na mesma cidade). Demais: regra anterior (mesmo id de origem ou mesmo nome na mesma cidade).
    if (ids.has(p.id) || (p.linkKey ? out.places.some(x => exactKeys(x).includes(p.linkKey)) : findSaved(out, p))) continue;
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
