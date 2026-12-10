// ATLAS — Descoberta (Fase F): formato único dos resultados externos, saneamento e deduplicação.
// Todo texto externo vira texto puro (nunca HTML); URLs, coordenadas, datas e preços são validados.
import { clampStr, normText } from '../util.js';

/** Categorias de descoberta → [rótulo, ícone, categoria do roteiro]. */
export const DISC_CATS = {
  nature: ['Natureza', 'tree', 'nature'],
  culture: ['Cultura e história', 'landmark', 'culture'],
  food: ['Gastronomia', 'food', 'food'],
  experience: ['Experiências', 'compass', 'experience'],
  event: ['Eventos', 'music', 'event'],
  shopping: ['Compras', 'bag', 'other'],
  adventure: ['Aventura', 'mountain', 'experience'],
  other: ['Outros', 'pin', 'other'],
};

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** Texto puro a partir de conteúdo externo: remove marcação/scripts, decodifica entidades, colapsa espaços. */
export function plainText(s, max = 500) {
  if (typeof s !== 'string') return '';
  const noScript = s.replace(/<(script|style|iframe|object)[\s\S]*?<\/\1>/gi, ' ');
  const noTags = noScript.replace(/<[^>]*>/g, ' ');
  const decoded = noTags.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return ENT[e.toLowerCase()] ?? m;
  });
  // Sem caracteres de controle nem sinais < > soltos (defesa extra: a renderização também escapa).
  return clampStr(decoded.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim(), max);
}

/** URL externa segura para abrir (http/https, sem credenciais embutidas). */
export function extUrl(u, { https = false, hosts = null } = {}) {
  if (typeof u !== 'string' || u.length > 2000) return '';
  let url;
  try { url = new URL(u.trim()); } catch { return ''; }
  if (!(url.protocol === 'https:' || (!https && url.protocol === 'http:'))) return '';
  if (url.username || url.password) return '';
  if (hosts && !hosts.some(h => url.hostname === h || url.hostname.endsWith('.' + h))) return '';
  return url.href;
}

export const validCoords = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function validISODate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return '';
  const d = new Date(s + 'T12:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Hosts de imagem permitidos (CSP img-src): só Wikimedia, com licença conhecida. */
export const IMAGE_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org'];

/**
 * Resultado normalizado. Campos ausentes ficam vazios/null — nunca inventados.
 * price: { cents, currency, unit: 'person'|'group'|null, estimate, source } ou null (desconhecido ≠ gratuito).
 */
export function makeResult(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const provider = plainText(r.provider, 40) || 'desconhecido';
  const sourceId = plainText(String(r.sourceId ?? ''), 120);
  const lat = Number(r.lat), lng = Number(r.lng), hasXY = validCoords(lat, lng);
  const start = validISODate(r.start), end = validISODate(r.end);
  const img = r.image && typeof r.image === 'object' ? r.image : null;
  const imageUrl = img ? extUrl(img.url, { https: true, hosts: IMAGE_HOSTS }) : '';
  const license = img ? plainText(img.license, 80) : '';
  let price = null;
  if (r.price && typeof r.price === 'object' && Number.isSafeInteger(r.price.cents) && r.price.cents >= 0) {
    price = {
      cents: r.price.cents,
      currency: /^[A-Z]{3}$/.test(r.price.currency || '') ? r.price.currency : 'BRL',
      unit: ['person', 'group'].includes(r.price.unit) ? r.price.unit : null,
      estimate: !!r.price.estimate,
      source: plainText(r.price.source, 120),
    };
  }
  return {
    id: `${provider}:${sourceId || plainText(r.title, 60)}`,
    kind: ['place', 'event', 'news'].includes(r.kind) ? r.kind : 'place',
    title: plainText(r.title, 150) || 'Sem título',
    cat: Object.hasOwn(DISC_CATS, r.cat) ? r.cat : 'other',
    description: plainText(r.description, 400),
    city: plainText(r.city, 80),
    region: plainText(r.region, 80),
    address: plainText(r.address, 200),
    lat: hasXY ? lat : null,
    lng: hasXY ? lng : null,
    start, end: end && start && end >= start ? end : start ? start : '',
    time: TIME.test(r.time || '') ? r.time : '',
    status: ['cancelled', 'postponed'].includes(r.status) ? r.status : null,
    price,
    source: { provider, name: plainText(r.sourceName, 80) || provider, id: sourceId, url: extUrl(r.sourceUrl) },
    links: { official: extUrl(r.officialUrl), tickets: extUrl(r.ticketUrl) },
    publishedAt: typeof r.publishedAt === 'string' && !Number.isNaN(Date.parse(r.publishedAt)) ? new Date(r.publishedAt).toISOString() : '',
    fetchedAt: typeof r.fetchedAt === 'string' && !Number.isNaN(Date.parse(r.fetchedAt)) ? new Date(r.fetchedAt).toISOString() : '',
    // Imagem só com licença identificada; sem licença → elemento neutro da categoria.
    image: imageUrl && license ? { url: imageUrl, author: plainText(img.author, 120), license, licenseUrl: extUrl(img.licenseUrl), page: extUrl(img.page) } : null,
    note: plainText(r.note, 300),
  };
}

export const titleKey = s => normText(s).replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Distância em linha reta (km), fórmula de haversine. */
export function distanceKm(a, b) {
  if (!a || !b || !validCoords(a.lat, a.lng) || !validCoords(b.lat, b.lng)) return null;
  const R = 6371, rad = x => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Remove duplicados sem fundir lugares diferentes: mesmo id de origem, ou mesmo nome a menos de 150 m,
 * ou mesmo nome sem coordenadas na mesma cidade. Mesmo nome longe (> 150 m) = lugares distintos (filiais, homônimos).
 * Eventos: também exigem as mesmas datas.
 */
export function dedupe(list) {
  const out = [], ids = new Set();
  for (const r of list) {
    if (ids.has(r.id)) continue;
    const k = titleKey(r.title);
    const dup = out.find(o => {
      if (titleKey(o.title) !== k || o.kind !== r.kind) return false;
      if (r.kind === 'event' && (o.start !== r.start || o.end !== r.end)) return false;
      const d = distanceKm(o, r);
      if (d !== null) return d < 0.15;
      return o.lat === null && r.lat === null && titleKey(o.city) === titleKey(r.city);
    });
    if (dup) {
      // Mantém o primeiro; completa só o que falta (imagem/coordenadas), sem sobrescrever.
      if (!dup.image && r.image) dup.image = r.image;
      if (dup.lat === null && r.lat !== null) { dup.lat = r.lat; dup.lng = r.lng; }
      (dup.alsoFrom ??= []).push(r.source.name);
      continue;
    }
    ids.add(r.id);
    out.push(r);
  }
  return out;
}
