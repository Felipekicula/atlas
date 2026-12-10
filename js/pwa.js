// ATLAS — instalação (PWA), service worker, atualização e estado da conexão.

export const isStandalone = () => globalThis.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isOnline = () => navigator.onLine !== false;

export const pwa = { canPrompt: false, updateReady: false, registered: false };
let onInstalledCb = null;
let deferredPrompt = null, waitingWorker = null, reloadRequested = false;

/**
 * Registra o service worker (desligado em localhost/127.0.0.1 para não servir código antigo
 * durante o desenvolvimento; para testar localmente: localStorage.setItem('atlas.sw','on')).
 */
export function initPWA(onChange, { onInstalled = null } = {}) {
  onInstalledCb = onInstalled;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; pwa.canPrompt = true; onChange(); });
  // Só este evento confirma a instalação (BUG-002: nunca anunciar sucesso antes do navegador).
  addEventListener('appinstalled', () => { deferredPrompt = null; pwa.canPrompt = false; onInstalledCb?.(); onChange(); });
  addEventListener('online', onChange);
  addEventListener('offline', onChange);
  if (!('serviceWorker' in navigator)) return;
  let devOff = false;
  try { devOff = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && localStorage.getItem('atlas.sw') !== 'on'; } catch { devOff = true; }
  if (devOff) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloadRequested) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(reg => {
    pwa.registered = true;
    const check = () => {
      if (reg.waiting && navigator.serviceWorker.controller) { waitingWorker = reg.waiting; pwa.updateReady = true; onChange(); }
    };
    check();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') check(); });
    });
    setInterval(() => { if (isOnline()) reg.update().catch(() => {}); }, 60 * 60 * 1000);
  }).catch(() => {});
}

/**
 * Abre o prompt nativo de instalação, se o navegador ofereceu um (beforeinstallprompt).
 * Retorna 'accepted' | 'dismissed' | 'unavailable'. 'accepted' NÃO é instalação concluída: a confirmação vem do
 * evento appinstalled. Depois de usado, o prompt só volta se o navegador disparar o evento de novo.
 */
export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable';
  const e = deferredPrompt;
  deferredPrompt = null;
  pwa.canPrompt = false;
  try {
    // prompt() pode lançar na hora ou devolver uma promessa REJEITADA (ex.: NotAllowedError). Nos dois casos o
    // resultado é 'unavailable' e o app mostra as instruções manuais — nunca fica esperando um userChoice que não vem.
    const shown = Promise.resolve(e.prompt());
    const choice = await Promise.race([
      e.userChoice ? Promise.resolve(e.userChoice) : shown,
      shown.then(() => new Promise(() => {})), // só propaga a rejeição de prompt()
    ]);
    return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'unavailable';
  }
}

/**
 * Navegador atual, para instruções de instalação específicas (BUG-002). Ordem importa: Samsung, Edge, Opera e Firefox
 * também dizem "Chrome"/"Safari" no userAgent.
 */
export function browserKind(ua = navigator.userAgent, ios = isIOS()) {
  if (ios) return /CriOS|FxiOS|EdgiOS/.test(ua) ? 'ios-other' : 'ios-safari';
  const android = /Android/i.test(ua);
  if (/SamsungBrowser/i.test(ua)) return 'samsung';
  if (/Firefox\//i.test(ua)) return android ? 'firefox-android' : 'firefox-desktop';
  if (/EdgA?\//i.test(ua)) return android ? 'edge-android' : 'edge-desktop';
  if (/OPR\/|Opera/i.test(ua)) return android ? 'opera-android' : 'other';
  if (/Chrome\//i.test(ua)) return android ? 'chrome-android' : 'chrome-desktop';
  if (/Safari\//i.test(ua) && /Macintosh/i.test(ua)) return 'safari-mac';
  return 'other';
}

/** Ativa a nova versão e recarrega — só quando o usuário pede. */
export function applyUpdate() {
  if (!waitingWorker) return false;
  reloadRequested = true;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}
