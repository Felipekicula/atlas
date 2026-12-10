// ATLAS — Acervo (Fase E): biblioteca de experiências — viagens realizadas, galeria, lugares visitados e mapa histórico,
// lista de desejos e histórico financeiro. Só dados reais: nada de cidades, coordenadas, orçamentos ou durações inventados.
import { esc, fmt, fmtFull, fmtRange, normText, uid } from './util.js';
import { ico, btn, data, modal, field, select } from './ui.js';
import { formatCents } from './money.js';
import { FIN_CATS } from './finance.js';
import { normItem } from './model.js';
import { visitedPlaces, wishlist, citiesVisited, archiveStats, financeHistory } from './journey.js';
import { addSaved, markVisited, normSaved } from './library.js';

const CAT_TO_DISC = { culture: 'culture', nature: 'nature', food: 'food', event: 'event', experience: 'experience', transport: 'other', stay: 'other', other: 'other' };

const TABS = [['timeline', 'Viagens'], ['gallery', 'Galeria'], ['places', 'Lugares'], ['wishes', 'Desejos'], ['money', 'Gastos']];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const defaultArchState = () => ({ tab: 'timeline', year: 'all', trip: 'all' });

export function archiveUI(ctx) {
  const { S, byId, mutate, render, createTrip, norm, isOnline, cover, hydrate, openTrip, toast, saveLibrary } = ctx;
  const lib = () => S.library?.places || [];
  const libVisited = () => lib().filter(p => p.visited);
  const st = () => (S.arch ??= defaultArchState());
  const past = () => S.trips.filter(t => t.status === 'past').sort((a, b) => (b.start || '').localeCompare(a.start || '') || a.title.localeCompare(b.title, 'pt-BR'));

  function view() {
    const A = st(), s = archiveStats(S.trips);
    const stat = (n, l) => `<div class="statmini"><b>${n}</b><span>${l}</span></div>`;
    const tabs = `<div class="fintabs archtabs" role="tablist" aria-label="Áreas do Acervo">${TABS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${A.tab === k}" class="${A.tab === k ? 'active' : ''}" ${data({ act: 'archTab', v: k })}>${l}</button>`).join('')}</div>`;
    const body = A.tab === 'gallery' ? gallery() : A.tab === 'places' ? places() : A.tab === 'wishes' ? wishes() : A.tab === 'money' ? money() : timeline();
    return `<div class="pagehead"><h1>Acervo</h1><p>Suas experiências: viagens realizadas, fotos, lugares e gastos.</p></div>` +
      tabs +
      `<div class="statstrip card" aria-label="Resumo do Acervo">${stat(s.pastTrips, 'viagens')}${stat(s.cities, 'cidades')}${stat(s.visited + libVisited().length, 'lugares')}${stat(s.memories, 'memórias')}${stat(s.photos, 'fotos')}${stat(s.daysTraveled, 'dias')}</div>` +
      (s.pastWithoutCity || s.pastWithoutDates ? `<p class="small muted" style="margin-top:6px">${[s.pastWithoutCity && `${plural(s.pastWithoutCity, 'viagem realizada', 'viagens realizadas')} sem cidade informada`, s.pastWithoutDates && `${plural(s.pastWithoutDates, 'viagem', 'viagens')} sem datas (fora dos dias viajados)`].filter(Boolean).join(' · ')}.</p>` : '') +
      `<div class="section">` + body + `</div>` + secondary();
  }
  /** Configurações, backup e Connect continuam acessíveis, em posição secundária. */
  const secondary = () => `<section class="section card" style="padding:2px 16px">${[['gear', 'Configurações e backup', 'Viajantes padrão, exportar/importar, recuperação', 'go', { v: 'settings' }], ['chat', 'Planejar com ChatGPT', 'Opcional: texto com o contexto e importação das sugestões', 'connect', {}]].map(([i, t, sub, act, d]) => `<button type="button" class="listrow" ${data({ act, ...d })}><span class="tile sand">${ico(i)}</span><span class="grow"><strong class="cardtitle">${t}</strong><span class="small muted">${sub}</span></span></button>`).join('')}</section>`;

  function timeline() {
    const list = past();
    if (!list.length) return `<div class="empty"><h3>Nenhuma viagem realizada ainda.</h3><p>Ao terminar uma viagem, marque-a como realizada — ou registre uma viagem anterior.</p><div class="row">${btn('Registrar viagem anterior', 'newTrip', 'primary', { past: 1 })}</div></div>`;
    const byYear = new Map();
    for (const t of list) { const y = t.start ? t.start.slice(0, 4) : 'Sem data'; if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(t); }
    return [...byYear].map(([y, ts]) => `<section class="section"><div class="sectionhead"><h2>${esc(y)}</h2><span class="pill">${ts.length}</span></div>${ts.map(t => {
      const photos = t.memories.reduce((n, m) => n + m.photoIds.length, 0), paid = t.expenses.filter(e => e.status === 'paid' && !e.invalidAmount).reduce((n, e) => n + e.cents, 0);
      return `<article class="card histtrip"><button type="button" class="histhead" ${data({ act: 'openTrip', id: t.id, v: 'memories' })}><span class="thumb">${cover(t)}</span><span class="grow"><strong class="cardtitle">${esc(t.title)}</strong><span class="small muted">${esc([t.city, fmtRange(t.start, t.end)].filter(Boolean).join(' · '))}</span><span class="small muted">${plural(t.memories.length, 'memória', 'memórias')} · ${plural(photos, 'foto', 'fotos')} · ${formatCents(paid)} gastos${t.expenses.some(e => e.invalidAmount) ? ' (parcial)' : ''}</span></span></button>${t.memories.length ? `<ul class="memlist">${t.memories.slice(0, 4).map(m => `<li><span class="grow break">${esc(m.title)}</span><span class="small muted">${m.date ? esc(fmt(m.date)) : ''}${m.rating ? ' ' + '★'.repeat(m.rating) : ''}</span></li>`).join('')}${t.memories.length > 4 ? `<li class="small muted">e mais ${t.memories.length - 4}…</li>` : ''}</ul>` : ''}</article>`;
    }).join('')}</section>`).join('');
  }

  function gallery() {
    const groups = S.trips.map(t => ({ t, photos: t.memories.flatMap(m => m.photoIds.map(id => ({ id, m }))) })).filter(g => g.photos.length)
      .sort((a, b) => (b.t.start || '').localeCompare(a.t.start || ''));
    if (!groups.length) return '<div class="empty"><h3>Nenhuma foto ainda.</h3><p>As fotos das memórias aparecem aqui, agrupadas por viagem. Ficam só neste aparelho.</p></div>';
    return groups.map(g => `<section class="section"><div class="sectionhead"><h2 class="break">${esc(g.t.title)}</h2><span class="pill">${g.photos.length}</span></div><div class="thumbs gallerygrid">${g.photos.map(p => `<button type="button" ${data({ act: 'viewPhoto', id: p.id, trip: g.t.id })} aria-label="Foto: ${esc(p.m.title)}"><img alt="" data-photo="${esc(p.id)}"></button>`).join('')}</div></section>`).join('');
  }
  function viewPhoto(id, tripId) {
    const t = byId(tripId), m = t?.memories.find(x => x.photoIds.includes(id));
    if (!t || !m) return;
    modal(esc(m.title), `<img class="viewer" alt="Foto: ${esc(m.title)}" data-photo="${esc(id)}"><p class="small muted">${esc(t.title)}${m.date ? ' · ' + esc(fmtFull(m.date)) : ''}${m.rating ? ' · ' + '★'.repeat(m.rating) : ''}</p>${m.note ? `<p class="small break">${esc(m.note)}</p>` : ''}`, async () => { openTrip(t.id, 'memories'); return false; }, { submitLabel: 'Abrir viagem', cancelLabel: 'Fechar', kind: 'photo' });
    hydrate();
  }

  function places() {
    const visited = visitedPlaces(S.trips), cities = citiesVisited(S.trips), withCoords = mapPoints();
    return `<section class="section"><div class="sectionhead"><h2>Cidades visitadas</h2><span class="pill">${cities.length}</span></div>${cities.length ? `<div class="chiprow wrap">${cities.map(c => `<span class="chipbtn static">${esc(c.city)} <small class="muted">· ${plural(c.trips.length, 'viagem', 'viagens')}</small></span>`).join('')}</div>` : '<p class="small muted">Nenhuma cidade informada nas viagens realizadas (preencha "Cidade / país" na viagem).</p>'}</section>` +
      `<section class="section"><div class="sectionhead"><h2>Mapa histórico</h2><span class="small muted">${plural(withCoords.length, 'lugar com coordenadas', 'lugares com coordenadas')}</span></div>` +
      (withCoords.length ? `<div class="mapcanvas histmap"><div class="mapfallback" id="histfallback">${ico('map')}<p class="small muted">${isOnline() ? 'Carregando o mapa…' : ''}</p></div><div id="histmap" class="hidden"></div></div>${isOnline() ? '' : '<div class="note" id="histoffline">Sem conexão: o fundo do mapa não carrega offline. A lista de lugares visitados continua disponível abaixo.</div>'}` : '<p class="small muted">Nenhum lugar visitado com coordenadas cadastradas. Os lugares aparecem na lista abaixo.</p>') + '</section>' +
      `<section class="section"><div class="sectionhead"><h2>Lugares visitados</h2><span class="pill">${visited.length}</span></div><p class="small muted">Contam só as atividades concluídas — estar no roteiro não basta.</p><div class="card list">${visited.map(v => `<div class="finrow static"><span class="tile">${ico('check')}</span><span class="grow"><strong class="cardtitle">${esc(v.title)}</strong><span class="small muted">${esc([v.tripTitle, v.day && fmt(v.day), v.place].filter(Boolean).join(' · '))}${v.lat === null ? ' · sem coordenadas' : ''}</span></span></div>`).join('') || '<p class="small muted">Nenhum lugar visitado ainda.</p>'}</div></section>` +
      (libVisited().length ? `<section class="section"><div class="sectionhead"><h2>Visitas registradas por você</h2><span class="pill">${libVisited().length}</span></div><p class="small muted">Marcadas como visitadas sem atividade de roteiro (inclusive visitas antigas).</p><div class="card list">${libVisited().map(p => `<button type="button" class="finrow" ${data({ act: 'savedOpen', id: p.id })}><span class="tile">${ico('check')}</span><span class="grow"><strong class="cardtitle">${esc(p.title)}</strong><span class="small muted">${esc([p.city, p.visitedAt ? fmtFull(p.visitedAt) : 'data não informada'].filter(Boolean).join(' · '))}</span></span></button>`).join('')}</div></section>` : '') +
      `<div class="row wrap" style="margin-top:10px">${btn(ico('plus') + ' Registrar visita antiga', 'savedManual', 'sm')}</div>`;
  }
  const mapPoints = () => [...visitedPlaces(S.trips).filter(v => v.lat !== null), ...libVisited().filter(p => p.lat !== null).map(p => ({ title: p.title, lat: p.lat, lng: p.lng, tripTitle: p.city }))];

  function wishes() {
    const done = new Set(libVisited().map(p => normText(p.title)));
    const list = wishlist(S.trips).filter(w => !done.has(normText(w.place.title)));
    const free = lib().filter(p => !p.visited && p.kind === 'place');
    if (!list.length && !free.length) return '<div class="empty"><h3>Nenhum lugar desejado em aberto.</h3><p>Lugares salvos no Explorar (com ou sem viagem) que ainda não foram visitados aparecem aqui.</p></div>' + `<div class="row wrap">${btn(ico('compass') + ' Explorar', 'openSaved', 'sm')}</div>`;
    const groups = new Map();
    for (const w of list) { if (!groups.has(w.tripId)) groups.set(w.tripId, { title: w.tripTitle, past: w.tripPast, items: [] }); groups.get(w.tripId).items.push(w); }
    const acts = (title, addAct, addData, visitAct, visitData) => `<div class="row wrap wishacts">${btn(ico('plus') + ' Adicionar à viagem', addAct, 'sm', addData).replace('<button ', `<button aria-label="Adicionar ${esc(title)} a uma viagem" `)}${btn(ico('check') + ' Visitado', visitAct, 'sm ghost', visitData).replace('<button ', `<button aria-label="Marcar ${esc(title)} como visitado" `)}</div>`;
    return `<p class="small muted">Lugares salvos que você ainda não visitou. Adicione a uma viagem ou marque como visitado (sem precisar criar atividade).</p>` +
      (free.length ? `<section class="section"><div class="sectionhead"><h2>Salvos sem viagem</h2><span class="pill">${free.length}</span></div><div class="card list">${free.map(p => `<div class="wishrow"><div class="row"><span class="tile rose">${ico('heart')}</span><button type="button" class="grow linklike" ${data({ act: 'savedOpen', id: p.id })}><strong class="cardtitle">${esc(p.title)}</strong><span class="small muted break">${esc(p.city || '')}</span></button></div>${acts(p.title, 'savedToTrip', { id: p.id }, 'savedVisit', { id: p.id })}</div>`).join('')}</div></section>` : '') +
      [...groups].map(([id, g]) => `<section class="section"><div class="sectionhead"><h2 class="break">${esc(g.title)}</h2>${g.past ? '<span class="pill">viagem realizada</span>' : ''}</div><div class="card list">${g.items.map(w => `<div class="wishrow"><div class="row"><span class="tile rose">${ico('heart')}</span><span class="grow"><strong class="cardtitle">${esc(w.place.title)}</strong><span class="small muted break">${esc(w.place.note || w.place.place || '')}</span></span></div>${acts(w.place.title, 'wishToTrip', { trip: id, id: w.place.id }, 'wishVisited', { trip: id, id: w.place.id })}</div>`).join('')}</div></section>`).join('');
  }
  /** Lugar de uma viagem marcado como visitado sem atividade: vira visita registrada (lugares salvos). */
  function wishVisited(tripId, placeId) {
    const t = byId(tripId), p = t?.places.find(x => x.id === placeId);
    if (!p) return;
    modal('Marcar como visitado', `<p class="small muted">“${esc(p.title)}” vai para os lugares visitados do Acervo. Nenhuma atividade de roteiro é criada e a sugestão continua na viagem.</p>` + field('Data da visita <span class="hint">(opcional)</span>', 'date', '', 'date') + '<p class="small muted">Não lembra a data? Deixe em branco.</p>', async f => {
      const date = f.get('date') || '';
      await saveLibrary(L => {
        const r = addSaved(L, normSaved({ title: p.title, city: t.city || '', cat: CAT_TO_DISC[p.cat] || 'other', description: p.note, address: p.place, lat: p.lat, lng: p.lng, sourceUrl: p.infoUrl, sourceName: p.source, manual: true }));
        markVisited(L, r.item.id, { date });
      });
      return 'Visita registrada.';
    }, { after: render, submitLabel: 'Marcar', kind: 'wishvisit' });
  }
  function wishToTrip(fromTripId, placeId) {
    const src = byId(fromTripId), p = src?.places.find(x => x.id === placeId);
    if (!p) return;
    const targets = S.trips.filter(t => t.status !== 'past' && t.id !== fromTripId);
    const body = `<p class="small muted">“${esc(p.title)}” será copiado para os lugares salvos (Explorar) da viagem escolhida. O original continua em “${esc(src.title)}”.</p>` +
      select('Viagem', 'target', [...targets.map(t => [t.id, `${t.title} · ${fmtRange(t.start, t.end)}`]), ['new', '＋ Nova viagem']], targets[0]?.id || 'new') +
      field('Nome da nova viagem (se escolher “Nova viagem”)', 'newTitle', p.place && p.place !== p.title ? p.place : '', 'text', 'maxlength="100" autocomplete="off" placeholder="Ex.: Lisboa"');
    modal('Adicionar a uma viagem', body, async f => {
      const target = f.get('target'), copy = normItem({ ...p, id: uid(), origin: 'manual' }, { place: true });
      if (target === 'new') {
        const title = String(f.get('newTitle') || '').trim();
        if (!title) throw new Error('Informe o nome da nova viagem.');
        const t = norm({ title, places: [copy] });
        await createTrip(t);
        return `“${p.title}” está em “${t.title}”.`;
      }
      const t = byId(target);
      if (!t) throw new Error('Viagem não encontrada. Recarregue a página.');
      if (t.places.some(x => normText(x.title) === normText(p.title))) throw new Error(`“${p.title}” já está em “${t.title}”.`);
      await mutate(t.id, d => { d.places.push(copy); });
      return `“${p.title}” adicionado a “${t.title}”.`;
    }, { kind: 'wish', after: render, submitLabel: 'Adicionar' });
  }

  function money() {
    const A = st(), h = financeHistory(S.trips, { year: A.year, tripId: A.trip });
    const filters = `<div class="filtergrid"><label class="small">Período<select class="selectpill" data-on="archyear"><option value="all">Todos os anos</option>${h.years.map(y => `<option value="${y}" ${A.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select></label><label class="small">Viagem<select class="selectpill" data-on="archtrip"><option value="all">Todas as viagens</option>${past().map(t => `<option value="${esc(t.id)}" ${A.trip === t.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select></label></div>`;
    if (!h.rows.length) return filters + '<div class="empty"><h3>Nenhuma viagem realizada neste filtro.</h3><p>O histórico mostra só viagens marcadas como realizadas.</p></div>';
    const cmp = h.budgetCompare;
    const head = `<div class="finhero"><div class="row between"><div class="eyebrow">Total gasto em viagens realizadas</div>${h.partial ? '<span class="pill provisional">Parcial — não definitivo</span>' : ''}</div><div class="big">${formatCents(h.totalPaid)}</div><small>Só despesas pagas. Transferências entre viajantes não são despesas.${h.plannedOpen ? ` Previstas não pagas (${formatCents(h.plannedOpen)}) não entram.` : ''}</small></div>` +
      (cmp ? `<div class="card" style="margin-top:10px"><div class="eyebrow">Orçamento × realizado (${plural(cmp.trips, 'viagem com orçamento', 'viagens com orçamento')})</div><div class="row between" style="margin-top:6px"><span>Orçado ${formatCents(cmp.budget)} · gasto ${formatCents(cmp.paid)}</span><b class="money ${cmp.diff < 0 ? 'neg' : ''}">${cmp.diff >= 0 ? (h.partial ? 'economia parcial ' : 'economia ') + formatCents(cmp.diff) : 'excesso ' + formatCents(-cmp.diff)}</b></div>${h.withoutBudget ? `<p class="small muted" style="margin-top:6px">${plural(h.withoutBudget, 'viagem sem orçamento fica', 'viagens sem orçamento ficam')} fora da comparação.</p>` : ''}</div>` : `<p class="small muted" style="margin-top:8px">Nenhuma viagem com orçamento neste filtro: sem comparação.</p>`);
    const cats = Object.entries(h.byCategory).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const total = cats.reduce((a, c) => a + c[1], 0) || 1;
    const pct = v => (v / total * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
    const catHtml = cats.length ? `<section class="section"><div class="sectionhead"><h2>Por categoria</h2></div><div class="card">${h.partial ? '<p class="small muted" style="margin:0 0 6px">Percentuais relativos aos gastos conhecidos (há valores desconhecidos).</p>' : ''}${cats.map(([k, v]) => `<div class="catrow"><div class="row between"><b class="small">${FIN_CATS[k]}</b><span class="money">${formatCents(v)} <small class="muted">· ${pct(v)}</small></span></div><div class="stack" role="img" aria-label="${pct(v)} do total"><span class="p" style="width:${(v / total) * 100}%"></span></div></div>`).join('')}</div></section>` : '';
    const rows = `<section class="section"><div class="sectionhead"><h2>Por viagem</h2></div><div class="card list">${h.rows.map(r => `<div class="histrow"><div class="row between"><b class="break">${esc(r.title)}</b><b class="money">${formatCents(r.paid)}${r.partial ? ' <small class="muted">(parcial)</small>' : ''}</b></div><div class="small muted">${esc(r.start ? fmtRange(r.start, r.end) : 'Sem datas')} · ${r.days ? `${plural(r.days, 'dia', 'dias')} · média ${formatCents(r.daily)}/dia` : 'média diária indisponível (sem datas)'}</div><div class="small">${r.budget === null ? `<span class="muted">${r.invalidBudget ? 'orçamento inválido no arquivo' : 'sem orçamento'}</span>` : `orçamento ${formatCents(r.budget)} · <b class="${r.diff < 0 ? 'neg' : ''}">${r.diff >= 0 ? (r.partial ? 'economia parcial ' : 'economia ') + formatCents(r.diff) : 'excesso ' + formatCents(-r.diff)}</b>${r.partial && r.diff >= 0 ? ' <small class="muted">(pode mudar com os valores desconhecidos)</small>' : ''}`}${r.plannedCount ? ` · <span class="muted">${plural(r.plannedCount, 'prevista não paga', 'previstas não pagas')} (não incluída${r.plannedCount === 1 ? '' : 's'})</span>` : ''}</div></div>`).join('')}</div></section>`;
    return filters + head + catHtml + rows;
  }

  const actions = {
    archTab: d => { st().tab = d.v; render(); },
    viewPhoto: d => viewPhoto(d.id, d.trip),
    wishToTrip: d => wishToTrip(d.trip, d.id),
    wishVisited: d => wishVisited(d.trip, d.id),
  };
  function onField(e) {
    const on = e.target.dataset?.on;
    if (on === 'archyear' || on === 'archtrip') { st()[on === 'archyear' ? 'year' : 'trip'] = e.target.value; render(); return true; }
    return false;
  }
  return { view, actions, onField, mapPoints, state: st };
}
