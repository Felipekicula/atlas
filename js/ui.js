// ATLAS — ícones, toast, modal e campos de formulário (marcação do protótipo).
import { esc } from './util.js';

export const $ = id => document.getElementById(id);

const icons = {chat:'<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',locate:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/><circle cx="12" cy="12" r="7"/>',compass:'<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',home:'<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',map:'<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15"/>',wallet:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M16 11h5v5h-5a2.5 2.5 0 0 1 0-5Z"/>',book:'<path d="M4 4h13a3 3 0 0 1 3 3v14H7a3 3 0 0 1-3-3V4Zm0 14a3 3 0 0 1 3-3h13M8 8h8"/>',pin:'<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',plus:'<path d="M12 5v14M5 12h14"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m1 3a5 5 0 0 1 4 5"/>',landmark:'<path d="m3 8 9-5 9 5H3Zm2 3v7m5-7v7m4-7v7m5-7v7M3 21h18"/>',tree:'<path d="m12 3 7 9h-4l5 6H4l5-6H5l7-9Zm0 15v3"/>',music:'<path d="M9 18V5l12-2v13M9 18a3 3 0 1 1-3-3h3m12 1a3 3 0 1 1-3-3h3"/>',food:'<path d="M5 3v8m4-8v8M3 7h8m-4 4v10m13-18v18m0-18c-5 3-5 8 0 8"/>',bus:'<rect x="4" y="3" width="16" height="16" rx="3"/><path d="M4 11h16M7 19v2m10-2v2M7 15h1m8 0h1"/>',bed:'<path d="M3 5v16m18-8v8M3 17h18M3 9h6a3 3 0 0 1 3 3v5m0-5h6a3 3 0 0 1 3 3v2"/>',check:'<path d="m5 12 4 4L19 6"/>',edit:'<path d="m4 16 12-12 4 4L8 20H4zM13 7l4 4"/>',trash:'<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',camera:'<path d="M3 7h5l2-3h4l2 3h5v13H3z"/><circle cx="12" cy="13" r="4"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',route:'<circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h9a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h9"/>',up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',case:'<rect x="3" y="7" width="18" height="14" rx="3"/><path d="M8 7V4h8v3M8 11v6m8-6v6"/>',archive:'<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',chev:'<path d="m9 6 6 6-6 6"/>',back:'<path d="m15 6-6 6 6 6"/>',more:'<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',nav:'<path d="m3 11 18-8-8 18-3-8z"/>',sort:'<path d="M8 4v16m0 0-4-4m4 4 4-4M16 20V4m0 0-4 4m4-4 4 4"/>',download:'<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',upload:'<path d="M12 20V9m0 0-4 4m4-4 4 4M5 4h14"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',heart:'<path d="M20.8 8.6c0 4.7-8.8 10.4-8.8 10.4S3.2 13.3 3.2 8.6A4.6 4.6 0 0 1 12 6.4a4.6 4.6 0 0 1 8.8 2.2Z"/>',bag:'<path d="M5 8h14l-1 12H6z"/><path d="M9 8a3 3 0 0 1 6 0"/>',mountain:'<path d="m3 20 6-11 4 7 2-3 6 7z"/>',news:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h6M7 12h10M7 15h10"/>',share:'<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.8 7.6-3.6m-7.6 6 7.6 3.6"/>',refresh:'<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',external:'<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v6H4V6h6"/>'};

export const ico = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[n] || icons.pin}</svg>`;

/** Atributos data-* escapados. */
export const data = (o = {}) => Object.entries(o).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
/** Botão com ação delegada. `label` é HTML confiável (ícones); textos do usuário devem vir escapados. */
export const btn = (label, act, cls = '', d = {}) => `<button type="button" class="btn ${cls}" data-act="${act}" ${data(d)}>${label}</button>`;

// ---------- Toast (com "Desfazer" opcional) ----------
let toastTimer = 0, pendingExpire = null, toastEl = null, toastWired = false;
/** Rodapé do painel aberto, onde o aviso ocupa um espaço próprio (BUG-004), ou null fora de painel. */
const panelFoot = () => { const m = $('modal'); return m?.open ? m.querySelector('.modalfoot') : null; };
/**
 * O aviso entra ou sai do rodapé do painel (muda a altura dele): rola o formulário pela mesma diferença para que o
 * conteúdo logo acima dos botões continue à vista, em vez de ficar coberto. Sem efeito fora de painel.
 */
function keepAboveFoot(change) {
  const foot = toastEl && toastEl.parentNode === panelFoot() ? toastEl.parentNode : null, f = $('modalform');
  if (!foot || !f) { change(); return; }
  // Topo do rodapé medido a partir da origem do conteúdo rolável: quanto ele subiu é quanto de conteúdo ficaria coberto
  // (se o próprio painel cresceu, o conteúdo já subiu junto e só a diferença é rolada).
  const edge = () => foot.getBoundingClientRect().top - (f.getBoundingClientRect().top - f.scrollTop);
  const y0 = edge();
  change();
  const d = Math.round(y0 - edge());
  if (d > 0 && f.scrollHeight > f.clientHeight) f.scrollTop += d;
}
function hideToast(expired) {
  keepAboveFoot(() => { (toastEl || $('toast')).style.display = 'none'; });
  const fn = pendingExpire;
  pendingExpire = null;
  if (expired && fn) fn();
}
/**
 * BUG-004 (0.5.5): um painel aberto (<dialog> com showModal) fica na camada superior do navegador e deixa o resto da
 * página inerte. Um aviso no <body> ficava atrás dele: invisível no celular e sem toque (o "Desfazer" era inalcançável).
 * Enquanto houver painel aberto, o aviso ocupa um espaço reservado no rodapé do painel, logo acima dos botões (não
 * cobre campos nem botões); ao fechar, volta ao <body>, flutuando como sempre.
 * Fora de painel, com teclado virtual que só reduz a área visível (sem redimensionar a página), sobe acima do teclado.
 */
function placeToast() {
  const el = toastEl ||= $('toast'), m = $('modal');
  if (!el) return;
  if (!toastWired && m) {
    toastWired = true;
    m.addEventListener('close', placeToast);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', layoutToast);
    vv?.addEventListener('scroll', layoutToast);
    addEventListener('resize', layoutToast);
  }
  const foot = panelFoot(), host = foot || document.body;
  if (el.parentNode !== host) { if (foot) host.prepend(el); else host.append(el); }
  el.classList.toggle('inpanel', !!foot);
  layoutToast();
}
function layoutToast() {
  const el = toastEl;
  if (!el) return;
  // Teclado = campo de texto em foco e área visível bem menor que a página, sem zoom (barra do navegador e zoom não contam).
  const vv = window.visualViewport, typing = document.activeElement?.matches?.('input, textarea, select, [contenteditable]');
  const gap = vv && typing && Math.abs((vv.scale || 1) - 1) < 0.01 ? Math.round(innerHeight - vv.height - vv.offsetTop) : 0;
  el.style.setProperty('--kb', (gap >= 120 ? gap : 0) + 'px');
}
export function toast(msg, { undo = null, action = null, onExpire = null, error = false } = {}) {
  if (undo) action = { label: 'Desfazer', fn: undo };
  if (pendingExpire) { const fn = pendingExpire; pendingExpire = null; fn(); }
  placeToast();
  const el = toastEl;
  keepAboveFoot(() => {
    el.replaceChildren();
    const span = document.createElement('span');
    span.textContent = msg;
    el.append(span);
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toastbtn';
      b.textContent = action.label;
      b.onclick = () => { pendingExpire = null; hideToast(false); action.fn(); };
      el.append(b);
    }
    el.classList.toggle('error', !!error);
    el.setAttribute('role', error ? 'alert' : 'status');
    el.style.display = 'flex';
  });
  pendingExpire = onExpire;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hideToast(true), action ? 9000 : error ? 6000 : 3200);
}

// ---------- Modal (painel inferior no celular, janela central no desktop) ----------
const hooks = { onOpen: null, onDiscard: null };
/**
 * O app registra aqui o que fazer ao abrir um painel (ex.: entrada no histórico para o botão Voltar) e ao descartar
 * um painel por ação do usuário (onDiscard, ex.: limpar uma prévia pendente).
 */
export const setModalHooks = h => Object.assign(hooks, h);

// ---------- Alterações não salvas (BUG-001, 0.5.3) ----------
// Na abertura (e após salvar sem fechar), guarda os valores do formulário; fechar por ação do usuário (X, Cancelar,
// Esc, Voltar do Android, arrastar a barrinha) pede confirmação se algo mudou. Salvar não pede confirmação.
let snapshot = null;
const formState = f => {
  if (!f) return '';
  const parts = [];
  for (const el of f.elements) {
    if (!el.name || el.type === 'submit' || el.type === 'button') continue;
    if (el.type === 'checkbox' || el.type === 'radio') parts.push(`${el.name}=${el.value}:${el.checked}`);
    else if (el.type === 'file') parts.push(`${el.name}#${el.files?.length || 0}`);
    else parts.push(`${el.name}=${el.value}`);
  }
  return parts.join('\u0001');
};
/** O formulário aberto tem alterações que ainda não foram salvas? */
export const modalDirty = () => { const f = $('modalform'); return !!(f && $('modal').open && snapshot !== null && formState(f) !== snapshot); };
export const DISCARD_MSG = 'Descartar as alterações não salvas?';
/** true = pode fechar (nada mudou ou o usuário confirmou o descarte). */
export const confirmDiscard = () => !modalDirty() || confirm(DISCARD_MSG);
/** Fechamento pedido pelo usuário: confirma o descarte, avisa o app (onDiscard) e fecha. Retorna se fechou. */
export function requestCloseModal() {
  const m = $('modal');
  if (!m.open) return true;
  if (!confirmDiscard()) return false;
  hooks.onDiscard?.();
  m.close();
  return true;
}
/**
 * Abre o modal. `submit(formData, form)` pode ser assíncrona e retornar a mensagem de sucesso.
 * A mensagem de sucesso só aparece depois que a gravação foi confirmada.
 */
export function modal(title, body, submit, { extra = '', after = null, submitLabel = 'Salvar', cancelLabel = 'Cancelar', keepOpen = false, kind = '' } = {}) {
  const m = $('modal');
  m.innerHTML = `<div class="modalhead"><h2 id="modaltitle">${title}</h2><button type="button" class="iconbtn" aria-label="Fechar" data-act="closeModal">${ico('x')}</button></div><form id="modalform" class="formgrid" novalidate data-kind="${esc(kind)}">${body}<div class="modalfoot">${extra}${cancelLabel ? `<button type="button" class="btn" data-act="closeModal">${esc(cancelLabel)}</button>` : ''}${submitLabel ? `<button type="submit" class="btn primary">${esc(submitLabel)}</button>` : ''}</div></form>`;
  const form = $('modalform');
  let busy = false;
  form.onsubmit = async e => {
    e.preventDefault();
    if (busy) return;
    if (!form.reportValidity()) return;
    busy = true;
    const sb = form.querySelector('[type=submit]');
    if (sb) sb.disabled = true;
    try {
      const msg = await submit(new FormData(form), form);
      if (!keepOpen) { m.close(); after?.(); } else snapshot = formState(form);
      if (msg !== false) toast(msg || 'Alterações salvas.');
    } catch (err) {
      toast(err?.message || 'Não foi possível salvar. Nada foi alterado.', { error: true });
    } finally {
      busy = false;
      if (sb) sb.disabled = false;
    }
  };
  if (!m.open) { m.showModal(); hooks.onOpen?.(); }
  // Aviso visível (ex.: Desfazer em andamento) continua à frente do painel aberto ou redesenhado: o innerHTML acima o
  // tira do painel e ele é recolocado aqui (a referência ao elemento é mantida em toastEl).
  if (toastEl?.style.display === 'flex') placeToast();
  snapshot = formState(form);
  m.scrollTop = 0;
  // Foco no primeiro campo (abre o teclado certo pelo inputmode); painéis sem campos focam o título.
  const first = form.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]),textarea:not([readonly]),select');
  if (first && !first.closest('details:not([open])')) first.focus(); else { const h = $('modaltitle'); h.tabIndex = -1; h.focus(); }
}

// ---------- Arrastar a barrinha para fechar (BUG-001, 0.5.3) ----------
// Só no painel inferior (celular, < 900 px) e só pelo cabeçalho (barrinha e título): campos, listas, mapas e a rolagem
// interna do formulário não são afetados. Passou de 30% da altura (máx. 160 px) ou foi um gesto rápido → fecha
// (com a confirmação de descarte); senão, volta ao lugar.
export function installSheetDrag(m = $('modal')) {
  const sheet = () => !matchMedia('(min-width: 900px)').matches;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let drag = null;
  const reset = () => { m.style.transform = ''; m.style.transition = ''; };
  m.addEventListener('close', reset);
  m.addEventListener('pointerdown', e => {
    const head = e.target.closest?.('.modalhead');
    if (!head || !m.contains(head) || e.target.closest('button, a, input, select, textarea') || !e.isPrimary || !sheet()) return;
    drag = { id: e.pointerId, y0: e.clientY, t0: e.timeStamp, dy: 0, h: m.getBoundingClientRect().height };
    try { m.setPointerCapture(e.pointerId); } catch { /* ponteiro já liberado */ }
    m.style.transition = 'none';
  });
  m.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dy = Math.max(0, e.clientY - drag.y0);
    m.style.transform = drag.dy ? `translateY(${drag.dy}px)` : '';
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const { dy, h, t0 } = drag, v = dy / Math.max(1, e.timeStamp - t0);
    drag = null;
    const closeIt = e.type === 'pointerup' && (dy > Math.min(160, h * 0.3) || (v > 0.6 && dy > 40));
    if (closeIt && requestCloseModal()) return;
    m.style.transition = reduce() ? 'none' : 'transform .2s ease-out';
    m.style.transform = '';
  };
  m.addEventListener('pointerup', end);
  m.addEventListener('pointercancel', end);
}

/**
 * Aviso NÃO bloqueante de conflito de horário (Fase F no Explorar; BUG-003, 0.5.4, no cadastro manual): lista todas as
 * atividades conflitantes com seus horários. Vazio quando não há conflito. `conflicts` vem de timeConflicts (journey.js).
 */
export const conflictAlert = conflicts => (conflicts.length
  ? `<div class="alert warn">${ico('clock')}<span>Possível conflito de horário com ${conflicts.map(e => `<b>${esc(e.title)}</b> (${esc(e.time)})`).join(', ')}. Nada será alterado automaticamente.</span></div>`
  : '');

export const field = (l, n, v = '', type = 'text', more = '') =>
  `<label>${l}<input type="${type}" name="${n}" value="${esc(v ?? '')}" ${more}></label>`;
/** Campo de valor em reais: teclado decimal, formato pt-BR. */
export const moneyField = (l, n, v = '', more = '') =>
  `<label class="amount">${l}<input type="text" name="${n}" value="${esc(v ?? '')}" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="0,00" ${more}></label>`;
export const area = (l, n, v = '') => `<label>${l}<textarea name="${n}">${esc(v ?? '')}</textarea></label>`;
export const select = (l, n, options, s) =>
  `<label>${l}<select name="${n}">${options.map(([v, k]) => `<option value="${esc(v)}" ${String(v) === String(s) ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>`;
export const optional = l => `${l} <span class="hint">(opcional)</span>`;
export const more = (summary, inner, open = false) => `<details ${open ? 'open' : ''}><summary>${summary}</summary><div class="formgrid">${inner}</div></details>`;

// ---------- Fotos ----------
/** Redimensiona para no máximo `max` px e comprime em JPEG. */
export async function compressImage(file, max = 1600, quality = 0.8) {
  if (!file?.type?.startsWith('image/')) throw new Error('Selecione um arquivo de imagem.');
  if (file.size > 30 * 1024 * 1024) throw new Error('Imagem muito grande (máximo de 30 MB).');
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('Formato de imagem não suportado. Use JPEG ou PNG.'); }
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', quality));
  if (!blob) throw new Error('Não foi possível processar a imagem.');
  return blob;
}

export const blobToDataUrl = blob =>
  new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
