// ATLAS — Explorar (Fase F): descoberta de atrações, eventos e notícias do destino + lugares salvos.
// Pesquisas só por ação explícita. Nada externo é salvo sem o usuário pedir; nada é inventado.
// Não é inteligência artificial: a ordenação é um motor local de regras fixas (js/discovery/rank.js).
import { esc, uid, fmt, fmtFull, fmtRange, dates, dayName, todayISO, isValidDate, normText, insertByTime } from './util.js';
import { ico, btn, data, modal, field, select, area, optional, more, toast } from './ui.js';
import { normItem } from './model.js';
import { DISC_CATS, makeResult, titleKey, distanceKm } from './discovery/normalize.js';
import { rank, fmtDistance, SORTS } from './discovery/rank.js';
import { newsTiming, classifyEvent, CLASS_LABEL, fmtSpan, fmtPartial } from './discovery/temporal.js';
import { agendasFor, webSearchUrl } from './discovery/providers/agendas.js';
import { PROVIDERS } from './discovery/index.js';
import { normLibrary, fromResult, addSaved, findSaved, markVisited, unmarkVisited, removeSaved, normSaved } from './library.js';
import { timeConflicts, visitedPlaces } from './journey.js';
import { initResultsMap } from './maps.js';

const AREAS = [['know', 'Conheça'], ['during', 'Durante a viagem'], ['news', 'Notícias'], ['saved', 'Salvos']];
const KM = [1, 3, 10];
export const defaultDiscState = () => ({ init: false, area: 'know', city: '', cityInfo: null, tripId: '', start: '', end: '', q: '', cat: 'all', sort: 'relevance', view: 'list', km: 0, near: null, know: null, news: null, allNews: false, results: {} });
const hhmm = ms => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

export function exploreUI(ctx) {
  const { S, byId, mutate, render, toast: say, guard, isOnline, store, getDiscovery, tripPlaces, openTrip, planFromActivity, touched } = ctx;
  const st = () => (S.disc ??= defaultDiscState());
  const lib = () => (S.library ??= normLibrary(null));
  const trips = () => S.trips.filter(t => t.status !== 'past').sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999'));
  const period = () => (st().start ? { start: st().start, end: st().end || st().start } : null);
  let ctl = { know: null, news: null };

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

  // ------------------------------------------------------------------ dados
  const savedKeys = () => new Set(lib().places.flatMap(p => [p.extId, titleKey(p.title)]).filter(Boolean));
  const visitedKeys = () => new Set([...visitedPlaces(S.trips).map(v => titleKey(v.title)), ...lib().places.filter(p => p.visited).map(p => titleKey(p.title))]);
  const origin = () => {
    const D = st();
    if (D.near) return { ...D.near, near: true };
    return D.cityInfo ? { lat: D.cityInfo.lat, lng: D.cityInfo.lng, label: `Centro de ${D.cityInfo.name}` } : null;
  };
  const rankCtx = () => {
    const t = byId(st().tripId);
    const interests = new Set((t?.interests || []).map(i => normText(i)).flatMap(i => Object.entries(DISC_CATS).filter(([, v]) => normText(v[0]).includes(i) || i.includes(normText(v[0]).split(' ')[0])).map(([k]) => k)));
    if (st().cat !== 'all') interests.add(st().cat);
    return { q: st().q, cats: interests, origin: origin(), saved: savedKeys(), visited: visitedKeys(), period: period() };
  };
  const findResult = id => [...(st().know?.items || []), ...(st().news?.items || [])].find(r => r.id === id) || null;

  async function resolveCity(force = false) {
    const D = st();
    if (D.cityInfo && !force) return D.cityInfo;
    if (!D.city) throw new Error('Informe a cidade ou região.');
    const r = await getDiscovery().resolveCity(D.city);
    if (r.error && !r.items.length) throw r.error; // mantém o código (offline, 429…) para a mensagem certa
    if (!r.items.length) throw new Error(`Não encontramos “${D.city}” com coordenadas na Wikipedia. Tente o nome oficial da cidade.`);
    D.cityInfo = r.items[0];
    D.cityAlternatives = r.items.slice(1, 5);
    return D.cityInfo;
  }

  /** Atrações (perto do centro, da sua localização ou pela pesquisa textual). */
  async function loadKnow({ force = false } = {}) {
    const D = st();
    ctl.know?.abort();
    const c = (ctl.know = new AbortController());
    D.know = { status: 'loading', items: D.know?.items || [] };
    render();
    try {
      const city = D.near ? null : await resolveCity();
      const disc = getDiscovery();
      const r = D.q
        ? await disc.search({ text: D.q, city: D.cityInfo?.name || D.city, lat: (D.near || city)?.lat, lng: (D.near || city)?.lng }, { signal: c.signal, force })
        : await disc.attractions({ lat: (D.near || city).lat, lng: (D.near || city).lng, city: D.cityInfo?.name || D.city || '', radiusKm: D.near ? 3 : 10 }, { signal: c.signal, force });
      if (c !== ctl.know) return;
      D.know = { status: r.error && !r.items.length ? 'error' : 'ok', ...r };
    } catch (e) {
      if (e.code === 'aborted') return;
      D.know = { status: 'error', items: [], error: e };
    }
    render();
  }
  async function loadNews({ force = false } = {}) {
    const D = st();
    if (!D.city && !D.cityInfo) throw new Error('Informe a cidade ou região.');
    ctl.news?.abort();
    const c = (ctl.news = new AbortController());
    D.news = { status: 'loading', items: D.news?.items || [] };
    render();
    try {
      const r = await getDiscovery().news({ city: D.cityInfo?.name || D.city }, { signal: c.signal, force });
      if (c !== ctl.news) return;
      D.news = { status: r.error && !r.items.length ? 'error' : 'ok', ...r };
    } catch (e) {
      if (e.code === 'aborted') return;
      D.news = { status: 'error', items: [], error: e };
    }
    render();
  }

  // ------------------------------------------------------------------ pedaços de tela
  const neutral = cat => `<span class="discimg neutral" aria-hidden="true">${ico(DISC_CATS[cat]?.[1] || 'pin')}</span>`;
  const thumb = r => (r.image ? `<span class="discimg"><img src="${esc(r.image.url)}" alt="" loading="lazy" decoding="async" data-cat="${esc(r.cat)}"></span>` : neutral(r.cat));
  const credit = img => (img ? `<p class="credit small muted">Imagem: ${esc(img.author)} · ${img.licenseUrl ? `<a href="${esc(img.licenseUrl)}" target="_blank" rel="noopener noreferrer">${esc(img.license)}</a>` : esc(img.license)}${img.page ? ` · <a href="${esc(img.page)}" target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>` : ''}</p>` : '');
  const statusLine = (res, provider) => {
    if (!res || res.status === 'loading' || !res.at) return '';
    const when = hhmm(res.at);
    const src = PROVIDERS[provider]?.name || provider;
    if (res.stale || (res.fromCache && res.error)) return `<p class="discstatus warn small">${ico('clock')} Guardado no aparelho, consultado em ${when} (${esc(src)}). ${res.error ? esc(res.error.message) : 'Pode estar desatualizado.'} Eventos e horários podem ter mudado.</p>`;
    return `<p class="discstatus small muted">${res.fromCache ? 'Guardado no aparelho' : 'Consultado'} em ${when} · ${esc(src)} · ${btn('Atualizar', provider === 'gdelt' ? 'discNews' : 'discLoad', 'link', { force: 1 })}</p>`;
  };
  const errorBox = (res, retryAct) => {
    const e = res?.error;
    if (!e) return '';
    const offline = e.code === 'offline';
    return `<div class="alert ${offline ? '' : 'warn'}" role="status">${ico(offline ? 'info' : 'clock')}<div><b>${offline ? 'Sem conexão' : 'Provedor indisponível'}</b><p class="small">${esc(e.message)}${offline ? ' Roteiro, finanças, memórias, lugares salvos e o Acervo continuam funcionando.' : ''}</p>${e.code !== 'cooldown' && e.code !== 'disabled' ? btn(offline ? 'Tentar de novo (após reconectar)' : 'Tentar de novo', retryAct, 'sm', { force: 1 }) : ''}</div></div>`;
  };

  function contextCard() {
    const D = st(), t = byId(D.tripId);
    if (!D.city && !D.near) {
      return `<form class="card ctxform" data-form="disccity"><label>Cidade ou região<input type="text" name="city" placeholder="Ex.: Lisboa" autocomplete="off" enterkeyhint="search" maxlength="80" required></label><button type="submit" class="btn primary">${ico('search')} Explorar</button>${trips().length ? `<p class="small muted">Ou ${btn('use uma viagem', 'discContext', 'link')} como ponto de partida.</p>` : ''}</form>`;
    }
    const where = D.near ? D.near.label : D.cityInfo ? D.cityInfo.name : D.city;
    const sub = [period() ? fmtSpan(D.start, D.end) : 'Sem período', t ? t.title : 'Sem viagem'].join(' · ');
    return `<div class="card ctxcard"><span class="tile">${ico(D.near ? 'locate' : 'pin')}</span><div class="grow"><div class="eyebrow">${D.near ? 'Perto de' : 'Destino'}</div><b class="break">${esc(where)}</b><div class="small muted">${esc(sub)}</div></div>${btn('Alterar', 'discContext', 'sm')}</div>` +
      (D.near ? `<p class="small muted ctxnote">Distâncias em linha reta a partir da posição informada (não é o trajeto real). ${btn('Voltar ao destino', 'discNearOff', 'link')}</p>` : '');
  }

  function view() {
    ensureContext();
    const D = st();
    const tabs = `<div class="fintabs disctabs" role="tablist" aria-label="Áreas do Explorar">${AREAS.map(([k, l]) => `<button type="button" role="tab" aria-selected="${D.area === k}" class="${D.area === k ? 'active' : ''}" ${data({ act: 'discArea', v: k })}>${l}</button>`).join('')}</div>`;
    const body = D.area === 'during' ? during() : D.area === 'news' ? news() : D.area === 'saved' ? saved() : know();
    return `<div class="pagehead"><h1>Explorar</h1><p>Atrações, eventos e notícias do destino. As pesquisas só acontecem quando você pede.</p></div>` + contextCard() + `<div class="section">${tabs}</div>` + body;
  }

  // ---------------- Conheça
  function know() {
    const D = st(), res = D.know;
    if (!D.city && !D.near) return `<div class="empty"><h3>Escolha um destino.</h3><p>Funciona com ou sem viagem cadastrada.</p></div>` + nearCta();
    const searchForm = `<form class="discsearch" data-form="discsearch" role="search"><label class="search grow">${ico('search')}<span class="sr">Pesquisar</span><input type="search" name="q" value="${esc(D.q)}" placeholder="Museu, parque, restaurante…" enterkeyhint="search" autocomplete="off" maxlength="80"></label><button type="submit" class="btn primary">Pesquisar</button></form>`;
    if (!res) {
      return searchForm + `<div class="card disccta"><p>Veja atrações permanentes, museus, parques e experiências ${D.near ? 'perto de você' : `de <b>${esc(D.cityInfo?.name || D.city)}</b>`} a partir da Wikipedia.</p><div class="row wrap">${btn(ico('compass') + ' Ver atrações', 'discLoad', 'primary')}${nearBtn()}</div><p class="small muted">Só a cidade (ou a posição que você escolher) é enviada. Nomes, finanças, fotos e roteiro nunca saem do aparelho.</p></div>`;
    }
    if (res.status === 'loading' && !res.items.length) return searchForm + `<div class="card discloading" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span> Consultando a Wikipedia…</div>`;
    const ctxR = rankCtx();
    let ranked = rank(res.items, ctxR, D.sort === 'distance' && ctxR.origin ? 'distance' : 'relevance');
    const counts = {};
    for (const s of ranked) counts[s.r.cat] = (counts[s.r.cat] || 0) + 1;
    if (D.cat !== 'all') ranked = ranked.filter(s => s.r.cat === D.cat);
    const withXY = ranked.some(s => s.distance !== null);
    if (D.km && withXY) ranked = ranked.filter(s => s.distance !== null && s.distance <= D.km);
    const chips = `<div class="chips scroll discchips" role="group" aria-label="Categorias">${[['all', 'Todas', 'compass'], ...Object.entries(DISC_CATS).map(([k, v]) => [k, v[0], v[1]])].map(([k, l, i]) => {
      const n = k === 'all' ? res.items.length : counts[k] || 0;
      return `<button type="button" class="chipbtn ${D.cat === k ? 'active' : ''}" aria-pressed="${D.cat === k}" ${data({ act: 'discCat', v: k })} ${n || k === 'all' ? '' : 'disabled'}>${ico(i)} ${esc(l)} <small>${n}</small></button>`;
    }).join('')}</div>`;
    const tools = `<div class="disctools">${ctxR.origin && withXY ? `<select class="selectpill" data-on="discsort" aria-label="Ordenar"><option value="relevance" ${D.sort !== 'distance' ? 'selected' : ''}>Mais relevantes</option><option value="distance" ${D.sort === 'distance' ? 'selected' : ''}>Mais próximos</option></select><select class="selectpill" data-on="disckm" aria-label="Distância máxima"><option value="0">Sem limite</option>${KM.map(k => `<option value="${k}" ${D.km === k ? 'selected' : ''}>Até ${k} km</option>`).join('')}</select>` : ''}<div class="seg" role="group" aria-label="Visualização">${btn('Lista', 'discView', D.view === 'list' ? 'sm active' : 'sm', { v: 'list' })}${btn('Mapa', 'discView', D.view === 'map' ? 'sm active' : 'sm', { v: 'map' })}</div></div>`;
    const list = ranked.length ? (D.view === 'map' ? mapBlock(ranked) : `<div class="disclist">${ranked.map(card).join('')}</div>`) : res.error && !res.items.length ? '' :
      `<div class="empty"><h3>${res.items.length ? 'Nada com esses filtros.' : 'Nenhum resultado.'}</h3><p>${res.items.length ? 'Mude a categoria ou a distância.' : D.q ? 'Tente outra palavra ou veja as atrações gerais.' : 'A Wikipedia não tem atrações com coordenadas nesse raio.'}</p>${D.q ? btn('Ver atrações gerais', 'discClearQ', 'sm') : ''}</div>`;
    return searchForm + errorBox(res, 'discLoad') + (res.items.length ? chips + tools : '') + statusLine(res, 'wikipedia') + list +
      `<p class="small muted discfoot">Fonte: Wikipedia em português (texto CC BY-SA) e Wikimedia Commons (imagens com a licença indicada). Classificação e ordem calculadas no aparelho por regras fixas.${D.near ? '' : ' ' + nearBtn('link')}</p>`;
  }
  const nearBtn = (cls = '') => btn(ico('locate') + ' Lugares próximos', 'discNear', cls);
  const nearCta = () => `<div class="row wrap">${nearBtn()}</div>`;

  function card(s) {
    const r = s.r, isSaved = !!findSaved(lib(), { extId: r.id, title: r.title, city: r.city });
    const meta = [DISC_CATS[r.cat][0], s.distance !== null ? `${fmtDistance(s.distance)} em linha reta` : r.lat === null ? 'sem coordenadas' : ''].filter(Boolean).join(' · ');
    return `<article class="disccard"><button type="button" class="discmain" ${data({ act: 'discOpen', id: r.id })}>${thumb(r)}<span class="grow"><span class="eyebrow">${esc(meta)}</span><strong class="cardtitle">${esc(r.title)}</strong>${r.description ? `<span class="small muted clamp2">${esc(r.description)}</span>` : ''}${s.reasons.length ? `<span class="reasons">${s.reasons.slice(0, 2).map(x => `<span class="reason">${esc(x)}</span>`).join('')}</span>` : ''}</span></button><button type="button" class="iconbtn heartbtn ${isSaved ? 'on' : ''}" aria-pressed="${isSaved}" aria-label="${isSaved ? 'Remover dos salvos' : 'Salvar'}: ${esc(r.title)}" ${data({ act: 'discSave', id: r.id })}>${ico('heart')}</button></article>`;
  }
  function mapBlock(ranked) {
    const pts = ranked.filter(s => s.r.lat !== null);
    return `<div class="mapbox"><div id="discmap" class="leafmap" role="region" aria-label="Mapa dos resultados"></div><div id="discfallback" class="fallback">${ico('map')}<p class="small muted">${isOnline() ? 'Carregando o mapa…' : 'Sem conexão: o fundo do mapa não carrega offline.'}</p></div></div><p class="small muted">${plural(pts.length, 'resultado com coordenadas', 'resultados com coordenadas')}${ranked.length - pts.length ? ` · ${ranked.length - pts.length} sem coordenadas (só na lista)` : ''}. Mapa © OpenStreetMap.</p><div class="disclist compact">${ranked.slice(0, 30).map(card).join('')}</div>`;
  }
  function afterRender() {
    const D = st();
    if (S.view !== 'explore' || D.area !== 'know' || D.view !== 'map' || !document.getElementById('discmap')) return null;
    if (!isOnline()) return null;
    const ctxR = rankCtx();
    let items = (D.know?.items || []).filter(r => D.cat === 'all' || r.cat === D.cat);
    if (D.km && ctxR.origin) items = items.filter(r => { const d = distanceKm(ctxR.origin, r); return d !== null && d <= D.km; });
    const m = initResultsMap(document.getElementById('discmap'), items, ctxR.origin);
    if (m) document.getElementById('discfallback')?.classList.add('hidden');
    return m;
  }

  // ---------------- Durante a viagem
  function during() {
    const D = st(), p = period();
    if (!D.city && !D.cityInfo) return `<div class="empty"><h3>Escolha um destino.</h3><p>Informe a cidade e as datas para ver o que acontece no período.</p>${btn('Escolher destino e datas', 'discContext', 'primary')}</div>`;
    const city = D.cityInfo?.name || D.city;
    const head = p ? `<p class="small muted">Período: <b>${esc(fmtSpan(p.start, p.end))}</b>. Um evento entra aqui quando o intervalo de realização coincide com esse período — nunca pela data de publicação de uma notícia.</p>` : `<div class="alert">${ico('calendar')}<div><b>Sem período escolhido</b><p class="small">Escolha as datas para separar o que acontece durante a viagem.</p>${btn('Escolher datas', 'discContext', 'sm')}</div></div>`;
    const ag = agendasFor(city);
    const agenda = `<section class="section"><div class="sectionhead"><h2>Agenda oficial</h2></div>` + (ag.length ? ag.map(a => `<div class="card"><b>${esc(a.name)}</b><p class="small muted">${esc(a.why)}</p><p class="small"><b>Os eventos desta agenda não foram importados para o ATLAS.</b> Abra a agenda para consultar e, se quiser, registre o evento aqui.</p><div class="row wrap">${`<a class="btn sm primary" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">${ico('external')} Abrir agenda</a>`}${btn(ico('plus') + ' Registrar evento', 'discEvent', 'sm')}</div></div>`).join('') :
      `<div class="card"><p class="small">Não conhecemos uma agenda oficial de ${esc(city)} com acesso permitido para leitura pelo app. Nenhum evento foi importado.</p><div class="row wrap"><a class="btn sm" href="${esc(webSearchUrl(city, p))}" target="_blank" rel="noopener noreferrer">${ico('external')} Pesquisar agenda na web</a>${btn(ico('plus') + ' Registrar evento', 'discEvent', 'sm')}</div></div>`) + `</section>`;
    // Eventos registrados (salvos) desta cidade
    const mine = lib().places.filter(x => x.kind === 'event' && (!x.city || titleKey(x.city) === titleKey(city)));
    const mineHtml = mine.length ? bucketed(mine.map(x => ({ x, cls: classifyEvent(x, p) })), ({ x, cls }) => eventRow(x, cls)) : `<p class="small muted">Nenhum evento registrado para ${esc(city)}. Use “Registrar evento” com as datas da agenda oficial.</p>`;
    // Menções em notícias
    const res = D.news;
    let newsHtml;
    if (!res) newsHtml = `<div class="card"><p class="small">Procura notícias recentes que mencionem eventos em ${esc(city)}. Datas só são consideradas quando a notícia as escreve por completo (dia, mês e ano).</p>${btn(ico('news') + ' Procurar menções em notícias', 'discNews', 'sm')}</div>`;
    else if (res.status === 'loading' && !res.items.length) newsHtml = `<div class="card discloading" role="status">${'<span class="spinner" aria-hidden="true"></span>'} Consultando o GDELT… (o serviço aceita uma consulta a cada 5 segundos)</div>`;
    else {
      const evs = res.items.filter(n => n.relevant).map(n => ({ n, t: newsTiming(n, p) })).filter(({ t }) => t.mentionsDate || t.status);
      newsHtml = errorBox(res, 'discNews') + statusLine(res, 'gdelt') + (evs.length ? bucketed(evs.map(e => ({ ...e, cls: e.t.cls })), ({ n, t, cls }) => newsEventRow(n, t, cls)) : res.error ? `<p class="small muted">Consulte a agenda oficial enquanto o serviço de notícias não responde.</p>` : `<p class="small muted">Nenhuma notícia recente com data ou situação de evento identificável. Isso não significa que não haja eventos: consulte a agenda oficial.</p>`);
    }
    const recurring = (D.know?.items || []).filter(r => r.cat === 'event');
    const recHtml = recurring.length ? `<section class="section"><div class="sectionhead"><h2>Eventos recorrentes</h2></div><p class="small muted">Da Wikipedia, sem datas desta edição: confirme na fonte.</p><div class="card list">${recurring.map(r => `<button type="button" class="listrow" ${data({ act: 'discOpen', id: r.id })}>${neutral('event')}<span class="grow"><strong class="cardtitle">${esc(r.title)}</strong><span class="small muted">${CLASS_LABEL.tbd}</span></span></button>`).join('')}</div></section>` : '';
    return head + agenda + `<section class="section"><div class="sectionhead"><h2>Seus eventos</h2>${btn(ico('plus') + ' Registrar', 'discEvent', 'sm ghost')}</div>${mineHtml}</section>` +
      `<section class="section"><div class="sectionhead"><h2>Mencionados em notícias</h2><span class="pill">Experimental</span></div><p class="small muted">Menções em notícias não confirmam eventos: confirme na agenda oficial ou no organizador.</p>${newsHtml}</section>` + recHtml;
  }
  /** Agrupa em: Durante sua viagem / Data a confirmar / Cancelados ou adiados / Com data / Fora do período (recolhido). */
  function bucketed(rows, render1) {
    const order = ['during', 'dated', 'tbd', 'cancelled', 'postponed'];
    const groups = order.map(k => [k, rows.filter(r => r.cls === k)]).filter(([, l]) => l.length);
    const out = rows.filter(r => r.cls === 'outside');
    return groups.map(([k, l]) => `<div class="bucket"><h3 class="bucketh ${k}">${esc(CLASS_LABEL[k])} <span class="pill">${l.length}</span></h3><div class="card list">${l.map(render1).join('')}</div></div>`).join('') +
      (out.length ? `<details class="bucket"><summary>${CLASS_LABEL.outside} (${out.length})</summary><div class="card list">${out.map(render1).join('')}</div></details>` : '');
  }
  function eventRow(x, cls) {
    const when = x.start ? `${fmtSpan(x.start, x.end)}${x.time ? ' · ' + x.time : ' · horário não informado'}` : 'Data não informada';
    return `<div class="eventrow"><div class="grow"><strong class="cardtitle">${esc(x.title)}</strong><div class="small muted">${esc(when)}${x.address ? ' · ' + esc(x.address) : ''}</div><div class="small muted">${x.sourceName ? 'Fonte: ' + esc(x.sourceName) : 'Registrado por você'}${x.fetchedAt ? ' · conferido em ' + esc(fmtFull(x.fetchedAt.slice(0, 10))) : ''}</div></div><div class="row wrap">${btn('Ao roteiro', 'savedRoteiro', 'sm', { id: x.id })}${btn('Detalhes', 'savedOpen', 'sm ghost', { id: x.id })}</div></div>`;
  }
  function newsEventRow(n, t, cls) {
    const dateTxt = t.range ? `Data citada na notícia: ${fmtSpan(t.range.start, t.range.end)}` : t.partial.length ? `Menciona ${t.partial.slice(0, 2).map(fmtPartial).join(' e ')} (ano não informado)` : 'Sem data identificável';
    const st2 = t.status ? ` · ${t.status === 'cancelled' ? 'a notícia fala em cancelamento' : 'a notícia fala em adiamento'}` : '';
    return `<div class="eventrow"><div class="grow"><strong class="cardtitle">${esc(n.title)}</strong><div class="small">${esc(dateTxt + st2)}</div><div class="small muted">${esc(n.source.name)}${n.publishedAt ? ' · publicada em ' + esc(fmtFull(n.publishedAt.slice(0, 10))) : ''}</div></div><div class="row wrap"><a class="btn sm" href="${esc(n.source.url)}" target="_blank" rel="noopener noreferrer">${ico('external')} Abrir notícia</a>${btn('Registrar como evento', 'discEvent', 'sm ghost', { from: n.id })}</div></div>`;
  }

  // ---------------- Notícias
  function news() {
    const D = st();
    if (!D.city && !D.cityInfo) return `<div class="empty"><h3>Escolha um destino.</h3></div>`;
    const city = D.cityInfo?.name || D.city, res = D.news;
    const intro = `<p class="small muted">Notícias recentes sobre ${esc(city)} com interesse para viagem (eventos, atrações, funcionamento, interdições, gastronomia e cultura). Mostramos título, fonte, data e link — o texto completo fica no site de origem.</p><p class="small muted discexp"><span class="pill">Experimental</span> O serviço de notícias (GDELT) ainda está em avaliação: a disponibilidade não foi comprovada e ele pode recusar ou não responder às consultas. Nenhuma notícia confirma um evento — consulte a agenda oficial.</p>`;
    if (!res) return intro + `<div class="card disccta">${btn(ico('news') + ' Buscar notícias', 'discNews', 'primary')}<p class="small muted">Só o nome da cidade e termos fixos de turismo são enviados ao GDELT.</p></div>`;
    if (res.status === 'loading' && !res.items.length) return intro + `<div class="card discloading" role="status"><span class="spinner" aria-hidden="true"></span> Consultando o GDELT… (uma consulta a cada 5 segundos)</div>`;
    const rel = res.items.filter(n => n.relevant), other = res.items.filter(n => !n.relevant);
    const shown = D.allNews ? [...rel, ...other] : rel;
    const row = n => {
      const t = newsTiming(n, period());
      const tag = t.status ? CLASS_LABEL[t.status] : t.range ? (t.cls === 'during' ? 'Data citada durante sua viagem' : t.cls === 'outside' ? 'Data citada fora do período' : 'Data citada') : '';
      return `<article class="newsitem"><a href="${esc(n.source.url)}" target="_blank" rel="noopener noreferrer" class="newslink"><strong>${esc(n.title)}</strong></a><div class="small muted">${esc(n.source.name)}${n.alsoIn?.length ? ` (+${n.alsoIn.length} ${n.alsoIn.length === 1 ? 'fonte' : 'fontes'})` : ''} · ${n.publishedAt ? 'publicada em ' + esc(fmtFull(n.publishedAt.slice(0, 10))) : 'data de publicação não informada'}</div>${tag ? `<span class="pill ${t.cls}">${esc(tag)}</span>` : ''}</article>`;
    };
    return intro + errorBox(res, 'discNews') + statusLine(res, 'gdelt') +
      (shown.length ? `<div class="card list newslist">${shown.map(row).join('')}</div>` : res.error ? '' : `<div class="empty"><h3>Nenhuma notícia de interesse para viagem.</h3><p>${res.items.length ? 'Há outras notícias sobre a cidade, sem relação clara com turismo.' : 'O GDELT não retornou notícias recentes em português para esta cidade.'}</p></div>`) +
      (res.error && !res.items.length ? '' : other.length ? `<div class="row wrap" style="margin-top:8px">${btn(D.allNews ? 'Mostrar só as de interesse para viagem' : `Mostrar também outras ${other.length} notícias`, 'discAllNews', 'sm ghost')}${btn(ico('refresh') + ' Atualizar', 'discNews', 'sm ghost', { force: 1 })}</div>` : `<div class="row wrap" style="margin-top:8px">${btn(ico('refresh') + ' Atualizar', 'discNews', 'sm ghost', { force: 1 })}</div>`) +
      `<p class="small muted discfoot">Fonte: GDELT Project (índice de notícias; provedor experimental). A data exibida é a da publicação registrada pelo GDELT e não é a data de nenhum evento citado.</p>`;
  }

  // ---------------- Salvos
  function saved() {
    const D = st(), L = lib();
    const city = D.cityInfo?.name || D.city;
    const pending = L.places.filter(p => !p.visited && p.kind === 'place'), visited = L.places.filter(p => p.visited);
    const here = pending.filter(p => city && titleKey(p.city) === titleKey(city)), elsewhere = pending.filter(p => !here.includes(p));
    const row = p => `<div class="finrow static savedrow">${p.image ? `<span class="discimg sm"><img src="${esc(p.image.url)}" alt="" loading="lazy"></span>` : neutral(p.cat)}<button type="button" class="grow linklike" ${data({ act: 'savedOpen', id: p.id })}><strong class="cardtitle">${esc(p.title)}</strong><span class="small muted">${esc([DISC_CATS[p.cat][0], p.city, p.visited ? (p.visitedAt ? 'visitado em ' + fmtFull(p.visitedAt) : 'visitado (data não informada)') : ''].filter(Boolean).join(' · '))}</span></button></div>`;
    const t = ctx.trip();
    return `<p class="small muted">Lugares salvos ficam no aparelho, independentes de viagem, e entram no backup.</p><div class="row wrap" style="margin:8px 0">${btn(ico('plus') + ' Registrar visita antiga', 'savedManual', 'sm')}</div>` +
      (here.length ? `<section class="section"><div class="sectionhead"><h2>Em ${esc(city)}</h2><span class="pill">${here.length}</span></div><div class="card list">${here.map(row).join('')}</div></section>` : '') +
      (elsewhere.length ? `<section class="section"><div class="sectionhead"><h2>${here.length ? 'Outros destinos' : 'Lugares salvos'}</h2><span class="pill">${elsewhere.length}</span></div><div class="card list">${elsewhere.map(row).join('')}</div></section>` : '') +
      (!pending.length ? `<div class="empty"><p>Nenhum lugar salvo. Toque no coração de uma atração para guardá-la aqui.</p></div>` : '') +
      (visited.length ? `<details class="section"><summary>Visitados (${visited.length})</summary><div class="card list">${visited.map(row).join('')}</div></details>` : '') +
      (t ? `<section class="section"><div class="sectionhead"><h2 class="break">Sugestões da viagem “${esc(t.title)}”</h2></div>${tripPlaces(t)}</section>` : '');
  }

  // ------------------------------------------------------------------ painéis
  function contextSheet() {
    const D = st(), ts = trips();
    const body = select('Viagem', 'trip', [['', 'Nenhuma (só explorar)'], ...ts.map(t => [t.id, `${t.title}${t.city ? ' · ' + t.city : ''}`])], D.tripId) +
      field('Cidade ou região', 'city', D.city, 'text', 'maxlength="80" autocomplete="off" placeholder="Ex.: Lisboa"') +
      `<div class="grid2">${field(optional('De'), 'start', D.start, 'date')}${field(optional('Até'), 'end', D.end, 'date')}</div>` +
      `<p class="small muted">Ao escolher uma viagem, a cidade e as datas dela são usadas quando os campos estiverem vazios. Você pode trocar tudo a qualquer momento.</p>` +
      (D.cityAlternatives?.length ? `<p class="small muted">Não era ${esc(D.cityInfo.name)}? Outras: ${D.cityAlternatives.map(a => esc(a.name)).join(', ')}.</p>` : '');
    modal('Destino e período', body, async f => {
      const tid = f.get('trip') || '', t = byId(tid);
      let city = String(f.get('city') || '').trim(), start = f.get('start') || '', end = f.get('end') || '';
      if (t && tid !== D.tripId) { if (!city || city === D.city) city = t.city || city; if (!start) start = t.start || ''; if (!end) end = t.end || ''; }
      if (!city) throw new Error('Informe a cidade ou região.');
      if (start && !isValidDate(start)) throw new Error('Data inicial inválida.');
      if (end && !isValidDate(end)) throw new Error('Data final inválida.');
      if (start && end && end < start) throw new Error('A data final é anterior à inicial.');
      const changedCity = normText(city) !== normText(D.city);
      Object.assign(D, { tripId: tid, city, start, end: end || (start ? start : ''), near: changedCity ? null : D.near });
      if (t) { S.activeId = t.id; ctx.saveActive?.(); }
      if (changedCity) Object.assign(D, { cityInfo: null, cityAlternatives: null, know: null, news: null, q: '', cat: 'all', km: 0 });
      return 'Destino atualizado.';
    }, { after: render, submitLabel: 'Aplicar', kind: 'disccontext' });
  }

  function detail(r) {
    const s = rank([r], rankCtx())[0];
    const isSaved = findSaved(lib(), { extId: r.id, title: r.title, city: r.city });
    const when = r.kind === 'event' ? (r.start ? `${fmtSpan(r.start, r.end)}${r.time ? ' · ' + r.time : ''}` : 'Data a confirmar') : '';
    const price = r.price ? `${(r.price.cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: r.price.currency })}${r.price.unit === 'person' ? ' por pessoa' : r.price.unit === 'group' ? ' pelo grupo' : ''}${r.price.estimate ? ' (estimativa)' : ''}${r.price.source ? ' · fonte: ' + r.price.source : ''}${r.price.currency !== 'BRL' ? ' · moeda da fonte, sem conversão' : ''}` : 'Preço não informado pela fonte (não significa gratuito)';
    const rows = [
      ['pin', [DISC_CATS[r.cat][0], r.city].filter(Boolean).join(' · ')],
      when && ['calendar', when],
      s.distance !== null && ['locate', `${fmtDistance(s.distance)} em linha reta de ${origin()?.label || 'origem'} (não é o trajeto real)`],
      r.address && ['map', r.address],
      ['wallet', price],
      ['info', `Fonte: ${r.source.name}${r.fetchedAt ? ' · consultado em ' + fmtFull(r.fetchedAt.slice(0, 10)) : ''}`],
    ].filter(Boolean);
    const body = (r.image ? `<figure class="discfig"><img src="${esc(r.image.url)}" alt="${esc(r.title)}">${credit(r.image)}</figure>` : '') +
      (r.description ? `<p>${esc(r.description)}</p>` : '<p class="small muted">A fonte não traz descrição curta.</p>') +
      (s.reasons.length ? `<div class="reasons">${s.reasons.map(x => `<span class="reason">${esc(x)}</span>`).join('')}</div>` : '') +
      `<div class="detaillist">${rows.map(([i, t]) => `<div class="row">${ico(i)}<span class="small">${esc(t)}</span></div>`).join('')}</div>` +
      `<div class="row wrap" style="margin-top:12px">${r.source.url ? `<a class="btn sm" href="${esc(r.source.url)}" target="_blank" rel="noopener noreferrer">${ico('external')} Abrir na fonte</a>` : ''}${r.links.tickets ? `<a class="btn sm" href="${esc(r.links.tickets)}" target="_blank" rel="noopener noreferrer">Ingressos</a>` : ''}${r.lat !== null ? `<a class="btn sm" href="https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}" target="_blank" rel="noopener noreferrer">${ico('nav')} Como chegar</a>` : ''}${btn(ico('share') + ' Compartilhar', 'discShare', 'sm ghost', { id: r.id })}</div>` +
      (r.source.provider === 'wikipedia' ? `<p class="small muted" style="margin-top:8px">Texto: <a href="${esc(r.source.url || 'https://pt.wikipedia.org/')}" target="_blank" rel="noopener noreferrer">Wikipedia</a> (colaboradores), <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.pt_BR" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>.</p>` : '');
    const extra = `${btn(isSaved ? ico('heart') + ' Salvo' : ico('heart') + ' Salvar', 'discSave', isSaved ? 'soft' : '', { id: r.id, keep: 1 })}${btn(ico('plus') + ' Ao roteiro', 'discRoteiro', 'primary', { id: r.id })}`;
    modal(esc(r.title), body, async () => false, { submitLabel: '', cancelLabel: '', extra, kind: 'discdetail' });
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
        lat: r.lat, lng: r.lng, cost: brl, infoUrl: r.source?.url || '', ticketUrl: r.links?.tickets || '',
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
      document.getElementById('rtconflict').innerHTML = c.length ? `<div class="alert warn">${ico('clock')}<span>Possível conflito de horário com ${c.map(e => `<b>${esc(e.title)}</b> (${esc(e.time)})`).join(', ')}. Nada será alterado automaticamente.</span></div>` : '';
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
      const p = normItem({ id: uid(), title: rec.title, cat: DISC_CATS[rec.cat][2], place: rec.address || rec.city || '', note: rec.description, lat: rec.lat, lng: rec.lng, infoUrl: rec.sourceUrl || rec.source?.url || '', source: rec.sourceName || rec.source?.name || '', verifiedAt: (rec.fetchedAt || '').slice(0, 10), origin: 'discovery' }, { place: true });
      await mutate(t.id, d => { d.places.push(p); });
      return `“${rec.title}” adicionado a “${t.title}”.`;
    }, { after: render, submitLabel: 'Adicionar', kind: 'disctotrip' });
  }

  /** Registro manual de evento (datas digitadas a partir da agenda ou de uma notícia). */
  function eventSheet(prefill = {}) {
    const D = st();
    const body = field('Nome do evento', 'title', prefill.title || '', 'text', 'required maxlength="150" autocomplete="off"') +
      `<div class="grid2">${field('Início', 'start', prefill.start || '', 'date')}${field(optional('Término'), 'end', prefill.end || '', 'date')}</div>` +
      field(optional('Horário'), 'time', '', 'time') + field(optional('Local'), 'address', '', 'text', 'maxlength="200"') +
      field(optional('Link oficial ou da notícia'), 'url', prefill.url || '', 'url', 'maxlength="2000" placeholder="https://"') +
      select('Situação', 'status', [['', 'Confirmado pela fonte'], ['postponed', 'Adiado'], ['cancelled', 'Cancelado']], prefill.status || '') +
      `<p class="small muted">Sem data? Deixe o início vazio: o evento fica como “Data a confirmar”. Nada é adivinhado.</p>`;
    modal('Registrar evento', body, async f => {
      const start = f.get('start') || '', end = f.get('end') || '';
      if (end && !start) throw new Error('Informe o início do evento.');
      if (start && end && end < start) throw new Error('O término é anterior ao início.');
      const rec = normSaved({ kind: 'event', title: f.get('title'), cat: 'event', city: D.cityInfo?.name || D.city, start, end, time: f.get('time'), address: f.get('address'), status: f.get('status') || null, sourceUrl: f.get('url'), officialUrl: f.get('url'), sourceName: prefill.sourceName || '', fetchedAt: prefill.fetchedAt || '' });
      const r = await saveLibrary(L => addSaved(L, rec));
      return r.added ? 'Evento registrado.' : 'Este evento já estava registrado.';
    }, { after: render, submitLabel: 'Registrar', kind: 'discevent' });
  }

  function savedSheet(p) {
    const when = p.kind === 'event' ? (p.start ? fmtSpan(p.start, p.end) + (p.time ? ' · ' + p.time : '') : 'Data a confirmar') : '';
    const body = (p.image ? `<figure class="discfig"><img src="${esc(p.image.url)}" alt="${esc(p.title)}">${credit(p.image)}</figure>` : '') +
      (p.description ? `<p>${esc(p.description)}</p>` : '') +
      `<div class="detaillist">${[[ 'pin', [DISC_CATS[p.cat][0], p.city].filter(Boolean).join(' · ')], when && ['calendar', when], p.address && ['map', p.address], ['info', p.sourceName ? `Fonte: ${p.sourceName}${p.fetchedAt ? ' · consultado em ' + fmtFull(p.fetchedAt.slice(0, 10)) : ''}` : 'Registrado por você'], ['heart', `Salvo em ${fmtFull(p.savedAt.slice(0, 10))}`], p.visited && ['check', p.visitedAt ? `Visitado em ${fmtFull(p.visitedAt)}` : 'Visitado (data não informada)']].filter(Boolean).map(([i, t]) => `<div class="row">${ico(i)}<span class="small">${esc(t)}</span></div>`).join('')}</div>` +
      `<div class="row wrap" style="margin-top:12px">${p.sourceUrl ? `<a class="btn sm" href="${esc(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">${ico('external')} Abrir na fonte</a>` : ''}${p.lat !== null ? `<a class="btn sm" href="https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}" target="_blank" rel="noopener noreferrer">${ico('nav')} Como chegar</a>` : ''}${btn(p.visited ? 'Desmarcar visita' : ico('check') + ' Marcar como visitado', p.visited ? 'savedUnvisit' : 'savedVisit', 'sm', { id: p.id })}${btn('Adicionar à viagem', 'savedToTrip', 'sm', { id: p.id })}</div>`;
    modal(esc(p.title), body, async () => false, { submitLabel: '', cancelLabel: '', kind: 'saveddetail', extra: `${btn('Remover', 'savedRemove', 'danger', { id: p.id })}${btn(ico('plus') + ' Ao roteiro', 'savedRoteiro', 'primary', { id: p.id })}` });
  }
  const savedToResult = p => ({ ...makeResult({ provider: (p.extId || 'salvo:').split(':')[0] || 'salvo', sourceId: p.extId ? p.extId.split(':').slice(1).join(':') : p.id, sourceName: p.sourceName || 'Registro seu', sourceUrl: p.sourceUrl, kind: p.kind, title: p.title, cat: p.cat, description: p.description, city: p.city, address: p.address, lat: p.lat, lng: p.lng, start: p.start, end: p.end, time: p.time, status: p.status, ticketUrl: p.ticketUrl, fetchedAt: p.fetchedAt, image: p.image }), savedId: p.id });

  function visitSheet(p) {
    modal('Marcar como visitado', `<p class="small muted">“${esc(p.title)}” vai para os lugares visitados do Acervo. Nenhuma atividade de roteiro é criada.</p>` + field(optional('Data da visita'), 'date', '', 'date') + `<p class="small muted">Não lembra a data? Deixe em branco: fica como “data não informada”.</p>`, async f => {
      await saveLibrary(L => markVisited(L, p.id, { date: f.get('date') || '' }));
      return 'Visita registrada.';
    }, { after: render, submitLabel: 'Marcar', kind: 'discvisit' });
  }
  function manualVisitSheet() {
    const D = st();
    const body = field('Lugar', 'title', '', 'text', 'required maxlength="150" autocomplete="off"') + field(optional('Cidade'), 'city', D.cityInfo?.name || D.city || '', 'text', 'maxlength="80"') +
      select('Categoria', 'cat', Object.entries(DISC_CATS).map(([k, v]) => [k, v[0]]), 'culture') + field(optional('Data da visita'), 'date', '', 'date') + area(optional('Anotação'), 'note', '');
    modal('Registrar visita antiga', body, async f => {
      const date = f.get('date') || '';
      if (date && !isValidDate(date)) throw new Error('Data inválida.');
      await saveLibrary(L => { const r = addSaved(L, normSaved({ title: f.get('title'), city: f.get('city'), cat: f.get('cat'), note: f.get('note'), manual: true })); markVisited(L, r.item.id, { date }); });
      return 'Visita registrada no Acervo.';
    }, { after: render, submitLabel: 'Registrar', kind: 'discmanual' });
  }

  // ---------------- localização (somente após ação explícita)
  function nearSheet() {
    const t = byId(st().tripId) || ctx.trip();
    const withXY = t ? [...Object.values(t.days).flat(), ...t.unscheduled, ...t.places].filter(e => Number.isFinite(e.lat)) : [];
    const body = `<p>Para mostrar lugares perto de você, o ATLAS pede sua localização ao navegador <b>uma única vez</b>.</p><ul class="small"><li>As coordenadas são arredondadas (cerca de 100 m) e enviadas à <b>Wikipedia</b> só para buscar páginas de lugares num raio de 3 km.</li><li>Nada é enviado a outros serviços nem guardado no aparelho; não há acompanhamento em segundo plano.</li><li>Distâncias são em linha reta, não o trajeto real.</li></ul>` +
      (withXY.length ? select('Ou partir de um local do roteiro', 'from', [['', 'Minha localização'], ...withXY.slice(0, 60).map(e => [e.id, e.title])], '') : '');
    modal('Lugares próximos', body, async f => {
      const from = f.get('from');
      if (from) { const e = withXY.find(x => x.id === from); setNear({ lat: e.lat, lng: e.lng, label: e.title }); return false; }
      await store.setMeta('geoExplained', true).catch(() => {});
      const pos = await new Promise((res, rej) => {
        if (!navigator.geolocation) { rej(new Error('Este navegador não oferece localização.')); return; }
        navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 });
      }).catch(e => { throw new Error(e?.code === 1 ? 'Localização negada. Você pode escolher a cidade ou um local do roteiro.' : 'Não foi possível obter a localização agora.'); });
      const round = v => Math.round(v * 1000) / 1000;
      setNear({ lat: round(pos.coords.latitude), lng: round(pos.coords.longitude), label: 'Sua localização' });
      return false;
    }, { after: render, submitLabel: 'Usar localização', kind: 'discnear', extra: btn('Usar a cidade', 'discNearCity', '') });
  }
  function setNear(p) {
    const D = st();
    Object.assign(D, { near: p, area: 'know', sort: 'distance', know: null, q: '', cat: 'all', km: 0 });
    if (S.view !== 'explore') ctx.goExplore?.();
    queueMicrotask(() => guard(() => loadKnow()));
  }

  // ------------------------------------------------------------------ ações
  async function toggleSave(id, keep) {
    const r = findResult(id);
    if (!r) return;
    const cur = findSaved(lib(), { extId: r.id, title: r.title, city: r.city });
    if (cur) {
      const removed = await saveLibrary(L => removeSaved(L, cur.id));
      say(`“${r.title}” removido dos salvos.`, { undo: () => guard(async () => { await saveLibrary(L => { L.places.unshift(removed); }); render(); }) });
    } else {
      await saveLibrary(L => addSaved(L, fromResult(r)));
      say(`“${r.title}” salvo.`);
    }
    if (keep) detail(r); else render();
  }
  async function share(id) {
    const r = findResult(id) || lib().places.find(p => p.id === id);
    const u = r?.source?.url || r?.sourceUrl;
    if (!r || !u) return;
    if (navigator.share) { try { await navigator.share({ title: r.title, url: u }); } catch { /* cancelado */ } return; }
    try { await navigator.clipboard.writeText(u); say('Link copiado.'); } catch { say('Não foi possível compartilhar neste navegador.', { error: true }); }
  }

  const actions = {
    discArea: d => { st().area = d.v; render(); },
    discContext: () => contextSheet(),
    discLoad: d => loadKnow({ force: !!d.force }),
    discNews: d => loadNews({ force: !!d.force }),
    discAllNews: () => { st().allNews = !st().allNews; render(); },
    discCat: d => { st().cat = d.v; render(); },
    discView: d => { st().view = d.v; render(); },
    discClearQ: () => { st().q = ''; return loadKnow(); },
    discOpen: d => { const r = findResult(d.id); if (r) detail(r); },
    discSave: d => toggleSave(d.id, !!d.keep),
    discShare: d => share(d.id),
    discRoteiro: d => { const r = findResult(d.id); if (r) roteiroSheet(r); },
    discNear: () => nearSheet(),
    discNearCity: () => { document.getElementById('modal').close(); const D = st(); D.near = null; D.know = null; D.sort = 'relevance'; render(); },
    discNearOff: () => { const D = st(); D.near = null; D.know = null; D.sort = 'relevance'; render(); },
    discEvent: d => {
      const n = d.from ? findResult(d.from) : null;
      if (!n) return eventSheet();
      const t = newsTiming(n, period());
      eventSheet({ title: n.title.replace(/\s[-|–]\s[^-|–]{2,40}$/, ''), start: t.range?.start || '', end: t.range?.end || '', url: n.source.url, status: t.status || '', sourceName: n.source.name, fetchedAt: n.fetchedAt });
    },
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
    openSaved: () => { ensureContext(); st().area = 'saved'; if (S.view === 'explore') render(); else ctx.goExplore(); },
  };
  function onField(e) {
    const on = e.target.dataset?.on;
    if (on === 'discsort') { st().sort = e.target.value; render(); return true; }
    if (on === 'disckm') { st().km = Number(e.target.value) || 0; render(); return true; }
    return false;
  }
  function onSubmit(e) {
    const f = e.target.dataset?.form;
    if (f === 'discsearch') { e.preventDefault(); st().q = String(new FormData(e.target).get('q') || '').trim().slice(0, 80); st().cat = 'all'; guard(() => loadKnow()); return true; }
    if (f === 'disccity') {
      e.preventDefault();
      const city = String(new FormData(e.target).get('city') || '').trim();
      if (!city) return true;
      Object.assign(st(), { city, cityInfo: null, know: null, news: null, near: null, q: '', cat: 'all' });
      guard(() => loadKnow());
      return true;
    }
    return false;
  }
  /** Imagem externa que falhar → elemento neutro (sem inserir outra imagem). */
  function onImgError(e) {
    const img = e.target;
    if (img?.tagName !== 'IMG' || !img.closest('.discimg, .discfig')) return;
    const box = img.closest('.discimg');
    if (box) { box.classList.add('neutral'); box.innerHTML = ico(DISC_CATS[img.dataset.cat]?.[1] || 'pin'); } else img.closest('.discfig')?.remove();
  }
  /** Ponto de entrada do modo viagem ("Lugares próximos"). */
  function openNear() { ensureContext(); st().area = 'know'; nearSheet(); }
  return { view, actions, onField, onSubmit, onImgError, afterRender, openNear, state: st, saveLibrary };
}
