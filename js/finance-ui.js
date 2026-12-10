// ATLAS — interface financeira (Fase D): Resumo, Extrato, Orçamento, Acertos, revisão de dados antigos
// e os painéis de gasto, pagamento, orçamento e transferência.
// Todos os números vêm do motor (js/finance.js); este módulo só monta telas e formulários.
import { esc, fmt, fmtFull, todayISO, isoDate, normText, dayName, uid } from './util.js';
import { ico, btn, data, toast, modal, field, moneyField, area, select, optional, more, compressImage } from './ui.js';
import * as store from './store.js';
import { parseMoney, formatCents, centsToInput } from './money.js';
import {
  FIN_CATS, METHODS, ACTIVITY_TO_FIN, summarize, travelerTotals, settlement, statement, toCSV, needsReview,
  addExpense, updateExpense, markPaid, addTransfer, updateTransfer, deleteTransfer, setBudget, findPlannedMatches,
  buildSplit, travelerName, validSplit, setReceipts, MAX_RECEIPTS,
} from './finance.js';
import { allItems } from './model.js';

const CAT_ICON = { transport: 'bus', food: 'food', stay: 'bed', culture: 'landmark', event: 'music', shopping: 'case', other: 'wallet' };
const TABS = [['summary', 'Resumo'], ['statement', 'Extrato'], ['budget', 'Orçamento'], ['settle', 'Acertos']];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sum = a => a.reduce((s, x) => s + x, 0);
const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);
const brDate = d => (d ? fmt(d) : 'Sem data');
export const defaultFinState = () => ({ tab: 'summary', q: '', status: 'all', cat: 'all', traveler: 'all', from: '', to: '', order: 'desc' });

/** Qualidade dos dados: valores desconhecidos tornam os totais parciais (nunca definitivos). */
export function finQuality(x) {
  const invalid = x.expenses.filter(e => e.invalidAmount);
  return {
    invalid: invalid.length,
    invalidBudget: !!x.finance.invalidBudget,
    invalidTransfers: (x.finance.invalidTransfers || []).length,
    review: x.expenses.filter(e => needsReview(x, e)).length,
    partialTotals: invalid.length > 0 || !!x.finance.invalidBudget,
  };
}
const reviewCount = x => { const q = finQuality(x); return q.review + (q.invalidBudget ? 1 : 0) + q.invalidTransfers; };

export function financeUI(ctx) {
  const { S, trip, mutate, render, deleteItem, tripTop } = ctx;
  // Estado das áreas (aba e filtros) é por viagem: trocar de viagem volta ao Resumo, sem filtros.
  const fin = () => { const id = trip()?.id; if (!S.fin || S.fin.tripId !== id) S.fin = { ...defaultFinState(), tripId: id }; return S.fin; };
  const ids = x => x.travelers.map(p => p.id);
  const payerLabel = (x, e) => (e.payerId ? travelerName(x, e.payerId) : 'Pagador não informado');
  const dayOf = (x, id) => Object.entries(x.days).find(([, l]) => l.some(i => i.id === id))?.[0] || (x.unscheduled.some(i => i.id === id) ? 'none' : '');
  const activityById = (x, id) => allItems(x).find(i => i.id === id) || null;
  const reasons = (x, e) => [e.invalidAmount && `valor inválido (“${e.invalidAmount}”)`, e.status === 'paid' && x.people > 1 && !e.payerId && 'pagador desconhecido',
    e.status === 'paid' && x.people > 1 && !validSplit(e.split, e.cents, ids(x)) && 'divisão não definida'].filter(Boolean);
  const partialPill = '<span class="pill provisional">Parcial — não definitivo</span>';

  // ------------------------------------------------------------ componentes
  const amountCell = e => (e.invalidAmount ? '<b class="money neg">Valor inválido</b>' : `<b class="money">${formatCents(e.cents)}</b>`);
  const statusBadge = e => `<span class="badge ${e.status}">${e.status === 'paid' ? 'Pago' : 'Previsto'}</span>`;
  const expRow = (x, e) => `<button type="button" class="finrow ${e.status}${e.invalidAmount ? ' invalid' : ''}" ${data({ act: 'expenseDetail', id: e.id })}><span class="tile">${ico(CAT_ICON[e.cat] || 'wallet')}</span><span class="grow"><strong class="cardtitle">${esc(e.title)}</strong><span class="small muted">${esc([FIN_CATS[e.cat], brDate(e.date), payerLabel(x, e)].join(' · '))}</span>${needsReview(x, e) ? '<span class="pill provisional">Revisar</span>' : ''}</span><span class="amt">${amountCell(e)}${statusBadge(e)}</span></button>`;
  const trRow = (x, t) => `<button type="button" class="finrow transfer" ${data({ act: 'editTransfer', id: t.id })}><span class="tile sand">${ico('arrow')}</span><span class="grow"><strong class="cardtitle">${esc(travelerName(x, t.fromId))} → ${esc(travelerName(x, t.toId))}</strong><span class="small muted">${esc(brDate(t.date))} · acerto (não é despesa)${t.note ? ' · ' + esc(t.note) : ''}</span></span><span class="amt"><b class="money">${formatCents(t.cents)}</b><span class="badge transfer">Acerto</span></span></button>`;
  /** Barra com pago (cheio) e previsto (listrado) sobre o limite (ou o total). */
  const stackBar = (paid, planned, base, over) => `<div class="stack${over ? ' over' : ''}" role="img" aria-label="Pago ${formatCents(paid)}, previsto ${formatCents(planned)}"><span class="p" style="width:${pct(paid, base)}%"></span><span class="q" style="width:${Math.min(pct(planned, base), 100 - pct(paid, base))}%"></span></div>`;

  // ------------------------------------------------------------ telas
  function view(x) {
    const F = fin(), rc = reviewCount(x);
    const tabs = `<div class="fintabs" role="tablist" aria-label="Áreas de Finanças">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${F.tab === k}" class="${F.tab === k ? 'active' : ''}" ${data({ act: 'finTab', v: k })}>${l}${k === 'summary' && rc ? ` <span class="dotbadge" aria-label="${rc} pendências">${rc}</span>` : ''}</button>`).join('')}</div>`;
    const body = F.tab === 'statement' ? statementView(x) : F.tab === 'budget' ? budgetView(x) : F.tab === 'settle' ? settleView(x) : F.tab === 'review' ? reviewView(x) : summaryView(x);
    // Revisão sempre a um toque enquanto houver pendências (o Resumo já mostra o alerta completo).
    const reviewBar = rc && !['summary', 'review'].includes(F.tab) ? `<div class="alert warn compact">${ico('clock')}<span class="grow">${plural(rc, 'pendência', 'pendências')} de revisão: totais e acertos podem estar incompletos.</span>${btn('Revisar', 'finTab', 'sm', { v: 'review' })}</div>` : '';
    return tripTop(x) + tabs + reviewBar + body;
  }

  function summaryView(x) {
    const f = summarize(x), q = finQuality(x), rc = reviewCount(x);
    const hero = f.budget === null
      ? `<div class="finhero"><div class="eyebrow">Custo total projetado</div><div class="big">${formatCents(f.projected)}</div><small>${q.invalidBudget ? `Orçamento inválido no arquivo original (“${esc(x.finance.invalidBudget)}”): a definir.` : 'Orçamento do grupo a definir — sem orçamento não há saldo.'}</small>${q.partialTotals ? `<div style="margin-top:8px">${partialPill}</div>` : ''}<div class="row wrap" style="margin-top:12px">${btn('Definir orçamento', 'editBudget', 'sm light')}</div></div>`
      : `<div class="finhero"><div class="row between"><div class="eyebrow">Saldo livre projetado</div>${q.partialTotals ? partialPill : ''}</div><div class="big ${f.projectedFree < 0 ? 'neg' : ''}">${formatCents(f.projectedFree)}</div><small>Orçamento do grupo menos pagos e previstos${q.partialTotals ? ' — há valores desconhecidos' : ''}. Não é saldo bancário.</small>${stackBar(f.paid, f.planned, Math.max(f.budget, f.projected), f.overBudgetProjected)}<div class="row between small"><span>${Math.round((f.projected / f.budget) * 100)}% do orçamento comprometido</span></div><p class="small legend light"><span class="key p"></span> pago <span class="key q"></span> previsto</p></div>`;
    const stat = (label, value, cls = '', hint = '') => `<div class="card ${cls}"><div class="eyebrow">${label}</div><strong>${value}</strong>${hint ? `<small class="muted">${hint}</small>` : ''}</div>`;
    const grid = `<div class="finstats">${stat('Orçamento total', f.budget === null ? 'A definir' : formatCents(f.budget))}${stat('Pago', formatCents(f.paid), 'paid', plural(f.counts.paid, 'despesa', 'despesas'))}${stat('Previsto', formatCents(f.planned), 'planned', plural(f.counts.planned, 'a pagar', 'a pagar'))}${stat('Saldo atual', f.budget === null ? '—' : formatCents(f.currentBalance), f.currentBalance < 0 ? 'negcard' : '', 'orçamento − pago')}${stat('Custo projetado', formatCents(f.projected), '', 'pago + previsto')}${stat('Média por pessoa', formatCents(Math.round(f.projected / x.people)), '', `custo projetado ÷ ${x.people}`)}</div>`;
    const alerts = [];
    if (f.overBudgetPaid) alerts.push(['neg', `Os pagos já excedem o orçamento em ${formatCents(f.paid - f.budget)}.`]);
    else if (f.overBudgetProjected) alerts.push(['neg', `O custo projetado excede o orçamento em ${formatCents(f.projected - f.budget)}.`]);
    for (const c of f.byCategory.filter(c => c.over)) alerts.push(['neg', `${c.label}: ${formatCents(c.projected - c.limit)} acima do limite.`]);
    if (q.invalid) alerts.push(['warn', `${plural(q.invalid, 'valor inválido preservado', 'valores inválidos preservados')} para revisão: os totais são parciais.`]);
    if (rc) alerts.push(['warn', `${plural(rc, 'pendência', 'pendências')} de revisão financeira.`, true]);
    const archived = (x.finance.archivedTransfers || []).length;
    const alertHtml = (alerts.length ? `<section class="section"><div class="alerts">${alerts.map(([k, t, rev]) => `<div class="alert ${k}">${ico(k === 'neg' ? 'info' : 'clock')}<span class="grow">${t}</span>${rev ? btn('Revisar', 'finTab', 'sm', { v: 'review' }) : ''}</div>`).join('')}</div></section>` : '') +
      (archived && !rc ? `<p class="small muted" style="margin-top:10px">${btn(`Registros arquivados (${archived})`, 'finTab', 'sm ghost', { v: 'review' })} fora dos cálculos, recuperáveis.</p>` : '');
    const cats = f.byCategory.filter(c => c.projected || c.limit !== null);
    const catHtml = cats.length ? `<section class="section"><div class="sectionhead"><h2>Por categoria</h2>${btn('Orçamento', 'finTab', 'sm ghost', { v: 'budget' })}</div><div class="card">${cats.map(c => `<div class="catrow"><div class="row between"><span class="row"><span class="tile">${ico(CAT_ICON[c.cat])}</span><b class="small">${c.label}</b></span><span class="money ${c.over ? 'neg' : ''}">${formatCents(c.projected)}${c.limit !== null ? `<small class="muted"> / ${formatCents(c.limit)}</small>` : ''}</span></div>${stackBar(c.paid, c.planned, Math.max(c.limit ?? 0, f.projected, 1), c.over)}</div>`).join('')}<p class="small muted legend"><span class="key p"></span> pago <span class="key q"></span> previsto</p></div></section>` : '';
    const recent = x.expenses.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 4);
    const estimate = allItems(x).reduce((s, e) => s + Number(e.cost || 0), 0) * x.people;
    return hero + `<div class="row wrap finactions">${btn(ico('plus') + ' Registrar gasto', 'newExpense', 'primary')}${btn(ico('clock') + ' Prever gasto', 'planExpense', 'soft')}</div>` + grid + alertHtml + catHtml +
      `<section class="section"><div class="sectionhead"><h2>Últimos lançamentos</h2>${btn('Extrato', 'finTab', 'sm ghost', { v: 'statement' })}</div><div class="card list">${recent.map(e => expRow(x, e)).join('') || '<p class="muted small">Nenhuma despesa ainda. “Registrar gasto”: basta o valor.</p>'}</div><div class="note">Estimativa dos valores cadastrados no roteiro: ${esc(formatMoneyReais(estimate))} para ${x.people} pessoa(s). Não inclui custos sem valor informado. Estimativas não viram despesas sozinhas.</div></section>`;
  }
  const formatMoneyReais = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  function filteredRows(x) {
    const F = fin();
    const kind = F.status === 'transfer' ? 'transfer' : F.status === 'all' ? 'all' : 'expense';
    let rows = statement(x, { kind, status: ['paid', 'planned'].includes(F.status) ? F.status : 'all', cat: F.cat, travelerId: F.traveler, from: F.from || undefined, to: F.to || undefined });
    const q = normText(F.q);
    if (q) rows = rows.filter(r => normText(r.kind === 'expense' ? `${r.item.title} ${r.item.note} ${FIN_CATS[r.item.cat]}` : `${travelerName(x, r.item.fromId)} ${travelerName(x, r.item.toId)} ${r.item.note}`).includes(q));
    if (F.order === 'asc') rows = rows.slice().reverse();
    return rows;
  }
  function statementView(x) {
    const F = fin(), rows = filteredRows(x), exps = rows.filter(r => r.kind === 'expense').map(r => r.item);
    const chip = (v, l) => `<button type="button" class="chipbtn ${F.status === v ? 'active' : ''}" aria-pressed="${F.status === v}" ${data({ act: 'finStatus', v })}>${l}</button>`;
    const active = [F.cat !== 'all', F.traveler !== 'all', !!F.from, !!F.to, F.order !== 'desc'].filter(Boolean).length;
    return `<div class="row wrap finactions">${btn(ico('plus') + ' Registrar gasto', 'newExpense', 'primary')}${btn(ico('clock') + ' Prever', 'planExpense', 'soft')}${btn(ico('download') + ' CSV', 'exportCSV', 'ghost')}</div>` +
      `<label class="search">${ico('search')}<span class="sr">Buscar no extrato</span><input type="search" data-on="finq" value="${esc(F.q)}" placeholder="Buscar no extrato" aria-label="Buscar no extrato" enterkeyhint="search" autocomplete="off"></label>` +
      `<p class="small muted legend"><span class="badge paid">Pago</span> já pago · <span class="badge planned">Previsto</span> compromisso a pagar · <span class="badge transfer">Acerto</span> transferência, não é despesa</p>` +
      `<div class="chiprow" role="group" aria-label="Situação">${chip('all', 'Todos')}${chip('paid', 'Pagos')}${chip('planned', 'Previstos')}${chip('transfer', 'Acertos')}</div>` +
      `<details class="filters" ${active ? 'open' : ''}><summary>Filtros${active ? ` (${active})` : ''}</summary><div class="filtergrid">` +
      `<label class="small">Categoria<select class="selectpill" data-on="fincat"><option value="all">Todas</option>${Object.entries(FIN_CATS).map(([k, l]) => `<option value="${k}" ${F.cat === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` +
      `<label class="small">Viajante<select class="selectpill" data-on="fintraveler"><option value="all">Todos</option>${x.travelers.map(p => `<option value="${esc(p.id)}" ${F.traveler === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` +
      `<label class="small">De<input class="selectpill" type="date" data-on="finfrom" value="${esc(F.from)}"></label><label class="small">Até<input class="selectpill" type="date" data-on="finto" value="${esc(F.to)}"></label>` +
      `<label class="small">Ordem<select class="selectpill" data-on="finorder"><option value="desc">Mais recentes primeiro</option><option value="asc" ${F.order === 'asc' ? 'selected' : ''}>Mais antigos primeiro</option></select></label>` +
      `${btn('Limpar filtros', 'finClear', 'sm ghost')}</div></details>` +
      `<p class="small muted" id="finsummary">${plural(rows.length, 'lançamento', 'lançamentos')} · pagos ${formatCents(sum(exps.filter(e => e.status === 'paid').map(e => e.cents)))} · previstos ${formatCents(sum(exps.filter(e => e.status === 'planned').map(e => e.cents)))}${exps.some(e => e.invalidAmount) ? ' · com valores inválidos (parcial)' : ''}</p>` +
      `<div class="card list" id="finlist">${rows.map(r => (r.kind === 'expense' ? expRow(x, r.item) : trRow(x, r.item))).join('') || '<p class="muted small">Nada neste filtro.</p>'}</div>`;
  }

  function budgetView(x) {
    const f = summarize(x), q = finQuality(x), limits = x.finance.limits, sumLim = sum(Object.values(limits));
    const head = `<div class="card"><div class="row between"><div><div class="eyebrow">Orçamento total do grupo</div><div class="stat">${f.budget === null ? 'A definir' : formatCents(f.budget)}</div></div>${btn(ico('edit') + ' Editar', 'editBudget', 'sm soft')}</div>` +
      (q.invalidBudget ? `<div class="note warn">Orçamento inválido no arquivo original (“${esc(x.finance.invalidBudget)}”). Defina um valor ou mantenha “a definir” em Revisão.</div>` : '') +
      (f.budget !== null && sumLim ? (sumLim > f.budget ? `<div class="note warn">Os limites por categoria somam ${formatCents(sumLim)}, ${formatCents(sumLim - f.budget)} acima do orçamento total. O total não muda automaticamente.</div>` : `<p class="small muted" style="margin-top:8px">Distribuído em limites: ${formatCents(sumLim)} · não distribuído: <b>${formatCents(f.budget - sumLim)}</b></p>`) : '') +
      `<p class="small muted" style="margin-top:8px">Limites por categoria são opcionais e não alteram o orçamento total.</p></div>`;
    const rows = f.byCategory.map(c => {
      const avail = c.limit === null ? null : c.limit - c.projected;
      return `<div class="catrow"><div class="row between"><span class="row"><span class="tile">${ico(CAT_ICON[c.cat])}</span><b>${c.label}</b></span><span class="small ${c.over ? 'neg' : 'muted'}">${c.limit === null ? 'sem limite' : c.over ? `excedido em ${formatCents(-avail)}` : `disponível ${formatCents(avail)}`}</span></div>${stackBar(c.paid, c.planned, Math.max(c.limit ?? 0, c.projected, 1), c.over)}<div class="row between small muted"><span>pago ${formatCents(c.paid)} · previsto ${formatCents(c.planned)}</span><span>${c.limit === null ? '' : 'limite ' + formatCents(c.limit)}</span></div></div>`;
    }).join('');
    return head + `<section class="section"><div class="sectionhead"><h2>Por categoria</h2></div><div class="card">${rows}<p class="small muted legend"><span class="key p"></span> pago <span class="key q"></span> previsto</p></div></section>`;
  }

  function settleView(x) {
    if (x.travelers.length === 1) {
      const tt = travelerTotals(x).travelers[0];
      return `<div class="card"><h3>Viagem individual</h3><p class="small muted" style="margin-top:4px">Com um viajante não há acertos. ${esc(tt.name)} desembolsou ${formatCents(tt.paid)}.</p></div>`;
    }
    const st = settlement(x), tt = travelerTotals(x);
    const banner = st.partial
      ? `<div class="alert warn">${ico('clock')}<span class="grow"><b>Acerto parcial — não é definitivo.</b> ${plural(st.excludedCount, 'despesa paga', 'despesas pagas')} (${formatCents(st.excludedCents)}) sem pagador ou divisão definidos ${st.excludedCount === 1 ? 'fica' : 'ficam'} fora do cálculo.</span>${btn('Revisar', 'finTab', 'sm', { v: 'review' })}</div>`
      : st.settled ? `<div class="alert ok">${ico('check')}<span class="grow"><b>Tudo acertado.</b> Ninguém deve nada a ninguém.</span></div>` : '';
    const cards = tt.travelers.map(r => `<div class="card person"><div class="row between"><b>${esc(r.name)}</b><span class="money ${r.net < 0 ? 'neg' : ''}">${r.net > 0 ? 'a receber ' + formatCents(r.net) : r.net < 0 ? 'a pagar ' + formatCents(-r.net) : 'em dia'}${st.partial ? ' <small class="muted">(parcial)</small>' : ''}</span></div><dl class="kv"><dt>Desembolsou</dt><dd>${formatCents(r.paid)}</dd><dt>Responsabilidade (pagas)</dt><dd>${formatCents(r.share)}</dd><dt>Parte nas previstas</dt><dd>${formatCents(r.sharePlanned)}</dd>${r.sent || r.received ? `<dt>Transferiu / recebeu</dt><dd>${formatCents(r.sent)} / ${formatCents(r.received)}</dd>` : ''}</dl></div>`).join('');
    const sugg = st.suggestions.length ? `<section class="section settlefirst"><div class="sectionhead"><h2>Para acertar</h2></div>${st.partial ? '<p class="small muted">Calculadas só com as despesas de pagador e divisão definidos.</p>' : ''}<div class="card list">${st.suggestions.map(s => `<div class="finrow static"><span class="tile">${ico('arrow')}</span><span class="grow"><strong class="cardtitle">${esc(travelerName(x, s.fromId))} paga ${formatCents(s.cents)} a ${esc(travelerName(x, s.toId))}</strong></span>${btn('Registrar', 'newTransfer', 'sm primary', { from: s.fromId, to: s.toId, c: s.cents })}</div>`).join('')}</div></section>` : '';
    const history = `<section class="section"><div class="sectionhead"><h2>Transferências registradas</h2>${btn(ico('plus') + ' Registrar', 'newTransfer', 'sm soft')}</div><div class="card list">${x.finance.transfers.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).map(t => trRow(x, t)).join('') || '<p class="muted small">Nenhuma transferência registrada. Transferências não aumentam o custo da viagem.</p>'}</div></section>`;
    const details = `<section class="section"><div class="sectionhead"><h2>Detalhes por viajante</h2></div><div class="persons">${cards}</div><p class="small muted" style="margin-top:8px">Desembolsou = quanto a pessoa pagou. Responsabilidade = a parte dela nas despesas pagas, pela divisão. A média por pessoa (Resumo) é só uma referência.</p></section>`;
    return banner + sugg + details + history;
  }

  function reviewView(x) {
    const items = x.expenses.filter(e => needsReview(x, e));
    const q = finQuality(x), bad = x.finance.invalidTransfers || [];
    const exp = items.map(e => `<div class="reviewitem"><div class="row between"><b class="break">${esc(e.title)}</b>${amountCell(e)}</div><p class="small muted">${esc(reasons(x, e).join(' · ') || 'revisar')}${e.legacy ? ` · original: ${esc(e.legacy.value === null ? '—' : String(e.legacy.value))}${e.legacy.payer ? ` (“${esc(e.legacy.payer)}”)` : ''}` : ''}</p><div class="row wrap">${btn(ico('edit') + ' Corrigir', 'editExpense', 'sm primary', { id: e.id })}</div></div>`).join('');
    const budget = q.invalidBudget ? `<div class="reviewitem"><b>Orçamento inválido</b><p class="small muted">Valor no arquivo original: “${esc(x.finance.invalidBudget)}”. Enquanto isso, o orçamento fica “a definir”.</p><div class="row wrap">${btn('Definir orçamento', 'editBudget', 'sm primary')}${btn('Manter a definir', 'keepBudgetUndefined', 'sm')}</div></div>` : '';
    const trs = bad.map((raw, i) => `<div class="reviewitem"><b>Transferência inválida preservada</b><p class="small muted break"><code>${esc(raw)}</code></p><div class="row wrap">${btn('Registrar como acerto', 'newTransfer', 'sm primary')}${btn('Arquivar', 'archiveInvalidTransfer', 'sm', { i })}</div></div>`).join('');
    const arch = x.finance.archivedTransfers || [];
    const archHtml = arch.length ? `<section class="section"><div class="sectionhead"><h2>Arquivados</h2><span class="pill">${arch.length}</span></div><p class="small muted">Registros inválidos guardados sem entrar em nenhum cálculo. Podem voltar para a revisão.</p><div class="card list">${arch.map((a, i) => `<div class="reviewitem"><p class="small muted break"><code>${esc(a.raw)}</code></p><p class="small muted">${a.at ? 'arquivado em ' + esc(fmtFull(a.at.slice(0, 10))) : ''}</p><div class="row wrap">${btn('Voltar para a revisão', 'restoreArchivedTransfer', 'sm', { i })}</div></div>`).join('')}</div></section>` : '';
    const any = exp || budget || trs;
    return `<div class="row between" style="margin-bottom:10px"><h2>Revisão financeira</h2>${btn(ico('back') + ' Resumo', 'finTab', 'sm ghost', { v: 'summary' })}</div>` +
      (any ? `<p class="small muted">Dados antigos ou importados com informações faltando. Os valores originais continuam preservados${S.snapshot ? ' (e na cópia anterior à atualização, em Configurações)' : ''}.</p><div class="card list review">${exp}${budget}${trs}</div>` : `<div class="alert ok">${ico('check')}<span class="grow">Nada para revisar.</span></div>`) + archHtml;
  }

  // ------------------------------------------------------------ formulário de gasto
  const splitDefaults = (x, old) => {
    const sp = old?.split, eq = Math.floor(10000 / x.travelers.length);
    return {
      mode: old ? (sp?.mode || 'none') : 'equal',
      part: sp?.mode === 'equal' ? sp.participants : ids(x),
      single: sp?.mode === 'single' ? sp.participants[0] : (old?.payerId || x.travelers[0].id),
      pct: id => (sp?.mode === 'percent' ? centsToInput(sp.percents[id] || 0) : centsToInput(id === x.travelers[0].id ? 10000 - eq * (x.travelers.length - 1) : eq)),
      val: id => (sp?.mode === 'custom' || sp?.mode === 'equal' ? centsToInput(sp.shares[id] || 0) : ''),
    };
  };
  function splitFields(x, old) {
    if (x.travelers.length < 2) return '';
    const d = splitDefaults(x, old);
    const mode = (v, l) => `<label class="chip"><input type="radio" name="splitmode" value="${v}" ${d.mode === v ? 'checked' : ''}><span>${l}</span></label>`;
    const open = old && d.mode !== 'equal';
    return `<details class="splitdetails" ${open ? 'open' : ''}><summary><span>Divisão</span><span class="small muted" id="splitsummary"></span></summary><fieldset class="choiceset"><legend class="sr">Tipo de divisão</legend><div class="chips">${mode('equal', 'Igual')}${mode('single', 'Individual')}${mode('percent', 'Percentual')}${mode('custom', 'Valores')}${old && !old.split ? mode('none', 'Ainda não definida') : ''}</div>` +
      `<div class="splitbox" data-mode="equal" ${d.mode === 'equal' ? '' : 'hidden'}>${x.travelers.map(p => `<label class="checkrow"><input type="checkbox" name="part" value="${esc(p.id)}" ${d.part.includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}</div>` +
      `<div class="splitbox" data-mode="single" ${d.mode === 'single' ? '' : 'hidden'}>${select('Despesa de', 'single', x.travelers.map(p => [p.id, p.name]), d.single)}</div>` +
      `<div class="splitbox grid2" data-mode="percent" ${d.mode === 'percent' ? '' : 'hidden'}>${x.travelers.map(p => `<label>${esc(p.name)} (%)<input type="text" name="pct_${esc(p.id)}" value="${esc(d.pct(p.id))}" inputmode="decimal" autocomplete="off"></label>`).join('')}</div>` +
      `<div class="splitbox grid2" data-mode="custom" ${d.mode === 'custom' ? '' : 'hidden'}>${x.travelers.map(p => `<label>${esc(p.name)} (R$)<input type="text" name="val_${esc(p.id)}" value="${esc(d.val(p.id))}" inputmode="decimal" autocomplete="off" placeholder="0,00"></label>`).join('')}</div>` +
      `<div class="splitpreview" id="splitpreview" aria-live="polite"></div></fieldset></details>`;
  }
  /** Lê a divisão do formulário. undefined = padrão do motor (1 viajante); null = "ainda não definida". */
  function readSplit(form, x) {
    if (x.travelers.length < 2) return undefined;
    const m = form.querySelector('input[name=splitmode]:checked')?.value || 'equal';
    if (m === 'none') return null;
    if (m === 'equal') return { mode: 'equal', participants: [...form.querySelectorAll('input[name=part]:checked')].map(i => i.value) };
    if (m === 'single') return { mode: 'single', participants: [form.elements.single.value] };
    const read = (prefix, label) => Object.fromEntries(x.travelers.map(p => {
      const raw = form.elements[prefix + p.id].value.trim();
      if (!raw) return [p.id, 0];
      const v = parseMoney(raw);
      if (!v.ok) throw new Error(`${label} de ${p.name}: ${v.message}`);
      return [p.id, v.cents];
    }));
    if (m === 'percent') return { mode: 'percent', percents: read('pct_', 'Percentual') }; // "33,33" → 3333 pontos-base
    return { mode: 'custom', shares: read('val_', 'Valor') };
  }
  function refreshExpenseForm() {
    const form = document.getElementById('modalform');
    if (!form || form.dataset.kind !== 'expense') return;
    const x = trip(), raw = form.elements.value.value, v = parseMoney(raw), prev = document.getElementById('amountpreview');
    if (prev) prev.innerHTML = !raw.trim() ? '' : v.ok ? `Valor: <b>${formatCents(v.cents)}</b>${v.ambiguous ? ' — <span class="neg">confira: entrada ambígua</span>' : ''}` : `<span class="neg">${esc(v.message)}</span>`;
    const st = form.querySelector('input[name=status]:checked')?.value;
    const pl = form.querySelector('label.payerlabel');
    if (pl) pl.firstChild.textContent = st === 'planned' ? 'Quem vai pagar?' : 'Quem pagou?';
    const mode = form.querySelector('input[name=splitmode]:checked')?.value;
    form.querySelectorAll('.splitbox').forEach(b => { b.hidden = b.dataset.mode !== mode; });
    const sp = document.getElementById('splitpreview'), sum = document.getElementById('splitsummary');
    if (!sp) return;
    const label = { equal: 'igual', single: 'individual', percent: 'percentual', custom: 'por valores', none: 'ainda não definida' }[mode] || 'igual';
    const show = (html, short) => { sp.innerHTML = html; if (sum) sum.innerHTML = short; };
    if (mode === 'none') { show('<span class="small muted">Sem divisão: fica fora do acerto até ser definida.</span>', 'ainda não definida'); return; }
    if (!v.ok || v.cents <= 0) { show('<span class="small muted">Informe o valor para ver a parte de cada um.</span>', label); return; }
    try {
      const s = buildSplit(v.cents, readSplit(form, x), ids(x));
      const parts = s.participants.map(id => `<b>${esc(travelerName(x, id))}</b> ${formatCents(s.shares[id])}`).join(' · ');
      show(`<span class="small">Partes: ${parts}</span>`, `${label} · ${parts}`);
    } catch (e) { show(`<span class="small neg">${esc(e.message)}</span>`, `<span class="neg">${label} · revisar</span>`); }
  }
  /**
   * Cadastro rápido/edição de gasto. preset: { status, title, cat, activityId, date, estimate } (a partir do roteiro).
   * Previsão parecida (gasto pago novo) → o usuário escolhe usar a previsão (mesmo registro) ou registrar separado.
   */
  function expenseForm(id = '', preset = {}) {
    const x = trip(), old = id ? x.expenses.find(e => e.id === id) : null;
    if (id && !old) throw new Error('Despesa não encontrada. Recarregue a página.');
    const status = old?.status || preset.status || 'paid', cat = old?.cat || preset.cat || 'other';
    const date = old ? old.date : preset.date ?? (todayISO() >= (x.start || '') && todayISO() <= (x.end || '') ? todayISO() : x.start || todayISO());
    const acts = allItems(x).map(a => [a.id, `${a.title}${dayOf(x, a.id) && dayOf(x, a.id) !== 'none' ? ' · ' + fmt(dayOf(x, a.id)) : ''}`]);
    const actId = old ? old.activityId || '' : preset.activityId || '';
    const est = preset.estimate;
    const body = moneyField('Valor (R$)', 'value', old && !old.invalidAmount ? centsToInput(old.cents) : '', 'required').replace('<label class="amount">', '<label class="amount amountbig">') +
      `<p class="small muted" id="amountpreview" aria-live="polite"></p>` +
      (old?.invalidAmount ? `<div class="note warn">Valor original no arquivo: “${esc(old.invalidAmount)}”. Informe o valor correto.</div>` : '') +
      (preset.linkedTo ? `<div class="note">Lançamento adicional para “${esc(preset.linkedTo)}”. Ele terá registro próprio; os já vinculados não mudam.</div>` : '') +
      (est ? `<div class="note">Estimativa do roteiro: ${esc(est.label)}. Use um dos valores ou digite outro:<div class="row wrap" style="margin-top:8px">${btn(`Por pessoa ${formatCents(est.per)}`, 'fillAmount', 'sm', { c: est.per })}${btn(`Grupo (${x.people}) ${formatCents(est.per * x.people)}`, 'fillAmount', 'sm', { c: est.per * x.people })}</div></div>` : '') +
      field('Descrição', 'title', old?.title ?? preset.title ?? '', 'text', 'maxlength="150" placeholder="Ex.: Almoço" autocomplete="off"') +
      `<fieldset class="choiceset"><legend>Categoria <span class="hint scrollhint" aria-hidden="true">deslize para ver mais →</span></legend><div class="chips scroll">${Object.entries(FIN_CATS).map(([k, l]) => `<label class="chip"><input type="radio" name="cat" value="${k}" ${k === cat ? 'checked' : ''}><span>${ico(CAT_ICON[k])} ${l}</span></label>`).join('')}</div></fieldset>` +
      `<div class="grid2 statusrow"><fieldset class="choiceset"><legend>Situação</legend><div class="chips">${[['paid', 'Pago'], ['planned', 'Previsto']].map(([k, l]) => `<label class="chip"><input type="radio" name="status" value="${k}" ${k === status ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>` +
      select(status === 'planned' ? 'Quem vai pagar?' : 'Quem pagou?', 'payer', [['', 'Não informado'], ...x.travelers.map(p => [p.id, p.name])], old ? old.payerId || '' : x.travelers[0].id).replace('<label>', '<label class="payerlabel">') + '</div>' +
      splitFields(x, old) +
      more('Data, forma de pagamento, observação e atividade',
        field('Data', 'date', date, 'date') +
        select('Forma de pagamento', 'method', Object.entries(METHODS), old?.method || '') +
        area(optional('Observação'), 'note', old?.note || '') +
        select('Atividade do roteiro', 'activityId', [['', 'Nenhuma'], ...acts], actId), !!old) +
      `<input type="hidden" name="ambOk" value=""><div id="dupbox"></div>`;
    modal(old ? 'Editar despesa' : status === 'planned' ? 'Prever gasto' : 'Registrar gasto', body, async (f, form) => {
      const raw = String(f.get('value') || '').trim(), v = parseMoney(raw);
      if (!v.ok) throw new Error(v.error === 'empty' ? 'Informe o valor.' : v.message);
      if (!(v.cents > 0)) throw new Error('Informe um valor maior que zero.');
      if (v.ambiguous && f.get('ambOk') !== raw) {
        form.elements.ambOk.value = raw;
        throw new Error(`Confira o valor: entendi ${formatCents(v.cents)}. Toque em Salvar de novo para confirmar.`);
      }
      const input = {
        title: String(f.get('title') || '').trim() || 'Despesa', cents: v.cents, cat: f.get('cat') || 'other', status: f.get('status') || 'paid',
        date: f.get('date') || '', payerId: f.get('payer') || null, method: f.get('method') || '', note: f.get('note') || '', activityId: f.get('activityId') || null,
      };
      const split = readSplit(form, x);
      if (split !== undefined && split !== null) buildSplit(v.cents, split, ids(x)); // valida antes de gravar (mensagem clara)
      if (!old && input.status === 'paid' && !f.get('dup')) {
        const m = findPlannedMatches(x, input);
        if (m.length) {
          document.getElementById('dupbox').innerHTML = `<fieldset class="choiceset dup"><legend>Já existe uma previsão parecida</legend>${m.slice(0, 3).map((e, i) => `<label class="choice"><input type="radio" name="dup" value="use:${esc(e.id)}" ${i === 0 ? 'checked' : ''}><span>Marcar como paga a previsão <b>${esc(e.title)}</b> (${formatCents(e.cents)}, ${esc(brDate(e.date))}) — sem duplicar</span></label>`).join('')}<label class="choice"><input type="radio" name="dup" value="new"><span>Registrar como um gasto separado</span></label></fieldset>`;
          throw new Error('Há uma previsão parecida. Escolha como registrar e toque em Salvar de novo.');
        }
      }
      const dup = String(f.get('dup') || '');
      if (dup.startsWith('use:')) {
        const pid = dup.slice(4);
        await mutate(x.id, d => { markPaid(d, pid, { cents: v.cents, date: input.date, payerId: input.payerId, method: input.method }); });
        return 'Previsão marcada como paga (mesmo registro, sem duplicar).';
      }
      await mutate(x.id, d => {
        if (!old) { addExpense(d, split === undefined ? input : { ...input, split }); return; }
        const cur = d.expenses.find(e => e.id === old.id);
        if (!cur) throw new Error('Despesa não encontrada. Recarregue a página.');
        const { status: st, cents, payerId, method, date: dt, ...rest } = input;
        if (cur.status === 'planned' && st === 'paid') markPaid(d, old.id, { cents, date: dt, payerId, method });
        else updateExpense(d, old.id, { status: st, cents, payerId, method, date: dt });
        updateExpense(d, old.id, split === undefined ? rest : { ...rest, split });
      });
      return old ? 'Despesa atualizada.' : input.status === 'planned' ? 'Gasto previsto registrado.' : 'Gasto registrado.';
    }, { kind: 'expense', after: render, submitLabel: old ? 'Salvar' : 'Salvar gasto', extra: old ? `<button type="button" class="btn danger" ${data({ act: 'deleteExpenseModal', id: old.id })}>Excluir</button>` : '' });
    refreshExpenseForm();
  }

  function expenseDetail(id) {
    const x = trip(), e = x.expenses.find(q => q.id === id);
    if (!e) return;
    const act = e.activityId ? activityById(x, e.activityId) : null;
    const sp = validSplit(e.split, e.cents, ids(x)) ? e.split : null;
    const line = (icon, text) => (text ? `<div class="row">${ico(icon)}<span class="grow break">${text}</span></div>` : '');
    const body = `<div class="detailmeta">${line('wallet', `${e.invalidAmount ? `<span class="neg">Valor inválido (“${esc(e.invalidAmount)}”)</span>` : `<b>${formatCents(e.cents)}</b>`} · ${e.status === 'paid' ? 'Pago' : 'Previsto'}${e.plannedCents !== null && e.plannedCents !== undefined ? ` · previsto originalmente ${formatCents(e.plannedCents)}` : ''}`)}` +
      `${line(CAT_ICON[e.cat], esc(FIN_CATS[e.cat]))}${line('calendar', esc(`${brDate(e.date)}${e.paidAt ? ' · pago em ' + fmt(e.paidAt) : ''}`))}${line('users', esc(`${e.status === 'planned' ? 'Vai pagar' : 'Pagou'}: ${payerLabel(x, e)}`))}` +
      `${line('info', esc(METHODS[e.method] && e.method ? METHODS[e.method] : ''))}${act ? line('pin', 'Atividade: ' + esc(act.title)) : ''}</div>` +
      (x.people > 1 ? `<div class="card soft"><div class="eyebrow">Divisão</div>${sp ? `<p class="small" style="margin-top:6px">${sp.participants.map(pid => `<b>${esc(travelerName(x, pid))}</b> ${formatCents(sp.shares[pid])}`).join(' · ')}</p>` : '<p class="small neg" style="margin-top:6px">Ainda não definida — fora do acerto.</p>'}</div>` : '') +
      (e.note ? `<p class="small break" style="white-space:pre-line">${esc(e.note)}</p>` : '') +
      (e.legacy ? `<p class="small muted">Dado migrado da versão anterior. Original: ${esc(e.legacy.value === null ? '—' : String(e.legacy.value))}${e.legacy.payer ? ` · pagador “${esc(e.legacy.payer)}”` : ''}.</p>` : '') +
      receiptsBlock(e) +
      `<div class="row wrap">${btn(ico('edit') + ' Editar', 'editExpense', '', { id })}${e.status === 'planned' ? btn(ico('check') + ' Marcar como pago', 'markPaidSheet', 'primary', { id }) : ''}</div>`;
    modal(esc(e.title), body, async () => false, { submitLabel: '', cancelLabel: 'Fechar', kind: 'expensedetail', extra: `<button type="button" class="btn danger" ${data({ act: 'deleteExpenseModal', id })}>Excluir</button>` });
    ctx.hydrate?.(); // miniaturas dos comprovantes
  }

  // ------------------------------------------------------------ comprovantes (só no aparelho; entram no backup completo)
  function receiptsBlock(e) {
    const n = e.receipts.length, full = n >= MAX_RECEIPTS;
    return `<div class="card soft receipts"><div class="row between"><div class="eyebrow">Comprovantes (${n})</div>${full ? `<span class="small muted">máximo de ${MAX_RECEIPTS}</span>` : ''}</div>` +
      (n ? `<div class="thumbs">${e.receipts.map((pid, i) => `<button type="button" ${data({ act: 'viewReceipt', id: e.id, photo: pid })} aria-label="Comprovante ${i + 1}"><img alt="" data-photo="${esc(pid)}"></button>`).join('')}</div>` : '<p class="small muted" style="margin:6px 0">Nenhum comprovante. Fotografe ou escolha uma imagem; ela fica só neste aparelho.</p>') +
      (full ? '' : `<div class="row wrap"><label class="btn sm">${ico('camera')} Fotografar<input type="file" accept="image/*" capture="environment" data-receipt="${esc(e.id)}" class="sr"></label><label class="btn sm">${ico('upload')} Escolher imagem<input type="file" accept="image/*" data-receipt="${esc(e.id)}" class="sr"></label></div>`) + '</div>';
  }
  async function addReceipt(expenseId, file) {
    const x = trip(), e = x.expenses.find(q => q.id === expenseId);
    if (!e || !file) return;
    if (e.receipts.length >= MAX_RECEIPTS) throw new Error(`Máximo de ${MAX_RECEIPTS} comprovantes por despesa.`);
    const blob = await compressImage(file);
    const photo = { id: uid(), tripId: x.id, blob, type: blob.type, createdAt: new Date().toISOString(), kind: 'receipt' };
    await store.putPhoto(photo);
    try {
      await mutate(x.id, d => { const cur = d.expenses.find(q => q.id === expenseId); if (!cur) throw new Error('Despesa não encontrada. Recarregue a página.'); setReceipts(d, expenseId, [...cur.receipts, photo.id]); });
    } catch (err) { store.deletePhotos([photo.id]).catch(() => {}); throw err; }
    expenseDetail(expenseId);
    ctx.hydrate();
    toast('Comprovante guardado.');
  }
  function viewReceipt(expenseId, pid) {
    const x = trip(), e = x.expenses.find(q => q.id === expenseId);
    if (!e || !e.receipts.includes(pid)) return;
    modal('Comprovante', `<img class="viewer" alt="Comprovante de ${esc(e.title)}" data-photo="${esc(pid)}"><p class="small muted">${esc(e.title)} · ${e.invalidAmount ? 'valor inválido' : formatCents(e.cents)}</p>`,
      async () => { expenseDetail(expenseId); ctx.hydrate(); return false; },
      { submitLabel: 'Voltar à despesa', cancelLabel: 'Fechar', kind: 'receipt', keepOpen: true, extra: `<button type="button" class="btn danger" ${data({ act: 'removeReceipt', id: expenseId, photo: pid })}>Remover</button>` });
    ctx.hydrate();
  }
  async function removeReceipt(expenseId, pid) {
    const x = trip();
    let idx = -1;
    await mutate(x.id, d => { const cur = d.expenses.find(q => q.id === expenseId); idx = cur.receipts.indexOf(pid); setReceipts(d, expenseId, cur.receipts.filter(r => r !== pid)); });
    expenseDetail(expenseId);
    ctx.hydrate();
    toast('Comprovante removido.', {
      undo: () => ctx.guard(async () => {
        await mutate(x.id, d => { const cur = d.expenses.find(q => q.id === expenseId); const l = [...cur.receipts]; if (!l.includes(pid)) l.splice(Math.min(idx, l.length), 0, pid); setReceipts(d, expenseId, l); });
        if (document.getElementById('modal').open && document.getElementById('modalform')?.dataset.kind === 'expensedetail') { expenseDetail(expenseId); ctx.hydrate(); }
        toast('Restaurado.');
      }),
      onExpire: () => { store.deletePhotos([pid]).catch(() => {}); }, // a cópia anterior à V2 é protegida pelo store
    });
  }

  function markPaidSheet(id) {
    const x = trip(), e = x.expenses.find(q => q.id === id);
    if (!e || e.status === 'paid') return;
    const body = `<p class="small muted">Previsto: <b>${e.invalidAmount ? 'valor inválido' : formatCents(e.cents)}</b>. Informe o valor realmente pago; o previsto fica guardado no mesmo registro.</p>` +
      moneyField('Valor realmente pago (R$)', 'value', e.invalidAmount ? '' : centsToInput(e.cents), 'required') + '<p class="small muted" id="amountpreview" aria-live="polite"></p>' +
      `<div class="grid2">${field('Data do pagamento', 'date', todayISO(), 'date')}${select('Quem pagou?', 'payer', [['', 'Não informado'], ...x.travelers.map(p => [p.id, p.name])], e.payerId || x.travelers[0].id)}</div>` +
      select('Forma de pagamento', 'method', Object.entries(METHODS), e.method || '');
    modal('Marcar como pago', body, async f => {
      const v = parseMoney(f.get('value'));
      if (!v.ok || v.cents <= 0) throw new Error(v.ok ? 'Informe um valor maior que zero.' : v.message);
      let changed = false;
      await mutate(x.id, d => { changed = markPaid(d, id, { cents: v.cents, date: f.get('date') || '', payerId: f.get('payer') || null, method: f.get('method') || '' }).changed; });
      return changed ? `Pago: ${formatCents(v.cents)} (previsto ${formatCents(e.cents)}).` : 'Esta despesa já estava paga.';
    }, { kind: 'markpaid', after: render, submitLabel: 'Confirmar pagamento' });
  }

  function budgetSheet() {
    const x = trip(), f = x.finance;
    const body = moneyField(optional('Orçamento total do grupo (R$)'), 'budget', f.budgetCents ? centsToInput(f.budgetCents) : '', 'placeholder="A definir"') +
      `<p class="small muted">Deixe vazio para “a definir”. É um teto planejado, não saldo bancário.</p>` +
      (f.invalidBudget ? `<div class="note warn">Valor original inválido: “${esc(f.invalidBudget)}”.</div>` : '') +
      more('Limites por categoria (opcionais)', `<p class="small muted">Não alteram o orçamento total.</p><div class="grid2">${Object.entries(FIN_CATS).map(([k, l]) => `<label>${l}<input type="text" name="lim_${k}" value="${f.limits[k] ? esc(centsToInput(f.limits[k])) : ''}" inputmode="decimal" autocomplete="off" placeholder="sem limite"></label>`).join('')}</div>`, Object.keys(f.limits).length > 0);
    modal('Orçamento', body, async fd => {
      const parse = (raw, label) => { const s = String(raw || '').trim(); if (!s) return null; const v = parseMoney(s); if (!v.ok) throw new Error(`${label}: ${v.message}`); if (v.cents <= 0) throw new Error(`${label}: informe um valor maior que zero ou deixe vazio.`); return v.cents; };
      const total = parse(fd.get('budget'), 'Orçamento total');
      const limits = Object.fromEntries(Object.entries(FIN_CATS).map(([k, l]) => [k, parse(fd.get('lim_' + k), 'Limite de ' + l)]));
      await mutate(x.id, d => { setBudget(d, total, limits); delete d.finance.invalidBudget; });
      return total === null ? 'Orçamento: a definir.' : `Orçamento salvo: ${formatCents(total)}.`;
    }, { kind: 'budget', after: render, submitLabel: 'Salvar orçamento' });
  }

  function transferSheet({ id = '', from = '', to = '', c = '' } = {}) {
    const x = trip(), old = id ? x.finance.transfers.find(t => t.id === id) : null;
    const opts = x.travelers.map(p => [p.id, p.name]);
    const body = `<p class="small muted">Registre um pagamento entre viajantes que já aconteceu. Não é despesa: não altera o custo da viagem.</p>` +
      `<div class="grid2">${select('Quem transferiu', 'from', opts, old?.fromId || from || x.travelers[1]?.id)}${select('Para quem', 'to', opts, old?.toId || to || x.travelers[0].id)}</div>` +
      moneyField('Valor (R$)', 'value', old ? centsToInput(old.cents) : c ? centsToInput(Number(c)) : '', 'required') +
      field('Data', 'date', old?.date || todayISO(), 'date') + field(optional('Observação'), 'note', old?.note || '', 'text', 'maxlength="300"');
    modal(old ? 'Editar transferência' : 'Registrar transferência', body, async f => {
      const v = parseMoney(f.get('value'));
      if (!v.ok || v.cents <= 0) throw new Error(v.ok ? 'Informe um valor maior que zero.' : v.message);
      const input = { fromId: f.get('from'), toId: f.get('to'), cents: v.cents, date: f.get('date') || '', note: f.get('note') || '' };
      await mutate(x.id, d => { if (old) updateTransfer(d, old.id, input); else addTransfer(d, input); });
      return old ? 'Transferência atualizada.' : 'Transferência registrada.';
    }, { kind: 'transfer', after: render, submitLabel: 'Salvar', extra: old ? `<button type="button" class="btn danger" ${data({ act: 'deleteTransfer', id: old.id })}>Excluir</button>` : '' });
  }
  async function removeTransfer(id) {
    const x = trip();
    let item = null, idx = -1;
    await mutate(x.id, d => { idx = d.finance.transfers.findIndex(t => t.id === id); item = deleteTransfer(d, id); });
    render();
    toast('Transferência excluída.', { undo: () => ctx.guard(async () => { await mutate(x.id, d => { if (!d.finance.transfers.some(t => t.id === item.id)) d.finance.transfers.splice(Math.min(idx, d.finance.transfers.length), 0, item); }); render(); toast('Restaurado.'); }) });
  }

  function exportCSV() {
    const x = trip(), rows = filteredRows(x);
    const text = toCSV(x, rows);
    const slug = normText(x.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'viagem';
    const name = `atlas-extrato-${slug}-${isoDate()}.csv`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`CSV exportado: ${plural(rows.length, 'lançamento', 'lançamentos')}.`);
  }

  /** Gasto a partir de uma atividade do roteiro (pago ou previsto). Estimativa só é usada se o usuário escolher. */
  function fromActivity(actId, status) {
    const x = trip(), a = activityById(x, actId);
    if (!a) return;
    // Fase E: várias despesas por atividade (ingresso, estacionamento, alimentação…), cada uma com id próprio.
    // A estimativa da atividade só é oferecida enquanto nenhuma despesa estiver vinculada — nunca gera previsões repetidas.
    const linked = x.expenses.filter(e => e.activityId === a.id);
    const per = a.cost > 0 ? Math.round(a.cost * 100) : 0;
    const day = dayOf(x, a.id);
    expenseForm('', { status, title: linked.length ? '' : a.title, cat: ACTIVITY_TO_FIN[a.cat] || 'other', activityId: a.id, date: day && day !== 'none' ? day : undefined, linkedTo: linked.length ? a.title : '', estimate: per && !linked.length ? { per, label: `${formatCents(per)} por pessoa (valor cadastrado na atividade)` } : null });
  }

  const actions = {
    finTab: d => { fin().tab = d.v; render(); },
    finStatus: d => { fin().status = d.v; render(); },
    finClear: () => { const { tab, tripId } = fin(); S.fin = { ...defaultFinState(), tab, tripId }; render(); },
    newExpense: () => expenseForm(),
    planExpense: () => expenseForm('', { status: 'planned' }),
    editExpense: d => expenseForm(d.id),
    expenseDetail: d => expenseDetail(d.id),
    markPaidSheet: d => markPaidSheet(d.id),
    deleteExpense: d => deleteItem('expenses', d.id, 'Despesa excluída.'),
    deleteExpenseModal: d => { document.getElementById('modal').close(); return deleteItem('expenses', d.id, 'Despesa excluída.'); },
    editBudget: () => budgetSheet(),
    keepBudgetUndefined: async () => { const x = trip(); await mutate(x.id, d => { delete d.finance.invalidBudget; }); render(); toast('Orçamento mantido a definir.'); },
    // Fase E: arquivar é recuperável (conteúdo original preservado, fora dos cálculos).
    archiveInvalidTransfer: async d => {
      const x = trip(), i = Number(d.i);
      await mutate(x.id, t => {
        const l = t.finance.invalidTransfers || [];
        const [raw] = l.splice(i, 1);
        if (raw === undefined) throw new Error('Registro não encontrado. Recarregue a página.');
        if (!l.length) delete t.finance.invalidTransfers;
        (t.finance.archivedTransfers ??= []).push({ raw, at: new Date().toISOString() });
      });
      render(); toast('Registro arquivado. Pode voltar para a revisão a qualquer momento.');
    },
    restoreArchivedTransfer: async d => {
      const x = trip(), i = Number(d.i);
      await mutate(x.id, t => {
        const a = t.finance.archivedTransfers || [];
        const [item] = a.splice(i, 1);
        if (!item) throw new Error('Registro não encontrado. Recarregue a página.');
        if (!a.length) delete t.finance.archivedTransfers;
        (t.finance.invalidTransfers ??= []).push(item.raw);
      });
      render(); toast('Registro de volta à revisão.');
    },
    viewReceipt: d => viewReceipt(d.id, d.photo),
    removeReceipt: d => removeReceipt(d.id, d.photo),
    expenseOnDay: d => expenseForm('', d.d ? { date: d.d } : {}),
    newTransfer: d => transferSheet({ from: d.from, to: d.to, c: d.c }),
    editTransfer: d => transferSheet({ id: d.id }),
    deleteTransfer: d => { document.getElementById('modal').close(); return removeTransfer(d.id); },
    exportCSV: () => exportCSV(),
    expFromActivity: d => fromActivity(d.id, d.mode === 'planned' ? 'planned' : 'paid'),
    fillAmount: d => { const i = document.querySelector('#modalform [name=value]'); if (i) { i.value = centsToInput(Number(d.c)); refreshExpenseForm(); } },
  };
  /** Eventos de digitação/alteração vindos do app (filtros do extrato e prévia do formulário). */
  function onField(e) {
    if (e.type === 'change' && e.target.dataset?.receipt) {
      const file = e.target.files?.[0], id = e.target.dataset.receipt;
      e.target.value = '';
      if (file) ctx.guard(() => addReceipt(id, file));
      return true;
    }
    const on = e.target.dataset?.on, F = fin();
    const map = { finq: 'q', fincat: 'cat', fintraveler: 'traveler', finfrom: 'from', finto: 'to', finorder: 'order' };
    if (map[on]) {
      F[map[on]] = e.target.value;
      if (on === 'finq') { const x = trip(); const list = document.getElementById('finlist'); if (list && x) { const rows = filteredRows(x); list.innerHTML = rows.map(r => (r.kind === 'expense' ? expRow(x, r.item) : trRow(x, r.item))).join('') || '<p class="muted small">Nada neste filtro.</p>'; } return true; }
      if (e.type === 'change') render();
      return true;
    }
    if (e.target.closest?.('#modalform[data-kind=expense], #modalform[data-kind=markpaid]')) { refreshExpenseForm(); refreshPaidPreview(); return true; }
    return false;
  }
  function refreshPaidPreview() {
    const form = document.getElementById('modalform');
    if (!form || form.dataset.kind !== 'markpaid') return;
    const raw = form.elements.value.value, v = parseMoney(raw), p = document.getElementById('amountpreview');
    if (p) p.innerHTML = !raw.trim() ? '' : v.ok ? `Valor: <b>${formatCents(v.cents)}</b>` : `<span class="neg">${esc(v.message)}</span>`;
  }
  return { view, actions, onField, reviewCount };
}
