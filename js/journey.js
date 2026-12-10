// ATLAS — modo viagem e acervo: cálculos puros (sem DOM), testáveis no Node.
// Regras: visitado = atividade CONCLUÍDA (estar no roteiro não basta); cidades só do campo "cidade" informado;
// coordenadas só as cadastradas; valores financeiros só do motor (pagos; previstos nunca contam como realizados).
import { dates, isValidDate, normText, parseDate } from './util.js';
import { summarize } from './finance.js';

const DAY = 864e5;
const between = (a, b) => Math.round((parseDate(b) - parseDate(a)) / DAY);
const sum = a => a.reduce((s, x) => s + x, 0);

/**
 * Situação da viagem numa data (AAAA-MM-DD, fuso local):
 * finished (marcada como realizada) · undated (sem datas) · before · during (dia N de M) · after (terminou, não marcada).
 */
export function travelDay(t, today) {
  const ds = t.start ? dates(t.start, t.end) : [];
  if (t.status === 'past') return { phase: 'finished', total: ds.length };
  if (!ds.length) return { phase: 'undated', total: 0 };
  if (today < t.start) return { phase: 'before', total: ds.length, daysUntil: between(today, t.start) };
  if (today > t.end) return { phase: 'after', total: ds.length, daysSince: between(t.end, today) };
  return { phase: 'during', total: ds.length, day: today, index: ds.indexOf(today) + 1 };
}

/**
 * Agenda de um dia. `now` = "HH:MM" quando o dia é hoje (para identificar atrasos), senão null.
 * late: pendente com horário já passado (continua pendente — nada é concluído sozinho).
 * next: primeira pendente ainda no horário (ou sem horário); se só restarem atrasadas, a primeira atrasada.
 */
export function dayAgenda(t, key, now = null) {
  const list = key === 'none' ? t.unscheduled : t.days[key] || [];
  const items = list.map(e => ({ e, done: e.status === 'done', late: e.status !== 'done' && !!now && !!e.time && e.time < now }));
  const pending = items.filter(i => !i.done);
  const next = pending.find(i => !i.late) || pending[0] || null;
  return { items, total: items.length, done: items.length - pending.length, pending: pending.length, late: pending.filter(i => i.late), next };
}

/** Pendências de dias anteriores da viagem (antes de `key`), na ordem dos dias. */
export function pendingBefore(t, key) {
  if (!t.start || !isValidDate(key)) return [];
  return dates(t.start, t.end).filter(d => d < key).flatMap(d => (t.days[d] || []).filter(e => e.status !== 'done').map(e => ({ e, day: d })));
}

/** Gastos pagos no dia (centavos). Transferências não são despesas; valores inválidos tornam o total parcial. */
export function paidOnDay(t, day) {
  const list = t.expenses.filter(e => e.status === 'paid' && e.date === day);
  return { cents: sum(list.filter(e => !e.invalidAmount).map(e => e.cents)), count: list.length, partial: list.some(e => e.invalidAmount) };
}

// ------------------------------------------------------------------ acervo

const placeKey = s => normText(s).replace(/[^a-z0-9 ]/g, '').trim();

/** Lugares efetivamente visitados: atividades concluídas, sem repetir o mesmo lugar na mesma viagem. */
export function visitedPlaces(trips) {
  const out = [], seen = new Set();
  for (const t of trips) {
    const entries = [...Object.entries(t.days).flatMap(([d, l]) => l.map(e => [d, e])), ...t.unscheduled.map(e => ['', e])];
    for (const [day, e] of entries) {
      if (e.status !== 'done') continue;
      const k = t.id + '|' + placeKey(e.title);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ key: k, title: e.title, place: e.place, cat: e.cat, lat: Number.isFinite(e.lat) ? e.lat : null, lng: Number.isFinite(e.lng) ? e.lng : null, tripId: t.id, tripTitle: t.title, day, fromPlaceId: e.fromPlaceId || null });
    }
  }
  return out.sort((a, b) => (b.day || '').localeCompare(a.day || ''));
}

/**
 * Lista de desejos: lugares salvos (Explorar) de qualquer viagem que ainda não foram visitados
 * — nem por atividade concluída ligada a ele, nem por atividade concluída com o mesmo nome.
 */
export function wishlist(trips) {
  const visited = visitedPlaces(trips);
  const byId = new Set(visited.map(v => v.fromPlaceId).filter(Boolean));
  const byName = new Set(visited.map(v => placeKey(v.title)));
  return trips.flatMap(t => t.places.filter(p => !byId.has(p.id) && !byName.has(placeKey(p.title))).map(p => ({ place: p, tripId: t.id, tripTitle: t.title, tripPast: t.status === 'past' })));
}

/** Cidades visitadas: só viagens realizadas com o campo "cidade" preenchido (nunca deduzidas do título). */
export function citiesVisited(trips) {
  const map = new Map();
  for (const t of trips) {
    if (t.status !== 'past' || !t.city) continue;
    const k = placeKey(t.city);
    if (!map.has(k)) map.set(k, { city: t.city, trips: [] });
    map.get(k).trips.push({ id: t.id, title: t.title, start: t.start });
  }
  return [...map.values()].sort((a, b) => a.city.localeCompare(b.city, 'pt-BR'));
}

/** Estatísticas reais do acervo. Dias viajados só de viagens realizadas com datas conhecidas. */
export function archiveStats(trips) {
  const past = trips.filter(t => t.status === 'past');
  const dated = past.filter(t => t.start);
  return {
    pastTrips: past.length,
    cities: citiesVisited(trips).length,
    pastWithoutCity: past.filter(t => !t.city).length,
    visited: visitedPlaces(trips).length,
    memories: sum(trips.map(t => t.memories.length)),
    photos: sum(trips.map(t => t.memories.reduce((s, m) => s + m.photoIds.length, 0))),
    daysTraveled: sum(dated.map(t => dates(t.start, t.end).length)),
    pastWithoutDates: past.length - dated.length,
  };
}

/**
 * Histórico financeiro das viagens REALIZADAS. Só despesas pagas (previstas não pagas ficam de fora e são contadas à parte);
 * transferências nunca entram. Média diária só com datas; comparação só com orçamento definido; valores inválidos → parcial.
 * filtros: { year: 'all' | 'AAAA', tripId: 'all' | id }  (viagens sem datas só aparecem em "todos os anos")
 */
export function financeHistory(trips, { year = 'all', tripId = 'all' } = {}) {
  const past = trips.filter(t => t.status === 'past')
    .filter(t => year === 'all' || (t.start && t.start.slice(0, 4) === String(year)))
    .filter(t => tripId === 'all' || t.id === tripId)
    .sort((a, b) => (b.start || '').localeCompare(a.start || '') || a.title.localeCompare(b.title, 'pt-BR'));
  const rows = past.map(t => {
    const f = summarize(t);
    const days = t.start ? dates(t.start, t.end).length : null;
    const partial = t.expenses.some(e => e.invalidAmount);
    return {
      id: t.id, title: t.title, start: t.start, end: t.end, days,
      paid: f.paid, plannedOpen: f.planned, plannedCount: f.counts.planned,
      budget: f.budget, invalidBudget: !!t.finance.invalidBudget,
      diff: f.budget === null ? null : f.budget - f.paid, // > 0 economia · < 0 excesso
      daily: days ? Math.round(f.paid / days) : null,
      partial,
      byCategory: Object.fromEntries(f.byCategory.map(c => [c.cat, c.paid])),
    };
  });
  const withBudget = rows.filter(r => r.budget !== null);
  const cats = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.byCategory)) cats[k] = (cats[k] || 0) + v;
  return {
    rows,
    totalPaid: sum(rows.map(r => r.paid)),
    partial: rows.some(r => r.partial),
    plannedOpen: sum(rows.map(r => r.plannedOpen)),
    byCategory: cats,
    budgetCompare: withBudget.length ? { trips: withBudget.length, budget: sum(withBudget.map(r => r.budget)), paid: sum(withBudget.map(r => r.paid)), diff: sum(withBudget.map(r => r.diff)) } : null,
    withoutBudget: rows.length - withBudget.length,
    withoutDates: rows.filter(r => r.days === null).length,
    years: [...new Set(trips.filter(t => t.status === 'past' && t.start).map(t => t.start.slice(0, 4)))].sort().reverse(),
  };
}

/**
 * Fase F: conflitos de horário ao incluir uma atividade num dia. Só quando os dois horários são conhecidos.
 * Considera a duração cadastrada (ou 60 min quando ausente) — conflito = intervalos que se sobrepõem.
 * Nunca altera a lista: apenas informa.
 */
export function timeConflicts(list, time, durationMin = null) {
  const toMin = t => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t || '') ? +t.slice(0, 2) * 60 + +t.slice(3) : null);
  const a = toMin(time);
  if (a === null) return [];
  const aEnd = a + (durationMin > 0 ? durationMin : 60);
  return (list || []).filter(e => {
    const b = toMin(e.time);
    if (b === null || e.status === 'done') return false;
    const bEnd = b + (e.durationMin > 0 ? e.durationMin : 60);
    return a < bEnd && b < aEnd;
  });
}
