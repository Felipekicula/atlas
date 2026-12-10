// ATLAS — Explorar (0.6.0, Fase 3): destino e período em destaque, importação do Google Maps como ação principal,
// atalhos externos contextualizados e lugares salvos. O ATLAS NÃO consulta serviços externos: os atalhos são links
// montados localmente e abertos fora do app, por toque do usuário. A descoberta automática (Wikipedia e GDELT, Fase F)
// saiu da interface e da distribuição (D-V2-73/D4); registros antigos e seus créditos continuam exibidos.
import { esc, uid, fmt, fmtFull, fmtRange, dates, dayName, todayISO, isValidDate, normText, insertByTime } from './util.js';
import { ico, btn, data, modal, field, select, area, optional, more, toast, conflictAlert } from './ui.js';
import { normItem } from './model.js';
import { DISC_CATS, makeResult, titleKey, validCoords } from './discovery/normalize.js';
import { fmtSpan } from './discovery/temporal.js';
import { exploreShortcuts } from './discovery/providers/agendas.js';
import { normLibrary, fromResult, addSaved, findSaved, markVisited, unmarkVisited, removeSaved, normSaved, parseShared, mapsLinkInfo, findImportDuplicates, addImported, completeSaved, updateSaved, LINK_KIND_LABEL, MAX_SHARED } from './library.js';
import { timeConflicts } from './journey.js';

export const defaultDiscState = () => ({ init: false, area: 'home', city: '', tripId: '', start: '', end: '' });
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

export function exploreUI(ctx) {
  const { S, byId, mutate, render, toast: say, guard, isOnline, store, tripPlaces, planFromActivity, touched } = ctx;
  const st = () => (S.disc ??= defaultDiscState());
  const lib = () => (S.library ??= normLibrary(null));
  const trips = () => S.trips.filter(t => t.status !== 'past').sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999'));
  const period = () => (st().start ? { start: st().start, end: st().end || st().start } : null);

  /** Contexto inicial: viagem ativa (cidade e datas), alterável. Sem viagem: escolhe-se a cidade. */
  function ensureContext() {
    const D = st();
    if (D.init) return;
    D.init = true;
    const t = ctx.trip();
    if (t && t.status !== 'past' && t.city) Object.assign(D, { city: t.city, tripId: t.id, start: t.start || '', end: t.end || '' });
  }

  async function saveLibrary(fn) {
    const draft = structuredClone(lib());
    const r = fn(draft);
    await store.setMeta('library', draft);
    S.library = draft;
    touched?.();
    return r;
  }

  // ------------------------------------------------------------------ pedaços de tela
  const neutral = cat => `<span class="discimg neutral" aria-hidden="true">${ico(DISC_CATS[cat]?.[1] || 'pin')}</span>`;
  const credit = img => (img ? `<p class="credit small muted">Imagem: ${esc(img.author)} · ${img.licenseUrl ? `<a href="${esc(img.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(img.license)}</a>` : esc(img.license)}${img.page ? ` · <a href="${esc(img.page)}" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>` : ''}</p>` : '');
  function contextCard() {
    const D = st(), t = byId(D.tripId);
    if (!D.city) {
      return `<section class="card explorectx"><div class="eyebrow">Destino</div><h2 style="margin:4px 0 8px">Para onde você vai?</h2>` +
        `<form class="ctxform" data-form="disccity"><label>Cidade ou região<input type="text" name="city" placeholder="Ex.: Lisboa" autocomplete="off" enterkeyhint="go" maxlength="80" required></label><button type="submit" class="btn primary">Usar este destino</button></form>` +
        (trips().length ? `<p class="small muted" style="margin-top:8px">Ou ${btn('escolha uma viagem', 'discContext', 'link')} para usar a cidade e as datas dela.</p>` : '') + `</section>`;
    }
    const when = period() ? fmtSpan(D.start, D.end) : 'Período não definido';
    return `<section class="card explorectx isset"><div class="row between wrap"><div class="grow"><div class="eyebrow">Destino</div><h2 class="break">${esc(D.city)}</h2>` +
      `<div class="ctxwhen">${ico('calendar')} <span>${esc(when)}</span></div><div class="ctxtrip">${t ? `Viagem: ${esc(t.title)}` : 'Sem viagem vinculada'}</div></div>${btn('Alterar', 'discContext', 'sm light')}</div></section>`;
  }

  function importCard() {
    return `<section class="card importcta"><div class="row"><span class="tile">${ico('pin')}</span><div class="grow"><h2 style="margin:0 0 4px">Escolheu um lugar no Google Maps?</h2>` +
      `<p class="small muted" style="margin:0">Cole o link: o ATLAS guarda o lugar com o link original. Só o nome é obrigatório.</p></div></div>` +
      `<div class="row wrap" style="margin-top:12px">${btn(ico('pin') + ' Importar do Google Maps', 'importPlace', 'primary', { trip: st().tripId || '' })}</div></section>`;
  }

  function shortcutsBlock() {
    const D = st(), t = byId(D.tripId);
    const list = exploreShortcuts({ city: D.city, stay: t?.stay || '', period: period() });
    return `<section class="section"><div class="sectionhead"><h2>Descobrir em outros apps</h2></div>` +
      (isOnline() ? '' : `<div class="alert" role="status">${ico('info')}<span class="grow"><b>Sem conexão.</b> Os atalhos abrem quando houver internet. Importar, lugares salvos e visitas funcionam normalmente.</span></div>`) +
      `<div class="shortgrid">${list.map(x => `<a class="shortcut" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" data-shortcut="${esc(x.id)}"><span class="tile">${ico(x.icon)}</span><span class="grow"><b>${esc(x.label)}</b><span class="small muted">${esc(x.desc)}</span></span>${ico('external')}</a>`).join('')}</div>` +
      (D.city ? '' : `<p class="small muted">Escolha um destino para ver pontos turísticos, restaurantes, eventos, compras e a agenda da cidade.</p>`) +
      `<p class="small muted shortnote">Só quando você toca num atalho, o Google Maps ou o navegador abre uma pesquisa que pode incluir a cidade, a hospedagem ou o período da viagem. Nada é consultado automaticamente.</p></section>`;
  }

  function savedPreview() {
    const D = st(), pending = lib().places.filter(p => !p.visited);
    const here = pending.filter(p => D.city && titleKey(p.city) === titleKey(D.city));
    const top = [...here, ...pending.filter(p => !here.includes(p))].slice(0, 3);
    return `<section class="section"><div class="sectionhead"><h2>Lugares salvos</h2><span class="pill">${pending.length}</span>${btn('Ver todos ' + ico('chev'), 'discArea', 'sm ghost', { v: 'saved' })}</div>` +
      (top.length ? `<div class="card list">${top.map(savedRow).join('')}</div>` : `<div class="card"><p class="small muted" style="margin:0">Nenhum lugar salvo ainda. Importe do Google Maps ou registre uma visita antiga.</p></div>`) +
      `<div class="row wrap" style="margin-top:10px">${btn(ico('plus') + ' Registrar visita antiga', 'savedManual', 'sm')}</div></section>`;
  }

  function view() {
    ensureContext();
    if (st().area === 'saved') return savedPage();
    return `<div class="pagehead"><h1>Explorar</h1><p>Descubra nos seus apps favoritos e traga para o ATLAS o que escolher.</p></div>` + contextCard() + importCard() + shortcutsBlock() + savedPreview();
  }
  /** Sem mapa de resultados desde a Fase 3 (a descoberta automática saiu). */
  const afterRender = () => null;

  // ---------------- Salvos (lugares e eventos registrados; os antigos da Fase F continuam aqui, com créditos)
  function savedRow(p) {
    const sub = [p.kind === 'event' ? 'Evento' + (p.start ? ' · ' + fmtSpan(p.start, p.end) : ' · data a confirmar') : DISC_CATS[p.cat][0], p.city, p.link ? 'Google Maps' : p.sourceName,
      p.visited ? (p.visitedAt ? 'visitado em ' + fmtFull(p.visitedAt) : 'visitado (data não informada)') : ''].filter(Boolean).join(' · ');
    // Lista sem imagens remotas: abrir o Explorar ou os salvos não faz nenhuma requisição externa. A imagem licenciada de
    // um registro antigo (Wikimedia Commons, com autor e licença) só carrega quando o usuário abre aquele registro.
    return `<div class="finrow static savedrow">${neutral(p.cat)}<button type="button" class="grow linklike" ${data({ act: 'savedOpen', id: p.id })}><strong class="cardtitle">${esc(p.title)}</strong><span class="small muted">${esc(sub)}</span></button></div>`;
  }
  function savedPage() {
    const D = st(), L = lib(), city = D.city;
    const pending = L.places.filter(p => !p.visited), visited = L.places.filter(p => p.visited);
    const here = pending.filter(p => city && titleKey(p.city) === titleKey(city)), elsewhere = pending.filter(p => !here.includes(p));
    const t = byId(D.tripId) || ctx.trip();
    return `<div class="pagehead">${btn(ico('back') + ' Explorar', 'discArea', 'link', { v: 'home' })}<h1>Lugares salvos</h1><p>Ficam no aparelho, independentes de viagem, e entram no backup.</p></div>` +
      `<div class="row wrap" style="margin:8px 0">${btn(ico('pin') + ' Importar do Google Maps', 'importPlace', 'sm primary', { trip: D.tripId || '' })}${btn(ico('plus') + ' Registrar visita antiga', 'savedManual', 'sm')}</div>` +
      (here.length ? `<section class="section"><div class="sectionhead"><h2>Em ${esc(city)}</h2><span class="pill">${here.length}</span></div><div class="card list">${here.map(savedRow).join('')}</div></section>` : '') +
      (elsewhere.length ? `<section class="section"><div class="sectionhead"><h2>${here.length ? 'Outros destinos' : 'Todos'}</h2><span class="pill">${elsewhere.length}</span></div><div class="card list">${elsewhere.map(savedRow).join('')}</div></section>` : '') +
      (!pending.length ? `<div class="empty"><p>Nenhum lugar salvo. Importe um lugar do Google Maps colando o link.</p></div>` : '') +
      (visited.length ? `<details class="section"><summary>Visitados (${visited.length})</summary><div class="card list">${visited.map(savedRow).join('')}</div></details>` : '') +
      (t && t.status !== 'past' ? `<section class="section"><div class="sectionhead"><h2 class="break">Sugestões da viagem “${esc(t.title)}”</h2></div>${tripPlaces(t)}</section>` : '');
  }

  // ------------------------------------------------------------------ painéis
  function contextSheet() {
    const D = st(), ts = trips();
    const body = select('Viagem', 'trip', [['', 'Nenhuma (só explorar)'], ...ts.map(t => [t.id, `${t.title}${t.city ? ' · ' + t.city : ''}`])], D.tripId) +
      field('Cidade ou região', 'city', D.city, 'text', 'maxlength="80" autocomplete="off" placeholder="Ex.: Lisboa"') +
      `<div class="grid2">${field(optional('De'), 'start', D.start, 'date')}${field(optional('Até'), 'end', D.end, 'date')}</div>` +
      `<p class="small muted">Ao escolher uma viagem, a cidade e as datas dela são usadas quando os campos estiverem vazios. Você pode trocar tudo a qualquer momento.</p>`;
    modal('Destino e período', body, async f => {
      const tid = f.get('trip') || '', t = byId(tid);
      let city = String(f.get('city') || '').trim(), start = f.get('start') || '', end = f.get('end') || '';
      if (t && tid !== D.tripId) { if (!city || city === D.city) city = t.city || city; if (!start) start = t.start || ''; if (!end) end = t.end || ''; }
      if (!city) throw new Error('Informe a cidade ou região.');
      if (start && !isValidDate(start)) throw new Error('Data inicial inválida.');
      if (end && !isValidDate(end)) throw new Error('Data final inválida.');
      if (start && end && end < start) throw new Error('A data final é anterior à inicial.');
      Object.assign(D, { tripId: tid, city, start, end: end || (start ? start : '') });
      if (t) { S.activeId = t.id; ctx.saveActive?.(); }
      return 'Destino atualizado.';
    }, { after: render, submitLabel: 'Aplicar', kind: 'disccontext' });
  }

  /** Adicionar ao roteiro: viagem (ativa pré-selecionada), dia e horário; conflitos avisados; nada mais muda. */
  function roteiroSheet(r, { savedId = '' } = {}) {
    const ts = trips();
    if (!ts.length) { say('Crie uma viagem para usar o roteiro. O lugar pode ser salvo sem viagem.', { error: true }); return; }
    const D = st(), pre = byId(D.tripId) && byId(D.tripId).status !== 'past' ? D.tripId : (ctx.trip()?.status !== 'past' ? ctx.trip()?.id : ts[0].id) || ts[0].id;
    const dayOpts = t => { const ds = dates(t.start, t.end); return [...ds.map(d => [d, `${dayName(d)}, ${fmt(d)}`]), ['none', 'Sem dia definido']]; };
    const t0 = byId(pre);
    const evDay = r.start && dates(t0.start, t0.end).find(d => d >= r.start && d <= (r.end || r.start));
    const today = dates(t0.start, t0.end).includes(todayISO()) ? todayISO() : '';
    const body = select('Viagem', 'trip', ts.map(t => [t.id, `${t.title} · ${fmtRange(t.start, t.end)}`]), pre) +
      `<div id="rtday">${select('Dia', 'day', dayOpts(t0), evDay || today || dayOpts(t0)[0][0])}</div>` +
      field(optional('Horário'), 'time', r.time || '', 'time') +
      `<div id="rtconflict" class="small" aria-live="polite"></div>` +
      (r.kind === 'event' && r.start ? `<p class="small muted">Datas do evento: ${esc(fmtSpan(r.start, r.end))}${r.time ? ' · ' + esc(r.time) : ' · horário não informado'}.</p>` : '') +
      `<p class="small muted">Só esta atividade é incluída; as demais não mudam. A origem (${esc(r.source?.name || 'registro seu')}) fica guardada na atividade.</p>`;
    modal('Adicionar ao roteiro', body, async f => {
      const t = byId(f.get('trip'));
      if (!t) throw new Error('Viagem não encontrada.');
      const day = f.get('day') || 'none', time = f.get('time') || '';
      const brl = r.price && r.price.currency === 'BRL' && r.price.unit === 'person' ? r.price.cents / 100 : null;
      const item = normItem({
        id: uid(), title: r.title, cat: DISC_CATS[r.cat][2], time, place: r.address || (r.city ? `${r.title}, ${r.city}` : r.title), note: r.description,
        lat: r.lat, lng: r.lng, cost: brl, infoUrl: r.source?.url || '', ticketUrl: r.links?.tickets || '', mapsUrl: r.mapsUrl || '',
        source: [r.source?.name, r.image ? `imagem: ${r.image.author}, ${r.image.license}` : ''].filter(Boolean).join(' · '),
        verifiedAt: (r.fetchedAt || '').slice(0, 10), origin: 'discovery', extId: (r.id || '').slice(0, 100).replace(/[^A-Za-z0-9_.:-]/g, '_'), status: 'planned',
      });
      await mutate(t.id, d => {
        const list = day === 'none' ? d.unscheduled : (d.days[day] ??= []);
        insertByTime(list, item);
      });
      S.activeId = t.id;
      ctx.saveActive?.();
      const label = day === 'none' ? '“Sem dia”' : `${dayName(day)}, ${fmt(day)}`;
      setTimeout(() => say(`“${r.title}” adicionado a ${label} em “${t.title}”.`, { action: { label: 'Prever gasto', fn: () => planFromActivity(t.id, item.id) } }), 0);
      return false;
    }, { after: render, submitLabel: 'Adicionar', kind: 'discroteiro' });
    const form = document.getElementById('modalform');
    const upd = () => {
      const t = byId(form.trip.value);
      if (!t) return;
      if (form.day.dataset.trip !== t.id) {
        const cur = form.day.value;
        document.getElementById('rtday').innerHTML = select('Dia', 'day', dayOpts(t), dayOpts(t).some(d => d[0] === cur) ? cur : dayOpts(t)[0][0]);
        form.day.dataset.trip = t.id;
      }
      const list = form.day.value === 'none' ? t.unscheduled : t.days[form.day.value] || [];
      const c = timeConflicts(list, form.time.value);
      document.getElementById('rtconflict').innerHTML = conflictAlert(c);
    };
    form.day.dataset.trip = pre;
    form.addEventListener('change', upd);
    form.addEventListener('input', upd);
    upd();
  }

  /** Adicionar como lugar salvo (sugestão) de uma viagem existente. */
  function toTripSheet(rec) {
    const ts = trips();
    if (!ts.length) { say('Nenhuma viagem planejada. O lugar continua nos seus salvos.', { error: true }); return; }
    modal('Adicionar à viagem', `<p class="small muted">“${esc(rec.title)}” vai para as sugestões (Explorar) da viagem escolhida, sem entrar no roteiro.</p>` + select('Viagem', 'trip', ts.map(t => [t.id, t.title]), st().tripId && byId(st().tripId)?.status !== 'past' ? st().tripId : ts[0].id), async f => {
      const t = byId(f.get('trip'));
      if (!t) throw new Error('Viagem não encontrada.');
      if (t.places.some(p => normText(p.title) === normText(rec.title))) throw new Error(`“${rec.title}” já está em “${t.title}”.`);
      const p = normItem({ id: uid(), title: rec.title, cat: DISC_CATS[rec.cat][2], place: rec.address || rec.city || '', note: rec.description || rec.note || '', lat: rec.lat, lng: rec.lng, infoUrl: rec.sourceUrl || rec.source?.url || '', mapsUrl: rec.link || '', source: rec.sourceName || rec.source?.name || '', verifiedAt: (rec.fetchedAt || '').slice(0, 10), origin: 'discovery' }, { place: true });
      await mutate(t.id, d => { d.places.push(p); });
      return `“${rec.title}” adicionado a “${t.title}”.`;
    }, { after: render, submitLabel: 'Adicionar', kind: 'disctotrip' });
  }

  function savedSheet(p) {
    const when = p.kind === 'event' ? (p.start ? fmtSpan(p.start, p.end) + (p.time ? ' · ' + p.time : '') : 'Data a confirmar') : '';
    const body = (p.image ? `<figure class="discfig"><img src="${esc(p.image.url)}" alt="${esc(p.title)}">${credit(p.image)}</figure>` : '') +
      (p.description ? `<p>${esc(p.description)}</p>` : '') +
      (p.description && /wikipedia/i.test(p.sourceName) ? `<p class="small muted">Texto: <a href="${esc(p.sourceUrl || 'https://pt.wikipedia.org/')}" target="_blank" rel="noopener noreferrer">Wikipedia</a> (colaboradores), <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.pt_BR" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>.</p>` : '') +
      (p.note && p.link ? `<p>${esc(p.note)}</p>` : '') +
      `<div class="detaillist">${[[ 'pin', [DISC_CATS[p.cat][0], p.city ? p.city + (p.cityFrom === 'trip' ? ' (da viagem)' : '') : ''].filter(Boolean).join(' · ')], when && ['calendar', when], p.address && ['map', p.address], p.link ? ['info', `Importado do Google Maps · ${LINK_KIND_LABEL[p.linkKind] || 'link'}`] : ['info', p.sourceName ? `Fonte: ${p.sourceName}${p.fetchedAt ? ' · consultado em ' + fmtFull(p.fetchedAt.slice(0, 10)) : ''}` : 'Registrado por você'], p.link && ['locate', validCoords(p.lat, p.lng) ? `Localização ${p.coordsFrom === 'user' ? 'marcada por você' : p.coordsFrom === 'link' ? 'do link' : 'informada'}` : 'Localização não informada'], ['heart', `Salvo em ${fmtFull(p.savedAt.slice(0, 10))}`], p.visited && ['check', p.visitedAt ? `Visitado em ${fmtFull(p.visitedAt)}` : 'Visitado (data não informada)']].filter(Boolean).map(([i, t]) => `<div class="row">${ico(i)}<span class="small">${esc(t)}</span></div>`).join('')}</div>` +
      `<div class="row wrap" style="margin-top:12px">${p.link ? `<a class="btn sm primary" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer" data-maplink>${ico('external')} Abrir no Google Maps</a>` : ''}${(p.links || []).map((u, i) => `<a class="btn sm" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${ico('external')} Link adicional ${i + 1}</a>`).join('')}${p.link ? btn(ico('edit') + ' Completar informações', 'importEdit', 'sm', { id: p.id }) : ''}${p.sourceUrl ? `<a class="btn sm" href="${esc(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${ico('external')} Abrir na fonte</a>` : ''}${p.lat !== null ? `<a class="btn sm" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}" target="_blank" rel="noopener noreferrer">${ico('nav')} Como chegar</a>` : ''}${btn(p.visited ? 'Desmarcar visita' : ico('check') + ' Marcar como visitado', p.visited ? 'savedUnvisit' : 'savedVisit', 'sm', { id: p.id })}${btn('Adicionar à viagem', 'savedToTrip', 'sm', { id: p.id })}</div>`;
    modal(esc(p.title), body, async () => false, { submitLabel: '', cancelLabel: '', kind: 'saveddetail', extra: `${btn('Remover', 'savedRemove', 'danger', { id: p.id })}${btn(ico('plus') + ' Ao roteiro', 'savedRoteiro', 'primary', { id: p.id })}` });
  }
  const savedToResult = p => ({ ...makeResult({ provider: (p.extId || 'salvo:').split(':')[0] || 'salvo', sourceId: p.extId ? p.extId.split(':').slice(1).join(':') : p.id, sourceName: p.sourceName || 'Registro seu', sourceUrl: p.sourceUrl, kind: p.kind, title: p.title, cat: p.cat, description: p.description, city: p.city, address: p.address, lat: p.lat, lng: p.lng, start: p.start, end: p.end, time: p.time, status: p.status, ticketUrl: p.ticketUrl, fetchedAt: p.fetchedAt, image: p.image }), savedId: p.id, mapsUrl: p.link || '' });

  function visitSheet(p) {
    modal('Marcar como visitado', `<p class="small muted">“${esc(p.title)}” vai para os lugares visitados do Acervo. Nenhuma atividade de roteiro é criada.</p>` + field(optional('Data da visita'), 'date', '', 'date') + `<p class="small muted">Não lembra a data? Deixe em branco: fica como “data não informada”.</p>`, async f => {
      await saveLibrary(L => markVisited(L, p.id, { date: f.get('date') || '' }));
      return 'Visita registrada.';
    }, { after: render, submitLabel: 'Marcar', kind: 'discvisit' });
  }
  function manualVisitSheet() {
    const D = st();
    const body = field('Lugar', 'title', '', 'text', 'required maxlength="150" autocomplete="off"') + field(optional('Cidade'), 'city', D.city || '', 'text', 'maxlength="80"') +
      select('Categoria', 'cat', Object.entries(DISC_CATS).map(([k, v]) => [k, v[0]]), 'culture') + field(optional('Data da visita'), 'date', '', 'date') + area(optional('Anotação'), 'note', '');
    modal('Registrar visita antiga', body, async f => {
      const date = f.get('date') || '';
      if (date && !isValidDate(date)) throw new Error('Data inválida.');
      await saveLibrary(L => { const r = addSaved(L, normSaved({ title: f.get('title'), city: f.get('city'), cat: f.get('cat'), note: f.get('note'), manual: true })); markVisited(L, r.item.id, { date }); });
      return 'Visita registrada no Acervo.';
    }, { after: render, submitLabel: 'Registrar', kind: 'discmanual' });
  }

  // ---------------- importar lugar por link do Google Maps (0.6.0, Fase 1)
  // Fluxo mínimo: colar → nome → salvar. Nada é consultado: o link só abre por toque do usuário. O rascunho fica no
  // próprio aparelho, no IndexedDB do banco em uso (store meta, fora do backup e isolado entre produção e homologação),
  // enquanto o usuário vai ao Google Maps conferir o nome; nunca na URL nem no localStorage.
  const DRAFT_KEY = 'importDraft', DRAFT_TTL = 24 * 3600e3;
  const DRAFT_FIELDS = ['shared', 'title', 'address', 'city', 'cat', 'note', 'lat', 'lng', 'coordsFrom', 'cityFrom', 'trip'];
  const readDraft = async () => { const d = await store.getMeta(DRAFT_KEY).catch(() => null); return d && d.v === 1 && Date.now() - d.at < DRAFT_TTL ? d : null; };
  const clearDraft = () => { store.setMeta(DRAFT_KEY, null).catch(() => {}); };
  function saveDraft(form) {
    if (!form || form.dataset.kind !== 'placeimport' || form.dataset.done || !document.getElementById('modal').open) return;
    const d = { v: 1, at: Date.now(), mode: form.dataset.mode, id: form.dataset.id || '', auto: form.elements.title.dataset.auto || '' };
    for (const k of DRAFT_FIELDS) d[k] = String(form.elements[k]?.value ?? '').slice(0, MAX_SHARED);
    store.setMeta(DRAFT_KEY, d).catch(() => { /* sem armazenamento: segue sem rascunho */ });
  }
  const FROM = { link: 'do link', search: 'termo pesquisado no link — confirme', text: 'do texto colado — confirme' };
  const SHARED_ERR = {
    nolink: 'Não encontramos um link do Google Maps. Cole o link (ex.: https://maps.app.goo.gl/…) ou use “Registrar visita antiga”.',
    notmaps: 'Este link não é do Google Maps. Por segurança, só links do Google Maps são aceitos.',
    long: `Texto longo demais (máximo de ${MAX_SHARED.toLocaleString('pt-BR')} caracteres).`,
  };
  const contextTrip = id => { const t = byId(id); if (t) return t; const a = ctx.trip(); return a && a.status !== 'past' ? a : null; };
  const where = x => (x.where === 'saved' ? 'nos seus lugares salvos' : `${x.where === 'roteiro' ? 'no roteiro' : 'nas sugestões'} de “${esc(byId(x.tripId)?.title || '')}”`);

  /** Painel "Importar lugar". opts: { tripId, edit: registro salvo, draft } */
  function importSheet({ tripId = '', edit = null, draft = null } = {}) {
    const d = draft || {};
    const t0 = draft ? byId(d.trip) || null : contextTrip(tripId);
    const city0 = edit ? edit.city : d.city ?? (t0?.city || '');
    const cityFrom0 = edit ? edit.cityFrom : d.cityFrom ?? (t0?.city ? 'trip' : '');
    const lat0 = edit ? edit.lat : d.lat, lng0 = edit ? edit.lng : d.lng;
    const canPaste = !!navigator.clipboard?.readText;
    const body = (edit ? `<div class="card soft impcard"><div class="eyebrow">Link original</div><p class="small break" style="margin:4px 0">${esc(edit.link)}</p><a class="btn sm" href="${esc(edit.link)}" target="_blank" rel="noopener noreferrer" data-maplink>${ico('external')} Abrir no Google Maps</a></div>` : '') +
      `<label>${edit ? optional('Acrescentar outro link do Google Maps') : 'Link do Google Maps'}<textarea name="shared" rows="2" maxlength="${MAX_SHARED}" placeholder="Cole aqui o link (ex.: https://maps.app.goo.gl/…)" autocomplete="off" autocapitalize="off" spellcheck="false">${esc(d.shared || '')}</textarea></label>` +
      (canPaste ? `<div class="row wrap">${btn(ico('download') + ' Colar', 'importPaste', 'sm')}</div>` : '') +
      `<div id="implink" aria-live="polite"></div>` +
      `<label>Nome do lugar<input name="title" required maxlength="150" autocomplete="off" enterkeyhint="done" value="${esc(edit ? edit.title : d.title || '')}"></label><p id="impnamefrom" class="small muted"></p>` +
      `<div id="impdup" aria-live="polite"></div>` +
      `<details class="impmore"${edit ? ' open' : ''}><summary>Mais detalhes (opcional)</summary>` +
      field(optional('Endereço'), 'address', edit ? edit.address : d.address || '', 'text', 'maxlength="200" autocomplete="off"') +
      field(optional('Cidade'), 'city', city0, 'text', 'maxlength="80" autocomplete="off"') + `<p id="impcityfrom" class="small muted"></p>` +
      select('Categoria', 'cat', Object.entries(DISC_CATS).map(([k, v]) => [k, v[0]]), edit ? edit.cat : d.cat || 'other') +
      area(optional('Nota'), 'note', edit ? edit.note : d.note || '') +
      `<div class="imploc"><div class="eyebrow">Localização (opcional)</div><div id="imploc" aria-live="polite"></div><div id="impmap" class="impmap hidden" role="application" aria-label="Mapa: toque para marcar o lugar"></div></div>` +
      (edit ? '' : select('Viagem de contexto', 'trip', [['', 'Nenhuma'], ...trips().map(t => [t.id, `${t.title}${t.city ? ' · ' + t.city : ''}`])], t0?.id || '')) +
      `</details>` +
      `<input type="hidden" name="lat" value="${esc(lat0 ?? '')}"><input type="hidden" name="lng" value="${esc(lng0 ?? '')}">` +
      `<input type="hidden" name="coordsFrom" value="${esc(edit ? edit.coordsFrom : d.coordsFrom || '')}"><input type="hidden" name="cityFrom" value="${esc(cityFrom0 || '')}">` +
      `<p class="small muted">O ATLAS não abre nem consulta o link sozinho: nada é enviado a nenhum serviço. Só o nome é obrigatório.</p>`;
    modal(edit ? 'Completar informações' : 'Importar lugar', body, f => submitImport(f), { submitLabel: edit ? 'Salvar alterações' : 'Salvar em Salvos', kind: 'placeimport', keepOpen: true });
    const form = document.getElementById('modalform');
    Object.assign(form.dataset, { mode: edit ? 'edit' : 'new', id: edit?.id || '' });
    form.elements.title.dataset.auto = d.auto || '';
    if (!edit && !d.shared) form.elements.shared.focus();
    form.addEventListener('input', e => {
      if (e.target.name === 'title' || e.target.name === 'address') e.target.dataset.auto = '';
      if (e.target.name === 'city') form.elements.cityFrom.value = e.target.value.trim() ? 'user' : '';
      form.dataset.confirmed = '';
      document.getElementById('impdup').innerHTML = '';
      updateImport(form, e.target.name === 'shared');
      saveDraft(form);
    });
    form.addEventListener('change', e => {
      if (e.target.name === 'trip') {
        const t = byId(e.target.value);
        if (!form.elements.city.value.trim() || form.elements.cityFrom.value === 'trip') { form.elements.city.value = t?.city || ''; form.elements.cityFrom.value = t?.city ? 'trip' : ''; }
        updateImport(form, false);
      }
      saveDraft(form);
    });
    form.addEventListener('click', e => { if (e.target.closest('[data-maplink]')) saveDraft(form); });
    updateImport(form, !!d.shared && d.auto === '1');
    if (draft) form.dataset.restored = '1';
  }

  /** Releitura do link: reconhecimento, pré-preenchimento com origem, duplicata exata e estado da localização. */
  function updateImport(form, fromShared) {
    const box = document.getElementById('implink'), edit = form.dataset.mode === 'edit';
    const raw = form.elements.shared.value;
    const res = raw.trim() ? parseShared(raw) : null;
    form._parsed = res?.ok ? res : null;
    const title = form.elements.title, addr = form.elements.address;
    if (!res) box.innerHTML = '';
    else if (!res.ok) box.innerHTML = `<div class="alert warn" role="alert">${ico('info')}<span class="grow">${esc(SHARED_ERR[res.error] || SHARED_ERR.nolink)}</span></div>`;
    else {
      const i = res.info;
      const got = [res.name && `nome (${FROM[res.nameFrom]})`, validCoords(i.lat, i.lng) && 'localização do lugar', res.address && 'endereço (do texto colado)'].filter(Boolean);
      box.innerHTML = `<div class="card soft impcard"><div class="row between wrap"><b>${esc(LINK_KIND_LABEL[i.kind])}</b><a class="btn sm" href="${esc(i.link)}" target="_blank" rel="noopener noreferrer" data-maplink>${ico('external')} Abrir no Google Maps</a></div>` +
        `<p class="small muted break" style="margin:6px 0 0">${esc(i.link)}</p>` +
        `<p class="small" style="margin:6px 0 0">${got.length ? 'Reconhecido: ' + esc(got.join(', ')) + '.' : 'O link não traz nome nem localização. Informe o nome (você pode abrir o link para conferir).'}</p>` +
        (i.warning ? `<p class="small neg" style="margin:4px 0 0">${esc(i.warning)}</p>` : '') + `</div>`;
      if (fromShared && !edit) {
        if (!title.value.trim() || title.dataset.auto === '1') { title.value = res.name || ''; title.dataset.auto = res.name ? '1' : ''; title.dataset.from = res.nameFrom || ''; }
        if (!addr.value.trim() || addr.dataset.auto === '1') { addr.value = res.address || ''; addr.dataset.auto = res.address ? '1' : ''; }
      }
      if (form.elements.coordsFrom.value !== 'user' && !(edit && form.elements.lat.value)) {
        const ok = validCoords(i.lat, i.lng);
        form.elements.lat.value = ok ? i.lat : ''; form.elements.lng.value = ok ? i.lng : ''; form.elements.coordsFrom.value = ok ? 'link' : '';
      }
    }
    if (!res?.ok && form.elements.coordsFrom.value === 'link' && !edit) { form.elements.lat.value = form.elements.lng.value = form.elements.coordsFrom.value = ''; }
    document.getElementById('impnamefrom').textContent = title.dataset.auto === '1' && title.value ? `Origem do nome: ${FROM[title.dataset.from] || 'reconhecido'}.` : '';
    document.getElementById('impcityfrom').textContent = form.elements.cityFrom.value === 'trip' && form.elements.city.value ? 'Cidade da viagem (contexto). Não define a localização do lugar.' : '';
    renderLoc(form);
    // Duplicata exata: bloqueia já ao colar (o mesmo link nunca entra duas vezes).
    const dupBox = document.getElementById('impdup'), sb = form.querySelector('[type=submit]');
    const ex = form._parsed ? findImportDuplicates(lib(), form._parsed.info, { trip: contextTrip(form.elements.trip?.value || ''), excludeId: form.dataset.id }).exact : [];
    form.dataset.exact = ex.length ? '1' : '';
    if (ex.length) dupBox.innerHTML = exactBox(ex);
    else if (dupBox.querySelector('.impexact')) dupBox.innerHTML = '';
    if (sb) sb.disabled = !!ex.length;
  }
  function exactBox(ex) {
    const x = ex[0];
    return `<div class="alert warn impexact" role="alert">${ico('info')}<div class="grow"><b>Este link já está ${where({ ...x, tripId: x.where === 'saved' ? '' : contextTrip(document.getElementById('modalform').elements.trip?.value || '')?.id })}</b>` +
      `<p class="small">“${esc(x.item.title)}”. Para não duplicar, ele não será salvo de novo.</p>` +
      (x.where === 'saved' ? `<div class="row wrap">${btn('Abrir o existente', 'importOpen', 'sm', { id: x.item.id })}${btn('Completar o existente', 'importComplete', 'sm primary', { id: x.item.id })}</div>` : '') + `</div></div>`;
  }
  function renderLoc(form) {
    const lat = Number(form.elements.lat.value), lng = Number(form.elements.lng.value), has = form.elements.lat.value !== '' && validCoords(lat, lng);
    const from = form.elements.coordsFrom.value;
    document.getElementById('imploc').innerHTML = has
      ? `<p class="small" style="margin:4px 0">${from === 'user' ? 'Marcada por você' : from === 'link' ? 'Do link (o lugar indicado no próprio link)' : 'Informada'}: ${lat.toFixed(5)}, ${lng.toFixed(5)}</p><div class="row wrap">${btn('Ajustar no mapa', 'importPickMap', 'sm')}${btn('Remover localização', 'importClearLoc', 'sm')}</div>`
      : `<p class="small muted" style="margin:4px 0">Não informada. O lugar fica na lista e abre no Google Maps; só aparece no mapa do ATLAS se você marcar.</p><div class="row wrap">${btn(ico('pin') + ' Marcar no mapa', 'importPickMap', 'sm')}</div>`;
  }
  /** Marcar no mapa: toque define as coordenadas (origem "marcada por você"). O centro inicial é só visualização. */
  function pickOnMap() {
    const form = document.getElementById('modalform'), el = document.getElementById('impmap');
    if (!form || !el) return;
    if (!globalThis.L) { say('Mapa indisponível neste navegador.', { error: true }); return; }
    el.classList.remove('hidden');
    if (form._map) { form._map.invalidateSize(); return; }
    const L = globalThis.L;
    const t = contextTrip(form.elements.trip?.value || '');
    const pts = t ? [...Object.values(t.days).flat(), ...t.unscheduled, ...t.places].filter(e => validCoords(e.lat, e.lng)).map(e => [e.lat, e.lng]) : [];
    const cur = form.elements.lat.value !== '' ? [Number(form.elements.lat.value), Number(form.elements.lng.value)] : null;
    const map = L.map(el, { zoomAnimation: false });
    if (cur) map.setView(cur, 16, { animate: false });
    else if (pts.length > 1) map.fitBounds(pts, { padding: [30, 30], animate: false });
    else if (pts.length) map.setView(pts[0], 14, { animate: false });
    else map.setView([10, -20], 2, { animate: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors', referrerPolicy: 'origin' }).addTo(map);
    let mk = cur ? L.marker(cur).addTo(map) : null;
    map.on('click', e => {
      const lat = Math.round(e.latlng.lat * 1e6) / 1e6, lng = Math.round(L.Util.wrapNum(e.latlng.lng, [-180, 180], true) * 1e6) / 1e6;
      if (!validCoords(lat, lng)) return;
      form.elements.lat.value = lat; form.elements.lng.value = lng; form.elements.coordsFrom.value = 'user';
      if (mk && map.hasLayer(mk)) mk.setLatLng([lat, lng]); else mk = L.marker([lat, lng]).addTo(map);
      renderLoc(form);
      saveDraft(form);
    });
    form._map = map;
    setTimeout(() => map.invalidateSize(), 50);
  }
  const formRec = f => {
    const lat = f.get('lat') === '' ? null : Number(f.get('lat')), lng = f.get('lng') === '' ? null : Number(f.get('lng'));
    const xy = validCoords(lat, lng);
    return { title: String(f.get('title') || '').trim(), address: f.get('address'), city: String(f.get('city') || '').trim(), cityFrom: f.get('cityFrom'), cat: f.get('cat'), note: f.get('note'), lat: xy ? lat : null, lng: xy ? lng : null, coordsFrom: xy ? f.get('coordsFrom') : '' };
  };
  async function submitImport(f) {
    const form = document.getElementById('modalform'), edit = form.dataset.mode === 'edit';
    const res = form._parsed, rec = formRec(f);
    if (!rec.title) throw new Error('Informe o nome do lugar.');
    if (edit) {
      const id = form.dataset.id;
      if (String(f.get('shared') || '').trim() && !res) throw new Error('O link acrescentado não é um link válido do Google Maps.');
      if (res && findImportDuplicates(lib(), res.info, { excludeId: id }).exact.length) throw new Error('Este link já está em outro lugar salvo.');
      const item = await saveLibrary(L => updateSaved(L, id, { ...rec, extId: lib().places.find(p => p.id === id)?.extId || res?.info.extId || '', addLinks: res ? [res.info.link] : [] }));
      finishImport(form);
      setTimeout(() => { savedSheet(lib().places.find(p => p.id === item.id) || item); render(); }, 0);
      return 'Informações atualizadas. O link original foi preservado.';
    }
    if (!res) throw new Error(raw(f) ? SHARED_ERR[parseShared(raw(f)).error] || SHARED_ERR.nolink : 'Cole o link do Google Maps.');
    const t = contextTrip(f.get('trip') || '');
    const dups = findImportDuplicates(lib(), { ...res.info, name: rec.title, lat: rec.lat, lng: rec.lng }, { trip: t, city: rec.city });
    if (dups.exact.length) { document.getElementById('impdup').innerHTML = exactBox(dups.exact); throw new Error('Este link já está nos seus lugares. Nada foi salvo.'); }
    const sig = [res.info.key, titleKey(rec.title), titleKey(rec.city)].join('|');
    if (dups.possible.length && form.dataset.confirmed !== sig) {
      form.dataset.sig = sig;
      document.getElementById('impdup').innerHTML = `<div class="alert warn impposs" role="alert">${ico('info')}<div class="grow"><b>Talvez já esteja salvo</b><p class="small">Links diferentes podem ser do mesmo lugar. Nada será mesclado sem você decidir.</p>` +
        dups.possible.slice(0, 4).map(x => `<div class="row wrap between impcand"><span class="small grow">“${esc(x.item.title)}”${x.item.city || x.city ? ' · ' + esc(x.item.city || x.city) : ''} — ${where({ ...x, tripId: t?.id })}</span>${x.where === 'saved' ? btn('É o mesmo: abrir', 'importSame', 'sm', { id: x.item.id }) : ''}</div>`).join('') +
        `<div class="row wrap" style="margin-top:6px">${btn('São lugares diferentes: salvar como novo', 'importNew', 'sm primary')}</div></div></div>`;
      document.querySelector('#impdup .impposs')?.scrollIntoView({ block: 'nearest' });
      return false;
    }
    const item = await saveLibrary(L => addImported(L, { ...rec, link: res.info.link, extId: res.info.extId }));
    finishImport(form);
    setTimeout(() => { savedSheet(item); render(); }, 0);
    return `“${item.title}” salvo em Salvos.`;
  }
  const raw = f => String(f.get('shared') || '').trim();
  function finishImport(form) { form.dataset.done = '1'; clearDraft(); }

  /** Rascunho pendente (o app foi fechado/recarregado com o painel aberto, ex.: ao conferir o nome no Google Maps). */
  async function resumeImport() {
    const d = await readDraft();
    if (!d || document.getElementById('modal').open) return false;
    const edit = d.mode === 'edit' ? lib().places.find(p => p.id === d.id) : null;
    if (d.mode === 'edit' && !edit) { clearDraft(); return false; }
    importSheet({ draft: d, edit });
    if (edit) { const form = document.getElementById('modalform'); for (const k of DRAFT_FIELDS) if (form.elements[k] && d[k] !== undefined) form.elements[k].value = d[k]; updateImport(form, false); }
    return true;
  }
  document.getElementById('modal')?.addEventListener('close', () => { const f = document.getElementById('modalform'); if (f?.dataset.kind === 'placeimport' && !f.dataset.done) clearDraft(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraft(document.getElementById('modalform')); });

  // ------------------------------------------------------------------ ações
  const actions = {
    discArea: d => { st().area = d.v === 'saved' ? 'saved' : 'home'; render(); },
    discContext: () => contextSheet(),
    savedOpen: d => { const p = lib().places.find(x => x.id === d.id); if (p) savedSheet(p); },
    savedVisit: d => { const p = lib().places.find(x => x.id === d.id); if (p) visitSheet(p); },
    savedUnvisit: async d => { await saveLibrary(L => unmarkVisited(L, d.id)); document.getElementById('modal').close(); render(); say('Visita desmarcada.'); },
    savedRemove: async d => {
      const removed = await saveLibrary(L => removeSaved(L, d.id));
      document.getElementById('modal').close();
      render();
      if (removed) say(`“${removed.title}” removido.`, { undo: () => guard(async () => { await saveLibrary(L => { L.places.unshift(removed); }); render(); }) });
    },
    savedToTrip: d => { const p = lib().places.find(x => x.id === d.id); if (p) toTripSheet(p); },
    savedRoteiro: d => { const p = lib().places.find(x => x.id === d.id); if (p) roteiroSheet(savedToResult(p), { savedId: p.id }); },
    savedManual: () => manualVisitSheet(),
    importPlace: d => { clearDraft(); importSheet({ tripId: d.trip || '' }); },
    importEdit: d => { const p = lib().places.find(x => x.id === d.id); if (p) { clearDraft(); importSheet({ edit: p }); } },
    importPaste: async () => {
      const form = document.getElementById('modalform');
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { say('Não foi possível ler a área de transferência. Cole no campo do link.', { error: true }); return; }
      if (!form || form.dataset.kind !== 'placeimport') return;
      form.elements.shared.value = String(text || '').slice(0, MAX_SHARED);
      form.elements.shared.dispatchEvent(new Event('input', { bubbles: true }));
    },
    importPickMap: () => pickOnMap(),
    importClearLoc: () => { const form = document.getElementById('modalform'); form.elements.lat.value = form.elements.lng.value = form.elements.coordsFrom.value = ''; form._map?.eachLayer(l => { if (l.setLatLng) l.remove(); }); renderLoc(form); saveDraft(form); },
    importOpen: d => { const p = lib().places.find(x => x.id === d.id); if (!p) return; finishImport(document.getElementById('modalform')); savedSheet(p); },
    importComplete: async d => {
      const form = document.getElementById('modalform'), res = form._parsed;
      const rec = formRec(new FormData(form));
      const p = await saveLibrary(L => completeSaved(L, d.id, { ...rec, title: '', link: res?.info.link || '', extId: res?.info.extId || '' }));
      finishImport(form);
      savedSheet(p);
      render();
      say('Informações completadas. Nada do que já existia foi alterado.');
    },
    importSame: async d => {
      const form = document.getElementById('modalform'), res = form._parsed, p = lib().places.find(x => x.id === d.id);
      if (!p) return;
      finishImport(form);
      if (res && confirm(`Guardar este link também em “${p.title}”? Nada mais muda.`)) {
        await saveLibrary(L => completeSaved(L, p.id, { link: res.info.link }));
        say('Link guardado no lugar existente.');
      }
      savedSheet(lib().places.find(x => x.id === d.id));
      render();
    },
    importNew: () => { const form = document.getElementById('modalform'); form.dataset.confirmed = form.dataset.sig || ''; form.requestSubmit(); },
    openSaved: () => { ensureContext(); st().area = 'saved'; if (S.view === 'explore') render(); else ctx.goExplore(); },
  };
  function onField() { return false; }
  function onSubmit(e) {
    if (e.target.dataset?.form !== 'disccity') return false;
    e.preventDefault();
    const city = String(new FormData(e.target).get('city') || '').trim().slice(0, 80);
    if (city) { Object.assign(st(), { city, area: 'home' }); render(); }
    return true;
  }
  /** Imagem externa que falhar → elemento neutro (sem inserir outra imagem). */
  function onImgError(e) {
    const img = e.target;
    if (img?.tagName !== 'IMG' || !img.closest('.discimg, .discfig')) return;
    const box = img.closest('.discimg');
    if (box) { box.classList.add('neutral'); box.innerHTML = ico(DISC_CATS[img.dataset.cat]?.[1] || 'pin'); } else img.closest('.discfig')?.remove();
  }
  return { view, actions, onField, onSubmit, onImgError, afterRender, state: st, saveLibrary, resumeImport };
}
