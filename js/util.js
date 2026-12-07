// ATLAS — utilitários puros (sem DOM). Testáveis no Node.

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const uid = () =>
  globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
/** Escapa texto para uso seguro em HTML e em atributos entre aspas. */
export const esc = s => String(s ?? '').replace(/[&<>"'`]/g, c => ESC[c]);

const pad = n => String(n).padStart(2, '0');
/** Data no fuso LOCAL do dispositivo (nunca UTC). */
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = (now = new Date()) => isoDate(now);
export const parseDate = s => new Date(s + 'T12:00:00');

export function isValidDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = parseDate(s);
  return !Number.isNaN(d.getTime()) && isoDate(d) === s;
}

/** Lista de datas entre a e b (inclusive), limitada a `max` dias. */
export function dates(a, b, max = 370) {
  if (!isValidDate(a) || !isValidDate(b)) return [];
  const out = [];
  for (let d = parseDate(a), end = parseDate(b); d <= end && out.length < max; d.setDate(d.getDate() + 1)) out.push(isoDate(d));
  return out;
}

export const fmt = d => (isValidDate(d) ? parseDate(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : 'A definir');
export const fmtFull = d =>
  isValidDate(d) ? parseDate(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }) : 'A definir';

/** Período compacto com o ano: "12–14 dez. 2026", "28 dez. 2026 – 3 jan. 2027". */
export function fmtRange(a, b) {
  if (!isValidDate(a)) return 'Datas a definir';
  if (!isValidDate(b)) b = a;
  const p = s => { const d = parseDate(s); return { d: d.getDate(), m: d.toLocaleDateString('pt-BR', { month: 'short' }), y: d.getFullYear() }; };
  const x = p(a), z = p(b);
  if (a === b) return `${x.d} ${x.m} ${x.y}`;
  if (x.y === z.y && x.m === z.m) return `${x.d}–${z.d} ${z.m} ${z.y}`;
  if (x.y === z.y) return `${x.d} ${x.m} – ${z.d} ${z.m} ${z.y}`;
  return `${x.d} ${x.m} ${x.y} – ${z.d} ${z.m} ${z.y}`;
}

export const dayName = d => parseDate(d).toLocaleDateString('pt-BR', { weekday: 'long' });
export function money(n, currency = 'BRL') {
  try { return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency }); }
  catch { return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
}

/** Aceita apenas URLs http(s); qualquer outra coisa vira ''. */
export function safeUrl(u) {
  if (typeof u !== 'string' || !u.trim()) return '';
  try {
    const x = new URL(u.trim());
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : '';
  } catch {
    return '';
  }
}

export const clampStr = (s, max = 500) =>
  typeof s === 'string' ? s.trim().slice(0, max) : typeof s === 'number' && Number.isFinite(s) ? String(s).slice(0, max) : '';

export function num(v, { min = -Infinity, max = Infinity, def = null } = {}) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return def;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
}

export const normText = s =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Insere respeitando o horário: antes da primeira atividade com horário maior,
 * ou logo após a última com horário (atividades "livres" ficam depois).
 * Sem horário, vai para o fim. A ordem manual dos demais itens é mantida.
 */
export function insertByTime(list, item) {
  if (!item.time) {
    list.push(item);
    return list;
  }
  let i = list.findIndex(x => x.time && x.time > item.time);
  if (i < 0) {
    let last = -1;
    list.forEach((x, j) => { if (x.time) last = j; });
    i = last + 1;
  }
  list.splice(i, 0, item);
  return list;
}

export function dataUrlToBlob(dataUrl) {
  const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(dataUrl || '');
  if (!m) throw new Error('Imagem inválida.');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}
