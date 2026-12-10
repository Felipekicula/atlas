// ATLAS — Descoberta (Fase F): regras temporais de eventos e notícias (D-V2-44).
// Regra central: a data de PUBLICAÇÃO de uma notícia nunca substitui a data de REALIZAÇÃO de um evento.
// Datas só são aceitas quando escritas por completo (dia, mês e ano); sem ano → "data a confirmar".
// Nenhum ano é deduzido da data de publicação, e palavras-chave sozinhas nunca confirmam data.
import { validISODate } from './normalize.js';
import { normText } from '../util.js';

const MONTHS = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const M = '(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)';
const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => validISODate(`${y}-${pad(m)}-${pad(d)}`);

/** Intervalos fechados [aStart, aEnd] e [bStart, bEnd] (AAAA-MM-DD) se cruzam? */
export const overlaps = (aStart, aEnd, bStart, bEnd) => !!(aStart && bStart) && aStart <= (bEnd || bStart) && bStart <= (aEnd || aStart);

/**
 * Lê datas de um texto em português (título/descrição) sem adivinhar:
 * - ranges: datas completas (com ano) → utilizáveis;
 * - partial: dia e mês sem ano → só informativas ("menciona 12 de dezembro");
 * - status: cancelado/adiado quando o texto diz (informação da fonte, não do ATLAS).
 * Datas numéricas seguem o padrão brasileiro dia/mês/ano; datas impossíveis são descartadas.
 */
export function extractDates(text) {
  const s = normText(String(text || '')).replace(/\s+/g, ' ');
  const ranges = [], partial = [], used = [];
  const take = (re, fn) => { for (const m of s.matchAll(re)) { if (used.some(([a, b]) => m.index < b && m.index + m[0].length > a)) continue; if (fn(m) !== false) used.push([m.index, m.index + m[0].length]); } };
  // 12 de dezembro a 3 de janeiro de 2027 (o ano final vale para o fim; o início herda o ano só se o mês não for maior)
  take(new RegExp(`\\b(\\d{1,2})[oº]? de ${M} (?:a|ate|-|–) (\\d{1,2})[oº]? de ${M}(?: de (\\d{4}))?`, 'g'), m => {
    const [d1, m1, d2, m2, y] = [+m[1], MONTHS[m[2]], +m[3], MONTHS[m[4]], m[5] ? +m[5] : null];
    if (!y) { partial.push({ day: d1, month: m1 }, { day: d2, month: m2 }); return; }
    const a = iso(m1 > m2 ? y - 1 : y, m1, d1), b = iso(y, m2, d2);
    if (a && b && a <= b) ranges.push({ start: a, end: b }); else return false;
  });
  // de 12 a 14 de dezembro (de 2026)
  take(new RegExp(`\\b(\\d{1,2})[oº]? (?:a|e|ate|-|–) (\\d{1,2})[oº]? de ${M}(?: de (\\d{4}))?`, 'g'), m => {
    const [d1, d2, mo, y] = [+m[1], +m[2], MONTHS[m[3]], m[4] ? +m[4] : null];
    if (!y) { partial.push({ day: d1, month: mo }, { day: d2, month: mo }); return; }
    const a = iso(y, mo, d1), b = iso(y, mo, d2);
    if (a && b && a <= b) ranges.push({ start: a, end: b }); else return false;
  });
  // 12 de dezembro (de 2026)
  take(new RegExp(`\\b(\\d{1,2})[oº]? de ${M}(?: de (\\d{4}))?`, 'g'), m => {
    const [d, mo, y] = [+m[1], MONTHS[m[2]], m[3] ? +m[3] : null];
    if (!y) { if (d >= 1 && d <= 31) partial.push({ day: d, month: mo }); return; }
    const a = iso(y, mo, d);
    if (a) ranges.push({ start: a, end: a }); else return false;
  });
  // 12/12/2026 (dia/mês/ano) e 12/12 (sem ano → parcial)
  take(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, m => { const a = iso(+m[3], +m[2], +m[1]); if (a) ranges.push({ start: a, end: a }); else return false; });
  take(/\b(\d{1,2})\/(\d{1,2})\b(?!\/)/g, m => { const d = +m[1], mo = +m[2]; if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) partial.push({ day: d, month: mo }); else return false; });
  let status = null;
  if (/\b(adiad[oa]s?|adia|adiamento|remarcad[oa]s?|transferid[oa]s? para)\b/.test(s)) status = 'postponed';
  if (/\b(cancelad[oa]s?|cancela|cancelamento|suspens[oa]s?|suspende)\b/.test(s)) status = 'cancelled';
  return { ranges, partial, status };
}

export const CLASS_LABEL = {
  during: 'Durante sua viagem',
  outside: 'Fora do período',
  tbd: 'Data a confirmar',
  cancelled: 'Cancelado (segundo a fonte)',
  postponed: 'Adiado (segundo a fonte)',
  dated: 'Com data informada',
};

/**
 * Classifica um evento em relação ao período escolhido.
 * ev: { start, end, status, dateSource: 'event'|'text' } — start/end já validados (AAAA-MM-DD).
 * period: { start, end } ou null (sem período → 'dated' quando houver data).
 */
export function classifyEvent(ev, period) {
  if (ev.status === 'cancelled') return 'cancelled';
  if (ev.status === 'postponed') return 'postponed';
  if (!ev.start) return 'tbd';
  if (!period?.start) return 'dated';
  return overlaps(ev.start, ev.end || ev.start, period.start, period.end || period.start) ? 'during' : 'outside';
}

/**
 * Notícia → possível evento. Usa somente datas completas escritas no texto; a data de publicação fica
 * registrada à parte (publishedAt) e nunca entra na classificação.
 */
export function newsTiming(item, period) {
  const x = extractDates(`${item.title} ${item.description || ''}`);
  const inPeriod = x.ranges.filter(r => period?.start && overlaps(r.start, r.end, period.start, period.end || period.start));
  const chosen = inPeriod[0] || x.ranges[0] || null;
  const cls = classifyEvent({ start: chosen?.start || '', end: chosen?.end || '', status: x.status }, period);
  return { cls, range: chosen, partial: x.partial, status: x.status, mentionsDate: !!(x.ranges.length || x.partial.length) };
}

const pt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ptY = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const d = s => new Date(s + 'T12:00:00Z');
/** "12 dez." / "12–14 dez. 2026" / "12 dez. – 3 jan. 2027". */
export function fmtSpan(start, end, { year = true } = {}) {
  if (!start) return '';
  const f = year ? ptY : pt;
  if (!end || end === start) return f.format(d(start));
  return `${pt.format(d(start))} – ${f.format(d(end))}`;
}
export const fmtPartial = p => `${p.day} de ${Object.keys(MONTHS)[p.month - 1].replace('marco', 'março')}`;
