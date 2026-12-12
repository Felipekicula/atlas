// ATLAS — estado, navegação, telas e ações.
// Todo texto do usuário passa por esc(); ações usam data-act (sem onclick inline).
import { uid, esc, todayISO, isoDate, dates, fmt, fmtFull, fmtRange, dayName, money, isValidDate, insertByTime, normText, parseDate } from './util.js';
import { CATEGORIES, normTrip, normItem, normMemory, rebucketDays, allItems, tripPhotoIds, parseBackup, parseMapsLink, parseSuggestions, DEFAULT_TRAVELER_NAMES, DEFAULT_PEOPLE } from './model.js';
import { summarize, travelerTotals, settlement, needsReview, addExpense, updateExpense, setBudget, setTravelerCount, renameTraveler, travelerName } from './finance.js';
import { parseMoney, formatCents, centsToInput } from './money.js';
import { financeUI, defaultFinState, finQuality } from './finance-ui.js';
import { travelUI } from './travel-ui.js';
import { archiveUI, defaultArchState } from './archive-ui.js';
import { travelDay, timeConflicts } from './journey.js';
import { exploreUI, defaultDiscState } from './explore-ui.js';
import { normLibrary } from './library.js';
import * as store from './store.js';
import { $, ico, btn, data, toast, modal, field, moneyField, area, select, optional, more, compressImage, setModalHooks, requestCloseModal, confirmDiscard, installSheetDrag, conflictAlert } from './ui.js';
import { maplink, itemLink, itemQuery, routeStops, routeURL, routeChunks, initMap, initHistoryMap, hasCoordsItem } from './maps.js';
import { INTENTS, buildPrompt, appBase, hashPayload, decodePayload, parseConnect, readPasted, matchTrip, findDuplicate, findRescheduleTarget, applyConnect } from './connect.js';
import { buildBackup, backupFileName, applyImport, migrateLegacy, buildPreMigrationBackup, buildLegacyBackup } from './backup.js';
import { syncUI } from './sync-ui.js';
import { SYNC_CONFIG } from './sync-config.js';
import { initPWA, pwa, isStandalone, isIOS, isOnline, promptInstall, applyUpdate, browserKind } from './pwa.js';

const S = { disc: defaultDiscState(), library: normLibrary(null), arch: defaultArchState(), keptLate: new Set(), travelDay: '', travelTrip: '', fin: defaultFinState(), travelerNames: DEFAULT_TRAVELER_NAMES, snapshot: false, dataIssues: null, reorder: false, trips: [], activeId: null, view: 'home', day: '', filter: 'all', search: '', leaf: null, stale: false, meta: { lastBackupAt: null, changes: 0 }, persistAsked: false, showPlaces: true, myLoc: null, connectLoc: null, updateDismissed: false };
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
  SY.changed(id); // 0.7.0: viagem compartilhada → envia depois de alguns instantes (se houver conta e rede)
  S.meta.changes++;
  store.setMeta('backup', S.meta).catch(() => {});
  if (!S.persistAsked) { S.persistAsked = true; store.requestPersist(); }
}
const norm = t => normTrip(t, { travelerNames: S.travelerNames });
async function reloadAll() {
  S.trips = (await store.getAllTrips()).map(norm);
  S.library = normLibrary(await store.getMeta('library').catch(() => null));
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
    // Fotos citadas pela cópia anterior à V2 também são preservadas (recuperação completa).
    const used = new Set([...S.trips.flatMap(tripPhotoIds), ...(await store.snapshotPhotoIds())]);
    const old = Date.now() - 3600e3;
    const orphans = (await store.getAllPhotos()).filter(p => !used.has(p.id) && Date.parse(p.createdAt || 0) < old).map(p => p.id);
    if (orphans.length) await store.deletePhotos(orphans);
  } catch { /* não crítico */ }
}

// ---------------- navegação ----------------
const MAIN_TABS = [['home', 'Início', 'home'], ['explore', 'Explorar', 'compass'], ['trips', 'Viagens', 'case'], ['archive', 'Acervo', 'archive']];
const TRIP_TABS = [['overview', 'Visão geral', 'info'], ['itinerary', 'Roteiro', 'calendar'], ['map', 'Mapa', 'map'], ['expenses', 'Finanças', 'wallet'], ['memories', 'Memórias', 'camera']];
const TRIP_VIEWS = new Set(TRIP_TABS.map(t => t[0]));
const mainOf = v => (TRIP_VIEWS.has(v) || v === 'travel' ? 'trips' : v === 'settings' ? 'archive' : v);
const inTrip = v => TRIP_VIEWS.has(v) || v === 'travel';
/** Créditos exibidos em Configurações → Créditos e licenças (Fase G2). */
const CREDITS = [
  ['Mapas', '© colaboradores do OpenStreetMap — dados sob a licença ODbL', 'https://www.openstreetmap.org/copyright'],
  ['Biblioteca de mapas', 'Leaflet 1.9.4 — licença BSD-2-Clause', 'https://leafletjs.com/'],
  ['Lugares salvos em versões anteriores', 'Textos da Wikipedia em português (colaboradores) — CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/deed.pt_BR'],
  ['Imagens desses lugares', 'Wikimedia Commons — autor e licença indicados em cada imagem', 'https://commons.wikimedia.org/'],
  ['Atalhos do Explorar', 'Abrem o Google Maps ou o navegador; o ATLAS não consulta esses serviços', ''],
];
const VIEW_TITLE = Object.fromEntries([...MAIN_TABS, ...TRIP_TABS, ['settings', 'Configurações'], ['travel', 'Modo viagem']].map(t => [t[0], t[1]]));
// Identidade definitiva (D-V2-41): ilustração do gato, a mesma dos ícones do PWA (sem redesenho).
const BRAND_IMG = '<img src="icons/atlas-192.png" alt="" width="40" height="40" decoding="async">';
const tabBtn = (cls, [v, l, i], on) => `<button type="button" class="${cls}${on ? ' active' : ''}" data-act="go" data-v="${v}"${on ? ' aria-current="page"' : ''}>${ico(i)}<span>${l}</span></button>`;
function nav() {
  const x = trip(), main = mainOf(S.view);
  $('mobilenav').innerHTML = MAIN_TABS.map(t => tabBtn('navbtn', t, t[0] === main)).join('');
  $('desktopnav').innerHTML = `<button type="button" class="btn primary full railnew" data-act="newTrip">${ico('plus')} Nova viagem</button>` + MAIN_TABS.map(t => tabBtn('railbtn', t, t[0] === main)).join('') +
    (x ? `<div class="railtrip"><div class="eyebrow">${esc(x.title)}</div>${TRIP_TABS.map(t => tabBtn('railbtn sub', t, t[0] === S.view)).join('')}</div>` : '');
  const bar = $('appbar');
  if (S.view === 'travel' && x) {
    bar.innerHTML = `<button type="button" class="iconbtn" aria-label="Sair do modo viagem" data-act="travelExit">${ico('back')}</button><span class="title">Modo viagem</span><button type="button" class="iconbtn" aria-label="Opções da viagem" data-act="tripMenu">${ico('more')}</button>`;
  } else if (TRIP_VIEWS.has(S.view) && x) {
    bar.innerHTML = `<button type="button" class="iconbtn" aria-label="Voltar para Viagens" data-act="back">${ico('back')}</button><span class="title">${esc(x.title)}</span><button type="button" class="iconbtn" aria-label="Opções da viagem" data-act="tripMenu">${ico('more')}</button>`;
  } else if (S.view === 'settings') {
    bar.innerHTML = `<button type="button" class="iconbtn" aria-label="Voltar para Acervo" data-act="back">${ico('back')}</button><span class="title">Configurações</span>`;
  } else {
    bar.innerHTML = `<div class="brand"><span class="brandmark">${BRAND_IMG}</span><span>ATLAS</span></div><span class="title"></span>${S.view === 'home' ? `<button type="button" class="iconbtn" aria-label="Nova viagem" data-act="newTrip">${ico('plus')}</button>` : ''}<button type="button" class="iconbtn" aria-label="Configurações" data-act="go" data-v="settings">${ico('gear')}</button>`;
  }
}

// Histórico: cada tela e cada painel aberto têm uma entrada, para o botão Voltar do Android (e do navegador)
// fechar o painel ou voltar à tela anterior, sem sair do app.
// Fase D: ao fechar um painel, a entrada dele sai do histórico NA HORA (history.back() chamado dentro do close(),
// não no evento "close", que é assíncrono). Enquanto essa volta não termina (ignorePop > 0), entradas novas
// (outra tela, outro painel) ficam na fila e só são gravadas depois — nada se perde nem é desfeito pela volta.
let ignorePop = 0, closingByPop = false, modalEntry = null, viewQueued = false;
const pending = [];
const viewState = extra => ({ atlas: 1, view: S.view, trip: S.activeId, ...extra });
const push = st => { try { history.pushState(st, ''); } catch { /* sem histórico */ } };
function whenSettled(fn) { if (ignorePop) pending.push(fn); else fn(); }
function pushView() {
  if (!ignorePop) { push(viewState()); return; }
  if (viewQueued) return;
  viewQueued = true;
  pending.push(() => { viewQueued = false; push(viewState()); });
}
function onModalOpened() {
  modalEntry = 'queued';
  whenSettled(() => { if (modalEntry === 'queued') { push(viewState({ modal: 1 })); modalEntry = 'pushed'; } });
}
/** Chamado de forma síncrona sempre que o painel fecha (close() do app, do teste ou do formulário). */
function leaveModalEntry() {
  const had = modalEntry;
  modalEntry = null;
  if (closingByPop) return; // a entrada já saiu pelo botão Voltar
  if (had === 'pushed') { ignorePop++; history.back(); }
}
function onPopState(e) {
  if (ignorePop) {
    ignorePop--;
    if (!ignorePop) pending.splice(0).forEach(f => f());
    return;
  }
  if ($('modal').open) {
    // BUG-001: Voltar com alterações não salvas pede confirmação; se o usuário desistir, o painel fica e a entrada volta.
    if (!confirmDiscard()) { push(viewState({ modal: 1 })); modalEntry = 'pushed'; return; }
    if ($('modalform')?.dataset.kind === 'cxpreview') clearPending();
    closingByPop = true;
    $('modal').close();
    closingByPop = false;
    return;
  }
  const st = e.state;
  if (st?.trip && byId(st.trip)) S.activeId = st.trip;
  S.view = st?.atlas && VIEWS[st.view] ? st.view : 'home';
  if (inTrip(S.view) && !trip()) S.view = 'trips';
  S.reorder = false;
  render();
}
/** Espera o histórico assentar — evita que uma recarga logo após fechar um painel seja cancelada pela volta. */
const historySettled = () => new Promise(r => { let n = 0; const t = () => (!ignorePop || ++n > 40 ? r() : setTimeout(t, 25)); t(); });
/**
 * O fechamento por Esc (nativo) não passa pelo close() do app: trata no evento "close".
 * Os fechamentos pelo close() são contados — o evento "close" deles chega depois (assíncrono) e pode coincidir com
 * um painel NOVO já aberto; sem a contagem, esse evento atrasado apagaria a entrada do painel novo.
 */
let apiCloses = 0;
function onModalClosed() {
  if (apiCloses) { apiCloses--; return; }
  if (modalEntry) leaveModalEntry();
}
function installModalHistory() {
  const m = $('modal'), nativeClose = HTMLDialogElement.prototype.close;
  m.close = function (...args) { if (this.open) { apiCloses++; leaveModalEntry(); } return nativeClose.apply(this, args); };
}

function go(v, { push = true, force = false } = {}) {
  if (!VIEWS[v]) return;
  if (inTrip(v) && !trip()) v = 'trips';
  const changed = v !== S.view || force;
  S.view = v;
  if (v !== 'itinerary') S.reorder = false;
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (push && changed) pushView();
}
function openTrip(id, v = 'itinerary') {
  if (!byId(id)) return;
  S.activeId = id; S.day = ''; S.search = ''; S.filter = 'all'; S.fin = defaultFinState();
  saveActive();
  go(VIEWS[v] ? v : 'itinerary', { force: true });
}
function render() {
  if (S.fatal) return; // tela de erro (ex.: configuração do banco) nunca é substituída
  if (S.leaf) { try { S.leaf.stop(); S.leaf.remove(); } catch { /* mapa já desmontado */ } S.leaf = null; }
  S.stale = false;
  nav();
  const x = trip(), v = S.view;
  $('app').innerHTML = inTrip(v) && !x ? noTrip(v) : VIEWS[v](x);
  document.title = `${VIEW_TITLE[v] || 'ATLAS'}${TRIP_VIEWS.has(v) && x ? ' · ' + x.title : ''} — ATLAS`;
  if (v === 'map' && x) S.leaf = initMap($('leafmap'), getList(x, currentKey()), { places: S.showPlaces ? pendingPlaces(x) : [], myLoc: S.myLoc });
  if (v === 'explore') S.leaf = EXP.afterRender();
  if (S.leaf) $('fallback')?.classList.add('hidden'); // mapa carregado: some o aviso
  if (v === 'archive' && ARC.state().tab === 'places' && $('histmap')) {
    S.leaf = isOnline() ? initHistoryMap($('histmap'), ARC.mapPoints()) : null;
    if (S.leaf) $('histfallback')?.classList.add('hidden');
    else if ($('histfallback')) $('histfallback').innerHTML = `${ico('map')}<p class="small muted">${isOnline() ? 'Mapa indisponível neste navegador.' : 'Sem conexão: o fundo do mapa não carrega offline.'} A lista de lugares visitados continua abaixo.</p>`;
  }
  for (const sel of ['.day.active', '#tripnav .active']) {
    const el = document.querySelector(sel), box = el?.parentElement;
    if (el && box) box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
  }
  hydratePhotos();
}

// ---------------- pedaços de tela ----------------
const page = (title, sub = '') => `<div class="pagehead"><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>`;
function mapAnchor(e, label = 'Mapa') {
  const h = itemLink(e);
  return h ? `<a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(h)}">${ico('pin')} ${label}</a>` : '';
}
const noTrip = v => page(VIEW_TITLE[v] || 'Viagem') + `<div class="empty"><h3>${v === 'explore' ? 'Nenhuma viagem para guardar lugares.' : 'Nenhuma viagem por aqui.'}</h3><p>Crie uma viagem para usar ${v === 'explore' ? 'os lugares salvos' : 'o roteiro, o mapa, as finanças e as memórias'}.</p><div class="row wrap">${btn(ico('plus') + ' Nova viagem', 'newTrip', 'primary')}</div></div>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ART = cls => `<svg ${cls ? `class="${cls}"` : ''} viewBox="0 0 360 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="360" height="240" fill="#24574a"/><circle cx="282" cy="62" r="34" fill="#b3d4bd" opacity=".85"/><path d="M0 150 70 92l52 40 66-62 74 66 48-34 50 40v98H0z" fill="#3d6f5c"/><path d="M0 182c60-30 120-6 180-24s120-18 180 4v78H0z" fill="#1d4a3e"/><path d="M0 214c80-14 170 10 360-8v34H0z" fill="#173e35"/></svg>`;
const cover = (x, cls = '') => (x.coverPhotoId ? `<img ${cls ? `class="${cls}"` : ''} alt="" data-photo="${esc(x.coverPhotoId)}">` : ART(cls));
const statusLabel = x => (isPast(x) ? 'Realizada' : ongoing(x) ? 'Em andamento' : x.start ? 'Próxima' : 'Em planejamento');
const tripMeta = x => `${fmtRange(x.start, x.end)} · ${plural(x.people, 'viajante', 'viajantes')}`;
function heroDates(x) {
  if (!x.start) return 'Datas a definir';
  return x.start.slice(0, 4) === x.end.slice(0, 4) ? `${fmt(x.start)} — ${fmt(x.end)} · ${x.start.slice(0, 4)}` : `${fmtFull(x.start)} — ${fmtFull(x.end)}`;
}
const CHEV = '<svg class="ico chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
function tripCard(x) {
  return `<button type="button" class="tripcard" ${data({ act: 'openTrip', id: x.id, v: isPast(x) ? 'memories' : 'overview' })}><span class="thumb">${cover(x)}</span><span class="body"><span class="eyebrow">${statusLabel(x)}</span><strong class="cardtitle">${esc(x.title)}</strong><span class="small muted">${esc(tripMeta(x))}</span></span>${CHEV}</button>`;
}
function tripTop(x) {
  return `<header class="triphead"><span class="thumb">${cover(x)}</span><div class="grow"><div class="eyebrow">${statusLabel(x)}</div><h1>${esc(x.title)}</h1><div class="sub">${esc(tripMeta(x))}</div></div></header>` +
    `<nav class="triptabs" id="tripnav" aria-label="Seções da viagem">${TRIP_TABS.map(([v, l, i]) => `<button type="button" class="${S.view === v ? 'active' : ''}" data-act="go" data-v="${v}"${S.view === v ? ' aria-current="page"' : ''}>${ico(i)}<span>${l}</span>${v === 'expenses' && finQuality(x).review ? '<span class="dotbadge sm" aria-hidden="true"></span>' : ''}</button>`).join('')}</nav>`;
}
const quick = (i, l, act, d = {}) => `<button type="button" class="quick" ${data({ act, ...d })}><span class="tile">${ico(i)}</span>${l}</button>`;
/**
 * Cartão de instalação (BUG-002, 0.5.3): permanente em Início sempre que o ATLAS roda no navegador (some só no modo
 * instalado). Sem "Agora não": cancelar a instalação nunca remove a opção. Texto em largura total e botão grande.
 */
const installButton = (id = '') => `<button type="button" class="btn primary installbtn" data-act="install"${id ? ` id="${id}"` : ''}>${ico('download')} Instalar ATLAS</button>`;
function installRow() {
  if (isStandalone()) return '';
  return `<div class="card section installcard" id="installrow"><div class="installhead"><span class="tile appicon"><img src="icons/atlas-192.png" alt="" width="44" height="44"></span><h3>Instalar o ATLAS</h3></div><p class="small muted">Abre como app, em tela cheia, e funciona sem internet depois da primeira abertura.</p>${installButton()}</div>`;
}
/** Configurações: a mesma opção de instalar, ou a confirmação de que já está rodando como app. */
function installSettings() {
  return `<section class="section" id="installsettings"><div class="sectionhead"><h2>Aplicativo</h2></div><div class="card">` +
    (isStandalone() ? `<p class="small">O ATLAS está instalado e aberto como aplicativo.</p>` : `<p class="small muted">Instale para abrir o ATLAS como aplicativo, em tela cheia e sem internet.</p>${installButton('installsettingsbtn')}`) +
    `</div></section>`;
}
function netUI() {
  $('netstatus').classList.toggle('hidden', isOnline());
  $('updatebar').classList.toggle('hidden', !pwa.updateReady || S.updateDismissed);
}
/** Instruções por navegador quando não há prompt nativo disponível (BUG-002). Nunca anuncia instalação concluída. */
const INSTALL_STEPS = {
  'ios-safari': ['No iPhone ou iPad', ['No <b>Safari</b>, toque em <b>Compartilhar</b> (quadrado com seta para cima).', 'Escolha <b>Adicionar à Tela de Início</b>.', 'Toque em <b>Adicionar</b>. O ATLAS aparece como app.']],
  'ios-other': ['No iPhone ou iPad (Chrome, Edge ou Firefox)', ['Com o iOS 16.4 ou mais recente, toque em <b>Compartilhar</b> (na barra de endereço ou no menu do navegador).', 'Escolha <b>Adicionar à Tela de Início</b> e toque em <b>Adicionar</b>.', 'Se a opção não aparecer (iOS anterior ao 16.4), abra este endereço no <b>Safari</b> e faça o mesmo.']],
  samsung: ['No Samsung Internet', ['Toque no ícone de <b>instalação</b> na barra de endereço, se aparecer; ou', 'toque no menu <b>☰</b> (barra inferior) → <b>Adicionar página a</b> → <b>Tela de início</b>.', 'Confirme em <b>Adicionar</b>.']],
  'chrome-android': ['No Chrome', ['Toque no menu <b>⋮</b> (canto superior direito).', 'Escolha <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b> → <b>Instalar</b>).']],
  'edge-android': ['No Edge', ['Toque no menu <b>…</b> (barra inferior).', 'Escolha <b>Adicionar ao telefone</b> ou <b>Instalar app</b>.']],
  'opera-android': ['No Opera', ['Toque no menu <b>⋮</b>.', 'Escolha <b>Adicionar a…</b> → <b>Tela inicial</b>.']],
  'firefox-android': ['No Firefox', ['Toque no menu <b>⋮</b>.', 'Escolha <b>Instalar</b> (ou <b>Adicionar à tela inicial</b>).']],
  'chrome-desktop': ['No Chrome do computador', ['Clique no ícone de <b>instalação</b> no fim da barra de endereço; ou', 'menu <b>⋮</b> → <b>Transmitir, salvar e compartilhar</b> → <b>Instalar página como app</b>.']],
  'edge-desktop': ['No Edge do computador', ['Clique no ícone de <b>instalação</b> na barra de endereço; ou', 'menu <b>…</b> → <b>Aplicativos</b> → <b>Instalar este site como um aplicativo</b>.']],
  'safari-mac': ['No Safari do Mac', ['Menu <b>Arquivo</b> → <b>Adicionar ao Dock</b>.']],
  'firefox-desktop': ['No Firefox do computador', ['O Firefox para computador não instala apps da web.', 'Abra este endereço no <b>Chrome</b>, no <b>Edge</b> ou no <b>Safari</b> para instalar. Seus dados ficam em cada navegador.']],
  other: ['Neste navegador', ['Abra o menu do navegador.', 'Procure <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.', 'Se não existir, abra o endereço no <b>Chrome</b>, no <b>Samsung Internet</b> ou no <b>Safari</b>.']],
};
function installHelp() {
  const kind = browserKind(), [where, steps] = INSTALL_STEPS[kind] || INSTALL_STEPS.other;
  const ios = kind.startsWith('ios');
  modal('Instalar o ATLAS', `<p class="small muted" data-browser="${esc(kind)}">${esc(where)}:</p><ol class="steps">${steps.map(x => `<li>${x}</li>`).join('')}</ol>` +
    `<div class="note">${ios ? 'No iPhone, o app da tela de início guarda os dados separados do Safari. Se você já usa o ATLAS no Safari, exporte um backup aqui e importe no app instalado. Links do ChatGPT costumam abrir no Safari: no app instalado, use <b>Explorar → Colar resposta</b>.' : 'Se o ATLAS já estiver instalado neste aparelho, o navegador pode não oferecer a instalação de novo: abra o ATLAS pelo ícone. Os dados ficam no navegador em que o app foi instalado.'}</div>`,
    async () => false, { submitLabel: 'Entendi', cancelLabel: 'Fechar', kind: 'installhelp' });
}
function backupDue() {
  const { lastBackupAt: lb, changes } = S.meta;
  const age = lb ? (Date.now() - Date.parse(lb)) / 864e5 : Infinity;
  return changes >= 30 || (changes >= 5 && age >= 7);
}
const backupNote = () => (backupDue() ? `<div class="note warn row wrap" id="backupreminder"><span class="grow">Faz tempo que você não exporta um backup. Guarde uma cópia fora deste navegador.</span>${btn('Exportar', 'export', 'sm')}</div>` : '');

/** Próxima atividade de hoje, se a viagem está em andamento. */
function nextActivity(x) {
  if (!ongoing(x)) return null;
  const day = todayISO(), list = x.days[day] || [];
  return { day, e: list.find(i => i.status !== 'done') || null, done: list.filter(i => i.status === 'done').length, total: list.length };
}
function nextCard(x, n) {
  if (!n) return '';
  if (!n.e) return `<div class="card nextcard"><div class="eyebrow">Hoje</div><h3>${n.total ? 'Tudo concluído por hoje.' : 'Nenhuma atividade para hoje.'}</h3><div class="row wrap" style="margin-top:10px">${btn('Abrir roteiro', 'openTrip', 'sm', { id: x.id, v: 'itinerary' })}</div></div>`;
  const link = itemLink(n.e);
  return `<div class="card nextcard"><div class="eyebrow">Próxima atividade · hoje</div><div class="when" style="margin-top:8px">${esc(n.e.time || 'Sem horário')}</div><h3 class="break">${esc(n.e.title)}</h3>${n.e.place ? `<p class="small muted break">${esc(n.e.place)}</p>` : ''}<div class="progress"><span style="width:${n.total ? (n.done / n.total) * 100 : 0}%"></span></div><p class="small muted">${n.done} de ${n.total} concluídas</p><div class="row wrap" style="margin-top:10px">${btn(ico('check') + ' Concluir', 'toggleDone', 'primary', { id: n.e.id, d: n.day, trip: x.id })}${link ? `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(link)}">${ico('nav')} Como chegar</a>` : ''}</div></div>`;
}
/** Resumo financeiro compacto — só com orçamento definido (nunca mostra zero no lugar de "a definir"). */
/** Resumo financeiro compacto — só com orçamento definido (nunca mostra zero no lugar de "a definir"). */
function finCompact(x, link = true) {
  const f = summarize(x), q = finQuality(x);
  if (f.budget === null) return '';
  return `<div class="card fincard"><div class="row between"><div class="grow"><div class="eyebrow">Saldo livre projetado${q.partialTotals ? ' · parcial' : ''}</div><div class="stat ${f.projectedFree < 0 ? 'neg' : ''}">${formatCents(f.projectedFree)}</div></div>${link ? btn(ico('wallet') + ' Finanças', 'openTrip', 'sm soft', { id: x.id, v: 'expenses' }) : ''}</div><div class="stack${f.overBudgetProjected ? ' over' : ''}"><span class="p" style="width:${Math.min(100, (f.paid / Math.max(f.budget, f.projected)) * 100)}%"></span><span class="q" style="width:${Math.min(100, (f.planned / Math.max(f.budget, f.projected)) * 100)}%"></span></div><p class="small muted">${formatCents(f.paid)} pagos · ${formatCents(f.planned)} previstos · orçamento ${formatCents(f.budget)}</p></div>`;
}

// ---------------- telas principais ----------------
function home() {
  const x = nextTrip();
  if (!S.trips.length) {
    return page('Início', 'Planeje, acompanhe e guarde suas viagens.') +
      `<div class="empty"><span class="tile" style="margin:0 auto 12px">${ico('case')}</span><h3>Nenhuma viagem ainda.</h3><p>Crie a primeira viagem: só o nome é obrigatório. Datas, viajantes e orçamento podem vir depois.</p><div class="row wrap">${btn(ico('plus') + ' Nova viagem', 'newTrip', 'primary')}${btn('Registrar viagem anterior', 'newTrip', '', { past: 1 })}</div></div>` + installRow();
  }
  const hero = x
    ? `<section class="hero">${cover(x, 'cover')}<span class="tag">${ongoing(x) ? 'EM ANDAMENTO' : 'PRÓXIMA VIAGEM'}</span><div><h2 class="break">${esc(x.title)}</h2><div class="meta">${esc(heroDates(x))} · ${plural(x.people, 'viajante', 'viajantes')}</div>${ongoing(x) ? `<div class="herobtns">${btn(ico('nav') + ' Modo viagem', 'openTravel', 'light', { id: x.id })}${btn('Abrir viagem ' + ico('arrow'), 'openTrip', 'ghostlight', { id: x.id, v: 'overview' })}</div>` : btn('Continuar planejamento ' + ico('arrow'), 'openTrip', 'light full', { id: x.id, v: 'itinerary' })}</div></section>`
    : `<div class="empty"><h3>Nenhuma viagem planejada.</h3><p>Suas viagens anteriores estão no Acervo.</p><div class="row wrap">${btn(ico('plus') + ' Nova viagem', 'newTrip', 'primary')}</div></div>`;
  const next = x ? nextCard(x, nextActivity(x)) : '', fin = x ? finCompact(x) : '';
  return page(x ? (ongoing(x) ? 'Viagem em andamento' : 'Próxima viagem') : 'Início') + hero +
    (next ? `<div class="section">${next}</div>` : '') +
    (fin ? `<section class="section"><div class="sectionhead"><h2>Orçamento</h2></div>${fin}</section>` : '') +
    `<section class="section"><div class="sectionhead"><h2>Acesso rápido</h2></div><div class="quickgrid">${x ? quick('wallet', 'Registrar gasto', 'quickExpense', { id: x.id }) : ''}${quick('plus', 'Nova viagem', 'newTrip')}${quick('pin', 'Lugares salvos', 'openSaved')}</div></section>` +
    backupNote() + installRow();
}

function trips() {
  const going = S.trips.filter(t => !isPast(t) && ongoing(t));
  const next = sortedPlanning().filter(t => !ongoing(t)), past = sortedPast();
  const sec = (title, list, emptyHtml) => `<section class="section"><div class="sectionhead"><h2>${title}</h2>${list.length ? `<span class="pill">${list.length}</span>` : ''}</div>${list.map(tripCard).join('') || emptyHtml}</section>`;
  return page('Viagens', 'Planejadas, em andamento e realizadas.') +
    `<div class="row wrap">${btn(ico('plus') + ' Nova viagem', 'newTrip', 'primary')}${btn('Registrar viagem anterior', 'newTrip', '', { past: 1 })}${SYNC_CONFIG.url ? btn('Entrar com convite', 'syncJoin') : ''}</div>` +
    (going.length ? sec('Em andamento', going, '') : '') +
    sec('Próximas', next, '<p class="muted small">Nenhuma viagem planejada.</p>') +
    sec('Anteriores', past, `<div class="empty"><h3>Nenhuma viagem anterior.</h3><p>Registre viagens que você já fez para guardar as memórias.</p><div class="row">${btn('Registrar viagem anterior', 'newTrip', '', { past: 1 })}</div></div>`);
}

function backupStatus() {
  const lb = S.meta.lastBackupAt;
  return (lb ? `Último backup em ${fmtFull(isoDate(new Date(lb)))}` : 'Nenhum backup exportado ainda') + (S.meta.changes ? ` · ${plural(S.meta.changes, 'alteração', 'alterações')} desde então` : '');
}
const reviewTrips = () => S.trips.filter(t => FUI.reviewCount(t)).slice(0, 6);
function settings() {
  const n = S.travelerNames, issues = S.dataIssues, cfg = store.resolveDbConfig();
  return page('Configurações', 'Viajantes padrão, dados e backup.') +
    `<section class="section"><div class="sectionhead"><h2>Viajantes padrão</h2></div><form class="card formgrid" data-form="names" id="namesform"><p class="small muted">Usados ao criar novas viagens. As viagens já cadastradas mantêm os nomes que têm (edite-os em cada viagem).</p><label>Primeiro viajante<input name="n0" value="${esc(n[0] || 'Eu')}" maxlength="40" required autocomplete="off" enterkeyhint="next"></label><label>Segundo viajante<input name="n1" value="${esc(n[1] || 'Acompanhante')}" maxlength="40" required autocomplete="off" enterkeyhint="done"></label><button type="submit" class="btn primary">Salvar nomes</button></form></section>` +
    `<section class="section"><div class="sectionhead"><h2>Dados e backup</h2></div><div class="card"><h3>Cópia de segurança</h3><p class="small muted" style="margin-top:4px">Seus dados ficam só neste navegador. Exporte um arquivo para guardar ou levar a outro aparelho.</p><p class="small muted" id="backupstatus" style="margin-top:6px">${esc(backupStatus())}</p><div class="row wrap" style="margin-top:12px">${btn(ico('download') + ' Exportar backup', 'export', 'primary')}${btn(ico('upload') + ' Importar', 'import')}</div></div>` +
    (S.snapshot ? `<div class="card" id="recovery" style="margin-top:10px"><h3>Recuperação</h3><p class="small muted" style="margin:4px 0 12px">Cópia dos dados de antes da atualização de formato (viagens e fotos, valores originais), importável também na versão anterior. O formato da versão anterior é uma exportação parcial: não guarda previsões, divisões, acertos nem categorias.</p><div class="row wrap">${btn('Cópia anterior à atualização', 'exportPre', 'sm')}${btn('Formato da versão anterior (parcial)', 'exportLegacy', 'sm')}</div></div>` : '') +
    (issues?.total ? `<div class="note warn" id="dataissues">A atualização encontrou ${plural(issues.total, 'valor financeiro inválido', 'valores financeiros inválidos')} nos dados antigos. Eles foram preservados para revisão (não viraram zero) e aparecem marcados em Finanças.${reviewTrips().length ? `<div class="row wrap" style="margin-top:8px">${reviewTrips().map(t => btn('Revisar ' + esc(t.title), 'reviewFinance', 'sm', { id: t.id })).join('')}</div>` : ''}</div>` : '') +
    backupNote() + `</section>` +
    `<section class="section"><div class="sectionhead"><h2>ATLAS Connect</h2></div><div class="card"><p class="small muted">Recurso opcional: gera um texto com o contexto da viagem para você colar no ChatGPT e traz as sugestões de volta. Nada é enviado automaticamente.</p><div class="row wrap" style="margin-top:12px">${btn(ico('chat') + ' Planejar com ChatGPT', 'connect', 'sm')}${btn('Colar resposta', 'importSuggestions', 'sm')}</div></div></section>` +
    installSettings() +
    `<section class="section"><div class="sectionhead"><h2>Sobre</h2></div><div class="card small muted"><p>ATLAS ${esc(document.querySelector('meta[name="atlas-version"]')?.content || '')} · sem conta, sem servidor, sem assinatura.</p><p style="margin-top:4px">Banco de dados local: <b>${esc(cfg.name || '—')}</b>${cfg.env === 'homolog' ? ' (homologação)' : ''}.</p></div></section>` +
    `<section class="section"><div class="sectionhead"><h2>Créditos e licenças</h2></div><div class="card small muted credits">${CREDITS.map(([t, d, u]) => `<p><b>${esc(t)}</b>: ${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(d)}</a>` : esc(d)}</p>`).join('')}</div></section>`;
}

function filteredPlaces(x) {
  const q = normText(S.search);
  return x.places.filter(p => (S.filter === 'all' || (S.filter === 'free' && p.cost === 0) || (S.filter === 'connect' && p.origin === 'connect') || p.cat === S.filter) && (!q || normText(`${p.title} ${p.note} ${p.place}`).includes(q)));
}
const priceLabel = p => (p.cost > 0 ? money(p.cost, p.currency) + '/pessoa' : p.cost === 0 ? 'Sem ingresso previsto' : 'Preço a confirmar');
const duration = m => (m ? (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}` : `${m} min`) : '');
const ORIGIN_LABEL = { connect: 'Recebida do ChatGPT', json: 'Importada por JSON', manual: 'Adicionada por você', discovery: 'Encontrada no Explorar' };
function placesHtml(x, ps) {
  const inRoute = new Set(allItems(x).map(i => i.fromPlaceId).filter(Boolean));
  const empty = x.places.length ? 'Nenhum lugar encontrado com esse filtro.' : 'Nenhum lugar salvo ainda. Toque em ＋ Lugar: basta o nome ou um link do Google Maps.';
  const link = (u, l) => (u ? `<a class="small" target="_blank" rel="noopener noreferrer" href="${esc(u)}">${l} ↗</a>` : '');
  return ps.map(p => {
    const meta = [duration(p.durationMin) && '⏱ ' + duration(p.durationMin), p.suggestedTime && 'Sugerido: ' + p.suggestedTime].filter(Boolean).join(' · ');
    const src = [ORIGIN_LABEL[p.origin], p.source && 'Fonte: ' + p.source, p.verifiedAt && 'verificado em ' + fmtFull(p.verifiedAt)].filter(Boolean).join(' · ');
    const inR = inRoute.has(p.id);
    return `<article class="place"><div class="row between"><span class="pill">${CATEGORIES[p.cat][0]}</span>${inR ? '<span class="pill">✓ No roteiro</span>' : ''}</div><h3>${esc(p.title)}</h3>${p.note || p.place ? `<p>${esc(p.note || p.place)}</p>` : ''}${meta ? `<div class="small muted">${esc(meta)}</div>` : ''}<div class="row between"><b class="small">${priceLabel(p)}</b><a class="iconbtn" href="${esc(itemLink(p) || maplink(p.title + ' ' + (x.city || x.title)))}" target="_blank" rel="noopener noreferrer" aria-label="Abrir ${esc(p.title)} no mapa">${ico('pin')}</a></div><div class="placesrc">${esc(src)}${p.infoUrl || p.ticketUrl ? ' ' : ''}${link(p.infoUrl, 'Info')} ${link(p.ticketUrl, 'Ingressos')}</div><div class="actions">${btn(inR ? '＋ Adicionar de novo' : '＋ Adicionar ao roteiro', 'addToItinerary', inR ? 'sm' : 'sm primary', { id: p.id })}${btn('Editar', 'editPlace', 'sm ghost', { id: p.id })}</div></article>`;
  }).join('') || `<div class="empty"><p>${empty}</p></div>`;
}
function renderPlaces() {
  const x = trip();
  if (x && $('placesgrid')) { $('placesgrid').innerHTML = placesHtml(x, filteredPlaces(x)); }
}
/** Sugestões da viagem ativa (lugares cadastrados por você, importados ou recebidos do ChatGPT) — dentro de Explorar › Salvos. */
function tripPlaces(x) {
  const city = x.city || x.title;
  return `<div class="row wrap" style="margin-bottom:10px"><label class="search grow">${ico('search')}<span class="sr">Buscar</span><input type="search" placeholder="Buscar nas sugestões da viagem" value="${esc(S.search)}" data-on="search" aria-label="Buscar lugar" enterkeyhint="search" autocomplete="off"></label>${btn(ico('plus') + ' Lugar', 'newPlace', 'primary')}</div>` +
    `<div class="row wrap" style="margin:0 0 14px"><select class="selectpill" data-on="filter" aria-label="Filtrar categoria"><option value="all">Todas as categorias</option><option value="free" ${S.filter === 'free' ? 'selected' : ''}>Gratuitos / sem ingresso</option><option value="connect" ${S.filter === 'connect' ? 'selected' : ''}>Recebidas do ChatGPT</option>${categories.map(([k, v]) => `<option value="${k}" ${S.filter === k ? 'selected' : ''}>${v}</option>`).join('')}</select>${btn('Importar lista', 'importSuggestions', 'sm ghost')}</div>` +
    `<div id="placesgrid" class="placelist">${placesHtml(x, filteredPlaces(x))}</div>` +
    `<details class="section card"><summary>Outras formas de encontrar lugares</summary><p class="small muted" style="margin:6px 0 12px">Pesquisa no Google Maps (fora do app) ou planejamento opcional com o ChatGPT (texto copiado e colado; nada é enviado automaticamente).</p><div class="row wrap"><a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(maplink('atrações ' + city))}">Atrações no Google Maps ↗</a>${btn(ico('chat') + ' Planejar com ChatGPT', 'connect', 'sm')}${btn('Colar resposta', 'importSuggestions', 'sm')}</div></details>`;
}

// ---------------- telas da viagem ----------------
function planNote(x) {
  if (isPast(x)) return '';
  if (!x.start) return 'Datas a definir. As atividades ficam em “Sem dia” até você escolher as datas.';
  const empty = dates(x.start, x.end).filter(d => !(x.days[d] || []).length).length;
  return empty ? `${plural(empty, 'dia ainda sem atividades', 'dias ainda sem atividades')}.` : 'Todos os dias têm atividades planejadas.';
}
function overview(x) {
  const f = summarize(x), all = allItems(x), done = all.filter(e => e.status === 'done').length, note = planNote(x);
  const stayLink = x.stay && !/a (confirmar|definir)/i.test(x.stay) ? mapAnchor({ place: x.stay }) : '';
  const n = nextActivity(x);
  const td = travelDay(x, todayISO());
  const travelCard = td.phase === 'during'
    ? `<button type="button" class="card travelcta" ${data({ act: 'openTravel', id: x.id })}><span class="tile">${ico('nav')}</span><span class="grow"><strong class="cardtitle">Modo viagem</strong><span class="small muted">Dia ${td.index} de ${td.total} — próxima atividade, gastos de hoje e ações rápidas</span></span>${CHEV}</button>`
    : `<div class="row wrap" style="margin-bottom:12px">${btn(ico('nav') + ' Abrir modo viagem', 'openTravel', 'sm ghost', { id: x.id })}</div>`;
  return tripTop(x) + SY.banner(x) + travelCard +
    `<div class="quickgrid">${quick('plus', 'Atividade', 'addEvent')}${quick('wallet', 'Registrar gasto', 'newExpense')}${quick('camera', 'Memória', 'newMemory')}</div>` +
    `<div class="row wrap" style="margin-top:10px">${btn(ico('pin') + ' Importar lugar do Google Maps', 'importPlace', 'sm', { trip: x.id })}</div>` +
    (n ? `<div class="section">${nextCard(x, n)}</div>` : '') +
    `<section class="section"><div class="sectionhead"><h2>Roteiro</h2>${btn('Abrir ' + ico('chev'), 'go', 'sm ghost', { v: 'itinerary' })}</div><div class="card"><div class="row between"><div><div class="stat">${all.length}</div><div class="small muted">${all.length === 1 ? 'atividade' : 'atividades'} · ${plural(done, 'concluída', 'concluídas')}</div></div>${btn(ico('map') + ' Mapa', 'go', 'sm soft', { v: 'map' })}</div>${note ? `<p class="small muted" style="margin-top:8px">${esc(note)}</p>` : ''}</div></section>` +
    `<section class="section"><div class="sectionhead"><h2>Finanças</h2>${btn('Abrir ' + ico('chev'), 'go', 'sm ghost', { v: 'expenses' })}</div>${f.budget === null ? `<div class="card"><div class="eyebrow">Orçamento do grupo</div><h3 style="margin:6px 0 2px">A definir</h3><p class="small muted">${f.paid ? formatCents(f.paid) + ' pagos até agora.' : 'Nenhum gasto registrado.'}</p><div class="row wrap" style="margin-top:12px">${btn('Definir orçamento', 'editTrip', 'sm', { id: x.id })}</div></div>` : finCompact(x, false)}</section>` +
    `<section class="section"><div class="sectionhead"><h2>Informações</h2><button type="button" class="iconbtn" aria-label="Editar viagem" ${data({ act: 'editTrip', id: x.id })}>${ico('edit')}</button></div><div class="card"><div class="row" style="align-items:flex-start">${ico('bed')}<div class="grow"><b>Hospedagem</b><p class="small muted break">${esc(x.stay || 'A definir')}</p>${stayLink ? `<div style="margin-top:6px">${stayLink}</div>` : ''}</div></div>${x.city ? `<div class="row" style="margin-top:12px">${ico('pin')}<span class="small break">${esc(x.city)}</span></div>` : ''}<div class="row" style="margin-top:12px">${ico('users')}<span class="small break">${esc(x.travelers.map(p => p.name).join(', '))}</span></div>${x.notes ? `<p class="small muted break" style="margin-top:12px">${esc(x.notes)}</p>` : ''}</div></section>`;
}
function dayStrip(x) {
  const cur = currentKey();
  return `<div class="days" role="tablist" aria-label="Dias da viagem">${dayKeys(x).map(k => {
    const on = cur === k;
    if (k === 'none') return `<button type="button" role="tab" aria-selected="${on}" class="day ${on ? 'active' : ''}" data-act="day" data-d="none">Sem dia<b>·</b></button>`;
    const d = parseDate(k), has = (x.days[k] || []).length;
    return `<button type="button" role="tab" aria-selected="${on}" class="day ${on ? 'active' : ''}" data-act="day" data-d="${k}" aria-label="${esc(dayName(k))}, ${fmt(k)}">${esc(d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''))}<b>${d.getDate()}</b>${has ? '<span class="dot"></span>' : ''}</button>`;
  }).join('')}</div>`;
}
const viewSeg = active => `<div class="seg" role="group" aria-label="Visualização do roteiro"><button type="button" class="${active === 'list' ? 'active' : ''}" ${active === 'list' ? 'aria-pressed="true"' : 'data-act="go" data-v="itinerary" aria-pressed="false"'}>Lista</button><button type="button" class="${active === 'map' ? 'active' : ''}" ${active === 'map' ? 'aria-pressed="true"' : 'data-act="go" data-v="map" aria-pressed="false"'}>Mapa</button></div>`;
function eventRow(e, i, n) {
  const done = e.status === 'done';
  return `<div class="event"><div class="time">${esc(e.time || 'Livre')}</div><div class="eventcard ${done ? 'done' : ''}"><button type="button" class="check ${done ? 'done' : ''}" ${data({ act: 'toggleDone', id: e.id })} aria-pressed="${done}" aria-label="${done ? 'Reabrir' : 'Concluir'}: ${esc(e.title)}"><span>${done ? ico('check') : ''}</span></button><button type="button" class="eventmain" ${data({ act: 'eventDetail', id: e.id })} aria-label="Detalhes: ${esc(e.title)}"><span class="grow"><strong class="cardtitle">${esc(e.title)}</strong><small>${esc(e.place || CATEGORIES[e.cat][0])}${e.cost ? ' · ' + money(e.cost) + '/pessoa' : ''}</small></span></button>${S.reorder ? `<span class="reorder"><button type="button" class="iconbtn" ${data({ act: 'move', id: e.id, d: -1 })} aria-label="Mover ${esc(e.title)} para cima" ${i === 0 ? 'disabled' : ''}>${ico('up')}</button><button type="button" class="iconbtn" ${data({ act: 'move', id: e.id, d: 1 })} aria-label="Mover ${esc(e.title)} para baixo" ${i === n - 1 ? 'disabled' : ''}>${ico('down')}</button></span>` : ''}</div></div>`;
}
function itinerary(x) {
  const key = currentKey(), es = getList(x, key), done = es.filter(e => e.status === 'done').length, note = planNote(x);
  return tripTop(x) + dayStrip(x) +
    `<div class="toolbar">${viewSeg('list')}${btn(ico('plus') + ' Atividade', 'addEvent', 'sm primary')}<span class="grow"></span>${es.length > 1 ? `<button type="button" class="btn sm ${S.reorder ? 'soft' : 'ghost'}" data-act="reorder" aria-pressed="${S.reorder}">${ico('sort')} ${S.reorder ? 'Pronto' : 'Reordenar'}</button>` : ''}</div><p class="small muted daysummary">${plural(es.length, 'atividade', 'atividades')} · ${done} concluída${done === 1 ? '' : 's'}</p>` +
    (es.length ? `<div class="timeline">${es.map((e, i) => eventRow(e, i, es.length)).join('')}</div>` : `<div class="empty"><h3>${key === 'none' ? 'Nada sem dia definido.' : 'Um dia em aberto.'}</h3><p>Adicione uma atividade ou escolha um lugar salvo.</p><div class="row wrap">${btn(ico('plus') + ' Adicionar', 'addEvent', 'primary')}${btn('Lugares salvos', 'openSaved', '')}</div></div>`) +
    (es.length ? `<div class="addrow">${btn(ico('plus') + ' Adicionar atividade', 'addEvent', 'soft full')}</div>` : '') +
    (note ? `<div class="note">${esc(note)}</div>` : '');
}
/** Detalhes da atividade (painel): concluir, como chegar, mover, editar e excluir. */
function eventDetail(id) {
  const x = trip(), key = currentKey(), list = getList(x, key), i = list.findIndex(e => e.id === id), e = list[i];
  if (!e) return;
  const link = itemLink(e), done = e.status === 'done';
  const line = (icon, text) => (text ? `<div class="row">${ico(icon)}<span class="grow break">${esc(text)}</span></div>` : '');
  const body = `<div class="detailmeta">${line('clock', `${e.time || 'Sem horário'} · ${key === 'none' ? 'Sem dia definido' : `${dayName(key)}, ${fmt(key)}`}`)}${line(CATEGORIES[e.cat][1], CATEGORIES[e.cat][0] + (done ? ' · concluída' : ''))}${line('pin', e.place)}${e.cost ? line('wallet', money(e.cost) + ' por pessoa (estimativa)') : ''}${e.durationMin ? line('clock', 'Duração: ' + duration(e.durationMin)) : ''}</div>` +
    (e.note ? `<p class="break small" style="white-space:pre-line">${esc(e.note)}</p>` : '') +
    `<div class="row wrap">${link ? `<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(link)}">${ico('nav')} Como chegar</a>` : ''}${e.infoUrl ? `<a class="btn sm ghost" target="_blank" rel="noopener noreferrer" href="${esc(e.infoUrl)}">Info ↗</a>` : ''}${e.ticketUrl ? `<a class="btn sm ghost" target="_blank" rel="noopener noreferrer" href="${esc(e.ticketUrl)}">Ingressos ↗</a>` : ''}</div>` +
    finLinkRow(x, e) +
    `<div class="row wrap"><button type="button" class="btn sm" ${data({ act: 'move', id, d: -1 })} ${i === 0 ? 'disabled' : ''}>${ico('up')} Subir</button><button type="button" class="btn sm" ${data({ act: 'move', id, d: 1 })} ${i === list.length - 1 ? 'disabled' : ''}>${ico('down')} Descer</button>${btn(ico('edit') + ' Editar', 'editEvent', 'sm', { id })}</div>`;
  modal(esc(e.title), body, async () => { await toggleDone(id); return done ? 'Atividade reaberta.' : 'Atividade concluída.'; },
    { submitLabel: done ? 'Reabrir' : 'Concluir', cancelLabel: 'Fechar', kind: 'event', after: render, extra: `<button type="button" class="btn danger" ${data({ act: 'deleteEvent', id })}>Excluir</button>` });
}

/** Gasto ligado à atividade: abre o existente (sem duplicar) ou oferece registrar/prever. */
function finLinkRow(x, e) {
  const linked = x.expenses.filter(q => q.activityId === e.id);
  const list = linked.length ? `<div class="card soft"><div class="eyebrow">Despesas vinculadas (${linked.length})</div>${linked.map(q => `<div class="row between linkedexp"><span class="small grow break"><b>${esc(q.title)}</b> · ${q.invalidAmount ? 'valor inválido' : formatCents(q.cents)} · ${q.status === 'paid' ? 'pago' : 'previsto'}</span>${btn('Ver', 'expenseDetail', 'sm ghost', { id: q.id })}</div>`).join('')}</div>` : '';
  const more = linked.length ? ' outro' : '';
  return list + `<div class="row wrap">${btn(ico('wallet') + ' Registrar' + more + ' gasto', 'expFromActivity', 'sm soft', { id: e.id, mode: 'paid' })}${btn(ico('clock') + ' Prever' + more + ' gasto', 'expFromActivity', 'sm', { id: e.id, mode: 'planned' })}</div>`;
}

/** Sugestões que ainda não estão no roteiro. */
function pendingPlaces(x) {
  const inRoute = new Set(allItems(x).map(i => i.fromPlaceId).filter(Boolean));
  return x.places.filter(p => !inRoute.has(p.id));
}
function mapView(x) {
  const stops = routeStops(getList(x, currentKey())), chunks = routeChunks(stops);
  const pend = pendingPlaces(x), pendNoCoords = pend.filter(p => !hasCoordsItem(p));
  return tripTop(x) + dayStrip(x) + `<div class="toolbar">${viewSeg('map')}<span class="grow"></span>${btn(ico('locate') + ' Minha localização', 'locate', 'sm ghost')}</div>` +
    `<div class="mapcanvas"><div class="mapfallback" id="fallback">${ico('map')}<h3>Mapa do dia</h3><p class="small muted">O mapa usa as coordenadas cadastradas. As demais paradas abrem direto no Google Maps.</p></div><div id="leafmap" class="hidden"></div></div>` +
    (isOnline() ? '' : '<div class="note" id="mapoffline">Sem conexão: o fundo do mapa não carrega offline. A lista de paradas continua disponível; rotas e links do Google Maps precisam de internet.</div>') +
    `<div class="row wrap maptools"><label class="checkrow small"><input type="checkbox" data-on="showplaces" ${S.showPlaces ? 'checked' : ''}> Mostrar lugares salvos no mapa</label></div>` +
    `<div class="note">Pinos: atividades do dia. Círculos laranja: lugares salvos ainda fora do roteiro. A linha tracejada é a <b>sequência planejada</b> (linha reta), não uma rota por ruas — use o Google Maps para navegar. Coordenadas aproximadas.</div>` +
    `<section class="section card"><div class="eyebrow">Sequência planejada</div><h2 style="margin:6px 0">${plural(stops.length, 'parada', 'paradas')}</h2><div class="maplist">${stops.map((e, i) => `<div class="routeitem"><span class="number">${i + 1}</span><div class="grow"><b class="break">${esc(e.title)}</b><div class="small muted break">${esc(itemQuery(e))}${hasCoordsItem(e) ? '' : ' · <i>sem coordenadas</i>'}</div></div>${mapAnchor(e, '↗')}</div>`).join('') || '<p class="muted small">Adicione atividades com endereço no roteiro.</p>'}</div>` +
    chunks.map((part, i) => `<div class="row wrap" style="margin-top:10px"><a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(routeURL(part))}">${ico('route')} ${chunks.length > 1 ? 'Trecho ' + (i + 1) : 'Abrir rota de carro'}</a><a class="btn sm" target="_blank" rel="noopener noreferrer" href="${esc(routeURL(part, 'walking'))}">A pé ↗</a></div>`).join('') +
    (pendNoCoords.length ? `<div class="section"><div class="eyebrow">Sugestões sem coordenadas</div><div class="maplist">${pendNoCoords.map(p => `<div class="routeitem"><div class="grow"><b class="break">${esc(p.title)}</b><div class="small muted break">${esc(p.place || 'Local a confirmar')}</div></div>${mapAnchor(itemLink(p) ? p : { place: p.title + ' ' + (x.city || x.title) }, '↗')}</div>`).join('')}</div></div>` : '') + '</section>';
}

function memories(x) {
  return tripTop(x) +
    `<div class="card row wrap"><div class="grow"><div class="eyebrow">Álbum</div><h2 style="margin:4px 0">${plural(x.memories.length, 'memória', 'memórias')}</h2><p class="small muted">Fotos, avaliações e anotações.</p></div>${btn(ico('plus') + ' Memória', 'newMemory', 'primary')}</div>` +
    `<div class="row wrap" style="margin-top:10px">${isPast(x) ? '<span class="pill">Viagem realizada</span>' : btn('Marcar viagem como realizada', 'finishTrip', 'sm ghost')}</div>` +
    `<section class="section"><div class="gallery">${x.memories.map(m => `<article class="card">${m.photoIds.map(id => `<img class="memorypic" alt="Foto: ${esc(m.title)}" data-photo="${esc(id)}">`).join('')}<div class="eyebrow">${m.date ? fmtFull(m.date) : 'Sem data'}${m.rating ? ' · ' + '★'.repeat(m.rating) : ''}</div><h3 style="margin:6px 0" class="break">${esc(m.title)}</h3>${m.note ? `<p class="muted small break">${esc(m.note)}</p>` : ''}<div class="row between" style="margin-top:8px"><span class="pill">${m.again ? 'Voltaria' : 'Registro pessoal'}</span><button type="button" class="iconbtn" aria-label="Excluir memória ${esc(m.title)}" ${data({ act: 'deleteMemory', id: m.id })}>${ico('trash')}</button></div></article>`).join('') || `<div class="empty"><h3>Nenhuma memória ainda.</h3><p>Guarde uma foto, uma nota ou uma avaliação de qualquer momento da viagem.</p><div class="row">${btn(ico('plus') + ' Memória', 'newMemory', 'primary')}</div></div>`}</div></section>`;
}

/** Opções da viagem (menu ⋯). */
function tripMenu() {
  const x = trip();
  if (!x) return;
  const item = (icon, label, act, d = {}, cls = '') => `<button type="button" class="listrow ${cls}" ${data({ act, ...d })}><span class="tile">${ico(icon)}</span><span class="grow"><strong class="cardtitle">${label}</strong></span></button>`;
  modal(esc(x.title), `<div>${item('edit', 'Editar viagem (datas, viajantes, orçamento)', 'editTrip', { id: x.id })}${SYNC_CONFIG.url ? item('users', 'Compartilhar e sincronizar', 'syncPanel', { id: x.id }) : ''}${item('chat', 'Planejar com ChatGPT', 'connect')}${isPast(x) ? '' : item('check', 'Marcar como realizada', 'finishTrip')}${item('trash', 'Excluir viagem', 'deleteTrip', { id: x.id }, 'neg')}</div>`, async () => false, { submitLabel: '', cancelLabel: 'Fechar', kind: 'menu' });
}

const FUI = financeUI({ S, trip, mutate, render: (...a) => render(...a), deleteItem: (...a) => deleteItem(...a), tripTop: x => tripTop(x), guard: fn => guard(fn), hydrate: () => hydratePhotos() });
const TUI = travelUI({ S, trip, CATEGORIES });
const EXP = exploreUI({
  S, byId: id => byId(id), trip: () => trip(), mutate, render: (...a) => render(...a), toast, guard: fn => guard(fn), isOnline, store,
  tripPlaces: x => tripPlaces(x), openTrip: (id, v) => openTrip(id, v), saveActive: () => saveActive(), goExplore: () => go('explore'),
  planFromActivity: (tripId, actId) => { if (byId(tripId)) { S.activeId = tripId; saveActive(); FUI.actions.expFromActivity({ id: actId, mode: 'planned' }); } },
  touched: () => { S.meta.changes++; store.setMeta('backup', S.meta).catch(() => {}); },
});
const ARC = archiveUI({ S, byId: id => byId(id), mutate, render: (...a) => render(...a), createTrip: t => createTrip(t), norm: t => norm(t), isOnline, cover: (t, c) => cover(t, c), hydrate: () => hydratePhotos(), openTrip: (id, v) => openTrip(id, v), toast, saveLibrary: fn => EXP.saveLibrary(fn) });
const VIEWS = { home, explore: () => EXP.view(), trips, archive: () => ARC.view(), settings, overview, itinerary, map: mapView, expenses: x => FUI.view(x), memories, travel: x => TUI.view(x) };

// ---------------- formulários ----------------
const defaultDate = (x, allowEmpty = false) => {
  const today = todayISO(), ds = dates(x.start, x.end);
  if (!ds.length) return allowEmpty && isPast(x) ? '' : today;
  if (ds.includes(today)) return today;
  return ds.includes(S.day) ? S.day : ds[0];
};

/** Campos de nome dos viajantes (os nomes digitados são mantidos quando a quantidade muda). */
function travelerNameFields(names, n) {
  n = Math.min(12, Math.max(1, Math.round(Number(n)) || 1));
  return Array.from({ length: n }, (_, i) => field(`Viajante ${i + 1}`, 'tname', names[i] ?? S.travelerNames[i] ?? `Viajante ${i + 1}`, 'text', 'maxlength="40" autocomplete="off"')).join('') +
    (Number(n) >= 12 ? '<p class="small muted">Os demais viajantes recebem nomes padrão; edite-os depois.</p>' : '');
}
function tripModal(past = false, id = '') {
  const x = id ? byId(id) : null;
  const body = field('Destino ou nome da viagem', 'title', x?.title, 'text', 'required maxlength="100" placeholder="Ex.: Lisboa" autocomplete="off"') +
    `<div class="grid2">${field(optional('Ida'), 'start', x?.start, 'date')}${field(optional('Volta'), 'end', x?.end, 'date')}</div>` +
    more('Viajantes e orçamento',
      field('Viajantes', 'people', x?.people || DEFAULT_PEOPLE, 'number', 'min="1" max="100" inputmode="numeric" data-on="peoplecount"') +
      `<div class="formgrid" id="travelernames">${travelerNameFields(x ? x.travelers.map(p => p.name) : [], x?.people || DEFAULT_PEOPLE)}</div>` +
      moneyField(optional('Orçamento do grupo (R$)'), 'budget', x?.finance.budgetCents ? centsToInput(x.finance.budgetCents) : '', 'placeholder="Ex.: 1.500,00"'), !!x) +
    more('Mais opções',
      select('Situação', 'status', [['planning', 'Em planejamento'], ['past', 'Já realizada']], x?.status || (past ? 'past' : 'planning')) +
      field(optional('Cidade / país'), 'city', x?.city, 'text', 'maxlength="150"') +
      field(optional('Hospedagem / endereço'), 'stay', x?.stay, 'text', 'maxlength="300"') +
      `<label>${optional('Foto de capa')}<input type="file" name="cover" accept="image/*"></label>` +
      (x?.coverPhotoId ? '<label style="display:flex;align-items:center;gap:8px"><input style="width:auto" type="checkbox" name="removeCover"> Remover a foto de capa atual</label>' : '') +
      area(optional('Observações'), 'notes', x?.notes), !!x);
  modal(x ? 'Editar viagem' : past ? 'Registrar viagem anterior' : 'Nova viagem', body, async f => {
    const title = String(f.get('title') || '').trim().slice(0, 100);
    if (!title) throw new Error('Informe o destino ou o nome da viagem.');
    let start = f.get('start') || null, end = f.get('end') || null;
    if (start && !end) end = start;
    if (end && !start) start = end;
    if (start && (!isValidDate(start) || !isValidDate(end))) throw new Error('Data inválida.');
    if (start && end < start) throw new Error('A volta não pode ser antes da ida.');
    if (start && dates(start, end).at(-1) !== end) throw new Error('O período máximo é de 370 dias.');
    const people = Math.min(100, Math.max(1, Math.round(Number(f.get('people')) || 1)));
    const names = f.getAll('tname').map(v => String(v).trim().slice(0, 40));
    const rawBudget = String(f.get('budget') || '').trim();
    let budgetCents = null;
    if (rawBudget) {
      const b = parseMoney(rawBudget);
      if (!b.ok) throw new Error('Orçamento: ' + b.message);
      if (b.cents > 0) budgetCents = b.cents;
    }
    const vals = {
      title, start, end, status: f.get('status') === 'past' ? 'past' : 'planning',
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
          setTravelerCount(d, people, S.travelerNames);
          names.forEach((n, i) => { if (d.travelers[i] && n) renameTraveler(d, d.travelers[i].id, n); });
          setBudget(d, budgetCents);
          if (cover) d.coverPhotoId = cover.id;
          else if (f.has('removeCover')) d.coverPhotoId = null;
          moved = rebucketDays(d);
        });
      } catch (e) { if (cover) store.deletePhotos([cover.id]).catch(() => {}); throw e; }
      if (oldCover && oldCover !== byId(x.id).coverPhotoId) { store.deletePhotos([oldCover]).catch(() => {}); dropPhotoUrls([oldCover]); }
      return moved ? `Viagem salva. ${plural(moved, 'atividade fora das novas datas foi', 'atividades fora das novas datas foram')} para “Sem dia”.` : 'Viagem salva.';
    }
    const t = norm({ ...vals, people, id: uid(), travelers: Array.from({ length: people }, (_, i) => ({ name: names[i] || S.travelerNames[i] || '' })) });
    setBudget(t, budgetCents);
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

/** Rótulo compacto do campo Dia do formulário de atividade (0.5.4): "Seg · 15/03". O valor da opção continua a data ISO. */
const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const dayShort = k => { const [y, m, d] = k.split('-'); return `${WEEKDAY_SHORT[new Date(+y, +m - 1, +d).getDay()]} · ${d}/${m}`; };

function eventModal(id = '') {
  const x = trip(), key = currentKey(), old = id ? getList(x, key).find(e => e.id === id) : null, e = old || {};
  const keys = [...dates(x.start, x.end), 'none'];
  const body = field('Nome ou link do Google Maps', 'title', e.title, 'text', 'required maxlength="2000" placeholder="Ex.: Museu Oscar Niemeyer" autocomplete="off"') +
    `<div class="grid daytime">${select('Dia', 'day', keys.map(k => [k, k === 'none' ? 'Sem dia definido' : dayShort(k)]), key)}${field(optional('Horário'), 'time', e.time, 'time')}</div>` +
    `<div id="evconflict" aria-live="polite"></div>` +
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
  watchConflicts(x, id, old);
}

/**
 * BUG-003 (0.5.4): aviso de conflito de horário no formulário manual, igual ao do Explorar (mesma timeConflicts e
 * mesmo aviso). Recalcula ao mudar dia, horário ou duração; some quando o conflito deixa de existir; na edição a
 * própria atividade não conta; "Sem dia definido" não tem horário de dia para comparar. Não bloqueia salvar e não
 * altera nenhuma atividade. Duração: campo `durationMin` se existir no formulário; senão, a já salva na atividade
 * (timeConflicts usa 60 min quando não há).
 */
function watchConflicts(x, id, old) {
  const form = $('modalform'), box = $('evconflict');
  if (!form || !box) return;
  const upd = () => {
    const day = form.elements.day?.value || 'none';
    const list = day === 'none' ? [] : (x.days[day] || []).filter(a => a.id !== id);
    const durEl = form.elements.durationMin;
    const dur = durEl ? Number(durEl.value) || null : old?.durationMin ?? null;
    box.innerHTML = conflictAlert(timeConflicts(list, form.elements.time?.value || '', dur));
  };
  form.addEventListener('input', upd);
  form.addEventListener('change', upd);
  upd();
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
  const iss = parsed.issues || {};
  const body = `<p class="small">Arquivo com ${plural(parsed.trips.length, 'viagem', 'viagens')}, ${plural(parsed.photos.length, 'foto', 'fotos')}${parsed.library?.places.length ? ` e ${plural(parsed.library.places.length, 'lugar salvo', 'lugares salvos')}` : ''}:</p><ul class="small muted" style="margin:0;padding-left:18px">${list}</ul>` +
    (iss.total ? `<div class="note warn" id="importissues">${plural(iss.total, 'valor financeiro inválido', 'valores financeiros inválidos')} no arquivo. ${iss.total === 1 ? 'Ele será preservado' : 'Eles serão preservados'} para revisão (não ${iss.total === 1 ? 'vira' : 'viram'} zero) e ${iss.total === 1 ? 'aparece marcado' : 'aparecem marcados'} em Finanças.</div>` : '') +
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
      `Importado: ${plural(r.added, 'viagem nova', 'viagens novas')}` + (r.copies ? `, ${plural(r.copies, 'cópia', 'cópias')}` : '') + (r.skipped ? `, ${plural(r.skipped, 'já existente ignorada', 'já existentes ignoradas')}` : '') + (r.saved ? `, ${plural(r.saved, 'lugar salvo', 'lugares salvos')}` : '') + '.';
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
  history.replaceState(viewState(), '', location.pathname + location.search);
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
  const t = targetId === 'new' ? norm({ title: parsed.trip.title || 'Sugestões do ChatGPT', start: parsed.trip.start || null, end: parsed.trip.end || null }) : byId(targetId) || null;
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
    const t = norm({ title: parsed.trip.title || 'Sugestões do ChatGPT', city: parsed.trip.city, start: parsed.trip.start || null, end: parsed.trip.end || null });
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
async function toggleDone(id, day = '', tripId = '') {
  const x = (tripId && byId(tripId)) || trip(), key = day || currentKey();
  let now = '';
  await mutate(x.id, d => { const e = getList(d, key).find(q => q.id === id); if (e) { e.status = e.status === 'done' ? 'planned' : 'done'; now = e.status; } });
  render();
  if (day && now) toast(now === 'done' ? 'Atividade concluída.' : 'Atividade reaberta.');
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
  await SY.forget(id); // a cópia do servidor (se compartilhada) não é apagada daqui
  dropPhotoUrls(tripPhotoIds(x));
  S.trips = S.trips.filter(t => t.id !== id);
  store.notify({ type: 'trip', id });
  if (S.activeId === id) { S.activeId = nextTrip()?.id || sortedPast()[0]?.id || null; saveActive(); }
  $('modal').close();
  S.view = 'home';
  render();
  toast('Viagem excluída.');
}
/** Nomes padrão dos viajantes (guardados no aparelho). Não altera viagens já cadastradas. */
async function saveDefaultNames(form) {
  const f = new FormData(form);
  const names = [f.get('n0'), f.get('n1')].map(v => String(v || '').trim().slice(0, 40));
  if (names.some(n => !n)) throw new Error('Informe os dois nomes.');
  await store.setMeta('travelerNames', names);
  S.travelerNames = names;
  toast('Nomes padrão salvos. Valem para as próximas viagens.');
}
function download(payload, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function exportPre() {
  const r = await buildPreMigrationBackup();
  if (!r) throw new Error('Não há cópia anterior à atualização neste aparelho.');
  download(r.backup, backupFileName('-anterior-v2'));
  toast(`Cópia exportada: ${plural(r.trips, 'viagem', 'viagens')}` + (r.missingPhotos ? ` (${plural(r.missingPhotos, 'foto já não existia', 'fotos já não existiam')}).` : ', com todas as fotos.'));
}
async function exportLegacy() {
  const { backup, losses } = await buildLegacyBackup();
  const lost = [[losses.plannedExpenses, 'previsão não paga', 'previsões não pagas'], [losses.splits, 'divisão', 'divisões'], [losses.transfers, 'acerto', 'acertos'], [losses.categories, 'categoria', 'categorias'], [losses.receipts, 'comprovante', 'comprovantes']].filter(l => l[0]).map(l => plural(...l));
  if (!confirm('Este formato é parcial e não restaura os recursos financeiros novos.' + (lost.length ? ' Ficarão de fora: ' + lost.join(', ') + '.' : '') + ' Exportar mesmo assim?')) return;
  download(backup, backupFileName('-formato-v04-parcial'));
  toast('Exportado no formato da versão anterior (parcial).');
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

const SY = syncUI({ S, byId, norm, render: () => render(), guard: fn => guard(fn), onJoined: id => { S.activeId = id; saveActive(); openTrip(id, 'overview'); } });
const ACTIONS = {
  ...SY.actions,
  go: d => { if (d.v === 'explore') EXP.state().area = 'home'; go(d.v); }, // a aba Explorar sempre abre a tela inicial dela
  openTrip: d => openTrip(d.id, d.v),
  newTrip: d => tripModal(d.past === '1'),
  editTrip: d => tripModal(false, d.id),
  deleteTrip: d => deleteTrip(d.id),
  day: d => { S.day = d.d; render(); },
  addEvent: () => eventModal(),
  editEvent: d => eventModal(d.id),
  deleteEvent: d => { $('modal').close(); return deleteItem(currentKey(), d.id, 'Atividade excluída.'); },
  toggleDone: d => toggleDone(d.id, d.d || '', d.trip || ''),
  move: async d => { await moveEvent(d.id, Number(d.d)); if ($('modal').open && $('modalform')?.dataset.kind === 'event') eventDetail(d.id); },
  eventDetail: d => eventDetail(d.id),
  reorder: () => { S.reorder = !S.reorder; render(); },
  back: () => go(S.view === 'settings' ? 'archive' : 'trips'),
  tripMenu: () => tripMenu(),
  quickExpense: d => { if (byId(d.id)) { S.activeId = d.id; saveActive(); } FUI.actions.newExpense(); },
  reviewFinance: d => { if (byId(d.id)) openTrip(d.id, 'expenses'); S.fin.tab = 'review'; render(); },
  addToItinerary: d => addToItinerary(d.id),
  newPlace: () => placeModal(),
  editPlace: d => placeModal(d.id),
  deletePlace: d => { $('modal').close(); return deleteItem('places', d.id, 'Sugestão excluída.'); },
  importSuggestions: () => suggestModal(),
  ...FUI.actions,
  ...ARC.actions,
  ...EXP.actions,
  openTravel: d => { if (d.id && byId(d.id) && d.id !== S.activeId) { S.activeId = d.id; saveActive(); } S.travelDay = ''; S.travelTrip = S.activeId; go('travel', { force: true }); },
  travelExit: () => go('overview'),
  travelDay: d => { S.travelDay = d.d; S.travelTrip = trip()?.id || ''; render(); },
  travelKeep: d => { S.keptLate.add(d.id); render(); toast('Mantida como pendente.'); },
  travelResched: d => { S.day = d.d; eventModal(d.id); },
  travelOpen: d => { S.day = d.d || ''; go(d.v); },
  travelMemory: d => { if (d.d && d.d !== 'none') S.day = d.d; memoryModal(); },
  travelAdd: d => { S.day = d.d || ''; eventModal(); },
  connect: () => connectModal(),
  connectShare: () => shareConnect(),
  locate: () => locate(),
  newMemory: () => memoryModal(),
  deleteMemory: d => deleteItem('memories', d.id, 'Memória excluída.'),
  finishTrip: () => finishTrip(),
  export: () => exportBackup(),
  exportPre: () => exportPre(),
  exportLegacy: () => exportLegacy(),
  import: () => $('importfile').click(),
  closeModal: () => { requestCloseModal(); }, // BUG-001: confirma antes de descartar alterações; onDiscard limpa a prévia
  cxCopy: async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(S.cx.raw)); } catch { throw new Error('Não consegui copiar. Volte ao ChatGPT e copie a resposta de lá.'); }
    toast('Copiado. No app instalado, abra Explorar → Colar resposta.');
  },
  applyUpdate: async () => {
    if ($('modal').open) throw new Error('Conclua ou feche o formulário aberto antes de atualizar.');
    await historySettled();
    if (applyUpdate()) toast('Atualizando o ATLAS…');
  },
  dismissUpdate: () => { S.updateDismissed = true; netUI(); },
  // BUG-002: prompt nativo quando existe; senão, instruções do navegador. "ATLAS instalado" só no evento appinstalled.
  install: async () => {
    const r = await promptInstall();
    if (r === 'unavailable') return installHelp();
    toast(r === 'accepted' ? 'Instalação iniciada. Quando o navegador concluir, o ATLAS aparece entre os seus apps.' : 'Instalação cancelada. A opção continua disponível em Início e em Configurações.');
    render();
  },
  installHelp: () => installHelp(),
};
const NEEDS_TRIP = new Set(['travelExit', 'travelDay', 'travelKeep', 'travelResched', 'travelOpen', 'travelMemory', 'travelAdd', 'viewReceipt', 'removeReceipt', 'archiveInvalidTransfer', 'restoreArchivedTransfer', 'expenseOnDay', 'finTab', 'finStatus', 'finClear', 'planExpense', 'expenseDetail', 'markPaidSheet', 'editBudget', 'keepBudgetUndefined', 'dropInvalidTransfer', 'newTransfer', 'editTransfer', 'deleteTransfer', 'exportCSV', 'expFromActivity', 'quickExpense', 'eventDetail', 'reorder', 'tripMenu', 'addEvent', 'editEvent', 'deleteEvent', 'toggleDone', 'move', 'addToItinerary', 'newPlace', 'editPlace', 'deletePlace', 'newExpense', 'deleteExpense', 'editExpense', 'deleteExpenseModal', 'locate', 'newMemory', 'deleteMemory', 'finishTrip']);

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
  document.addEventListener('input', e => { if (FUI.onField(e) || ARC.onField(e) || EXP.onField(e)) return; if (e.target.dataset?.on === 'search') { S.search = e.target.value; renderPlaces(); } });
  document.addEventListener('change', e => {
    if (FUI.onField(e) || ARC.onField(e) || EXP.onField(e)) return;
    const on = e.target.dataset?.on;
    if (on === 'filter') { S.filter = e.target.value; renderPlaces(); }
    else if (on === 'exploretrip' && byId(e.target.value)) { S.activeId = e.target.value; S.search = ''; S.filter = 'all'; saveActive(); render(); }
    else if (on === 'showplaces') { S.showPlaces = e.target.checked; render(); }
    else if (on === 'cxall') document.querySelectorAll('#modalform input[name=pick]:not(:disabled)').forEach(c => { c.checked = e.target.checked; });
    else if (on === 'cxtarget') renderCxItems();
    else if (on === 'cxloc') guard(() => connectLocation(e.target));
    if (e.target.closest?.('form[data-kind=connect]')) refreshConnect();
  });
  document.addEventListener('input', e => { if (e.target.closest?.('form[data-kind=connect]')) refreshConnect(); });
  window.addEventListener('hashchange', () => guard(checkHash));
  $('modal').addEventListener('close', () => { onModalClosed(); if (S.stale) render(); });
  window.addEventListener('popstate', onPopState);
  // Modo viagem: atualiza a cada minuto (atrasos e mudança de dia), só com a tela visível e sem painel aberto.
  let lastMinute = '';
  setInterval(() => {
    const stamp = todayISO() + new Date().getHours() + ':' + new Date().getMinutes();
    if (stamp === lastMinute) return;
    lastMinute = stamp;
    if (S.view === 'travel' && document.visibilityState === 'visible' && !$('modal').open) render();
  }, 15000);
  window.addEventListener('scroll', () => $('appbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
  document.addEventListener('error', e => EXP.onImgError(e), true);
  document.addEventListener('submit', e => {
    if (EXP.onSubmit(e)) return;
    if (e.target.dataset?.form !== 'names') return;
    e.preventDefault();
    guard(() => saveDefaultNames(e.target));
  });
  document.addEventListener('input', e => {
    if (e.target.dataset?.on !== 'peoplecount') return;
    const box = $('travelernames');
    if (!box) return;
    const typed = [...box.querySelectorAll('input[name=tname]')].map(i => i.value);
    box.innerHTML = travelerNameFields(typed, e.target.value);
  });
  // Esc / gesto Voltar que fecha o diálogo direto (CloseWatcher): confirma o descarte (BUG-001).
  $('modal').addEventListener('cancel', e => { if (!confirmDiscard()) { e.preventDefault(); return; } if ($('modalform')?.dataset.kind === 'cxpreview') clearPending(); });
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
      if (t) { const n = norm(t), i = S.trips.findIndex(x => x.id === n.id); if (i >= 0) S.trips[i] = n; else S.trips.push(n); }
      else S.trips = S.trips.filter(x => x.id !== msg.id);
    } else if (msg?.type === 'all') await reloadAll();
    else return;
    if ($('modal').open) S.stale = true;
    else render();
  }));
}

async function init() {
  bindEvents();
  initPWA(() => { netUI(); if (!$('modal').open && (S.view === 'home' || S.view === 'map' || S.view === 'settings' || S.view === 'explore')) render(); }, { onInstalled: () => toast('ATLAS instalado.') });
  store.onBlocked(e => toast(e.message, { error: true }));
  installModalHistory();
  setModalHooks({ onOpen: onModalOpened, onDiscard: () => { if ($('modalform')?.dataset.kind === 'cxpreview') clearPending(); } });
  installSheetDrag($('modal'));
  try { history.replaceState(viewState(), ''); } catch { /* sem histórico */ }
  try {
    await store.open();
  } catch (e) {
    S.fatal = true;
    $('app').innerHTML = `<div class="panel fatal"><h1>Não foi possível abrir seus dados.</h1><p class="muted small" style="margin-top:8px">${esc(e.message)}</p></div>`;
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
  const names = await store.getMeta('travelerNames').catch(() => null);
  if (Array.isArray(names) && names.length) S.travelerNames = names;
  S.snapshot = !!(await store.getSnapshot().catch(() => null));
  S.dataIssues = (await store.getMeta('migratedSchema3').catch(() => null))?.issues || null;
  await reloadAll();
  S.activeId = (await store.getMeta('activeTripId').catch(() => null)) || null;
  const b = await store.getMeta('backup').catch(() => null);
  if (b && typeof b === 'object') S.meta = { lastBackupAt: typeof b.lastBackupAt === 'string' ? b.lastBackupAt : null, changes: Number(b.changes) || 0 };
  S.library = normLibrary(await store.getMeta('library').catch(() => null));
  await SY.load().catch(() => {});
  render();
  if (msg) toast(msg, { error: msgError });
  netUI();
  await guard(checkHash);
  await guard(offerPending);
  // 0.6.0: importação de lugar interrompida (ex.: o app foi fechado enquanto o usuário conferia o nome no Google Maps).
  if (!$('modal').open) await guard(() => EXP.resumeImport());
  document.documentElement.dataset.ready = '1';
  SY.syncAll();
  cleanupOrphans();
  // Fase 3 (0.6.0): o cache descartável da descoberta automática (respostas públicas da Wikipedia/GDELT, nenhum dado do
  // usuário) não é mais usado. Remove só o deste banco; lugares salvos e demais dados não são tocados.
  globalThis.caches?.delete(`descoberta:${store.configuredDbName() || 'atlas'}`).catch(() => {});
}

init();
