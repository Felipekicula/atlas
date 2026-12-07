// ATLAS — instalação (PWA), service worker, atualização e estado da conexão.

export const isStandalone = () => globalThis.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isOnline = () => navigator.onLine !== false;

export const pwa = { canPrompt: false, updateReady: false, registered: false };
let deferredPrompt = null, waitingWorker = null, reloadRequested = false;

/**
 * Registra o service worker (desligado em localhost/127.0.0.1 para não servir código antigo
 * durante o desenvolvimento; para testar localmente: localStorage.setItem('atlas.sw','on')).
 */
export function initPWA(onChange) {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; pwa.canPrompt = true; onChange(); });
  addEventListener('appinstalled', () => { deferredPrompt = null; pwa.canPrompt = false; onChange(); });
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

export async function promptInstall() {
  if (!deferredPrompt) return false;
  deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice.catch(() => null);
  deferredPrompt = null;
  pwa.canPrompt = false;
  return choice?.outcome === 'accepted';
}

/** Ativa a nova versão e recarrega — só quando o usuário pede. */
export function applyUpdate() {
  if (!waitingWorker) return false;
  reloadRequested = true;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}
