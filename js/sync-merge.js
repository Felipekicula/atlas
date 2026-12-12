// ATLAS 0.7.0 — mesclagem de três vias da viagem compartilhada (funções puras, sem rede).
// Parte compartilhada: dados da viagem, roteiro, atividades, sugestões, despesas, orçamento, previsões e acertos.
// Fica só no aparelho: memórias, foto de capa, comprovantes e os campos internos rev/updatedAt.

const LOCAL_TOP = ['memories', 'coverPhotoId', 'rev', 'updatedAt'];

/** Texto canônico (chaves ordenadas): comparação estável entre aparelhos. */
export function canon(v) {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
}
const same = (a, b) => canon(a) === canon(b);

/** A parte da viagem que vai para o servidor. */
export function sharedDoc(t) {
  const d = structuredClone(t);
  for (const k of LOCAL_TOP) delete d[k];
  d.expenses = (d.expenses || []).map(({ receipts, ...e }) => e);
  return d;
}

/** Aplica a parte compartilhada sobre a viagem local, preservando o que é só do aparelho. */
export function applyShared(local, doc) {
  const rec = new Map((local?.expenses || []).map(e => [e.id, e.receipts || []]));
  const t = structuredClone(doc);
  t.memories = structuredClone(local?.memories || []);
  t.coverPhotoId = local?.coverPhotoId ?? null;
  t.rev = local?.rev || 0;
  t.updatedAt = local?.updatedAt || new Date().toISOString();
  t.expenses = (t.expenses || []).map(e => ({ ...e, receipts: rec.get(e.id) || [] }));
  return t;
}

// Cada registro com id vira uma chave independente: edições em registros diferentes se combinam sem conflito.
function flatten(d) {
  const m = new Map();
  // people é derivado de travelers (mesclados juntos): evita contagem e lista de viajantes divergentes.
  for (const [k, v] of Object.entries(d || {})) if (!['days', 'unscheduled', 'places', 'expenses', 'finance', 'people'].includes(k)) m.set('f:' + k, v);
  const { transfers = [], ...fin } = d?.finance || {};
  for (const [k, v] of Object.entries(fin)) m.set('fin:' + k, v);
  const list = (pre, arr, ord, at) => { (arr || []).forEach(x => m.set(pre + x.id, at === undefined ? x : { at, v: x })); m.set('ord:' + ord, (arr || []).map(x => x.id)); };
  list('tr:', transfers, 'tr');
  for (const [day, arr] of Object.entries(d?.days || {})) list('it:', arr, 'd:' + day, day);
  list('it:', d?.unscheduled, 'none', 'none');
  list('pl:', d?.places, 'pl');
  list('ex:', d?.expenses, 'ex');
  return m;
}

function unflatten(m) {
  const d = {}, finance = { transfers: [] }, days = {}, unscheduled = [], places = [], expenses = [];
  const rec = { tr: new Map(), pl: new Map(), ex: new Map() }, items = new Map();
  for (const [k, v] of m) {
    const [p, ...rest] = k.split(':'), key = rest.join(':');
    if (p === 'f') d[key] = v;
    else if (p === 'fin') finance[key] = v;
    else if (p === 'it') items.set(key, v);
    else if (rec[p]) rec[p].set(key, v);
  }
  const ordered = (ordKey, pool, filter = () => true) => {
    const out = [], ids = m.get('ord:' + ordKey) || [];
    for (const id of ids) if (pool.has(id) && filter(id)) { out.push(id); }
    for (const id of pool.keys()) if (!out.includes(id) && filter(id)) out.push(id);
    return out;
  };
  finance.transfers = ordered('tr', rec.tr).map(id => rec.tr.get(id));
  places.push(...ordered('pl', rec.pl).map(id => rec.pl.get(id)));
  expenses.push(...ordered('ex', rec.ex).map(id => rec.ex.get(id)));
  const dayKeys = new Set([...m.keys()].filter(k => k.startsWith('ord:d:')).map(k => k.slice(6)));
  for (const v of items.values()) if (v.at !== 'none') dayKeys.add(v.at);
  for (const day of [...dayKeys].sort()) days[day] = ordered('d:' + day, items, id => items.get(id).at === day).map(id => items.get(id).v);
  unscheduled.push(...ordered('none', items, id => items.get(id).at === 'none').map(id => items.get(id).v));
  if (Array.isArray(d.travelers)) d.people = d.travelers.length;
  return { ...d, finance, days, unscheduled, places, expenses };
}

const KIND = { f: 'Dado da viagem', fin: 'Orçamento', tr: 'Acerto', it: 'Atividade', pl: 'Sugestão', ex: 'Despesa' };
const FIELD = { title: 'nome', city: 'destino', start: 'início', end: 'fim', status: 'situação', people: 'viajantes', travelers: 'viajantes', stay: 'hospedagem', notes: 'observações', interests: 'interesses', budgetCents: 'orçamento do grupo', limits: 'limites por categoria' };
function labelOf(key, v) {
  const [p, ...rest] = key.split(':'), name = rest.join(':');
  const x = v && (v.v || v);
  const t = x && typeof x === 'object' && x.title ? ` "${String(x.title).slice(0, 80)}"` : '';
  return (KIND[p] || 'Registro') + (p === 'f' || p === 'fin' ? ` (${FIELD[name] || name})` : t);
}

/**
 * Mesclagem de três vias. base = última versão sincronizada; local = este aparelho; remote = servidor.
 * Regras: igual dos dois lados → fica; mudou só de um lado → vale a mudança; mudou dos dois lados de formas
 * diferentes → CONFLITO: vale a versão do servidor (ou a que não foi excluída) e a outra fica guardada para revisão.
 * Ordem das listas não gera conflito (vale a ordem local; itens novos vão para o fim).
 * protect: chaves que não podem sumir em silêncio (ex.: despesas com comprovante só neste aparelho).
 */
export function merge3(base, local, remote, { protect = new Set() } = {}) {
  const B = flatten(base), L = flatten(local), R = flatten(remote);
  const out = new Map(), conflicts = [];
  for (const k of new Set([...B.keys(), ...L.keys(), ...R.keys()])) {
    const b = B.get(k), l = L.get(k), r = R.get(k);
    let v;
    if (same(l, r)) v = l;
    else if (same(l, b)) {
      v = r;
      if (r === undefined && l !== undefined && protect.has(k)) { v = l; conflicts.push({ key: k, label: labelOf(k, l), local: l, remote: null, reason: 'deleted-remote-protected' }); }
    } else if (same(r, b)) v = l;
    else if (k.startsWith('ord:')) v = l ?? r;
    else {
      v = r === undefined ? l : r;
      conflicts.push({ key: k, label: labelOf(k, l ?? r), local: l ?? null, remote: r ?? null, reason: r === undefined ? 'deleted-remote' : l === undefined ? 'deleted-local' : 'both-edited' });
    }
    if (v !== undefined) out.set(k, v);
  }
  return { doc: unflatten(out), conflicts };
}

/** Reaplica a versão local guardada num conflito ("manter a minha"). value null = remover. */
export function applyConflictChoice(doc, key, value) {
  const m = flatten(doc);
  if (value === null || value === undefined) m.delete(key); else m.set(key, value);
  return unflatten(m);
}

/** Despesas com comprovante neste aparelho: a exclusão vinda do outro aparelho vira conflito, não perda. */
export const protectedKeys = t => new Set((t?.expenses || []).filter(e => (e.receipts || []).length).map(e => 'ex:' + e.id));
