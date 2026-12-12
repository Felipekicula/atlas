// ATLAS 0.7.0 — interface da viagem compartilhada (conta, compartilhar, convite, sincronizar, conflitos).
import { esc, fmt } from './util.js';
import { formatCents } from './money.js';
import { $, btn, data, toast, modal, field } from './ui.js';
import * as store from './store.js';
import { SYNC_CONFIG } from './sync-config.js';
import { createApi } from './sync-api.js';
import { checkInvariants } from './finance.js';
import { shareTrip, joinTrip, syncTrip, resolveConflict, hasPending, stateKey } from './sync.js';

export function syncUI({ S, byId, norm, render, guard, onJoined, config = SYNC_CONFIG, fetchFn }) {
  const api = createApi({ url: config.url, key: config.key, fetchFn, loadSession: () => store.getMeta('syncSession').catch(() => null), saveSession: s => store.setMeta('syncSession', s) });
  const states = new Map(), timers = new Map(), running = new Map();
  let email = null;

  const saveState = id => async s => { states.set(id, s); await store.setMeta(stateKey(id), s); };
  const getLocal = id => async () => { const t = await store.getTrip(id); return t ? norm(t) : null; };
  const saveLocal = id => async (t, expectedRev) => {
    await store.saveTrip(t, expectedRev);
    S.trips = S.trips.map(x => (x.id === id ? t : x));
    store.notify({ type: 'trip', id });
  };
  const refresh = () => { if (!$('modal').open) render(); };
  const time = iso => { try { return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };

  async function load() {
    if (!api.configured) return;
    email = (await api.session())?.user?.email || null;
    for (const t of S.trips) { const s = await store.getMeta(stateKey(t.id)).catch(() => null); if (s?.remoteId) states.set(t.id, s); }
  }

  /** Sincroniza uma viagem (uma por vez por viagem). quiet: sem aviso de sucesso nem de falta de rede. */
  const again = new Set();
  function run(id, { quiet = false } = {}) {
    if (running.has(id)) { again.add(id); return running.get(id); }
    const p = (async () => {
      const state = states.get(id);
      if (!state || !api.configured) return null;
      try {
        const r = await syncTrip({ api, state, getLocal: getLocal(id), saveLocal: saveLocal(id), saveState: saveState(id), normalize: norm, validate: checkInvariants });
        if (r.newConflicts.length) toast(`${r.newConflicts.length === 1 ? '1 conflito' : r.newConflicts.length + ' conflitos'} na sincronização: revise em Compartilhar.`, { error: true });
        else if (!quiet) toast(r.pulled || r.pushed ? 'Viagem sincronizada.' : 'Tudo em dia.');
        if (r.pulled) refresh();
        return r;
      } catch (e) {
        if (e.code === 'conflict') { schedule(id, 1500); return null; } // edição local no meio: tenta de novo
        if (quiet && e.code === 'offline') return null;
        if (quiet && e.code === 'auth') email = null;
        toast(e.message || 'Não foi possível sincronizar. Nada foi perdido.', { error: true });
        return null;
      } finally { running.delete(id); if (again.delete(id)) schedule(id, 300); if ($('modal').open && $('modalform')?.dataset.kind === 'sync') panel(id); }
    })();
    running.set(id, p);
    return p;
  }
  function schedule(id, ms = 1500) {
    if (!states.has(id) || !email) return;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
      // Painel de edição aberto: adia para não trocar os dados por baixo do formulário.
      if ($('modal').open && $('modalform')?.dataset.kind !== 'sync') return schedule(id, 3000);
      run(id, { quiet: true });
    }, ms));
  }
  const syncAll = () => { if (email && navigator.onLine !== false) for (const id of states.keys()) schedule(id, 200); };

  const describe = (key, v) => {
    if (v === null || v === undefined) return 'excluído';
    const p = key.split(':')[0], x = v && typeof v === 'object' && 'at' in v && 'v' in v ? v.v : v;
    if (p === 'it') return `${x.title}${x.time ? ' às ' + x.time : ''} · ${v.at === 'none' ? 'sem dia' : fmt(v.at)}`;
    if (p === 'ex') return `${x.title} · ${formatCents(x.cents)}${x.status === 'planned' ? ' (previsto)' : ''}`;
    if (p === 'tr') return formatCents(x.cents);
    if (key === 'fin:budgetCents') return x === null ? 'a definir' : formatCents(x);
    if (Array.isArray(x)) return x.map(i => (i && typeof i === 'object' ? i.name || i.title || '…' : String(i))).join(', ') || '(vazio)';
    if (typeof x === 'object') return x.title || 'alterado';
    return String(x) || '(vazio)';
  };

  function panel(id) {
    const x = byId(id);
    if (!x) return;
    const st = states.get(id);
    let body;
    if (!api.configured) body = '<p class="small muted">A sincronização ainda não foi configurada nesta versão do ATLAS.</p>';
    else if (!email) body = `<p class="small muted">Para compartilhar, cada pessoa entra com a própria conta. Seus dados continuam neste aparelho e o app funciona sem internet.</p>${field('E-mail', 'email', '', 'email', 'required autocomplete="email"')}${field('Senha (mín. 8 caracteres)', 'password', '', 'password', 'required minlength="8" autocomplete="current-password"')}`;
    else if (!st) body = `<p class="small">Conta: <b>${esc(email)}</b></p><p class="small muted" style="margin-top:8px">Compartilhar envia ao servidor o roteiro, as atividades, as sugestões, as despesas, o orçamento, as previsões e os acertos desta viagem. <b>Memórias, fotos e comprovantes ficam só neste aparelho.</b></p><div class="row wrap" style="margin-top:12px">${btn('Compartilhar esta viagem', 'syncShare', 'primary', { id })}${btn('Sair da conta', 'syncSignOut', 'ghost')}</div>`;
    else {
      const pend = hasPending(st, x);
      const conf = (st.conflicts || []).map(c => `<div class="card" style="margin-top:8px"><b class="small">${esc(c.label)}</b><p class="small">Neste aparelho: ${esc(describe(c.key, c.local))}</p><p class="small">Valendo agora: ${esc(describe(c.key, c.remote ?? (c.reason === 'deleted-remote-protected' ? c.local : null)))}${c.reason.startsWith('deleted-remote') ? ' (o outro aparelho excluiu; mantido aqui)' : ''}</p><div class="row wrap" style="margin-top:6px">${btn('Manter a minha', 'syncKeep', 'sm', { id, key: c.key, keep: 'mine' })}${btn('Manter a que está valendo', 'syncKeep', 'sm ghost', { id, key: c.key, keep: 'theirs' })}</div></div>`).join('');
      body = `<p class="small">Conta: <b>${esc(email)}</b> · ${st.role === 'owner' ? 'você compartilhou esta viagem' : 'viagem compartilhada com você'}</p>
<p class="small muted" style="margin-top:6px" data-sync-status>${running.has(id) ? 'Sincronizando…' : pend ? 'Há alterações deste aparelho ainda não enviadas.' : 'Sem alterações pendentes.'}${st.lastSyncAt ? ` Última sincronização: ${fmt(st.lastSyncAt.slice(0, 10))} às ${time(st.lastSyncAt)}.` : ''}</p>
${conf ? `<h3 style="margin-top:12px">Conflitos para revisar</h3><p class="small muted">Os dois aparelhos alteraram o mesmo registro. Nada foi apagado: escolha qual versão fica.</p>${conf}` : ''}
<div id="syncInvite" class="small" style="margin-top:12px"></div>
<div class="row wrap" style="margin-top:12px">${btn('Sincronizar agora', 'syncNow', 'primary', { id })}${st.role === 'owner' ? btn('Gerar convite', 'syncInvite', '', { id }) : ''}${btn(st.role === 'owner' ? 'Parar de compartilhar' : 'Sair da viagem compartilhada', 'syncLeave', 'ghost', { id })}${btn('Sair da conta', 'syncSignOut', 'ghost')}</div>
<p class="small muted" style="margin-top:12px">Memórias, fotos e comprovantes ficam só neste aparelho.</p>`;
    }
    const login = api.configured && !email;
    modal('Compartilhar viagem', body, async f => {
      await api.signIn(String(f.get('email') || '').trim(), String(f.get('password') || ''));
      email = (await api.session())?.user?.email || null;
      setTimeout(() => panel(id));
      return 'Conta conectada.';
    }, { kind: 'sync', submitLabel: login ? 'Entrar' : '', cancelLabel: 'Fechar', keepOpen: true, extra: login && config.allowSignUp ? `<button type="button" class="btn" ${data({ act: 'syncSignUp', id })}>Criar conta</button>` : '' });
  }

  function joinPanel() {
    if (!api.configured) return toast('A sincronização ainda não foi configurada nesta versão do ATLAS.', { error: true });
    if (!email) return toast('Primeiro entre na sua conta: abra qualquer viagem → menu ⋯ → Compartilhar e sincronizar.', { error: true });
    modal('Entrar com convite', `<p class="small muted">Digite o código que a outra pessoa gerou em “Compartilhar viagem”. A viagem será baixada para este aparelho.</p>${field('Código do convite', 'code', '', 'text', 'required autocomplete="off" autocapitalize="characters" spellcheck="false"')}`, async f => {
      const id0 = { v: null };
      const r = await joinTrip({ api, code: String(f.get('code') || ''), getLocal: id => store.getTrip(id).catch(() => null), createLocal: async t => { await store.saveTrip(t, 0); S.trips.push(t); id0.v = t.id; }, saveState: async s => { if (id0.v) await saveState(id0.v)(s); }, normalize: norm, getState: id => store.getMeta(stateKey(id)).catch(() => null) });
      states.set(r.trip.id, r.state);
      await store.setMeta(stateKey(r.trip.id), r.state);
      onJoined(r.trip.id);
      return 'Viagem compartilhada adicionada.';
    }, { submitLabel: 'Entrar na viagem', kind: 'syncjoin' });
  }

  const actions = {
    syncPanel: d => panel(d.id || S.activeId),
    syncJoin: () => joinPanel(),
    syncNow: d => run(d.id),
    syncSignUp: async d => {
      const f = $('modalform');
      if (!f.reportValidity()) return;
      const fd = new FormData(f);
      const r = await api.signUp(String(fd.get('email') || '').trim(), String(fd.get('password') || ''));
      if (r.signedIn) { email = (await api.session())?.user?.email || null; toast('Conta criada.'); panel(d.id); }
      else toast('Conta criada. Confirme o e-mail pelo link recebido e depois toque em “Entrar”.');
    },
    syncSignOut: async () => { await api.signOut(); email = null; $('modal').close(); toast('Você saiu da conta. As viagens continuam neste aparelho.'); },
    syncShare: async d => {
      const x = byId(d.id);
      await shareTrip({ api, local: x, saveState: saveState(d.id) });
      toast('Viagem compartilhada. Gere um convite para a outra pessoa.');
      panel(d.id);
    },
    syncInvite: async d => {
      const code = await api.invite(states.get(d.id).remoteId);
      const box = $('syncInvite');
      if (box) box.innerHTML = `Código do convite (vale 7 dias, uso único): <b style="font-size:1.3em;letter-spacing:2px" data-invite>${esc(String(code).replace(/(.{4})(?=.)/g, '$1-'))}</b><br><span class="muted">Na outra pessoa: Viagens → “Entrar com convite”.</span>`;
    },
    syncKeep: async d => {
      await resolveConflict({ state: states.get(d.id), key: d.key, keep: d.keep, getLocal: getLocal(d.id), saveLocal: saveLocal(d.id), saveState: saveState(d.id), normalize: norm });
      await run(d.id, { quiet: true });
      panel(d.id);
    },
    syncLeave: async d => {
      const owner = states.get(d.id)?.role === 'owner';
      if (!confirm(owner ? 'Parar de compartilhar? A cópia do servidor será apagada e a outra pessoa deixará de receber atualizações. As cópias nos aparelhos continuam.' : 'Sair da viagem compartilhada? A cópia deste aparelho continua, mas deixa de sincronizar.')) return;
      await api.leave(states.get(d.id).remoteId);
      await forget(d.id);
      $('modal').close();
      toast('Esta viagem não é mais sincronizada. A cópia deste aparelho foi mantida.');
      render();
    },
  };

  async function forget(id) { states.delete(id); clearTimeout(timers.get(id)); await store.setMeta(stateKey(id), null).catch(() => {}); }

  /** Faixa no resumo da viagem. */
  function banner(x) {
    const st = states.get(x.id);
    if (!st) return '';
    const n = (st.conflicts || []).length;
    const pend = hasPending(st, x);
    const txt = n ? `<b>${n === 1 ? '1 conflito' : n + ' conflitos'} de sincronização para revisar.</b>` : pend ? 'Compartilhada · alterações ainda não enviadas.' : `Compartilhada · sincronizada${st.lastSyncAt ? ' às ' + time(st.lastSyncAt) : ''}.`;
    return `<div class="card row between" style="margin-bottom:12px" data-sync-banner><span class="small">${txt}</span>${btn(n ? 'Revisar' : 'Sincronizar', 'syncPanel', 'sm ' + (n ? 'primary' : 'ghost'), { id: x.id })}</div>`;
  }

  if (typeof addEventListener === 'function') {
    addEventListener('online', syncAll);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncAll(); });
  }
  return { load, panel, banner, actions, changed: id => schedule(id), syncAll, forget, isShared: id => states.has(id) };
}
