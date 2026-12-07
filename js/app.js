// ATLAS — estado, navegação, telas e ações.
// Todo texto do usuário passa por esc(); ações usam data-act (sem onclick inline).
import { uid, esc, todayISO, isoDate, dates, fmt, fmtFull, fmtRange, dayName, money, isValidDate, insertByTime, normText } from './util.js';
import { CATEGORIES, normTrip, normItem, normExpense, normMemory, rebucketDays, allItems, tripPhotoIds, parseBackup, parseMapsLink, parseSuggestions } from './model.js';
import * as store from './store.js';
import { $, ico, btn, data, toast, modal, field, area, select, optional, more, compressImage } from './ui.js';
import { maplink, itemLink, itemQuery, routeStops, routeURL, routeChunks, initMap, hasCoordsItem } from './maps.js';
import { INTENTS, buildPrompt, appBase, hashPayload, decodePayload, parseConnect, readPasted, matchTrip, findDuplicate, findRescheduleTarget, applyConnect } from './connect.js';
import { buildBackup, backupFileName, applyImport, migrateLegacy } from './backup.js';
import { initPWA, pwa, isStandalone, isIOS, isOnline, promptInstall, applyUpdate } from './pwa.js';

const S = { trips: [], activeId: null, view: 'home', day: '', filter: 'all', search: '', leaf: null, stale: false, meta: { lastBackupAt: null, changes: 0 }, persistAsked: false, showPlaces: true, myLoc: null, connectLoc: null, installDismissed: false, updateDismissed: false };
const photoUrls = new Map();
const categories = Object.entries(CATEGORIES).map(([k, v]) => [k, v[0]]);

// ---------------- seleção ----------------
const byId = id => S.trips.find(x => x.id === id);
const isPast = x => x.status === 'past';
const ongoing = x => x.start && x.start <= todayISO() && todayISO() <= x.end;
const sortedPlanning = () =>
  S.trips.filter(x => !isPast(x)).sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999') || a.createdAt.localeCompare(b.createdAt));
const sortedPast = () =>
  S.trips.filter(isPast).sort((a, b) => (a.start ? 0 : 1) - (b.start ? 0 : 1) || (b.start || '').localeCompare(a.start || '') || b.createdAt.localeCompare(a.createdAt));

/** Próxima viagem: em andamento/futura mais próxima → sem data → planejada mais recente já vencida. */
function nextTrip() {
  const today = todayISO(), p = sortedPlanning();
  return p.find(x => x.end && x.end >= today) || p.find(x => !x.start) || p.filter(x => x.start).at(-1) || null;
}
const trip = () => byId(S.activeId) || nextTrip() || sortedPast()[0] || null;

function dayKeys(x) {
  const ds = dates(x.start, x.end);
  return !ds.length || x.unscheduled.length ? [...ds, 'none'] : ds;
}
function currentKey() {
  const x = trip(), keys = dayKeys(x);
  if (!keys.includes(S.day)) S.day = keys.includes(todayISO()) ? todayISO() : keys[0];
  return S.day;
}
function getList(d, key, create = false) {
  if (key === 'none' || key === 'unscheduled') return d.unscheduled;
  if (['places', 'expenses', 'memories'].includes(key)) return d[key];
  if (!d.days[key] && create) d.days[key] = [];
  return d.days[key] || [];
}
const dayLabel = k => (k === 'none' ? '“Sem dia”' : `${dayName(k)}, ${fmt(k)}`);

// ---------------- gravação ----------------
/** Altera uma cópia da viagem, grava e só então atualiza o estado. Falhou → nada muda. */
async function mutate(id, fn) {
  const cur = byId(id);
  if (!cur) throw new Error('Viagem não encontrada. Recarregue a página.');
  const draft = structuredClone(cur);
  const r = await fn(draft);
  draft.rev = (cur.rev || 0) + 1;
  draft.updatedAt = new Date().toISOString();
  try {
    await store.saveTrip(draft, cur.rev || 0);
  } catch (e) {
    if (e.code === 'conflict') { await reloadAll(); S.stale = true; }
    throw e;
  }
  S.trips = S.trips.map(x => (x.id === id ? draft : x));
  afterChange(id);
  return r;
}
async function createTrip(t) {
  t.rev = 1;
  await store.saveTrip(t, 0);
  S.trips.push(t);
  afterChange(t.id);
}
function afterChange(id) {
  store.notify({ type: 'trip', id });
  S.meta.changes++;
  store.setMeta('backup', S.meta).catch(() => {});
  if (!S.persistAsked) { S.persistAsked = true; store.requestPersist(); }
}
async function reloadAll() {
  S.trips = (await store.getAllTrips()).map(normTrip);
}
const saveActive = () => store.setMeta('activeTripId', S.activeId).catch(() => {});
// Executa uma ação; erros viram aviso visível. data-busy indica ações em andamento.
let busy = 0;
const setBusy = d => { busy += d; document.documentElement.dataset.busy = String(busy); };
const guard = fn => {
  setBusy(1);
  return Promise.resolve().then(fn).catch(e => toast(e?.message || 'Algo deu errado.', { error: true })).finally(() => setBusy(-1));
};

// ---------------- fotos ----------------
async function hydratePhotos() {
  for (const img of document.querySelectorAll('img[data-photo]')) {
    const id = img.dataset.photo;
    let url = photoUrls.get(id);
    if (!url) {
      try {
        const p = await store.getPhoto(id);
        if (!p?.blob) { img.remove(); continue; }
        url = URL.createObjectURL(p.blob);
        photoUrls.set(id, url);
      } catch { img.remove(); continue; }
    }
    img.src = url;
  }
}
function dropPhotoUrls(ids) {
  ids.forEach(id => { const u = photoUrls.get(id); if (u) URL.revokeObjectURL(u); photoUrls.delete(id); });
}
/** Remove fotos sem referência (ex.: memória excluída com a aba fechada antes do fim do "Desfazer"). */
async function cleanupOrphans() {
  try {
    const used = new Set(S.trips.flatMap(tripPhotoIds));
    const old = Date.now() - 3600e3;
    const orphans = (await store.getAllPhotos()).filter(p => !used.has(p.id) && Date.parse(p.createdAt || 0) < old).map(p => p.id);
    if (orphans.length) await store.deletePhotos(orphans);
  } catch { /* não crítico */ }
}

// ---------------- navegação ----------------
const navs = [['home', 'Viagens', 'home'], ['itinerary', 'Roteiro', 'calendar'], ['map', 'Mapa', 'map'], ['explore', 'Explorar', 'compass'], ['expenses', 'Gastos', 'wallet'], ['memories', 'Memórias', 'book']];
function nav() {
  const x = trip();
  $('desktopnav').innerHTML = '<div class="eyebrow">Menu principal</div>' + navs.map(([v, l, i]) => `<button type="button" class="navbtn ${S.view === v ? 'active' : ''}" data-act="go" data-v="${v}">${ico(i)}${l}</button>`).join('');
  $('mobilenav').innerHTML = navs.map(([v, l, i]) => `<button type="button" class="${S.view === v ? 'active' : ''}" data-act="go" data-v="${v}">${ico(i)}${l}</button>`).join('');
  $('crumb').textContent = navs.find(n => n[0] === S.view)[1] + (S.view !== 'home' && x ? ' / ' + x.title : '');
  $('backupside').textContent = backupDue() ? 'Faz tempo sem backup. Exporte uma cópia das suas viagens.' : 'Guarde suas viagens com uma cópia de segurança.';
}
function go(v) {
  if (!VIEWS[v]) return;
  S.view = v;
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function openTrip(id, v = 'itinerary') {
  if (!byId(id)) return;
  S.activeId = id; S.day = ''; S.search = ''; S.filter = 'all';
  saveActive();
  go(VIEWS[v] ? v : 'itinerary');
}
function render() {
  if (S.leaf) { try { S.leaf.stop(); S.leaf.remove(); } catch { /* mapa já desmontado */ } S.leaf = null; }
  S.stale = false;
  nav();
  const x = trip();
  $('app').innerHTML = S.view !== 'home' && !x ? noTrip() : VIEWS[S.view](x);
  if (S.view === 'map' && x) S.leaf = initMap($('leafmap'), getList(x, currentKey()), { places: S.showPlaces ? pendingPlaces(x) : [], myLoc: S.myLoc });
  hydratePhotos();
}

// ---------------- pedaços de tela ----------------
function head(x, title, sub, action = '') {
  const eyebrow = S.view === 'home' ? 'Seu mundo, suas histórias' : `${esc(x.title)} · ${esc(fmtRange(x.start, x.end))}`;
  return `<div class="header"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p class="muted">${sub}</p></div>${action}</div>`;
}
function mapAnchor(e, label = 'Mapa') {
  const h = itemLink(e);
  return h ? `<a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(h)}">${ico('pin')} ${label}</a>` : '';
}
const noTrip = () => `<div class="empty" style="margin-top:20px"><h3>Nenhuma viagem por aqui.</h3><p class="muted small">Crie uma viagem para usar o roteiro, o mapa, os gastos e as memórias.</p><div>${btn('＋ Nova viagem', 'newTrip', 'primary')}</div></div>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function heroArt() {
  return `<svg class="heroart" viewBox="0 0 600 360" preserveAspectRatio="xMidYMid slice"><defs><pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#cce0bd" stroke-opacity=".13"/></pattern></defs><rect width="600" height="360" fill="#2d5945"/><rect width="600" height="360" fill="url(#grid)"/><g fill="none" stroke="#c1d8a9" stroke-opacity=".32">${Array.from({ length: 15 }, (_, i) => `<path d="M${260 - i * 16} -30 Q${590 + i * 9} ${30 + i * 6} ${475 + i * 11} ${155 + i * 5} T${370 + i * 12} 390"/>`).join('')}</g><path d="M90 285 Q210 310 280 200 T425 112 Q480 85 520 165" fill="none" stroke="#d7ed9e" stroke-width="3" stroke-dasharray="6 7"/><g fill="#d7ed9e"><circle cx="90" cy="285" r="7"/><circle cx="280" cy="200" r="7"/><circle cx="520" cy="165" r="7"/></g><circle cx="425" cy="112" r="15" fill="#d7ed9e" fill-opacity=".2" stroke="#d7ed9e"/><circle cx="425" cy="112" r="5" fill="#d7ed9e"/><g transform="translate(540 45)" stroke="#e0ebd7" fill="none"><circle r="23"/><path d="M0-17 6 6 0 2-6 6Z" fill="#d7ed9e"/></g><text x="540" y="14" fill="#d7ed9e" font-size="10" text-anchor="middle">N</text></svg>`;
}
function heroDates(x) {
  if (!x.start) return 'Datas a definir';
  return x.start.slice(0, 4) === x.end.slice(0, 4) ? `${fmt(x.start)} — ${fmt(x.end)} · ${x.start.slice(0, 4)}` : `${fmtFull(x.start)} — ${fmtFull(x.end)}`;
}
function tripCard(x) {
  const label = isPast(x) ? 'Realizada' : ongoing(x) ? 'Em andamento' : 'Em planejamento';
  const art = x.coverPhotoId ? `<img alt="" data-photo="${esc(x.coverPhotoId)}">` : ico(isPast(x) ? 'book' : 'map');
  return `<div class="panel tripcard"><div class="tripart">${art}</div><div class="grow"><div class="eyebrow">${label}</div><h3>${esc(x.title)}</h3><div class="muted small">${esc(fmtRange(x.start, x.end))} · ${x.people} viajante(s)</div></div><button type="button" class="iconbtn" title="Abrir viagem" data-act="openTrip" ${data({ id: x.id, v: isPast(x) ? 'memories' : 'itinerary' })}>${ico('arrow')}</button></div>`;
}
/** Convite discreto de instalação: só fora do modo instalado, quando o navegador permite, até o usuário dispensar. */
function installRow() {
  if (isStandalone() || S.installDismissed || !(pwa.canPrompt || isIOS())) return '';
  return `<div class="panel row wrap installrow" id="installrow" style="margin-top:12px"><span class="miniicon">${ico('compass')}</span><div class="grow"><h3>Instalar o ATLAS</h3><p class="small muted">Abre como app, em tela cheia, e funciona sem internet depois da primeira abertura.</p></div>${isIOS() ? btn('Como instalar', 'installHelp', 'sm') : btn('Instalar', 'install', 'sm primary')}${btn('Agora não', 'installDismiss', 'sm ghost')}</div>`;
}
function netUI() {
  $('netstatus').classList.toggle('hidden', isOnline());
  $('updatebar').classList.toggle('hidden', !pwa.updateReady || S.updateDismissed);
}
function installHelp() {
  modal('Instalar no iPhone ou iPad', `<ol class="steps"><li>No <b>Safari</b>, toque em <b>Compartilhar</b> (quadrado com seta para cima).</li><li>Escolha <b>Adicionar à Tela de Início</b>.</li><li>Toque em <b>Adicionar</b>. O ATLAS aparece como app.</li></ol><div class="note">No iPhone, o app da tela de início guarda os dados separados do Safari. Se você já usa o ATLAS no Safari, exporte um backup aqui e importe no app instalado. Links do ChatGPT costumam abrir no Safari: no app instalado, use <b>Explorar → Colar resposta</b>.</div>`, async () => false, { submitLabel: 'Entendi', cancelLabel: 'Fechar' });
}

function backupDue() {
  const { lastBackupAt: lb, changes } = S.meta;
  const age = lb ? (Date.now() - Date.parse(lb)) / 864e5 : Infinity;
  return changes >= 30 || (changes >= 5 && age >= 7);
}

// ---------------- telas ----------------
function home() {
  const planning = sortedPlanning(), past = sortedPast(), x = nextTrip();
  const hero = x
    ? `<div class="hero">${x.coverPhotoId ? `<img class="heroart" alt="" data-photo="${esc(x.coverPhotoId)}">` : heroArt()}<div><span class="pill">● ${ongoing(x) ? 'Em andamento' : 'Próxima aventura'}</span><div class="eyebrow" style="margin-top:20px">${esc(x.city)}</div><h1>${esc(x.title)}<span style="color:var(--lime)">.</span></h1><p>${esc(heroDates(x))}</p></div><div class="herofoot"><div class="meta"><span>${ico('calendar')} ${x.start ? dates(x.start, x.end).length + ' dias' : 'Datas a definir'}</span><span>${ico('users')} ${plural(x.people, 'viajante', 'viajantes')}</span><span>${ico('pin')} ${allItems(x).filter(itemQuery).length} paradas</span></div>${btn('Abrir viagem ' + ico('arrow'), 'openTrip', 'lime', { id: x.id })}</div></div>`
    : `<div class="empty"><h3>O mundo está esperando.</h3><p class="muted">Cadastre sua próxima viagem.</p><div>${btn('＋ Nova viagem', 'newTrip', 'primary')}</div></div>`;
  const cities = new Set(past.map(p => normText(p.city || p.title)).filter(Boolean)).size;
  const lb = S.meta.lastBackupAt;
  const status = (lb ? `Último backup em ${fmtFull(isoDate(new Date(lb)))}` : 'Nenhum backup exportado ainda') + (S.meta.changes ? ` · ${plural(S.meta.changes, 'alteração', 'alterações')} desde então` : '');
  return head(null, 'Minhas viagens.', 'Planeje o próximo destino. Guarde as histórias do caminho.', btn('＋ Nova viagem', 'newTrip', 'primary')) + hero +
    `<div class="section"><div class="grid three"><div class="panel mini"><span class="miniicon">${ico('compass')}</span><div><div class="stat">${S.trips.length}</div><div class="muted small">Viagens no acervo</div></div></div><div class="panel mini"><span class="miniicon">${ico('pin')}</span><div><div class="stat">${cities}</div><div class="muted small">Cidades visitadas</div></div></div><div class="panel mini fullmobile"><span class="miniicon">${ico('book')}</span><div><div class="stat">${S.trips.reduce((n, t) => n + t.memories.length, 0)}</div><div class="muted small">Memórias guardadas</div></div></div></div></div>` +
    `<section class="section"><div class="sectionhead"><h2>Em planejamento</h2>${btn(ico('chat') + ' Ideias com ChatGPT', 'connect', 'sm')}</div><div class="grid">${planning.map(tripCard).join('') || '<p class="muted">Nenhuma viagem planejada.</p>'}</div></section>` +
    `<section class="section"><div class="sectionhead"><h2>Memórias de viagem</h2>${btn('＋ Viagem anterior', 'newTrip', 'sm', { past: 1 })}</div>${past.length ? `<div class="grid">${past.map(tripCard).join('')}</div>` : `<div class="empty"><span style="color:var(--forest)">${ico('book')}</span><h3>O começo do seu atlas.</h3><p class="muted small">Adicione uma viagem que já fez para preservar suas lembranças.</p>${btn('Cadastrar viagem anterior', 'newTrip', '', { past: 1 })}</div>`}</section>` +
    `<section class="section"><div class="sectionhead"><h2>Dados e backup</h2></div><div class="panel row wrap"><div class="grow"><h3>Seu acervo fica com você.</h3><p class="small muted">Exporte um arquivo JSON e importe em outro navegador.</p><p class="small muted" id="backupstatus">${esc(status)}</p></div>${btn('Exportar', 'export', 'sm')}${btn('Importar', 'import', 'sm')}</div>${installRow()}${backupDue() ? '<div class="note" id="backupreminder">Lembrete: faz tempo que você não exporta um backup. Guarde uma cópia fora deste navegador.</div>' : ''}</section>`;
}

function dayTabs(x) {
  const cur = currentKey();
  return `<div class="tabs">${dayKeys(x).map(k => k === 'none'
    ? `<button type="button" class="tab ${cur === k ? 'active' : ''}" data-act="day" data-d="none">Sem dia<small>A definir</small></button>`
    : `<button type="button" class="tab ${cur === k ? 'active' : ''}" data-act="day" data-d="${k}">${esc(dayName(k))}<small>${fmt(k)}</small></button>`).join('')}</div>`;
}
function planNote(x) {
  if (isPast(x)) return '';
  if (!x.start) return 'Datas a definir. As atividades ficam em “Sem dia” até você escolher as datas.';
  const empty = dates(x.start, x.end).filter(d => !(x.days[d] || []).length).length;
  return empty ? `${plural(empty, 'dia ainda sem atividades', 'dias ainda sem atividades')}.` : 'Todos os dias têm atividades planejadas.';
}
function itinerary(x) {
  const key = currentKey(), es = getList(x, key), done = es.filter(e => e.status === 'done').length;
  const next = es.find(e => e.status !== 'done');
  const stayLink = x.stay && !/a (confirmar|definir)/i.test(x.stay) ? mapAnchor({ place: x.stay }) : '';
  const timeline = es.map((e, i) => `<div class="event"><div class="time">${esc(e.time || 'Livre')}</div><div class="eventbody"><div class="eventcard ${e.status === 'done' ? 'done' : ''}"><button type="button" class="check ${e.status === 'done' ? 'done' : ''}" aria-label="Alternar conclusão" data-act="toggleDone" ${data({ id: e.id })}>${e.status === 'done' ? '✓' : ''}</button><div class="grow"><div class="eyebrow" style="margin-bottom:4px">${CATEGORIES[e.cat][0]}</div><h3>${esc(e.title)}</h3><p>${esc(e.note || e.place || 'Horário flexível')}</p><div class="actions">${mapAnchor(e)}${e.cost ? `<span class="pill">${money(e.cost)}/pessoa</span>` : ''}<button type="button" class="btn sm" data-act="editEvent" ${data({ id: e.id })}>Editar</button><button type="button" class="btn sm" title="Mover para cima" data-act="move" ${data({ id: e.id, d: -1 })} ${i === 0 ? 'disabled' : ''}>${ico('up')}</button><button type="button" class="btn sm" title="Mover para baixo" data-act="move" ${data({ id: e.id, d: 1 })} ${i === es.length - 1 ? 'disabled' : ''}>${ico('down')}</button></div></div></div></div></div>`).join('');
  const note = planNote(x);
  return head(x, 'Seu roteiro.', 'Organize os dias no seu ritmo.', btn('＋ Atividade', 'addEvent', 'primary')) +
    `<div class="split"><div>${dayTabs(x)}<div class="row between" style="margin:0 0 14px"><span class="muted small">${es.length} atividades · ${done} concluídas</span><span class="row" style="gap:6px">${btn(ico('chat') + ' ChatGPT', 'connect', 'sm')}${btn('Ver rota ' + ico('arrow'), 'go', 'sm', { v: 'map' })}</span></div>${es.length ? `<div class="timeline">${timeline}</div>` : `<div class="empty"><h3>Um dia em aberto.</h3><p class="small muted">Adicione suas próprias ideias ou explore sugestões.</p><div class="row wrap" style="justify-content:center">${btn('Adicionar', 'addEvent', 'primary')}${btn('Explorar', 'go', '', { v: 'explore' })}</div></div>`}</div>` +
    `<div><div class="panel"><div class="eyebrow">Seu dia</div><h2 style="margin:8px 0">${done}/${es.length} concluídas</h2><div class="progress"><span style="width:${es.length ? (done / es.length) * 100 : 0}%"></span></div><p class="small muted" style="margin-top:10px">${next ? 'Próxima atividade: ' + esc(next.title) : 'Nenhuma atividade pendente.'}</p></div>` +
    `<div class="panel" style="margin-top:12px"><div class="row between"><div class="eyebrow">Informações da viagem</div><button type="button" class="iconbtn" title="Editar viagem" data-act="editTrip" ${data({ id: x.id })}>${ico('edit')}</button></div><h3 style="margin:12px 0 5px">${ico('bed')} Hospedagem</h3><p class="small muted break">${esc(x.stay || 'A definir')}</p>${stayLink}${x.notes ? `<p style="margin-top:12px" class="small muted break">${esc(x.notes)}</p>` : ''}</div>${note ? `<div class="note">${esc(note)}</div>` : ''}</div></div>`;
}

/** Sugestões que ainda não estão no roteiro. */
function pendingPlaces(x) {
  const inRoute = new Set(allItems(x).map(i => i.fromPlaceId).filter(Boolean));
  return x.places.filter(p => !inRoute.has(p.id));
}
function mapView(x) {
  const stops = routeStops(getList(x, currentKey())), chunks = routeChunks(stops);
  const pend = pendingPlaces(x), pendNoCoords = pend.filter(p => !hasCoordsItem(p));
  return head(x, 'Mapa &amp; rotas.', 'Veja as paradas e abra o caminho no Google Maps.') + dayTabs(x) +
    `<div class="split"><div><div class="mapcanvas"><div class="mapfallback" id="fallback">${ico('map')}<h3>Mapa do seu dia</h3><p class="small muted">O mapa online usa coordenadas cadastradas. As demais paradas podem ser abertas diretamente no Google Maps.</p></div><div id="leafmap" class="hidden"></div></div>` +
    (isOnline() ? '' : '<div class="note" id="mapoffline">Sem conexão: o fundo do mapa não carrega offline. A lista de paradas continua disponível; rotas e links do Google Maps precisam de internet.</div>') +
    `<div class="row wrap maptools"><label class="small row" style="gap:8px"><input type="checkbox" data-on="showplaces" ${S.showPlaces ? 'checked' : ''}> Mostrar sugestões no mapa</label>${btn(ico('locate') + ' Minha localização', 'locate', 'sm')}</div>` +
    `<div class="note">Pinos: atividades do dia. Círculos laranja: sugestões ainda fora do roteiro. A linha tracejada é a <b>sequência planejada</b> (linha reta), não uma rota por ruas — use o Google Maps para navegar. Só destinos com coordenadas aparecem no mapa; os demais estão na lista. Coordenadas aproximadas.</div></div>` +
    `<div class="panel"><div class="eyebrow">Sequência planejada</div><h2 style="margin:7px 0">${stops.length} paradas</h2><div class="maplist">${stops.map((e, i) => `<div class="routeitem"><span class="number">${i + 1}</span><div class="grow"><b>${esc(e.title)}</b><div class="small muted break">${esc(itemQuery(e))}${hasCoordsItem(e) ? '' : ' · <i>sem coordenadas</i>'}</div></div>${mapAnchor(e, '↗')}</div>`).join('') || '<p class="muted small">Adicione destinos com endereço no roteiro.</p>'}</div>` +
    chunks.map((part, i) => `<div class="row wrap" style="margin-top:8px"><a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(routeURL(part))}">${ico('route')} ${chunks.length > 1 ? 'Trecho ' + (i + 1) : 'Abrir rota de carro'}</a><a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(routeURL(part, 'walking'))}">A pé ↗</a></div>`).join('') +
    (pendNoCoords.length ? `<div class="section"><div class="eyebrow">Sugestões sem coordenadas</div><div class="maplist">${pendNoCoords.map(p => `<div class="routeitem"><div class="grow"><b>${esc(p.title)}</b><div class="small muted break">${esc(p.place || 'Local a confirmar')}</div></div>${mapAnchor(itemLink(p) ? p : { place: p.title + ' ' + (x.city || x.title) }, '↗')}</div>`).join('')}</div></div>` : '') + '</div></div>';
}

function filteredPlaces(x) {
  const q = normText(S.search);
  return x.places.filter(p => (S.filter === 'all' || (S.filter === 'free' && p.cost === 0) || (S.filter === 'connect' && p.origin === 'connect') || p.cat === S.filter) && (!q || normText(`${p.title} ${p.note} ${p.place}`).includes(q)));
}
const priceLabel = p => (p.cost > 0 ? money(p.cost, p.currency) + '/pessoa' : p.cost === 0 ? 'Sem ingresso previsto' : 'Preço a confirmar');
const duration = m => (m ? (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`) : '');
const ORIGIN_LABEL = { connect: 'Recebida do ChatGPT', json: 'Importada por JSON', manual: 'Adicionada por você' };
function placesHtml(x, ps) {
  const inRoute = new Set(allItems(x).map(i => i.fromPlaceId).filter(Boolean));
  const empty = x.places.length ? 'Nenhuma sugestão encontrada.' : 'Nenhuma sugestão ainda. Toque em ＋ Sugestão: basta o nome ou um link do Google Maps.';
  const link = (u, l) => (u ? `<a class="small" target="_blank" rel="noopener noreferrer" href="${esc(u)}">${l} ↗</a>` : '');
  return ps.map(p => {
    const meta = [duration(p.durationMin) && '⏱ ' + duration(p.durationMin), p.suggestedTime && 'Sugerido: ' + p.suggestedTime].filter(Boolean).join(' · ');
    const src = [ORIGIN_LABEL[p.origin], p.source && 'Fonte: ' + p.source, p.verifiedAt && 'verificado em ' + fmtFull(p.verifiedAt)].filter(Boolean).join(' · ');
    return `<article class="panel place"><div class="placecover ${esc(p.cat)}">${ico(CATEGORIES[p.cat][1])}<span class="pill">${CATEGORIES[p.cat][0]}</span></div><div class="placebody"><h3>${esc(p.title)}</h3><p>${esc(p.note || p.place)}</p>${meta ? `<div class="small muted">${esc(meta)}</div>` : ''}<div class="row between"><b class="small">${priceLabel(p)}</b><a href="${esc(itemLink(p) || maplink(p.title + ' ' + (x.city || x.title)))}" target="_blank" rel="noopener noreferrer" title="Abrir no mapa">${ico('pin')}</a></div><div class="small muted placesrc">${esc(src)}${p.infoUrl || p.ticketUrl ? ' ' : ''}${link(p.infoUrl, 'Info')} ${link(p.ticketUrl, 'Ingressos')}</div>${inRoute.has(p.id) ? '<span class="pill">✓ No roteiro</span>' : ''}${btn(inRoute.has(p.id) ? '＋ Adicionar de novo' : '＋ Adicionar ao roteiro', 'addToItinerary', inRoute.has(p.id) ? '' : 'primary', { id: p.id })}${btn('Editar', 'editPlace', 'sm', { id: p.id })}</div></article>`;
  }).join('') || `<div class="empty"><p class="muted">${empty}</p></div>`;
}
function renderPlaces() {
  const x = trip();
  if (x && $('placesgrid')) { $('placesgrid').innerHTML = placesHtml(x, filteredPlaces(x)); }
}
function explore(x) {
  const city = x.city || x.title;
  return head(x, 'Descubra lugares.', 'Ideias para transformar o tempo livre em experiências.', btn('＋ Sugestão', 'newPlace', 'primary')) +
    `<div class="row wrap" style="margin-bottom:15px"><input class="filter grow" style="width:auto;min-width:140px" placeholder="Buscar experiências..." value="${esc(S.search)}" data-on="search" aria-label="Buscar"><select class="filter" style="width:auto" data-on="filter" aria-label="Filtrar categoria"><option value="all">Todas as categorias</option><option value="free" ${S.filter === 'free' ? 'selected' : ''}>Gratuitos / sem ingresso</option><option value="connect" ${S.filter === 'connect' ? 'selected' : ''}>Recebidas do ChatGPT</option>${categories.map(([k, v]) => `<option value="${k}" ${S.filter === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>` +
    `<div class="note">Sugestões locais cadastradas manualmente, não resultados ao vivo. Valores são referências; confira horários, disponibilidade e preços antes de sair.</div><div id="placesgrid" class="grid three">${placesHtml(x, filteredPlaces(x))}</div>` +
    `<div class="section panel"><h3>Quer descobrir mais?</h3><p class="muted small" style="margin:7px 0 12px">Pesquise perto da cidade e adicione os lugares que encontrar.</p><div class="row wrap"><a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(maplink('atrações ' + city))}">Atrações ↗</a><a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(maplink('restaurantes ' + city))}">Restaurantes ↗</a>${btn('Importar sugestões', 'importSuggestions')}</div></div>` +
    `<div class="section panel"><h3>${ico('chat')} Planejar com ChatGPT</h3><p class="muted small" style="margin:7px 0 12px">Gere um texto com o contexto da viagem, converse no ChatGPT e traga as sugestões de volta com um toque.</p><div class="row wrap">${btn('Planejar com ChatGPT', 'connect', 'primary')}${btn('Colar resposta', 'importSuggestions')}</div></div>`;
}

function expenses(x) {
  const sum = x.expenses.reduce((s, e) => s + e.value, 0), planned = allItems(x).reduce((s, e) => s + Number(e.cost || 0), 0) * x.people;
  return head(x, 'Gastos.', 'Controle o orçamento sem transformar a viagem em uma planilha.', btn('＋ Despesa', 'newExpense', 'primary')) +
    `<div class="grid three"><div class="panel"><div class="eyebrow">Orçamento da viagem</div><div class="stat" style="margin-top:8px">${x.budget ? money(x.budget) : 'A definir'}</div>${btn('Editar orçamento', 'editTrip', 'sm', { id: x.id })}</div><div class="panel"><div class="eyebrow">Gasto registrado</div><div class="stat" style="margin-top:8px">${money(sum)}</div><p class="muted small">${money(sum / x.people)} por pessoa (média)</p></div><div class="panel fullmobile"><div class="eyebrow">Saldo do orçamento</div><div class="stat" style="margin-top:8px">${x.budget ? money(x.budget - sum) : '—'}</div><div class="progress"><span style="width:${x.budget ? Math.min(100, (sum / x.budget) * 100) : 0}%"></span></div></div></div>` +
    `<section class="section panel"><div class="row between"><h2>Despesas realizadas</h2><span class="pill">${x.expenses.length} registros</span></div>${x.expenses.map(e => `<div class="moneyrow row"><div class="grow"><b>${esc(e.title)}</b><div class="small muted">${e.date ? fmt(e.date) + ' · ' : ''}${esc(e.payer)}</div></div><b>${money(e.value)}</b><button type="button" class="iconbtn" title="Editar despesa" data-act="editExpense" ${data({ id: e.id })}>${ico('edit')}</button><button type="button" class="iconbtn" title="Excluir despesa" data-act="deleteExpense" ${data({ id: e.id })}>${ico('trash')}</button></div>`).join('') || '<p class="muted" style="margin-top:14px">Nenhuma despesa registrada.</p>'}<div class="note">Estimativa dos valores cadastrados no roteiro: ${money(planned)} para ${x.people} pessoa(s). Não inclui custos sem valor informado.</div></section>`;
}

function memories(x) {
  return head(x, 'Memórias.', 'Guarde o que vale a pena lembrar.', btn('＋ Registro', 'newMemory', 'primary')) +
    `<div class="panel row wrap"><div class="grow"><div class="eyebrow">Álbum de ${esc(x.title)}</div><h2 style="margin:6px 0">${x.memories.length} histórias</h2><p class="small muted">Fotos, avaliações e anotações pessoais.</p></div>${isPast(x) ? '<span class="pill">Viagem realizada</span>' : btn('Marcar viagem realizada', 'finishTrip')}</div>` +
    `<section class="section"><div class="grid">${x.memories.map(m => `<article class="panel">${m.photoIds.map(id => `<img class="memorypic" alt="Foto da memória" data-photo="${esc(id)}">`).join('')}<div class="eyebrow" style="margin:10px 0 5px">${m.date ? fmtFull(m.date) : 'Sem data'}${m.rating ? ' · ' + '★'.repeat(m.rating) : ''}</div><h3>${esc(m.title)}</h3><p class="muted small break" style="margin:8px 0">${esc(m.note)}</p><div class="row between"><span class="pill">${m.again ? 'Voltaria' : 'Registro pessoal'}</span><button type="button" class="iconbtn" title="Excluir memória" data-act="deleteMemory" ${data({ id: m.id })}>${ico('trash')}</button></div></article>`).join('') || '<div class="empty fullmobile"><h3>As melhores partes ainda estão por vir.</h3><p class="small muted">Registre uma lembrança de qualquer viagem.</p></div>'}</div></section>`;
}

const VIEWS = { home, itinerary, map: mapView, explore, expenses, memories };

// ---------------- formulários ----------------
const defaultDate = (x, allowEmpty = false) => {
  const today = todayISO(), ds = dates(x.start, x.end);
  if (!ds.length) return allowEmpty && isPast(x) ? '' : today;
  if (ds.includes(today)) return today;
  return ds.includes(S.day) ? S.day : ds[0];
};

function tripModal(past = false, id = '') {
  const x = id ? byId(id) : null;
  const body = field('Destino ou nome da viagem', 'title', x?.title, 'text', 'required maxlength="100" placeholder="Ex.: Lisboa" autocomplete="off"') +
    `<div class="grid">${field(optional('Ida'), 'start', x?.start, 'date')}${field(optional('Volta'), 'end', x?.end, 'date')}</div>` +
    more('Mais opções',
      select('Situação', 'status', [['planning', 'Em planejamento'], ['past', 'Já realizada']], x?.status || (past ? 'past' : 'planning')) +
      `<div class="grid">${field('Viajantes', 'people', x?.people || 1, 'number', 'min="1" max="100"')}${field(optional('Orçamento (R$)'), 'budget', x?.budget || '', 'number', 'min="0" step="0.01"')}</div>` +
      field(optional('Cidade / país'), 'city', x?.city, 'text', 'maxlength="150"') +
      field(optional('Hospedagem / endereço'), 'stay', x?.stay, 'text', 'maxlength="300"') +
      `<label>${optional('Foto de capa')}<input type="file" name="cover" accept="image/*"></label>` +
      (x?.coverPhotoId ? '<label style="display:flex;align-items:center;gap:8px"><input style="width:auto" type="checkbox" name="removeCover"> Remover a foto de capa atual</label>' : '') +
      area(optional('Observações'), 'notes', x?.notes), !!x);
  modal(x ? 'Editar viagem' : past ? 'Viagem anterior' : 'Nova viagem', body, async f => {
    const title = String(f.get('title') || '').trim().slice(0, 100);
    if (!title) throw new Error('Informe o destino ou o nome da viagem.');
    let start = f.get('start') || null, end = f.get('end') || null;
    if (start && !end) end = start;
    if (end && !start) start = end;
    if (start && (!isValidDate(start) || !isValidDate(end))) throw new Error('Data inválida.');
    if (start && end < start) throw new Error('A volta não pode ser antes da ida.');
    if (start && dates(start, end).at(-1) !== end) throw new Error('O período máximo é de 370 dias.');
    const vals = {
      title, start, end, status: f.get('status') === 'past' ? 'past' : 'planning',
      people: Math.min(100, Math.max(1, Math.round(Number(f.get('people')) || 1))), budget: Math.max(0, Number(f.get('budget')) || 0),
      city: String(f.get('city') || '').trim().slice(0, 150), stay: String(f.get('stay') || '').trim().slice(0, 300), notes: String(f.get('notes') || '').trim().slice(0, 2000),
    };
    const file = f.get('cover');
    const cover = file?.size ? { id: uid(), blob: await compressImage(file), createdAt: new Date().toISOString() } : null;
    if (cover) cover.type = cover.blob.type;
    if (x) {
      let moved = 0;
      const oldCover = x.coverPhotoId;
      if (cover) { cover.tripId = x.id; await store.putPhoto(cover); }
      try {
        await mutate(x.id, d => {
          Object.assign(d, vals);
          if (cover) d.coverPhotoId = cover.id;
          else if (f.has('removeCover')) d.coverPhotoId = null;
          moved = rebucketDays(d);
        });
      } catch (e) { if (cover) store.deletePhotos([cover.id]).catch(() => {}); throw e; }
      if (oldCover && oldCover !== byId(x.id).coverPhotoId) { store.deletePhotos([oldCover]).catch(() => {}); dropPhotoUrls([oldCover]); }
      return moved ? `Viagem salva. ${plural(moved, 'atividade fora das novas datas foi', 'atividades fora das novas datas foram')} para “Sem dia”.` : 'Viagem salva.';
    }
    const t = normTrip({ ...vals, id: uid() });
    if (cover) { cover.tripId = t.id; await store.putPhoto(cover); t.coverPhotoId = cover.id; }
    try { await createTrip(t); } catch (e) { if (cover) store.deletePhotos([cover.id]).catch(() => {}); throw e; }
    S.activeId = t.id; S.day = ''; S.search = ''; S.filter = 'all';
    saveActive();
    S.view = isPast(t) ? 'memories' : 'itinerary';
    return 'Viagem criada.';
  }, { extra: x ? `<button type="button" class="btn danger" data-act="deleteTrip" ${data({ id: x.id })}>Excluir viagem</button>` : '', after: render });
}

const itemFields = e =>
  select('Categoria', 'cat', categories, e.cat || 'other') +
  field(optional('Local / endereço para o Maps'), 'place', e.place, 'text', 'maxlength="2000"') +
  area(optional('Observações'), 'note', e.note) +
  field(optional('Custo estimado por pessoa (R$)'), 'cost', e.cost ?? '', 'number', 'min="0" step="0.01"') +
  `<div class="grid">${field(optional('Latitude'), 'lat', e.lat ?? '', 'number', 'step="any" min="-90" max="90"')}${field(optional('Longitude'), 'lng', e.lng ?? '', 'number', 'step="any" min="-180" max="180"')}</div>`;

/** Lê o formulário de atividade/sugestão. Aceita link do Google Maps no nome ou no local. */
function readItem(f, base, opts = {}) {
  const rawTitle = String(f.get('title') || '').trim(), rawPlace = String(f.get('place') ?? base.place ?? '').trim();
  const fromTitle = parseMapsLink(rawTitle), fromPlace = parseMapsLink(rawPlace), link = fromTitle || fromPlace;
  const o = { ...base, title: rawTitle, place: rawPlace };
  if (f.has('cat')) o.cat = f.get('cat');
  if (f.has('note')) o.note = f.get('note');
  if (f.has('cost')) o.cost = f.get('cost');
  if (f.has('lat')) { o.lat = f.get('lat'); o.lng = f.get('lng'); }
  if (f.has('time')) o.time = f.get('time') || '';
  let info = '';
  if (!link && rawPlace !== (base.place || '')) o.mapsUrl = '';
  if (link) {
    if (fromTitle) {
      o.title = link.title || (base.title && !parseMapsLink(base.title) ? base.title : '');
      if (!o.title) { o.title = 'Local do Google Maps'; info = 'Link salvo. Toque em Editar para dar um nome ao local.'; }
    }
    if (!rawPlace || fromPlace) o.place = link.place;
    if ((o.lat === '' || o.lat == null) && link.lat !== null) { o.lat = link.lat; o.lng = link.lng; }
    if (link.mapsUrl) o.mapsUrl = link.mapsUrl;
  }
  return { item: normItem(o, opts), info };
}

function eventModal(id = '') {
  const x = trip(), key = currentKey(), old = id ? getList(x, key).find(e => e.id === id) : null, e = old || {};
  const keys = [...dates(x.start, x.end), 'none'];
  const body = field('Nome ou link do Google Maps', 'title', e.title, 'text', 'required maxlength="2000" placeholder="Ex.: Museu Oscar Niemeyer" autocomplete="off"') +
    `<div class="grid">${select('Dia', 'day', keys.map(k => [k, k === 'none' ? 'Sem dia definido' : `${dayName(k)} · ${fmt(k)}`]), key)}${field(optional('Horário'), 'time', e.time, 'time')}</div>` +
    more('Mais detalhes', itemFields(e), !!old);
  modal(old ? 'Editar atividade' : 'Adicionar atividade', body, async f => {
    const target = f.get('day');
    if (!keys.includes(target)) throw new Error('Escolha um dia válido.');
    let info = '';
    await mutate(x.id, d => {
      const r = readItem(f, old || {});
      info = r.info;
      const item = r.item;
      if (old) {
        const src = getList(d, key), i = src.findIndex(q => q.id === old.id);
        if (i < 0) throw new Error('Atividade não encontrada. Recarregue a página.');
        if (target === key && item.time === old.time) src[i] = item;
        else { src.splice(i, 1); insertByTime(getList(d, target, true), item); }
      } else insertByTime(getList(d, target, true), item);
    });
    S.day = target; S.view = 'itinerary';
    return info || (old ? 'Atividade atualizada.' : 'Atividade adicionada.');
  }, { extra: old ? `<button type="button" class="btn danger" data-act="deleteEvent" ${data({ id })}>Excluir</button>` : '', after: render });
}

function placeModal(id = '') {
  const x = trip(), old = id ? x.places.find(p => p.id === id) : null, e = old || {};
  const body = field('Nome ou link do Google Maps', 'title', e.title, 'text', 'required maxlength="2000" placeholder="Ex.: Parque Barigui ou um link do Maps" autocomplete="off"') + more('Mais detalhes', itemFields(e), !!old);
  modal(old ? 'Editar sugestão' : 'Nova sugestão', body, async f => {
    let info = '', dupe = false;
    await mutate(x.id, d => {
      const r = readItem(f, old || { origin: 'manual' }, { place: true });
      info = r.info;
      if (old) {
        const i = d.places.findIndex(p => p.id === old.id);
        if (i < 0) throw new Error('Sugestão não encontrada. Recarregue a página.');
        d.places[i] = r.item;
      } else {
        dupe = d.places.some(p => normText(p.title) === normText(r.item.title));
        d.places.push(r.item);
      }
    });
    return info || (dupe ? 'Sugestão salva. Já existia uma com o mesmo nome.' : old ? 'Sugestão atualizada.' : 'Sugestão adicionada.');
  }, { extra: old ? `<button type="button" class="btn danger" data-act="deletePlace" ${data({ id })}>Excluir</button>` : '', after: render });
}

function suggestModal() {
  const x = trip();
  let connect = null;
  modal('Importar sugestões', `<p class="muted small">Cole aqui a resposta do ChatGPT (link do ATLAS ou bloco JSON) ou uma lista JSON simples de lugares, como <code>[{"title":"Museu"}]</code>. Só <b>title</b> é obrigatório. Nomes repetidos são ignorados na lista simples.</p>${area('Link ou JSON', 'json', '')}`, async f => {
    const pasted = await readPasted(String(f.get('json') || ''));
    if (pasted.kind === 'connect') { parseConnect(pasted.data); connect = pasted.data; return false; }
    if (!x) throw new Error('Crie ou abra uma viagem para importar uma lista simples.');
    const { items, dupes, invalid } = parseSuggestions(JSON.stringify(pasted.data), x.places);
    if (!items.length) throw new Error(dupes ? 'Todas essas sugestões já existem.' : 'Nenhuma sugestão válida encontrada.');
    await mutate(x.id, d => { d.places.push(...items); });
    return `${plural(items.length, 'sugestão importada', 'sugestões importadas')}` + (dupes ? ` · ${plural(dupes, 'repetida ignorada', 'repetidas ignoradas')}` : '') + (invalid ? ` · ${plural(invalid, 'inválida', 'inválidas')}` : '') + '.';
  }, { after: () => (connect ? openConnect(connect) : render()), submitLabel: 'Importar' });
}

function expenseModal(id = '') {
  const x = trip(), old = id ? x.expenses.find(e => e.id === id) : null;
  const body = field('Valor total (R$)', 'value', old?.value ?? '', 'number', 'required min="0.01" step="0.01" inputmode="decimal"') +
    field(optional('Descrição'), 'title', old?.title ?? '', 'text', 'maxlength="150" placeholder="Ex.: Almoço"') +
    more('Mais detalhes', field('Data', 'date', old ? old.date : defaultDate(x), 'date') + select('Quem pagou?', 'payer', [['Eu', 'Eu'], ['Outra pessoa', 'Outra pessoa'], ['Dividido', 'Dividido']], old?.payer || 'Eu'), !!old);
  modal(old ? 'Editar despesa' : 'Registrar despesa', body, async f => {
    const value = Number(f.get('value'));
    if (!(value > 0)) throw new Error('Informe o valor da despesa.');
    await mutate(x.id, d => {
      const e = normExpense({ id: old?.id, title: f.get('title') || 'Despesa', value, date: f.get('date'), payer: f.get('payer') });
      if (!old) { d.expenses.push(e); return; }
      const i = d.expenses.findIndex(q => q.id === old.id);
      if (i < 0) throw new Error('Despesa não encontrada. Recarregue a página.');
      d.expenses[i] = e;
    });
    return old ? 'Despesa atualizada.' : 'Despesa registrada.';
  }, { extra: old ? `<button type="button" class="btn danger" data-act="deleteExpenseModal" ${data({ id })}>Excluir</button>` : '', after: render });
}

function memoryModal() {
  const x = trip();
  const body = field('Título / lugar', 'title', '', 'text', 'required maxlength="150"') + area(optional('O que você quer lembrar?'), 'note') +
    `<label>${optional('Foto')}<input type="file" name="photo" accept="image/*"></label>` +
    select('Avaliação', 'rating', [['0', 'Sem avaliação'], ['5', '★★★★★'], ['4', '★★★★'], ['3', '★★★'], ['2', '★★'], ['1', '★']], '0') +
    more('Mais detalhes', field(optional('Data'), 'date', defaultDate(x, true), 'date') + '<label style="display:flex;align-items:center;gap:8px"><input style="width:auto" type="checkbox" name="again"> Voltaria a este lugar</label>');
  modal('Guardar memória', body, async f => {
    const file = f.get('photo');
    let photo = null;
    if (file?.size) {
      const blob = await compressImage(file);
      photo = { id: uid(), tripId: x.id, blob, type: blob.type, createdAt: new Date().toISOString() };
      await store.putPhoto(photo);
    }
    try {
      await mutate(x.id, d => { d.memories.push(normMemory({ title: f.get('title'), note: f.get('note'), date: f.get('date'), rating: f.get('rating'), again: f.has('again'), photoIds: photo ? [photo.id] : [] })); });
    } catch (e) { if (photo) store.deletePhotos([photo.id]).catch(() => {}); throw e; }
    return 'Memória guardada.';
  }, { after: render });
}

function importModal(parsed) {
  const list = parsed.trips.slice(0, 8).map(t => `<li>${esc(t.title)} · ${esc(fmtRange(t.start, t.end))}</li>`).join('') + (parsed.trips.length > 8 ? `<li>e mais ${parsed.trips.length - 8}…</li>` : '');
  const body = `<p class="small">Arquivo com ${plural(parsed.trips.length, 'viagem', 'viagens')} e ${plural(parsed.photos.length, 'foto', 'fotos')}:</p><ul class="small muted" style="margin:0;padding-left:18px">${list}</ul>` +
    (S.trips.length ? `<label class="choice"><input type="radio" name="mode" value="merge" checked><span><b>Mesclar (recomendado)</b><br><span class="small muted">Adiciona o que é novo. Nada existente é apagado; versões diferentes entram como cópia.</span></span></label><label class="choice"><input type="radio" name="mode" value="replace"><span><b>Substituir tudo</b><br><span class="small muted">Apaga as ${plural(S.trips.length, 'viagem atual', 'viagens atuais')} e usa somente o backup.</span></span></label>` : '');
  modal('Importar backup', body, async f => {
    const mode = f.get('mode') === 'replace' ? 'replace' : 'merge';
    if (mode === 'replace' && !confirm('Substituir TODOS os dados atuais pelo backup? Esta ação não pode ser desfeita.')) throw new Error('Importação cancelada. Nada foi alterado.');
    const r = await applyImport(parsed, S.trips, mode);
    await reloadAll();
    store.notify({ type: 'all' });
    if (mode === 'replace') { photoUrls.forEach(u => URL.revokeObjectURL(u)); photoUrls.clear(); S.activeId = byId(parsed.activeId) ? parsed.activeId : null; saveActive(); }
    S.day = ''; S.view = 'home';
    return mode === 'replace' ? `Backup restaurado: ${plural(r.added, 'viagem', 'viagens')}.` :
      `Importado: ${plural(r.added, 'viagem nova', 'viagens novas')}` + (r.copies ? `, ${plural(r.copies, 'cópia', 'cópias')}` : '') + (r.skipped ? `, ${plural(r.skipped, 'já existente ignorada', 'já existentes ignoradas')}` : '') + '.';
  }, { after: render, submitLabel: 'Importar' });
}

// ---------------- ATLAS Connect ----------------
/** Endereço público do app: <meta name="atlas-public-url"> ou o endereço atual (funciona em subpastas, ex.: GitHub Pages). */
function publicBase() {
  const meta = document.querySelector('meta[name="atlas-public-url"]')?.content?.trim();
  return meta && /^https?:\/\//.test(meta) ? appBase(meta) : appBase(location.href);
}
const parseInterests = s => String(s || '').split(',').map(v => v.trim().slice(0, 60)).filter(Boolean).slice(0, 20);

function connectModal() {
  const x = trip(), days = x ? dates(x.start, x.end) : [];
  const day = x && days.includes(S.day) ? S.day : 'all';
  const first = x ? 'planDay' : 'nextTrips';
  const chips = Object.entries(INTENTS).map(([k, [l]]) => `<label class="chip"><input type="radio" name="intent" value="${k}" ${k === first ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('');
  const chk = (n, l, on, extra = '') => `<label class="checkrow"><input type="checkbox" name="${n}" ${on ? 'checked' : ''} ${extra}> ${l}</label>`;
  const body = `<div class="chips" role="radiogroup" aria-label="O que você quer pedir?">${chips}</div>` +
    `<label class="cxq hidden">Sua pergunta<textarea name="question" maxlength="1000" placeholder="Ex.: Onde tomar um bom café perto do roteiro de domingo?"></textarea></label>` +
    more('O que incluir no texto',
      (x && days.length ? select('Dia', 'day', [['all', 'Viagem inteira'], ...days.map(d => [d, `${dayName(d)} · ${fmt(d)}`])], day) : '') +
      (x ? chk('itinerary', 'Roteiro atual', true) + chk('pending', 'Sugestões já salvas', true) : '') +
      chk('visited', 'Destinos já visitados (concluídos e viagens anteriores)', !x) +
      (x ? chk('budget', 'Orçamento e total gasto', false) : '') +
      chk('location', 'Minha localização aproximada (~1 km)', false, 'data-on="cxloc"') +
      field(optional('Interesses'), 'interests', x ? x.interests.join(', ') : '', 'text', 'maxlength="300" placeholder="Ex.: natureza, café, museus"') +
      field(optional('Tempo disponível'), 'timeAvailable', '', 'text', 'maxlength="200" placeholder="Ex.: tarde livre, até 18h"')) +
    `<label>Texto para o ChatGPT<textarea name="out" readonly rows="7" class="cxout"></textarea></label>` +
    `<div class="row wrap"><a class="btn" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Abrir ChatGPT ↗</a>${btn('Colar resposta', 'importSuggestions')}</div>` +
    '<p class="small muted">Nada é enviado automaticamente: copie, cole no ChatGPT e converse normalmente. Hospedagem, gastos detalhados, anotações e memórias nunca entram no texto.</p>';
  S.connectLoc = null;
  modal('Planejar com ChatGPT', body, async f => {
    const text = f.get('out');
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const ta = $('modalform').elements.out;
      ta.focus(); ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
    }
    if (!ok) throw new Error('Não consegui copiar automaticamente. Selecione o texto e copie manualmente.');
    const ints = parseInterests(f.get('interests'));
    if (x && byId(x.id) && ints.join() !== byId(x.id).interests.join()) await mutate(x.id, d => { d.interests = ints; }).catch(() => {});
    return 'Texto copiado. Cole no ChatGPT.';
  }, { kind: 'connect', keepOpen: true, submitLabel: 'Copiar texto', cancelLabel: 'Fechar', extra: navigator.share ? btn('Compartilhar', 'connectShare') : '' });
  refreshConnect();
}
function connectOptions(f) {
  const g = n => f.elements[n];
  return {
    intent: f.querySelector('input[name=intent]:checked')?.value, question: g('question')?.value, day: g('day')?.value || 'all',
    include: { itinerary: !!g('itinerary')?.checked, pending: !!g('pending')?.checked, visited: !!g('visited')?.checked, budget: !!g('budget')?.checked, location: !!g('location')?.checked },
    interests: parseInterests(g('interests')?.value).join(', '), timeAvailable: g('timeAvailable')?.value, location: S.connectLoc,
    today: fmtFull(todayISO()), appUrl: publicBase(),
  };
}
function refreshConnect() {
  const f = $('modalform');
  if (!f || f.dataset.kind !== 'connect') return;
  const o = connectOptions(f);
  f.querySelector('.cxq').classList.toggle('hidden', o.intent !== 'custom');
  f.elements.out.value = buildPrompt(trip(), S.trips, o);
}
async function connectLocation(input) {
  if (!input.checked) { S.connectLoc = null; refreshConnect(); return; }
  try {
    const pos = await getPosition();
    S.connectLoc = { lat: Math.round(pos.coords.latitude * 100) / 100, lng: Math.round(pos.coords.longitude * 100) / 100 };
  } catch (e) { input.checked = false; S.connectLoc = null; refreshConnect(); throw e; }
  refreshConnect();
}
function getPosition() {
  if (!navigator.geolocation) return Promise.reject(new Error('Localização indisponível neste navegador.'));
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, () => rej(new Error('Não foi possível obter sua localização (permissão negada ou sinal fraco).')), { timeout: 10000, maximumAge: 120000 }));
}
async function shareConnect() {
  const text = $('modalform')?.elements.out?.value;
  if (!text || !navigator.share) return;
  try { await navigator.share({ title: 'ATLAS — contexto da viagem', text }); } catch (e) { if (e?.name !== 'AbortError') throw new Error('Não foi possível compartilhar. Use “Copiar texto”.'); }
}
async function locate() {
  const pos = await getPosition();
  S.myLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  render();
  toast('Mapa centralizado na sua localização.');
}

/** Lê "#import=…" (na abertura ou com o app aberto). O fragmento é removido antes de tudo. */
async function checkHash() {
  const raw = hashPayload(location.hash);
  if (raw === null) return;
  history.replaceState(null, '', location.pathname + location.search);
  await openConnect(await decodePayload(raw));
}
/**
 * Abre a prévia a partir do objeto recebido (link, JSON colado ou arquivo).
 * O pacote fica guardado (IndexedDB, nunca no cache) até ser importado ou cancelado:
 * se o app recarregar ou atualizar no meio da prévia, ele oferece "Revisar" — sem importar sozinho.
 */
async function openConnect(raw) {
  const parsed = parseConnect(raw);
  const seen = parsed.id ? ((await store.getMeta('connectSeen').catch(() => null)) || {})[parsed.id] : null;
  await store.setMeta('pendingImport', { data: raw, at: new Date().toISOString() }).catch(() => {});
  if ($('modal').open) $('modal').close();
  connectPreview(parsed, seen, raw);
}
const clearPending = () => store.setMeta('pendingImport', null).catch(() => {});
async function offerPending() {
  const p = await store.getMeta('pendingImport').catch(() => null);
  if (!p?.data) return;
  if (Date.now() - Date.parse(p.at) > 864e5) { clearPending(); return; }
  if ($('modal').open) return;
  toast('Há sugestões do ChatGPT ainda não importadas.', { action: { label: 'Revisar', fn: () => guard(() => openConnect(p.data)) } });
}
function connectPreview(parsed, seen, raw) {
  S.cx = { parsed, seen, raw };
  const def = matchTrip(parsed.trip, S.trips);
  const hintName = parsed.trip.title || 'Sugestões do ChatGPT';
  const opts = [...(def === '' ? [['', 'Escolha a viagem…']] : []), ...[...sortedPlanning(), ...sortedPast()].map(t => [t.id, `${t.title} · ${fmtRange(t.start, t.end)}`]), ['new', `＋ Nova viagem: ${hintName}`]];
  const n = parsed.items.length, r = parsed.reschedules.length;
  const body = `<p class="small muted">Recebido de ${esc(parsed.source)} · ${plural(n, 'sugestão', 'sugestões')}${r ? ` · ${plural(r, 'proposta de horário', 'propostas de horário')}` : ''}. Nada foi salvo ainda.</p>` +
    (parsed.invalid ? `<div class="note">${plural(parsed.invalid, 'item inválido foi ignorado', 'itens inválidos foram ignorados')}.</div>` : '') +
    (seen ? `<div class="note" id="cxseen">Este pacote já foi importado em ${esc(fmtFull(isoDate(new Date(seen))))}. Os itens vieram desmarcados para evitar duplicação.</div>` : '') +
    select('Viagem de destino', 'target', opts, def).replace('<select ', '<select data-on="cxtarget" ') +
    (n ? `<label class="checkrow"><input type="checkbox" data-on="cxall" ${seen ? '' : 'checked'}> Selecionar todas as sugestões</label>` : '') +
    (isIOS() && !isStandalone() ? `<div class="note">Usa o ATLAS instalado na tela de início? No iPhone ele guarda dados separados do Safari. ${btn('Copiar para o app instalado', 'cxCopy', 'sm')}</div>` : '') +
    '<div id="cxitems" class="cxlist"></div>';
  modal('Sugestões recebidas', body, submitConnect, { submitLabel: 'Importar selecionados', after: render, kind: 'cxpreview' });
  renderCxItems(true);
}
function renderCxItems(initial = false) {
  const f = $('modalform');
  if (!f || f.dataset.kind !== 'cxpreview' || !S.cx) return;
  const { parsed, seen } = S.cx, targetId = f.elements.target.value;
  const t = targetId === 'new' ? normTrip({ title: parsed.trip.title || 'Sugestões do ChatGPT', start: parsed.trip.start || null, end: parsed.trip.end || null }) : byId(targetId) || null;
  const prev = initial ? null : new Map([...f.querySelectorAll('input[name=pick],input[name=resched]')].map(c => [c.value, c.checked]));
  const days = t ? dates(t.start, t.end) : [];
  const existing = t ? [...t.places, ...allItems(t)] : [], fromPackage = [];
  const html = parsed.items.map(it => {
    const p = it.item, dup = findDuplicate(p, [...existing, ...fromPackage]);
    fromPackage.push(p);
    const strong = dup?.level === 'strong', checked = prev ? prev.get(it.key) ?? !strong : !seen && !strong;
    const where = !dup ? '' : t && t.places.includes(dup.match) ? 'em Explorar' : t && existing.includes(dup.match) ? 'no roteiro' : 'neste pacote';
    const destOpts = [['explore', 'Explorar (sugestões)'], ['none', 'Roteiro · Sem dia'], ...days.map(d => [d, `Roteiro · ${dayName(d)}, ${fmt(d)}`])];
    const cur = prev ? f.elements['dest_' + it.key]?.value : null;
    const dest = destOpts.some(o => o[0] === cur) ? cur : it.type === 'activity' ? (days.includes(it.day) ? it.day : 'none') : 'explore';
    const meta = [p.cost > 0 ? money(p.cost, p.currency) + (it.perGroup ? ' (grupo)' : '/pessoa') : p.cost === 0 ? 'Gratuito' : '', duration(p.durationMin) && '⏱ ' + duration(p.durationMin),
      (it.day || it.time) && 'Sugerido: ' + [it.day && fmt(it.day), it.time].filter(Boolean).join(' '), p.place, hasCoordsItem(p) ? 'com coordenadas' : ''].filter(Boolean).join(' · ');
    const src = [p.source && 'Fonte: ' + p.source, p.verifiedAt && 'verificado em ' + fmtFull(p.verifiedAt)].filter(Boolean).join(' · ');
    return `<div class="cxitem"><label class="cxpick"><input type="checkbox" name="pick" value="${it.key}" ${checked ? 'checked' : ''}><span class="grow cxbody"><span class="eyebrow">${CATEGORIES[p.cat][0]}${it.type === 'activity' ? ' · atividade' : ''}</span><b class="cxtitle">${esc(p.title)}</b>${p.note ? `<span class="small muted">${esc(p.note)}</span>` : ''}${meta ? `<span class="small">${esc(meta)}</span>` : ''}${src ? `<span class="small muted">${esc(src)}</span>` : ''}${dup ? `<span class="pill ${strong ? 'warn' : 'provisional'} cxdup">${strong ? 'Já existe' : 'Parecido com'}: “${esc(dup.match.title)}” ${where}</span>` : ''}</span></label>${select('Adicionar em', 'dest_' + it.key, destOpts, dest)}</div>`;
  }).join('');
  const rs = parsed.reschedules.map(r => {
    const m = t ? findRescheduleTarget(t, r.ref) : null, ok = !!m && !m.ambiguous && m.item.status !== 'done';
    const status = !t ? 'Escolha a viagem para localizar a atividade.' : !m ? 'Atividade não encontrada nesta viagem.' : m.ambiguous ? 'Mais de uma atividade com esse nome; ajuste manualmente.' : m.item.status === 'done' ? 'Atividade concluída: não será alterada.' : '';
    const from = ok ? `${m.key === 'none' ? 'Sem dia' : fmt(m.key)} ${m.item.time || 'sem horário'}` : '', to = [r.day && fmt(r.day), r.time].filter(Boolean).join(' ');
    return `<div class="cxitem"><label class="cxpick"><input type="checkbox" name="resched" value="${r.key}" ${ok ? '' : 'disabled'} ${ok && prev?.get(r.key) ? 'checked' : ''}><span class="grow cxbody"><span class="eyebrow">Proposta de horário · opcional</span><b class="cxtitle">${esc(r.ref.title)}</b><span class="small">${ok ? `${esc(from)} → ${esc(to)}` : esc(status)}</span>${r.reason ? `<span class="small muted">${esc(r.reason)}</span>` : ''}</span></label></div>`;
  }).join('');
  $('cxitems').innerHTML = html + rs;
}
async function submitConnect(f) {
  const { parsed } = S.cx, target = f.get('target');
  if (!target) throw new Error('Escolha a viagem de destino.');
  const picks = f.getAll('pick'), resched = f.getAll('resched');
  if (!picks.length && !resched.length) throw new Error('Selecione ao menos um item.');
  const choices = { items: Object.fromEntries(picks.map(k => [k, f.get('dest_' + k) || 'explore'])), reschedules: resched };
  let r, tripId;
  if (target === 'new') {
    const t = normTrip({ title: parsed.trip.title || 'Sugestões do ChatGPT', city: parsed.trip.city, start: parsed.trip.start || null, end: parsed.trip.end || null });
    r = applyConnect(t, parsed, choices);
    await createTrip(t);
    tripId = t.id;
  } else {
    if (!byId(target)) throw new Error('Viagem não encontrada. Recarregue a página.');
    r = await mutate(target, d => applyConnect(d, parsed, choices));
    tripId = target;
  }
  if (parsed.id) {
    const seen = (await store.getMeta('connectSeen').catch(() => null)) || {};
    seen[parsed.id] = new Date().toISOString();
    const keys = Object.keys(seen);
    if (keys.length > 200) delete seen[keys[0]];
    await store.setMeta('connectSeen', seen).catch(() => {});
  }
  S.activeId = tripId; S.day = ''; S.cx = null;
  clearPending();
  saveActive();
  S.view = r.itinerary || r.moved ? 'itinerary' : 'explore';
  const parts = [r.explore && plural(r.explore, 'sugestão em Explorar', 'sugestões em Explorar'), r.itinerary && plural(r.itinerary, 'item no roteiro', 'itens no roteiro'), r.moved && plural(r.moved, 'horário alterado', 'horários alterados')].filter(Boolean);
  return `Importado para “${byId(tripId).title}”: ${parts.join(', ') || 'nada alterado'}.`;
}

// ---------------- ações ----------------
async function deleteItem(listKey, id, msg) {
  const x = trip();
  let idx = -1, item = null;
  await mutate(x.id, d => {
    const l = getList(d, listKey);
    idx = l.findIndex(q => q.id === id);
    if (idx < 0) throw new Error('Item não encontrado.');
    [item] = l.splice(idx, 1);
  });
  render();
  const photos = item.photoIds || [];
  toast(msg, {
    undo: () => guard(async () => {
      await mutate(x.id, d => { const l = getList(d, listKey, true); if (!l.some(q => q.id === item.id)) l.splice(Math.min(idx, l.length), 0, item); });
      render();
      toast('Restaurado.');
    }),
    onExpire: photos.length ? () => { store.deletePhotos(photos).catch(() => {}); dropPhotoUrls(photos); } : null,
  });
}
async function toggleDone(id) {
  const x = trip(), key = currentKey();
  await mutate(x.id, d => { const e = getList(d, key).find(q => q.id === id); if (e) e.status = e.status === 'done' ? 'planned' : 'done'; });
  render();
}
async function moveEvent(id, delta) {
  const x = trip(), key = currentKey();
  await mutate(x.id, d => {
    const es = getList(d, key), i = es.findIndex(e => e.id === id), j = i + delta;
    if (i >= 0 && j >= 0 && j < es.length) [es[i], es[j]] = [es[j], es[i]];
  });
  render();
}
async function addToItinerary(placeId) {
  const x = trip(), p = x.places.find(q => q.id === placeId);
  if (!p) return;
  const key = p.suggestedDay && dates(x.start, x.end).includes(p.suggestedDay) ? p.suggestedDay : currentKey();
  const item = normItem({ ...p, id: uid(), status: 'planned', fromPlaceId: p.id, time: p.suggestedTime || '' });
  await mutate(x.id, d => { insertByTime(getList(d, key, true), item); });
  S.day = key;
  render();
  toast(`“${p.title}” adicionado a ${dayLabel(key)}.`, {
    undo: () => guard(async () => {
      await mutate(x.id, d => { const l = getList(d, key), i = l.findIndex(q => q.id === item.id); if (i >= 0) l.splice(i, 1); });
      render();
      toast('Desfeito.');
    }),
  });
}
async function finishTrip() {
  const x = trip();
  if (!confirm('Marcar esta viagem como realizada? Você ainda pode editar os dados.')) return;
  await mutate(x.id, d => { d.status = 'past'; });
  render();
  toast('Viagem marcada como realizada.');
}
async function deleteTrip(id) {
  const x = byId(id);
  if (!x) return;
  if (!confirm(`Excluir “${x.title}” com roteiro, gastos, memórias e fotos? Esta ação não pode ser desfeita. Se quiser, exporte um backup antes.`)) return;
  await store.deleteTrip(id);
  dropPhotoUrls(tripPhotoIds(x));
  S.trips = S.trips.filter(t => t.id !== id);
  store.notify({ type: 'trip', id });
  if (S.activeId === id) { S.activeId = nextTrip()?.id || sortedPast()[0]?.id || null; saveActive(); }
  $('modal').close();
  S.view = 'home';
  render();
  toast('Viagem excluída.');
}
async function exportBackup() {
  const payload = await buildBackup(S.activeId);
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = backupFileName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  S.meta = { lastBackupAt: new Date().toISOString(), changes: 0 };
  await store.setMeta('backup', S.meta).catch(() => {});
  render();
  toast('Backup exportado. Guarde o arquivo em local seguro.');
}

const ACTIONS = {
  go: d => go(d.v),
  openTrip: d => openTrip(d.id, d.v),
  newTrip: d => tripModal(d.past === '1'),
  editTrip: d => tripModal(false, d.id),
  deleteTrip: d => deleteTrip(d.id),
  day: d => { S.day = d.d; render(); },
  addEvent: () => eventModal(),
  editEvent: d => eventModal(d.id),
  deleteEvent: d => { $('modal').close(); return deleteItem(currentKey(), d.id, 'Atividade excluída.'); },
  toggleDone: d => toggleDone(d.id),
  move: d => moveEvent(d.id, Number(d.d)),
  addToItinerary: d => addToItinerary(d.id),
  newPlace: () => placeModal(),
  editPlace: d => placeModal(d.id),
  deletePlace: d => { $('modal').close(); return deleteItem('places', d.id, 'Sugestão excluída.'); },
  importSuggestions: () => suggestModal(),
  newExpense: () => expenseModal(),
  deleteExpense: d => deleteItem('expenses', d.id, 'Despesa excluída.'),
  editExpense: d => expenseModal(d.id),
  deleteExpenseModal: d => { $('modal').close(); return deleteItem('expenses', d.id, 'Despesa excluída.'); },
  connect: () => connectModal(),
  connectShare: () => shareConnect(),
  locate: () => locate(),
  newMemory: () => memoryModal(),
  deleteMemory: d => deleteItem('memories', d.id, 'Memória excluída.'),
  finishTrip: () => finishTrip(),
  export: () => exportBackup(),
  import: () => $('importfile').click(),
  closeModal: () => { if ($('modalform')?.dataset.kind === 'cxpreview') clearPending(); $('modal').close(); },
  cxCopy: async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(S.cx.raw)); } catch { throw new Error('Não consegui copiar. Volte ao ChatGPT e copie a resposta de lá.'); }
    toast('Copiado. No app instalado, abra Explorar → Colar resposta.');
  },
  applyUpdate: () => {
    if ($('modal').open) throw new Error('Conclua ou feche o formulário aberto antes de atualizar.');
    if (applyUpdate()) toast('Atualizando o ATLAS…');
  },
  dismissUpdate: () => { S.updateDismissed = true; netUI(); },
  install: async () => { if (await promptInstall()) toast('ATLAS instalado.'); render(); },
  installHelp: () => installHelp(),
  installDismiss: () => { S.installDismissed = true; store.setMeta('installDismissed', true).catch(() => {}); render(); },
};
const NEEDS_TRIP = new Set(['addEvent', 'editEvent', 'deleteEvent', 'toggleDone', 'move', 'addToItinerary', 'newPlace', 'editPlace', 'deletePlace', 'newExpense', 'deleteExpense', 'editExpense', 'deleteExpenseModal', 'locate', 'newMemory', 'deleteMemory', 'finishTrip']);

function bindEvents() {
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (a && !isOnline() && new URL(a.href, location.href).origin !== location.origin) {
      e.preventDefault();
      toast('Sem conexão: este link precisa de internet.', { error: true });
      return;
    }
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const act = el.dataset.act, fn = Object.hasOwn(ACTIONS, act) ? ACTIONS[act] : null;
    if (!fn) return;
    e.preventDefault();
    if (NEEDS_TRIP.has(act) && !trip()) return;
    guard(() => fn({ ...el.dataset }));
  });
  document.addEventListener('input', e => { if (e.target.dataset?.on === 'search') { S.search = e.target.value; renderPlaces(); } });
  document.addEventListener('change', e => {
    const on = e.target.dataset?.on;
    if (on === 'filter') { S.filter = e.target.value; renderPlaces(); }
    else if (on === 'showplaces') { S.showPlaces = e.target.checked; render(); }
    else if (on === 'cxall') document.querySelectorAll('#modalform input[name=pick]:not(:disabled)').forEach(c => { c.checked = e.target.checked; });
    else if (on === 'cxtarget') renderCxItems();
    else if (on === 'cxloc') guard(() => connectLocation(e.target));
    if (e.target.closest?.('form[data-kind=connect]')) refreshConnect();
  });
  document.addEventListener('input', e => { if (e.target.closest?.('form[data-kind=connect]')) refreshConnect(); });
  window.addEventListener('hashchange', () => guard(checkHash));
  $('modal').addEventListener('close', () => { if (S.stale) render(); });
  $('modal').addEventListener('cancel', () => { if ($('modalform')?.dataset.kind === 'cxpreview') clearPending(); });
  $('importfile').addEventListener('change', e => guard(async () => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) throw new Error('Arquivo grande demais para importar.');
    let json;
    try { json = JSON.parse(await file.text()); } catch { throw new Error('Arquivo inválido: não é um JSON do ATLAS.'); }
    if (json && json.schema === 'atlas.connect') return openConnect(json);
    importModal(parseBackup(json));
  }));
  store.onRemote(msg => guard(async () => {
    if (msg?.type === 'trip' && typeof msg.id === 'string') {
      const t = await store.getTrip(msg.id);
      if (t) { const n = normTrip(t), i = S.trips.findIndex(x => x.id === n.id); if (i >= 0) S.trips[i] = n; else S.trips.push(n); }
      else S.trips = S.trips.filter(x => x.id !== msg.id);
    } else if (msg?.type === 'all') await reloadAll();
    else return;
    if ($('modal').open) S.stale = true;
    else render();
  }));
}

async function init() {
  bindEvents();
  initPWA(() => { netUI(); if (!$('modal').open && (S.view === 'home' || S.view === 'map')) render(); });
  try {
    await store.open();
  } catch (e) {
    $('app').innerHTML = `<div class="panel fatal"><h2>Não foi possível abrir seus dados.</h2><p class="muted small" style="margin-top:8px">${esc(e.message)}</p></div>`;
    document.documentElement.dataset.ready = '1';
    return;
  }
  let msg = null, msgError = false;
  try {
    if (!(await store.getAllTrips()).length && !(await store.getMeta('migratedV1'))) {
      const r = await migrateLegacy();
      if (r) msg = `Dados do protótipo migrados: ${plural(r.trips.length, 'viagem', 'viagens')}. A cópia antiga foi mantida.`;
    }
  } catch {
    msg = 'Não foi possível migrar os dados antigos. Use “Importar” com um backup.';
    msgError = true;
  }
  await reloadAll();
  S.activeId = (await store.getMeta('activeTripId').catch(() => null)) || null;
  const b = await store.getMeta('backup').catch(() => null);
  if (b && typeof b === 'object') S.meta = { lastBackupAt: typeof b.lastBackupAt === 'string' ? b.lastBackupAt : null, changes: Number(b.changes) || 0 };
  S.installDismissed = (await store.getMeta('installDismissed').catch(() => false)) === true;
  render();
  if (msg) toast(msg, { error: msgError });
  netUI();
  await guard(checkHash);
  await guard(offerPending);
  document.documentElement.dataset.ready = '1';
  cleanupOrphans();
}

init();
