// ATLAS 0.5.2 — controle da splash interna (script clássico e síncrono no <head>, antes de a página ser desenhada).
// - Aparece só na PRIMEIRA abertura da sessão (sessionStorage): navegar entre telas, recarregar após "Atualizar" ou
//   voltar do segundo plano (mesmo com a página descarregada pelo Android) não a mostra de novo.
// - Fica visível por pelo menos MIN_MS depois de a arte estar efetivamente carregada e decodificada, e só sai quando
//   o app também estiver pronto (html[data-ready]). O app carrega em PARALELO: nada aqui atrasa a inicialização.
// - Saída com esmaecimento de FADE_MS (sem esmaecimento com prefers-reduced-motion).
// - Erro de inicialização (tela .fatal, erro não tratado): sai imediatamente, para o erro aparecer.
// - Rede de segurança no CSS (.splash, animação de 8 s) caso este script não rode.
// Tempos expostos em window.atlasSplash (performance.now(), sem dados do usuário) para os testes automatizados.
(function () {
  'use strict';
  var MIN_MS = 1500, FADE_MS = 450, KEY = 'atlas.splash';
  var root = document.documentElement;
  var now = function () { return performance.now(); };
  var t = window.atlasSplash = { shown: false, artAt: null, readyAt: null, outAt: null, offAt: null, reason: null, minMs: MIN_MS, fadeMs: FADE_MS };
  var seen = false;
  try { seen = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* sem sessionStorage: mostra */ }
  if (seen) { root.classList.add('splash-off'); t.reason = 'sessao'; return; }
  try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* segue sem lembrar */ }
  t.shown = true;
  var reduce = false;
  try { reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* padrão */ }
  var finished = false, timer = null;

  function off() { root.classList.add('splash-off'); t.offAt = now(); }
  function finish(reason, immediate) {
    if (finished) return;
    finished = true;
    if (timer) clearTimeout(timer);
    t.reason = reason;
    t.outAt = now();
    if (immediate || reduce) { root.classList.add('splash-out'); off(); return; }
    root.classList.add('splash-out');
    setTimeout(off, FADE_MS);
  }
  function fatal() { return !!document.querySelector('.fatal'); }
  function check() {
    if (finished) return;
    if (t.readyAt !== null && fatal()) return finish('erro', true);
    if (t.readyAt === null || t.artAt === null) return;
    var wait = t.artAt + MIN_MS - now();
    if (wait <= 0) return finish('pronto', false);
    if (!timer) timer = setTimeout(function () { timer = null; check(); }, wait);
  }
  function markReady() { if (t.readyAt === null) { t.readyAt = now(); check(); } }
  function markArt() { if (t.artAt === null) { t.artAt = now(); check(); } }

  // App pronto: o app marca html[data-ready="1"] (também no caminho de erro fatal).
  if (root.dataset.ready === '1') markReady();
  else new MutationObserver(function (list, obs) {
    if (root.dataset.ready === '1') { obs.disconnect(); markReady(); }
  }).observe(root, { attributes: true, attributeFilter: ['data-ready'] });

  // Erro não tratado antes de o app ficar pronto: sai na hora (o erro precisa ficar visível).
  var onError = function () { if (t.readyAt === null) finish('erro', true); };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onError);

  // Arte disponível: carregada E decodificada (se falhar, não há o que mostrar — conta como disponível).
  function watchArt() {
    var img = document.querySelector('#splash img');
    if (!img) return markArt();
    var ready = function () {
      if (img.decode) img.decode().then(markArt, markArt);
      else markArt();
    };
    if (img.complete) ready();
    else { img.addEventListener('load', ready, { once: true }); img.addEventListener('error', markArt, { once: true }); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchArt, { once: true });
  else watchArt();
})();
