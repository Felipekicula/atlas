// ATLAS 0.7.0 — protocolo de sincronização de uma viagem (sem DOM; testável no Node).
// Garantias: nada é gravado no servidor sem partir da última revisão vista (push condicional);
// nada é gravado no aparelho por cima de uma edição local concorrente (saveTrip com revisão esperada);
// conflitos nunca são resolvidos em silêncio: a versão local fica guardada em state.conflicts.
import { sharedDoc, applyShared, merge3, canon, protectedKeys, applyConflictChoice } from './sync-merge.js';
import { SyncError, SYNC_MSG } from './sync-api.js';

/** Estado por viagem (meta 'sync:<tripId>'): { remoteId, rev, base, conflicts, lastSyncAt, role } */
export const stateKey = tripId => 'sync:' + tripId;
const MAX_CONFLICTS = 200;

function addConflicts(old, fresh, at) {
  const byKey = new Map((old || []).map(c => [c.key, c]));
  for (const c of fresh) byKey.set(c.key, { ...c, at });
  return [...byKey.values()].slice(-MAX_CONFLICTS);
}

/** Compartilha uma viagem local: cria a cópia no servidor. */
export async function shareTrip({ api, local, saveState, now = () => new Date().toISOString() }) {
  const doc = sharedDoc(local);
  const r = await api.create(doc);
  // Resposta perdida + nova tentativa: o servidor devolve o registro existente; a base passa a ser a versão dele
  // e a próxima sincronização mescla (nada é sobrescrito).
  const remote = r.existing ? await api.pull(r.id) : null;
  const state = { remoteId: r.id, rev: remote ? remote.rev : r.rev, base: remote ? remote.doc : doc, conflicts: [], lastSyncAt: now(), role: 'owner' };
  await saveState(state);
  return state;
}

/** Entra numa viagem por convite: baixa e cria a viagem local (mesmo id). Recusa se o id já existir sem vínculo. */
export async function joinTrip({ api, code, getLocal, createLocal, saveState, normalize, getState = async () => null, now = () => new Date().toISOString() }) {
  const remoteId = await api.accept(code);
  const remote = await api.pull(remoteId);
  if (!remote) throw new SyncError('not_member', 'Convite aceito, mas a viagem não pôde ser baixada. Tente sincronizar de novo.');
  const existing = await getLocal(remote.doc.id);
  if (existing) {
    const old = await getState(existing.id);
    if (old?.remoteId === remoteId) return { trip: existing, state: old, relinked: true }; // já vinculada: nada muda
    // Recuperação idempotente (ex.: conexão caiu depois de criar a cópia local): vincula sem sobrescrever;
    // a próxima sincronização mescla a cópia local com o servidor.
    const state = { remoteId, rev: remote.rev, base: remote.doc, conflicts: [], lastSyncAt: now(), role: 'editor' };
    await saveState(state);
    return { trip: existing, state, relinked: true };
  }
  const t = normalize(applyShared(null, remote.doc));
  t.rev = 1; t.updatedAt = now();
  // Base = o documento do servidor: se a normalização local mudar algo, isso vai na próxima sincronização.
  const state = { remoteId, rev: remote.rev, base: remote.doc, conflicts: [], lastSyncAt: now(), role: 'editor' };
  await createLocal(t);
  await saveState(state);
  return { trip: t, state };
}

/**
 * Sincroniza uma viagem compartilhada.
 * getLocal(): viagem atual no aparelho; saveLocal(trip, expectedRev): grava ou lança erro 'conflict'.
 * Retorna { state, trip, pulled, pushed, newConflicts }.
 */
export async function syncTrip({ api, state, getLocal, saveLocal, saveState, normalize, validate = () => [], now = () => new Date().toISOString() }) {
  let pulled = false, newConflicts = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const remote = await api.pull(state.remoteId);
    if (!remote) throw new SyncError('not_member', 'A viagem compartilhada não está mais disponível no servidor. A cópia deste aparelho foi mantida.');
    let cur = await getLocal();
    if (!cur) throw new SyncError('no_local', 'A viagem não existe mais neste aparelho.');
    if (remote.rev !== state.rev) {
      const m = merge3(state.base, sharedDoc(cur), remote.doc, { protect: protectedKeys(cur) });
      const next = normalize(applyShared(cur, m.doc));
      // Integridade financeira: uma mesclagem que quebraria as invariantes não é gravada (nada muda no aparelho).
      if (validate(next).length && !validate(cur).length) throw new SyncError('integrity', SYNC_MSG.integrity);
      // Conflitos guardados ANTES de gravar a mesclagem: uma interrupção entre as gravações não perde a versão local.
      if (m.conflicts.length) { state = { ...state, conflicts: addConflicts(state.conflicts, m.conflicts, now()) }; await saveState(state); }
      if (canon(sharedDoc(next)) !== canon(sharedDoc(cur))) {
        next.rev = (cur.rev || 0) + 1;
        next.updatedAt = now();
        await saveLocal(next, cur.rev || 0);
        cur = next;
        pulled = true;
      }
      newConflicts = newConflicts.concat(m.conflicts);
      state = { ...state, rev: remote.rev, base: remote.doc, conflicts: addConflicts(state.conflicts, m.conflicts, now()) };
      await saveState(state);
    }
    const out = sharedDoc(cur);
    if (canon(out) === canon(state.base)) {
      state = { ...state, lastSyncAt: now() };
      await saveState(state);
      return { state, trip: cur, pulled, pushed: false, newConflicts };
    }
    const rev = await api.push(state.remoteId, state.rev, out);
    if (rev === null) continue; // outro aparelho gravou entre a leitura e o envio: mescla de novo
    state = { ...state, rev, base: out, lastSyncAt: now() };
    await saveState(state);
    return { state, trip: cur, pulled, pushed: true, newConflicts };
  }
  throw new SyncError('busy', 'O outro aparelho está alterando esta viagem agora. Tente sincronizar de novo em instantes.');
}

/** Resolve um conflito. keep 'mine' reaplica a versão local guardada; 'theirs' mantém a que está valendo. */
export async function resolveConflict({ state, key, keep, getLocal, saveLocal, saveState, normalize, now = () => new Date().toISOString() }) {
  const c = (state.conflicts || []).find(x => x.key === key);
  if (!c) return state;
  if (keep === 'mine') {
    const cur = await getLocal();
    const doc = applyConflictChoice(sharedDoc(cur), key, c.local);
    const next = normalize(applyShared(cur, doc));
    next.rev = (cur.rev || 0) + 1;
    next.updatedAt = now();
    await saveLocal(next, cur.rev || 0);
  }
  const s = { ...state, conflicts: state.conflicts.filter(x => x.key !== key) };
  await saveState(s);
  return s;
}

/** Há alterações locais ainda não enviadas? */
export const hasPending = (state, local) => !!(state && local && canon(sharedDoc(local)) !== canon(state.base));
