// ATLAS — Descoberta (Fase F): motor local e determinístico de ordenação (D-V2-45).
// Não é inteligência artificial: só pesos fixos e explicáveis. Mesma entrada → mesma ordem.
import { DISC_CATS, distanceKm, titleKey } from './normalize.js';
import { classifyEvent } from './temporal.js';
import { normText } from '../util.js';

export const SORTS = { relevance: 'Relevância', distance: 'Distância' };

/**
 * ctx: { q, cats: Set<cat> (interesses), origin: {lat,lng,label}|null, saved: Set<titleKey|id>, visited: Set<titleKey>, period }
 * Devolve { score, reasons[], distance (km|null), timing (classe temporal|null) }.
 */
export function scoreResult(r, ctx = {}) {
  let score = 0;
  const reasons = [];
  const q = normText(ctx.q || '');
  if (q) {
    const t = normText(r.title), dsc = normText(r.description);
    const words = q.split(' ').filter(w => w.length > 1);
    const inTitle = words.filter(w => t.includes(w)).length, inDesc = words.filter(w => dsc.includes(w)).length;
    if (words.length && inTitle === words.length) { score += 6; reasons.push('Corresponde à sua pesquisa'); }
    else if (inTitle) score += 3 * (inTitle / words.length);
    else if (inDesc) score += 1.5 * (inDesc / words.length);
  }
  if (ctx.cats?.size && ctx.cats.has(r.cat)) { score += 3; reasons.push(`Compatível com seu interesse em ${DISC_CATS[r.cat][0].toLowerCase()}`); }
  const distance = ctx.origin ? distanceKm(ctx.origin, r) : null;
  if (distance !== null) {
    score += Math.max(0, 3 - distance / 2); // até 3 pontos; zero a partir de 6 km
    if (distance <= 1.5 && ctx.origin.near) reasons.push('Próximo à sua localização');
  }
  const key = titleKey(r.title);
  if (ctx.saved?.has(r.id) || ctx.saved?.has(key)) { score += 2; reasons.push('Lugar que você salvou'); }
  if (ctx.visited?.has(key)) { score -= 3; reasons.push('Você já visitou'); }
  let timing = null;
  if (r.kind === 'event') {
    timing = classifyEvent(r, ctx.period);
    if (timing === 'during') { score += 5; reasons.unshift('Acontece durante sua viagem'); }
    if (timing === 'during' || timing === 'outside' || timing === 'dated') { score += 1; reasons.push('Evento de data confirmada pela fonte'); }
    if (timing === 'outside') score -= 6;
    if (timing === 'cancelled' || timing === 'postponed') score -= 8;
  }
  if (r.cat === 'other') score -= 0.5;              // classificação incerta
  if (r.image) score += 0.3;                         // ficha mais completa
  if (r.description) score += 0.2;
  return { score: Math.round(score * 100) / 100, reasons: [...new Set(reasons)].slice(0, 3), distance, timing };
}

/** Ordena sem mudar os objetos originais. Distância: itens sem coordenadas vão para o fim (ordem por relevância). */
export function rank(list, ctx = {}, sort = 'relevance') {
  const scored = list.map((r, i) => ({ r, i, ...scoreResult(r, ctx) }));
  scored.sort((a, b) => {
    if (sort === 'distance') {
      if (a.distance === null && b.distance !== null) return 1;
      if (b.distance === null && a.distance !== null) return -1;
      if (a.distance !== null && b.distance !== null && a.distance !== b.distance) return a.distance - b.distance;
    }
    return b.score - a.score || a.r.title.localeCompare(b.r.title, 'pt-BR') || a.i - b.i;
  });
  return scored;
}

/** "350 m" / "1,2 km" — sempre em linha reta (não é distância de deslocamento). */
export function fmtDistance(km) {
  if (km === null || km === undefined) return '';
  if (km < 1) return `${Math.max(10, Math.round(km * 100) * 10)} m`;
  return `${km.toLocaleString('pt-BR', { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}
