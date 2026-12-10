// ATLAS — Modo viagem (Fase E): tela operacional da viagem em andamento.
// Não pede localização, não rastreia em segundo plano, não conclui atividades nem encerra a viagem sozinho.
import { esc, fmt, fmtFull, todayISO, dates, dayName, parseDate } from './util.js';
import { ico, btn, data } from './ui.js';
import { formatCents } from './money.js';
import { summarize } from './finance.js';
import { itemLink } from './maps.js';
import { travelDay, dayAgenda, pendingBefore, paidOnDay } from './journey.js';
import { finQuality } from './finance-ui.js';
import { NEAR_ME_URL } from './discovery/providers/agendas.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const nowHHMM = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * Ponto de integração da Fase F (descoberta de lugares próximos). Vazio de propósito: nenhuma ação fictícia é exibida.
 * A Fase F registrará aqui geradores de blocos (x, key) => html.
 */
export const travelExtensions = [];

export function travelUI(ctx) {
  const { S, trip, CATEGORIES } = ctx;

  /** Dia mostrado: hoje durante a viagem; senão o escolhido manualmente (ou o primeiro dia / "Sem dia"). */
  function dayKey(x) {
    const td = travelDay(x, todayISO()), ds = x.start ? dates(x.start, x.end) : [];
    const keys = x.unscheduled.length || !ds.length ? [...ds, 'none'] : ds;
    if (S.travelDay && S.travelTrip === x.id && keys.includes(S.travelDay)) return S.travelDay;
    if (td.phase === 'during') return td.day;
    return keys[0];
  }
  const dayLabel = k => (k === 'none' ? 'Sem dia definido' : `${dayName(k)}, ${fmt(k)}`);
  const chip = (x, k, cur) => `<button type="button" class="day ${k === cur ? 'active' : ''}" role="tab" aria-selected="${k === cur}" ${data({ act: 'travelDay', d: k })}>${k === 'none' ? 'Sem dia<b>·</b>' : `${esc(parseDate(k).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''))}<b>${parseDate(k).getDate()}</b>`}</button>`;
  const actBtns = (x, e, key, { late = false } = {}) => {
    const link = itemLink(e);
    return `<div class="row wrap">${btn(ico('check') + ' Concluir', 'toggleDone', 'sm primary', { id: e.id, d: key, trip: x.id })}${late || key !== todayISO() ? btn(ico('clock') + ' Reprogramar', 'travelResched', 'sm', { id: e.id, d: key }) : ''}${late && !S.keptLate.has(e.id) ? btn('Manter', 'travelKeep', 'sm ghost', { id: e.id }) : ''}${link ? `<a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(link)}">${ico('nav')} Como chegar</a>` : ''}</div>`;
  };

  function view(x) {
    const today = todayISO(), td = travelDay(x, today), key = dayKey(x), isToday = key === today;
    const ag = dayAgenda(x, key, isToday ? nowHHMM() : null);
    const ds = x.start ? dates(x.start, x.end) : [];
    const keys = x.unscheduled.length || !ds.length ? [...ds, 'none'] : ds;
    const notice = {
      before: `A viagem começa em ${plural(td.daysUntil, 'dia', 'dias')}. Modo viagem aberto manualmente.`,
      after: `A viagem terminou em ${fmtFull(x.end)}.`,
      finished: 'Viagem realizada. Use o modo viagem para rever os dias.',
      undated: 'Viagem sem datas: mostrando as atividades sem dia definido.',
    }[td.phase];
    const head = `<header class="travelhead"><div class="eyebrow">Modo viagem</div><h1 class="break">${esc(x.title)}</h1><p class="sub">${td.phase === 'during' && isToday ? `Dia ${td.index} de ${td.total} · ${esc(dayLabel(key))}` : esc(dayLabel(key))}</p></header>` +
      (notice ? `<div class="note ${td.phase === 'after' ? 'warn' : ''} row wrap" id="travelnotice"><span class="grow">${esc(notice)}</span>${td.phase === 'after' ? btn('Marcar como realizada', 'finishTrip', 'sm') : td.phase === 'finished' ? btn('Ver memórias', 'go', 'sm', { v: 'memories' }) : ''}</div>` : '') +
      (keys.length > 1 ? `<div class="days" role="tablist" aria-label="Dia exibido">${keys.map(k => chip(x, k, key)).join('')}</div>` : '');
    const n = ag.next;
    const nextCard = n
      ? `<section class="card nextcard travelnext" aria-label="Próxima atividade"><div class="eyebrow">${n.late ? 'Atrasada · pendente' : isToday ? 'Próxima atividade' : 'Primeira pendente do dia'}</div><div class="when ${n.late ? 'neg' : ''}">${esc(n.e.time || 'Sem horário')}</div><h2 class="break">${esc(n.e.title)}</h2>${n.e.place ? `<p class="small muted break">${ico('pin')} ${esc(n.e.place)}</p>` : ''}<div style="margin-top:12px">${actBtns(x, n.e, key, { late: n.late })}</div></section>`
      : `<section class="card nextcard travelnext"><div class="eyebrow">${ag.total ? 'Dia concluído' : 'Dia livre'}</div><h2>${ag.total ? 'Tudo concluído neste dia.' : 'Nenhuma atividade para este dia.'}</h2><div class="row wrap" style="margin-top:12px">${btn(ico('plus') + ' Adicionar atividade', 'travelAdd', 'sm primary', { d: key })}${btn('Lugares salvos', 'openSaved', 'sm')}</div></section>`;
    const progress = ag.total ? `<div class="progress" aria-label="${ag.done} de ${ag.total} concluídas"><span style="width:${(ag.done / ag.total) * 100}%"></span></div><p class="small muted">${ag.done} de ${ag.total} concluídas${ag.late.length ? ` · <b class="neg">${plural(ag.late.length, 'atrasada', 'atrasadas')}</b>` : ''}</p>` : '';
    const lateList = ag.late.filter(i => i !== n);
    const late = lateList.length ? `<section class="section"><div class="sectionhead"><h2>Atrasadas</h2><span class="pill warn">${lateList.length}</span></div><div class="card list">${lateList.map(i => `<div class="travelitem ${S.keptLate.has(i.e.id) ? 'kept' : ''}"><div class="row between"><span><b class="neg">${esc(i.e.time)}</b> · <b class="break">${esc(i.e.title)}</b></span>${S.keptLate.has(i.e.id) ? '<span class="pill">mantida</span>' : '<span class="pill warn">atrasada</span>'}</div>${actBtns(x, i.e, key, { late: true })}</div>`).join('')}</div></section>` : '';
    const prev = isToday ? pendingBefore(x, key) : [];
    const prevHtml = prev.length ? `<section class="section"><div class="sectionhead"><h2>Pendentes de dias anteriores</h2><span class="pill warn">${prev.length}</span></div><div class="card list">${prev.map(p => `<div class="travelitem"><div class="row between"><b class="break">${esc(p.e.title)}</b><span class="small muted">${esc(fmt(p.day))}${p.e.time ? ' · ' + esc(p.e.time) : ''}</span></div>${actBtns(x, p.e, p.day, { late: true })}</div>`).join('')}</div></section>` : '';
    // Fase F: pendentes e concluídas separadas — concluídas nunca aparecem como pendência.
    const row = i => `<div class="travelrow ${i.done ? 'done' : ''}"><button type="button" class="check ${i.done ? 'done' : ''}" ${data({ act: 'toggleDone', id: i.e.id, d: key, trip: x.id })} aria-pressed="${i.done}" aria-label="${i.done ? 'Reabrir' : 'Concluir'}: ${esc(i.e.title)}"><span>${i.done ? ico('check') : ''}</span></button><span class="time">${esc(i.e.time || 'Livre')}</span><span class="grow"><strong class="cardtitle">${esc(i.e.title)}</strong>${i.e.place ? `<small class="muted break">${esc(i.e.place)}</small>` : ''}</span></div>`;
    const pend = ag.items.filter(i => i !== n && !i.late && !i.done), doneL = ag.items.filter(i => i.done);
    const restHtml = pend.length || doneL.length ? `<section class="section"><div class="sectionhead"><h2>Atividades do dia</h2>${btn('Roteiro', 'travelOpen', 'sm ghost', { v: 'itinerary', d: key })}</div>` +
      (pend.length ? `<div class="card list">${pend.map(row).join('')}</div>` : `<p class="small muted">${n ? 'Nenhuma outra atividade pendente neste dia.' : 'Nenhuma atividade pendente neste dia.'}</p>`) +
      (doneL.length ? `<details class="donelist"><summary>Concluídas (${doneL.length})</summary><div class="card list">${doneL.map(row).join('')}</div></details>` : '') + `</section>` : '';
    const f = summarize(x), q = finQuality(x), pd = key === 'none' ? null : paidOnDay(x, key);
    const alerts = [f.overBudgetPaid && 'Os pagos já excedem o orçamento.', !f.overBudgetPaid && f.overBudgetProjected && 'O custo projetado excede o orçamento.', ...f.byCategory.filter(c => c.over).map(c => `${c.label} acima do limite.`), q.review && `${plural(q.review, 'pendência', 'pendências')} de revisão financeira.`].filter(Boolean);
    const money = `<section class="section travelmoney"><div class="sectionhead"><h2>Finanças</h2>${btn('Abrir', 'go', 'sm ghost', { v: 'expenses' })}</div><div class="finstats">${pd ? `<div class="card paid"><div class="eyebrow">Pago ${isToday ? 'hoje' : 'neste dia'}</div><strong>${formatCents(pd.cents)}</strong><small class="muted">${plural(pd.count, 'despesa', 'despesas')}${pd.partial ? ' · parcial' : ''}</small></div>` : ''}<div class="card"><div class="eyebrow">Saldo livre projetado</div><strong class="${f.projectedFree < 0 ? 'neg' : ''}">${f.budget === null ? 'Orçamento a definir' : formatCents(f.projectedFree)}</strong><small class="muted">${f.budget === null ? 'defina em Finanças' : q.partialTotals ? 'parcial — não definitivo' : 'viagem inteira'}</small></div></div>${alerts.length ? `<div class="alerts" style="margin-top:8px">${alerts.map(a => `<div class="alert neg compact">${ico('info')}<span class="grow">${esc(a)}</span></div>`).join('')}</div>` : ''}</section>`;
    const quick = (i, l, act, d = {}) => `<button type="button" class="quick" ${data({ act, ...d })}><span class="tile">${ico(i)}</span>${l}</button>`;
    const actions = `<section class="section" aria-label="Ações rápidas"><div class="quickgrid travelquick">${quick('wallet', 'Registrar gasto', 'expenseOnDay', { d: key === 'none' ? '' : key })}${quick('camera', 'Memória ou foto', 'travelMemory', { d: key })}${quick('calendar', 'Roteiro completo', 'travelOpen', { v: 'itinerary', d: key })}${quick('map', 'Mapa', 'travelOpen', { v: 'map', d: key })}<a class="quick" href="${esc(NEAR_ME_URL)}" target="_blank" rel="noopener noreferrer" data-shortcut="near"><span class="tile">${ico('locate')}</span>Lugares próximos</a>${quick('pin', 'Lugares salvos', 'openSaved')}</div></section>`;
    const extras = travelExtensions.map(fn => fn(x, key)).join(''); // Fase F
    return head + nextCard + progress + money + actions + late + prevHtml + restHtml + extras;
  }

  return { view, dayKey };
}
