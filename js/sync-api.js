// ATLAS 0.7.0 — cliente mínimo do Supabase (Auth + REST/RPC) via fetch, sem bibliotecas.
// Só a chave pública (anon/publishable) — a segurança vem do RLS e das funções do servidor.

export class SyncError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MSG = {
  offline: 'Sem conexão com a sincronização. As alterações continuam salvas neste aparelho e serão enviadas depois.',
  auth: 'Sua sessão expirou. Entre novamente na conta de sincronização.',
  credentials: 'E-mail ou senha incorretos.',
  exists: 'Este e-mail já tem conta. Use "Entrar".',
  unconfirmed: 'Confirme o e-mail pelo link recebido e depois entre.',
  invalid_invite: 'Convite inválido, expirado ou já usado.',
  trip_full: 'Esta viagem já tem dois participantes.',
  not_member: 'Você não participa mais desta viagem compartilhada.',
  not_owner: 'Só quem compartilhou a viagem pode gerar convites.',
  too_large: 'A viagem ficou grande demais para sincronizar.',
  limit: 'Limite de viagens compartilhadas atingido.',
  signup_disabled: 'O cadastro de novas contas está desativado. Peça ao responsável pelo ATLAS para criar a sua conta.',
  integrity: 'A sincronização foi interrompida para proteger as finanças: o resultado da mesclagem ficaria inconsistente. Nada foi alterado neste aparelho.',
  weak: 'Senha fraca: use pelo menos 8 caracteres.',
  rate: 'Muitas tentativas. Aguarde alguns minutos.',
  server: 'O servidor de sincronização não respondeu como esperado. Nada foi perdido; tente de novo.',
};
export const SYNC_MSG = MSG;

function mapError(status, j) {
  const t = `${j?.message || ''} ${j?.msg || ''} ${j?.error_description || ''} ${j?.error_code || ''} ${j?.code || ''}`.toLowerCase();
  for (const c of ['invalid_invite', 'trip_full', 'not_member', 'not_owner', 'limit']) if (t.includes(c)) return new SyncError(c, MSG[c]);
  if (t.includes('signup') && (t.includes('not allowed') || t.includes('disabled'))) return new SyncError('signup_disabled', MSG.signup_disabled);
  if (t.includes('invite_rate')) return new SyncError('rate', MSG.rate);
  if (t.includes('invalid login') || t.includes('invalid_credentials')) return new SyncError('credentials', MSG.credentials);
  if (t.includes('already registered') || t.includes('user_already_exists')) return new SyncError('exists', MSG.exists);
  if (t.includes('not confirmed') || t.includes('email_not_confirmed')) return new SyncError('unconfirmed', MSG.unconfirmed);
  if (t.includes('password') && (t.includes('weak') || t.includes('at least'))) return new SyncError('weak', MSG.weak);
  if (t.includes('check constraint') || t.includes('23514')) return new SyncError('too_large', MSG.too_large);
  if (status === 429) return new SyncError('rate', MSG.rate);
  if (status === 401 || t.includes('jwt')) return new SyncError('auth', MSG.auth);
  return new SyncError('server', MSG.server);
}

/**
 * session: { access_token, refresh_token, expires_at (s), user: { id, email } } — persistida por saveSession.
 */
export function createApi({ url, key, fetchFn = (...a) => fetch(...a), loadSession = async () => null, saveSession = async () => {}, now = () => Date.now() }) {
  const base = String(url || '').replace(/\/+$/, '');
  let session, loaded = false;
  const load = async () => { if (!loaded) { session = (await loadSession()) || null; loaded = true; } return session; };
  const setSession = async s => { session = s || null; loaded = true; await saveSession(session); };

  async function raw(path, { method = 'GET', body, token } = {}) {
    // Chave publishable (sb_publishable_…) não é JWT: vai só em apikey; Authorization leva apenas o token do usuário.
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    let res;
    try { res = await fetchFn(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' }); }
    catch { throw new SyncError('offline', MSG.offline); }
    const text = await res.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    if (!res.ok) throw mapError(res.status, j);
    return j;
  }
  const fromAuth = j => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(now() / 1000) + (j.expires_in || 3600), user: { id: j.user?.id, email: j.user?.email } });

  // Uma renovação por vez: chamadas paralelas reaproveitam a mesma (o refresh token é rotativo).
  let refreshing = null;
  const refresh = () => (refreshing ||= doRefresh().finally(() => { refreshing = null; }));
  async function doRefresh() {
    const s = await load();
    if (!s?.refresh_token) throw new SyncError('auth', MSG.auth);
    try { await setSession(fromAuth(await raw('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } }))); }
    catch (e) { if (e.code !== 'offline') await setSession(null); throw e.code === 'offline' ? e : new SyncError('auth', MSG.auth); }
  }
  async function call(path, opts = {}) {
    let s = await load();
    if (!s) throw new SyncError('auth', MSG.auth);
    if ((s.expires_at || 0) - 60 < now() / 1000) { await refresh(); s = session; }
    try { return await raw(path, { ...opts, token: s.access_token }); }
    catch (e) {
      if (e.code !== 'auth') throw e;
      await refresh();
      return raw(path, { ...opts, token: session.access_token });
    }
  }
  const rpc = (fn, args) => call('/rest/v1/rpc/' + fn, { method: 'POST', body: args });
  const checkId = id => { if (!UUID.test(String(id))) throw new SyncError('server', MSG.server); return id; };

  return {
    configured: !!(base && key),
    session: async () => (await load()) || null,
    async signUp(email, password) {
      const j = await raw('/auth/v1/signup', { method: 'POST', body: { email, password } });
      if (j?.access_token) { await setSession(fromAuth(j)); return { signedIn: true }; }
      return { signedIn: false, needsConfirm: true };
    },
    async signIn(email, password) {
      await setSession(fromAuth(await raw('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })));
      return session.user;
    },
    async signOut() {
      const s = await load();
      if (s) await raw('/auth/v1/logout', { method: 'POST', token: s.access_token }).catch(() => {});
      await setSession(null);
    },
    async pull(id) {
      const rows = await call(`/rest/v1/shared_trips?id=eq.${checkId(id)}&select=id,rev,doc,updated_at,updated_by`);
      const r = Array.isArray(rows) ? rows[0] : null;
      return r ? { id: r.id, rev: Number(r.rev), doc: r.doc, updatedAt: r.updated_at, updatedBy: r.updated_by } : null;
    },
    async create(doc) { const r = await rpc('atlas_create_trip', { p_doc: doc }); return { id: r.id, rev: Number(r.rev), existing: !!r.existing }; },
    /** Grava só se o servidor ainda estiver em baseRev. Retorna a nova revisão, ou null (alguém gravou antes). */
    async push(id, baseRev, doc) { const r = await rpc('atlas_push_trip', { p_id: checkId(id), p_base_rev: baseRev, p_doc: doc }); return r?.ok ? Number(r.rev) : null; },
    invite: id => rpc('atlas_create_invite', { p_id: checkId(id) }),
    async accept(code) {
      const r = await rpc('atlas_accept_invite', { p_code: String(code || '').slice(0, 40) });
      if (r?.error || !r?.trip_id) throw mapError(400, { message: r?.error || 'invalid_invite' }); // falha registrada no servidor (limite de tentativas)
      return r.trip_id;
    },
    leave: id => rpc('atlas_leave_trip', { p_id: checkId(id) }),
    async members(id) { const rows = await call(`/rest/v1/trip_members?trip_id=eq.${checkId(id)}&select=user_id,role`); return Array.isArray(rows) ? rows : []; },
  };
}
