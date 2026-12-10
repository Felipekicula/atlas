// ATLAS — Descoberta (Fase F): acesso à rede dos provedores (D-V2-46).
// Só por ação explícita; sem novas tentativas automáticas; sem alternar servidores; respeita Retry-After.
// fetch, relógio e espera são injetáveis para testes reprodutíveis.

export class NetError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}
export const NET_MSG = {
  offline: 'Sem conexão. Mostrando apenas o que está guardado no aparelho.',
  timeout: 'O provedor demorou demais para responder.',
  aborted: 'Pesquisa substituída por outra mais recente.',
  forbidden: 'O provedor recusou o acesso (HTTP 403). Pausado por 30 minutos.',
  rate: 'Limite de consultas do provedor atingido (HTTP 429).',
  server: 'O provedor está indisponível no momento (erro do servidor).',
  http: 'Resposta inesperada do provedor.',
  invalid: 'O provedor respondeu em um formato inesperado.',
  cooldown: 'Provedor em pausa após recusar consultas.',
  network: 'Não foi possível falar com o provedor (rede, serviço fora do ar ou resposta bloqueada pelo navegador — comum quando o provedor limita consultas).',
};

/** Retry-After em segundos ou data HTTP → milissegundos (null se ausente/ilegível). */
export function parseRetryAfter(v, now = Date.now()) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  if (/^\d+$/.test(s)) return Number(s) * 1000;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.max(0, t - now);
}

/**
 * Cliente por provedor. opts: { name, minIntervalMs, timeoutMs, fetch, now, sleep, online }
 * Estado (pausas e intervalo) vale para a sessão; não há fila oculta nem consultas em segundo plano.
 */
export function createClient({ name, minIntervalMs = 1000, timeoutMs = 12000, defaultCooldownMs = 60000, fetch: f = (...a) => globalThis.fetch(...a), now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), online = () => globalThis.navigator?.onLine !== false } = {}) {
  const st = { lastAt: -Infinity, blockedUntil: 0, reason: '' };
  async function getJSON(url, { signal, headers = {}, parse = 'json' } = {}) {
    if (!online()) throw new NetError('offline', NET_MSG.offline);
    if (now() < st.blockedUntil) throw new NetError('cooldown', `${NET_MSG.cooldown} Tente após ${new Date(st.blockedUntil).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`, { until: st.blockedUntil, provider: name });
    const wait = st.lastAt + minIntervalMs - now();
    if (wait > 0) {
      await Promise.race([sleep(wait), new Promise((_, rej) => signal?.addEventListener('abort', () => rej(new NetError('aborted', NET_MSG.aborted)), { once: true }))]);
    }
    if (signal?.aborted) throw new NetError('aborted', NET_MSG.aborted);
    st.lastAt = now();
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    let res;
    try {
      res = await f(url, { headers, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin', cache: 'no-store' });
    } catch (e) {
      if (timedOut) throw new NetError('timeout', NET_MSG.timeout, { provider: name });
      if (signal?.aborted) throw new NetError('aborted', NET_MSG.aborted);
      throw new NetError(online() ? 'network' : 'offline', online() ? NET_MSG.network : NET_MSG.offline, { provider: name });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
    if (res.status === 429) {
      const ra = parseRetryAfter(res.headers?.get?.('retry-after'), now());
      st.blockedUntil = now() + Math.max(ra ?? defaultCooldownMs, 5000);
      throw new NetError('rate', NET_MSG.rate, { retryAfterMs: ra, until: st.blockedUntil, provider: name });
    }
    if (res.status === 403) { st.blockedUntil = now() + 30 * 60000; throw new NetError('forbidden', NET_MSG.forbidden, { provider: name }); }
    if (res.status >= 500) throw new NetError('server', NET_MSG.server, { status: res.status, provider: name });
    if (!res.ok) throw new NetError('http', `${NET_MSG.http} (HTTP ${res.status})`, { status: res.status, provider: name });
    const text = await res.text();
    if (parse === 'text') return text;
    try { return JSON.parse(text); } catch {
      // Alguns provedores (ex.: GDELT) avisam limite em texto com HTTP 200.
      if (/limit requests|too many|rate limit/i.test(text)) { st.blockedUntil = now() + defaultCooldownMs; throw new NetError('rate', NET_MSG.rate, { until: st.blockedUntil, provider: name }); }
      throw new NetError('invalid', NET_MSG.invalid, { provider: name });
    }
  }
  return { name, getJSON, state: st };
}
