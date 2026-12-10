// ATLAS — motor financeiro (schema 3). Sem DOM. Todos os valores em centavos inteiros.
//
// Conceitos (nunca confundir):
// - Orçamento: teto planejado para o GRUPO inteiro. Não é saldo bancário.
// - Pago: despesas com status 'paid'.            - Previsto: despesas com status 'planned' (ainda não pagas).
// - Custo projetado = pago + previsto.
// - Saldo atual do orçamento = orçamento − pago.  - Saldo livre projetado = orçamento − custo projetado.
// - Pago por viajante: quanto cada um desembolsou. Responsabilidade: a parte de cada um nas despesas (divisão).
// - Acerto: pago − responsabilidade ± transferências, só com despesas pagas de pagador e divisão conhecidos.
// - Transferências de acerto NÃO são despesas: não entram em pago, previsto, categorias nem orçamento.
//
// As funções de alteração modificam a viagem recebida (use sempre uma cópia, como o `mutate` do app).
import { uid, isValidDate, clampStr, normText, todayISO } from './util.js';
import { MAX_CENTS, isCents, legacyToCents, centsToCsv } from './money.js';

export const FIN_CATS = {
  transport: 'Transporte', food: 'Alimentação', stay: 'Hospedagem', culture: 'Cultura e passeios',
  event: 'Eventos', shopping: 'Compras', other: 'Outros',
};
/** Categoria de atividade (roteiro) → categoria financeira. */
export const ACTIVITY_TO_FIN = { culture: 'culture', nature: 'culture', experience: 'culture', event: 'event', food: 'food', transport: 'transport', stay: 'stay', other: 'other' };
export const METHODS = { '': 'Não informado', pix: 'Pix', cash: 'Dinheiro', credit: 'Cartão de crédito', debit: 'Cartão de débito', transfer: 'Transferência', other: 'Outro' };
export const SPLIT_MODES = ['equal', 'single', 'percent', 'custom'];
export const MAX_TRAVELERS = 100;
export const MAX_RECEIPTS = 10;
/** Limites aplicados na CRIACAO e na importacao (com mensagem). A normalizacao nunca corta registros financeiros. */
export const FIN_LIMITS = { expenses: 20000, transfers: 20000, flagged: 5000, rawChars: 4000 };
const PCT_TOTAL = 10000; // percentuais em pontos-base: 100% = 10000 (aceita 33,33%)

export class FinanceError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const MSG = {
  amount: 'Informe um valor maior que zero e dentro do limite.',
  traveler: 'Viajante desconhecido nesta viagem.',
  participants: 'Escolha ao menos um viajante para dividir a despesa.',
  percent: 'Os percentuais precisam somar exatamente 100%.',
  custom: 'A soma das partes precisa ser igual ao valor da despesa.',
  mode: 'Tipo de divisão inválido.',
  notFound: 'Registro não encontrado. Recarregue a página.',
  transferSame: 'Quem transfere e quem recebe precisam ser pessoas diferentes.',
  inUse: 'Este viajante tem despesas, divisões ou acertos registrados. Revise-os antes de removê-lo.',
  minTravelers: 'A viagem precisa de ao menos um viajante.',
  maxTravelers: `Máximo de ${MAX_TRAVELERS} viajantes.`,
  noAmount: 'Esta atividade não tem valor estimado: informe o valor da previsão.',
  date: 'Data inválida.',
  status: 'Situação inválida.',
  limitExpenses: `Limite de ${FIN_LIMITS.expenses} despesas por viagem atingido. Nada foi apagado.`,
  limitTransfers: `Limite de ${FIN_LIMITS.transfers} acertos por viagem atingido. Nada foi apagado.`,
  receipts: `Máximo de ${MAX_RECEIPTS} comprovantes por despesa.`,
};
const err = code => new FinanceError(code, MSG[code]);
const sum = a => a.reduce((s, x) => s + x, 0);
const ids = t => t.travelers.map(p => p.id);

// ---------------------------------------------------------------- divisão

/**
 * Reparte `total` centavos proporcionalmente aos pesos (inteiros ≥ 0), pelo método do maior resto.
 * Empates de resto vão para quem vem primeiro na ordem. A soma é sempre exatamente `total`.
 * Usa BigInt: total × peso pode passar de 2^53.
 */
export function allocate(total, weights) {
  const W = weights.reduce((s, w) => s + BigInt(w), 0n);
  if (W === 0n) throw err('participants');
  const T = BigInt(total);
  const parts = weights.map((w, i) => { const p = T * BigInt(w); return { i, base: p / W, rem: p % W }; });
  let left = T - parts.reduce((s, p) => s + p.base, 0n);
  const order = [...parts].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const p of order) { if (left <= 0n) break; p.base += 1n; left -= 1n; }
  return parts.map(p => Number(p.base));
}

const sharesOf = (participants, values) => Object.fromEntries(participants.map((id, i) => [id, values[i]]));

/**
 * Monta a divisão de uma despesa.
 * spec: { mode:'equal', participants } | { mode:'single', participants:[id] } |
 *       { mode:'percent', percents:{id: pontos-base} } | { mode:'custom', shares:{id: centavos} }
 * Igual: o centavo indivisível vai para os primeiros participantes, na ordem dos viajantes da viagem.
 */
export function buildSplit(cents, spec, travelerIds) {
  if (!isCents(cents)) throw err('amount');
  if (!spec || !SPLIT_MODES.includes(spec.mode)) throw err('mode');
  const known = new Set(travelerIds);
  const inOrder = list => {
    const set = new Set(list);
    for (const id of set) if (!known.has(id)) throw err('traveler');
    return travelerIds.filter(id => set.has(id)); // ordem estável = ordem dos viajantes
  };
  if (spec.mode === 'equal' || spec.mode === 'single') {
    const p = inOrder(spec.participants || []);
    if (!p.length || (spec.mode === 'single' && p.length !== 1)) throw err('participants');
    return { mode: spec.mode, participants: p, shares: sharesOf(p, allocate(cents, p.map(() => 1))) };
  }
  if (spec.mode === 'percent') {
    const raw = spec.percents && typeof spec.percents === 'object' ? spec.percents : {};
    const p = inOrder(Object.keys(raw).filter(id => raw[id] !== 0));
    const pct = p.map(id => raw[id]);
    if (!p.length || pct.some(v => !Number.isSafeInteger(v) || v < 0 || v > PCT_TOTAL) || sum(pct) !== PCT_TOTAL) throw err('percent');
    return { mode: 'percent', participants: p, percents: sharesOf(p, pct), shares: sharesOf(p, allocate(cents, pct)) };
  }
  const raw = spec.shares && typeof spec.shares === 'object' ? spec.shares : {};
  const p = inOrder(Object.keys(raw));
  const vals = p.map(id => raw[id]);
  if (!p.length || vals.some(v => !isCents(v)) || sum(vals) !== cents) throw err('custom');
  return { mode: 'custom', participants: p, shares: sharesOf(p, vals) };
}

/** Recalcula a divisão para um novo valor. Personalizada: proporcional às partes anteriores (maior resto). */
export function rescaleSplit(split, cents, travelerIds) {
  if (!split) return null;
  if (split.mode === 'custom') {
    const p = split.participants;
    const w = p.map(id => split.shares[id]);
    const vals = sum(w) > 0 ? allocate(cents, w) : allocate(cents, p.map(() => 1));
    return { mode: 'custom', participants: [...p], shares: sharesOf(p, vals) };
  }
  return buildSplit(cents, split.mode === 'percent' ? { mode: 'percent', percents: split.percents } : split, travelerIds);
}

/** Divisão válida para o valor e os viajantes informados? */
export function validSplit(split, cents, travelerIds) {
  if (!split || typeof split !== 'object' || !SPLIT_MODES.includes(split.mode) || !isCents(cents)) return false;
  const p = split.participants, known = new Set(travelerIds);
  if (!Array.isArray(p) || !p.length || new Set(p).size !== p.length || p.some(id => !known.has(id))) return false;
  if (split.mode === 'single' && p.length !== 1) return false;
  const sh = split.shares;
  if (!sh || typeof sh !== 'object' || Object.keys(sh).length !== p.length) return false;
  const vals = p.map(id => sh[id]);
  if (vals.some(v => !isCents(v)) || sum(vals) !== cents) return false;
  if (split.mode === 'percent') {
    const pct = p.map(id => split.percents?.[id]);
    if (pct.some(v => !Number.isSafeInteger(v) || v < 0) || sum(pct) !== PCT_TOTAL) return false;
  }
  return true;
}

/** Normaliza uma divisão vinda do banco ou de backup: válida → cópia limpa; qualquer inconsistência → null (sem inventar). */
export function normSplit(raw, cents, travelerIds) {
  if (!validSplit(raw, cents, travelerIds)) return null;
  const p = travelerIds.filter(id => raw.participants.includes(id));
  const out = { mode: raw.mode, participants: p, shares: sharesOf(p, p.map(id => raw.shares[id])) };
  if (raw.mode === 'percent') out.percents = sharesOf(p, p.map(id => raw.percents[id]));
  return out;
}

// ---------------------------------------------------------------- viajantes

export const travelerName = (t, id) => t.travelers.find(p => p.id === id)?.name || '';
const cleanName = (name, i) => clampStr(name, 40) || `Viajante ${i + 1}`;

/** Quantas referências (pagamentos, divisões, acertos) um viajante tem. */
export function travelerRefs(t, id) {
  let n = 0;
  for (const e of t.expenses) { if (e.payerId === id) n++; if (e.split?.participants.includes(id)) n++; }
  for (const x of t.finance.transfers) if (x.fromId === id || x.toId === id) n++;
  return n;
}
export function addTraveler(t, name) {
  if (t.travelers.length >= MAX_TRAVELERS) throw err('maxTravelers');
  const p = { id: uid(), name: cleanName(name, t.travelers.length) };
  t.travelers.push(p);
  t.people = t.travelers.length;
  return p;
}
export function renameTraveler(t, id, name) {
  const p = t.travelers.find(x => x.id === id);
  if (!p) throw err('traveler');
  p.name = cleanName(name, t.travelers.indexOf(p));
  return p;
}
export function removeTraveler(t, id) {
  if (!t.travelers.some(x => x.id === id)) throw err('traveler');
  if (t.travelers.length <= 1) throw err('minTravelers');
  if (travelerRefs(t, id)) throw err('inUse');
  t.travelers = t.travelers.filter(x => x.id !== id);
  t.people = t.travelers.length;
}
/** Ajusta a quantidade (campo "Viajantes"): acrescenta com nomes padrão; remove do fim só quem não tem registros. */
export function setTravelerCount(t, n, names = []) {
  n = Math.round(Number(n));
  if (!(n >= 1)) throw err('minTravelers');
  if (n > MAX_TRAVELERS) throw err('maxTravelers');
  while (t.travelers.length < n) addTraveler(t, names[t.travelers.length]);
  while (t.travelers.length > n) removeTraveler(t, t.travelers.at(-1).id);
  t.people = t.travelers.length;
}

// ---------------------------------------------------------------- despesas

const findExpense = (t, id) => {
  const e = t.expenses.find(x => x.id === id);
  if (!e) throw err('notFound');
  return e;
};
const checkAmount = c => { if (!isCents(c) || c <= 0) throw err('amount'); return c; };
const checkPayer = (t, id) => {
  if (id === null || id === undefined || id === '') return null;
  if (!ids(t).includes(id)) throw err('traveler');
  return id;
};
const checkDate = d => {
  if (!d) return '';
  if (!isValidDate(d)) throw err('date');
  return d;
};
const defaultSpec = t => ({ mode: 'equal', participants: ids(t) });

/**
 * Nova despesa (paga por padrão). Divisão padrão: igual entre todos os viajantes.
 * input: { title, cents, cat, status, date, payerId, split (spec | null), method, note, activityId, receipts }
 */
export function addExpense(t, input = {}, { now = new Date().toISOString() } = {}) {
  if (t.expenses.length >= FIN_LIMITS.expenses) throw err('limitExpenses');
  const cents = checkAmount(input.cents);
  const status = input.status ?? 'paid';
  if (!['paid', 'planned'].includes(status)) throw err('status');
  const e = {
    id: uid(),
    title: clampStr(input.title, 150) || 'Despesa',
    cents,
    cat: Object.hasOwn(FIN_CATS, input.cat) ? input.cat : 'other',
    status,
    date: checkDate(input.date),
    paidAt: status === 'paid' ? checkDate(input.paidAt ?? input.date) : '',
    plannedCents: null,
    payerId: checkPayer(t, input.payerId),
    split: input.split === null ? null : buildSplit(cents, input.split ?? defaultSpec(t), ids(t)),
    method: Object.hasOwn(METHODS, input.method) ? input.method : '',
    note: clampStr(input.note, 2000),
    activityId: typeof input.activityId === 'string' && input.activityId ? input.activityId : null,
    receipts: [],
    createdAt: now,
    updatedAt: now,
  };
  t.expenses.push(e);
  return e;
}

/**
 * Altera uma despesa mantendo o id. Se o valor mudar sem nova divisão, a divisão é recalculada
 * (igual/percentual/individual exatas; personalizada proporcional) e `rescaled` indica isso.
 * Despesa sem divisão definida (ex.: migrada) continua sem divisão, a menos que uma seja informada.
 */
export function updateExpense(t, id, patch = {}, { now = new Date().toISOString() } = {}) {
  const e = findExpense(t, id);
  const next = { ...e };
  if ('title' in patch) next.title = clampStr(patch.title, 150) || 'Despesa';
  if ('cents' in patch) { next.cents = checkAmount(patch.cents); delete next.invalidAmount; }
  if ('cat' in patch) next.cat = Object.hasOwn(FIN_CATS, patch.cat) ? patch.cat : 'other';
  if ('date' in patch) next.date = checkDate(patch.date);
  if ('payerId' in patch) next.payerId = checkPayer(t, patch.payerId);
  if ('method' in patch) next.method = Object.hasOwn(METHODS, patch.method) ? patch.method : '';
  if ('note' in patch) next.note = clampStr(patch.note, 2000);
  if ('activityId' in patch) next.activityId = typeof patch.activityId === 'string' && patch.activityId ? patch.activityId : null;
  if ('status' in patch) {
    if (!['paid', 'planned'].includes(patch.status)) throw err('status');
    next.status = patch.status;
    next.paidAt = patch.status === 'paid' ? (e.paidAt || next.date || '') : '';
  }
  let rescaled = false;
  if ('split' in patch) next.split = patch.split === null ? null : buildSplit(next.cents, patch.split, ids(t));
  else if (next.cents !== e.cents && e.split) { next.split = rescaleSplit(e.split, next.cents, ids(t)); rescaled = e.split.mode === 'custom'; }
  next.updatedAt = now;
  Object.assign(e, next);
  if (!('invalidAmount' in next)) delete e.invalidAmount;
  return { expense: e, rescaled };
}

/**
 * Converte uma previsão em despesa paga NO PRÓPRIO REGISTRO (mesmo id): nunca cria outro.
 * `cents` opcional = valor efetivamente pago (o previsto fica em `plannedCents`).
 * Chamar de novo numa despesa já paga não muda nada (changed: false) — evita dupla contabilização.
 */
export function markPaid(t, id, { cents, date, payerId, method } = {}, { now = new Date().toISOString() } = {}) {
  const e = findExpense(t, id);
  if (e.status === 'paid') return { expense: e, changed: false, rescaled: false };
  const patch = { status: 'paid' };
  if (cents !== undefined && cents !== e.cents) patch.cents = cents;
  if (payerId !== undefined) patch.payerId = payerId;
  if (method !== undefined) patch.method = method;
  const planned = e.cents;
  const r = updateExpense(t, id, patch, { now });
  e.plannedCents = planned;
  e.paidAt = checkDate(date || '') || todayISO();
  return { expense: e, changed: true, rescaled: r.rescaled };
}

export function deleteExpense(t, id) {
  const e = findExpense(t, id);
  t.expenses = t.expenses.filter(x => x !== e);
  return e;
}

/** Comprovantes: só a estrutura (ids de fotos no store `photos`); a interface vem depois. */
export function setReceipts(t, id, photoIds) {
  const e = findExpense(t, id);
  const list = [...new Set(photoIds)].filter(x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x));
  if (list.length > MAX_RECEIPTS) throw err('receipts');
  e.receipts = list;
  return e;
}

/**
 * Previsões abertas parecidas com um gasto que está sendo registrado (mesma categoria e valor até 20 %
 * diferente, ou mesmo título). A interface oferece "usar a previsão" em vez de criar outra despesa.
 */
export function findPlannedMatches(t, draft = {}) {
  const title = normText(draft.title || '');
  return t.expenses
    .filter(e => e.status === 'planned')
    .map(e => {
      const sameTitle = title && title !== 'despesa' && normText(e.title) === title;
      const close = isCents(draft.cents) && draft.cents > 0 && e.cat === draft.cat && Math.abs(e.cents - draft.cents) * 5 <= e.cents;
      return { e, score: (sameTitle ? 2 : 0) + (close ? 1 : 0) };
    })
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score || Math.abs(a.e.cents - (draft.cents || 0)) - Math.abs(b.e.cents - (draft.cents || 0)))
    .map(x => x.e);
}

/**
 * Previsão a partir de uma atividade do roteiro. Idempotente: se já existe despesa ligada à atividade, devolve-a.
 * Valor padrão: custo estimado da atividade (por pessoa, schema 2) × número de viajantes.
 */
export function planFromActivity(t, activity, { cents, date } = {}, opts) {
  if (!activity?.id) throw err('notFound');
  const existing = t.expenses.find(e => e.activityId === activity.id);
  if (existing) return { expense: existing, created: false };
  let value = cents;
  if (value === undefined) {
    const per = legacyToCents(activity.cost);
    if (per === null) throw err('noAmount');
    value = per * t.travelers.length;
  }
  const dayKey = Object.entries(t.days || {}).find(([, list]) => list.some(i => i.id === activity.id))?.[0] || '';
  const expense = addExpense(t, {
    title: activity.title, cents: value, cat: ACTIVITY_TO_FIN[activity.cat] || 'other', status: 'planned',
    date: date ?? dayKey, activityId: activity.id,
  }, opts);
  return { expense, created: true };
}

// ---------------------------------------------------------------- acertos (transferências)

export function addTransfer(t, { fromId, toId, cents, date, note } = {}, { now = new Date().toISOString() } = {}) {
  if (t.finance.transfers.length >= FIN_LIMITS.transfers) throw err('limitTransfers');
  checkAmount(cents);
  if (!ids(t).includes(fromId) || !ids(t).includes(toId)) throw err('traveler');
  if (fromId === toId) throw err('transferSame');
  const x = { id: uid(), fromId, toId, cents, date: checkDate(date) || todayISO(), note: clampStr(note, 300), createdAt: now };
  t.finance.transfers.push(x);
  return x;
}
export function updateTransfer(t, id, patch = {}) {
  const x = t.finance.transfers.find(y => y.id === id);
  if (!x) throw err('notFound');
  const next = { ...x, ...patch, id: x.id };
  checkAmount(next.cents);
  if (!ids(t).includes(next.fromId) || !ids(t).includes(next.toId)) throw err('traveler');
  if (next.fromId === next.toId) throw err('transferSame');
  next.date = checkDate(next.date) || x.date;
  next.note = clampStr(next.note, 300);
  Object.assign(x, next);
  return x;
}
export function deleteTransfer(t, id) {
  const x = t.finance.transfers.find(y => y.id === id);
  if (!x) throw err('notFound');
  t.finance.transfers = t.finance.transfers.filter(y => y !== x);
  return x;
}

// ---------------------------------------------------------------- orçamento

/** Define o orçamento total (null = a definir) e, opcionalmente, limites por categoria ({cat: centavos|null}). */
export function setBudget(t, budgetCents, limits) {
  if (budgetCents !== null && (!isCents(budgetCents) || budgetCents <= 0)) throw err('amount');
  t.finance.budgetCents = budgetCents;
  if (limits) {
    const out = {};
    for (const [k, v] of Object.entries(limits)) {
      if (!Object.hasOwn(FIN_CATS, k) || v === null || v === undefined) continue;
      if (!isCents(v) || v <= 0) throw err('amount');
      out[k] = v;
    }
    t.finance.limits = out;
  }
}

// ---------------------------------------------------------------- cálculos

const isPaid = e => e.status === 'paid';
const hasSplit = (t, e) => validSplit(e.split, e.cents, ids(t));
const settleable = (t, e) => isPaid(e) && e.payerId && ids(t).includes(e.payerId) && hasSplit(t, e);

/** Totais da viagem e por categoria. Transferências nunca entram. */
export function summarize(t) {
  const paid = sum(t.expenses.filter(isPaid).map(e => e.cents));
  const planned = sum(t.expenses.filter(e => !isPaid(e)).map(e => e.cents));
  const budget = t.finance.budgetCents;
  const projected = paid + planned;
  const byCategory = Object.keys(FIN_CATS).map(cat => {
    const list = t.expenses.filter(e => e.cat === cat);
    const p = sum(list.filter(isPaid).map(e => e.cents)), q = sum(list.filter(e => !isPaid(e)).map(e => e.cents));
    const limit = t.finance.limits[cat] ?? null;
    return { cat, label: FIN_CATS[cat], paid: p, planned: q, projected: p + q, limit, over: limit !== null && p + q > limit };
  });
  return {
    budget,
    paid,
    planned,
    projected,
    currentBalance: budget === null ? null : budget - paid,
    projectedFree: budget === null ? null : budget - projected,
    overBudgetPaid: budget !== null && paid > budget,
    overBudgetProjected: budget !== null && projected > budget,
    usedRatio: budget ? projected / budget : null,
    counts: { paid: t.expenses.filter(isPaid).length, planned: t.expenses.filter(e => !isPaid(e)).length, transfers: t.finance.transfers.length },
    byCategory,
  };
}

/**
 * Por viajante: quanto pagou, responsabilidade (parte nas despesas pagas / previstas), transferências e saldo de acerto.
 * `unassigned` mostra o que fica de fora do acerto: pago sem pagador conhecido e pago sem divisão definida.
 */
export function travelerTotals(t) {
  const tid = ids(t);
  const row = id => ({ id, name: travelerName(t, id), paid: 0, share: 0, sharePlanned: 0, shareProjected: 0, sent: 0, received: 0, net: 0 });
  const by = new Map(tid.map(id => [id, row(id)]));
  let noPayer = 0, noSplit = 0, plannedNoSplit = 0, excludedCount = 0;
  for (const e of t.expenses) {
    const split = hasSplit(t, e);
    if (isPaid(e)) {
      if (e.payerId && by.has(e.payerId)) by.get(e.payerId).paid += e.cents;
      else noPayer += e.cents;
      if (split) for (const id of e.split.participants) by.get(id).share += e.split.shares[id];
      else noSplit += e.cents;
      if (settleable(t, e)) {
        by.get(e.payerId).net += e.cents;
        for (const id of e.split.participants) by.get(id).net -= e.split.shares[id];
      } else excludedCount++;
    } else if (split) for (const id of e.split.participants) by.get(id).sharePlanned += e.split.shares[id];
    else plannedNoSplit += e.cents;
  }
  for (const x of t.finance.transfers) {
    if (!by.has(x.fromId) || !by.has(x.toId)) continue;
    by.get(x.fromId).sent += x.cents; by.get(x.fromId).net += x.cents;
    by.get(x.toId).received += x.cents; by.get(x.toId).net -= x.cents;
  }
  const travelers = tid.map(id => { const r = by.get(id); r.shareProjected = r.share + r.sharePlanned; return r; });
  return { travelers, unassigned: { noPayer, noSplit, plannedNoSplit, excludedCount } };
}

/**
 * Acerto entre viajantes. net > 0: a pessoa tem a receber; net < 0: tem a pagar. Σ net = 0 sempre.
 * `suggestions`: transferências que zeram os saldos (maiores valores primeiro; empates pela ordem dos viajantes).
 * `partial`: há despesas pagas fora do cálculo (pagador ou divisão desconhecidos) — o acerto não é definitivo.
 */
export function settlement(t) {
  const { travelers, unassigned } = travelerTotals(t);
  const order = new Map(travelers.map((r, i) => [r.id, i]));
  const cred = travelers.filter(r => r.net > 0).map(r => ({ id: r.id, v: r.net }));
  const debt = travelers.filter(r => r.net < 0).map(r => ({ id: r.id, v: -r.net }));
  const sortList = l => l.sort((a, b) => b.v - a.v || order.get(a.id) - order.get(b.id));
  const suggestions = [];
  sortList(cred); sortList(debt);
  while (cred.length && debt.length) {
    const c = cred[0], d = debt[0], v = Math.min(c.v, d.v);
    suggestions.push({ fromId: d.id, toId: c.id, cents: v });
    c.v -= v; d.v -= v;
    if (!c.v) cred.shift();
    if (!d.v) debt.shift();
    sortList(cred); sortList(debt);
  }
  const partial = unassigned.excludedCount > 0;
  return {
    net: Object.fromEntries(travelers.map(r => [r.id, r.net])),
    suggestions,
    partial,
    excludedCents: sum(t.expenses.filter(e => isPaid(e) && !settleable(t, e)).map(e => e.cents)),
    excludedCount: unassigned.excludedCount,
    settled: !partial && travelers.every(r => r.net === 0),
  };
}

/** Despesa precisa de revisão (pagas sem pagador ou sem divisão, em viagens com mais de uma pessoa). */
export const needsReview = (t, e) => !!e.invalidAmount || (isPaid(e) && !settleable(t, e) && t.travelers.length > 1);

// ---------------------------------------------------------------- extrato e CSV

/**
 * Extrato com filtros: { kind:'all'|'expense'|'transfer', status:'all'|'paid'|'planned', cat, travelerId, date, from, to, review }.
 * Ordem: data mais recente primeiro (sem data por último), depois criação.
 */
export function statement(t, f = {}) {
  const want = (v, x) => !v || v === 'all' || v === x;
  const inRange = d => (!f.from || (d && d >= f.from)) && (!f.to || (d && d <= f.to)) && want(f.date, d);
  const rows = [];
  if (want(f.kind, 'expense')) {
    for (const e of t.expenses) {
      if (!want(f.status, e.status) || !want(f.cat, e.cat) || !inRange(e.date)) continue;
      if (f.travelerId && f.travelerId !== 'all' && e.payerId !== f.travelerId && !e.split?.participants.includes(f.travelerId)) continue;
      if (f.review && !needsReview(t, e)) continue;
      rows.push({ kind: 'expense', id: e.id, date: e.date, createdAt: e.createdAt || '', cents: e.cents, item: e });
    }
  }
  if (want(f.kind, 'transfer') && (!f.status || f.status === 'all') && (!f.cat || f.cat === 'all') && !f.review) {
    for (const x of t.finance.transfers) {
      if (!inRange(x.date)) continue;
      if (f.travelerId && f.travelerId !== 'all' && x.fromId !== f.travelerId && x.toId !== f.travelerId) continue;
      rows.push({ kind: 'transfer', id: x.id, date: x.date, createdAt: x.createdAt || '', cents: x.cents, item: x });
    }
  }
  return rows.sort((a, b) => (b.date ? 1 : 0) - (a.date ? 1 : 0) || (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

const SPLIT_LABEL = { equal: 'Igual', single: 'Individual', percent: 'Percentual', custom: 'Valores personalizados' };
const brDate = d => (d ? d.split('-').reverse().join('/') : '');
/** Célula CSV: aspas duplicadas e proteção contra fórmulas (= + - @ tab CR no início). */
export const csvCell = v => '"' + String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replaceAll('"', '""') + '"';

/**
 * CSV do extrato (as linhas recebidas, ou todas): separador ";", decimal com vírgula, BOM UTF-8 e CRLF —
 * abre direto no Excel/Planilhas em pt-BR. Acertos aparecem como "Acerto (transferência)", sem parte de viajantes.
 */
export function toCSV(t, rows = statement(t)) {
  const people = t.travelers;
  const head = ['Tipo', 'Data', 'Descrição', 'Categoria', 'Situação', 'Valor (R$)', 'Previsto originalmente (R$)', 'Pago em', 'Pagador', 'Divisão',
    ...people.map(p => `Parte de ${p.name} (R$)`), 'Forma de pagamento', 'Observação'];
  const lines = [head];
  for (const r of rows) {
    const x = r.item;
    if (r.kind === 'transfer') {
      lines.push(['Acerto (transferência)', brDate(x.date), `${travelerName(t, x.fromId)} → ${travelerName(t, x.toId)}`, '', '', centsToCsv(x.cents), '', '', travelerName(t, x.fromId), '',
        ...people.map(() => ''), '', x.note]);
      continue;
    }
    const split = hasSplit(t, x) ? x.split : null;
    lines.push([
      'Despesa', brDate(x.date), x.title, FIN_CATS[x.cat] || FIN_CATS.other, x.status === 'paid' ? 'Pago' : 'Previsto', centsToCsv(x.cents),
      x.plannedCents === null || x.plannedCents === undefined ? '' : centsToCsv(x.plannedCents), brDate(x.paidAt),
      x.payerId ? travelerName(t, x.payerId) : 'Não informado',
      split ? SPLIT_LABEL[split.mode] : 'Não definida',
      ...people.map(p => (split && p.id in split.shares ? centsToCsv(split.shares[p.id]) : '')),
      METHODS[x.method] || METHODS[''], x.note,
    ]);
  }
  return '﻿' + lines.map(l => l.map(csvCell).join(';')).join('\r\n');
}

// ---------------------------------------------------------------- invariantes

/** Verifica as regras que nunca podem ser quebradas. Retorna a lista de violações (vazia = ok). */
export function checkInvariants(t) {
  const v = [], tid = ids(t);
  if (new Set(tid).size !== tid.length) v.push('ids de viajantes repetidos');
  if (t.people !== tid.length) v.push('people diferente do número de viajantes');
  for (const e of t.expenses) {
    if (!isCents(e.cents)) v.push(`despesa ${e.id}: valor fora de centavos inteiros`);
    if (e.split && !validSplit(e.split, e.cents, tid)) v.push(`despesa ${e.id}: divisão não soma o valor`);
    if (e.payerId && !tid.includes(e.payerId)) v.push(`despesa ${e.id}: pagador desconhecido`);
    if (!['paid', 'planned'].includes(e.status)) v.push(`despesa ${e.id}: situação inválida`);
  }
  for (const x of t.finance.transfers) if (!isCents(x.cents) || x.fromId === x.toId) v.push(`acerto ${x.id}: inválido`);
  const s = summarize(t);
  if (s.projected !== s.paid + s.planned) v.push('projetado ≠ pago + previsto');
  if (sum(s.byCategory.map(c => c.projected)) !== s.projected) v.push('categorias não somam o total');
  const tt = travelerTotals(t);
  if (sum(tt.travelers.map(r => r.net)) !== 0) v.push('saldos de acerto não somam zero');
  if (sum(tt.travelers.map(r => r.share)) + tt.unassigned.noSplit !== s.paid) v.push('responsabilidades não fecham com o total pago');
  if (s.paid > MAX_CENTS * 1000) v.push('total fora do limite seguro');
  return v;
}
