// ATLAS — persistência em IndexedDB.
// Stores: trips (1 registro por viagem), photos (Blob, índice tripId), meta (chave/valor),
// snapshots (cópias integrais anteriores a migrações — v2).
// Cada viagem tem `rev`: a gravação só acontece se a revisão no banco for a esperada,
// o que impede uma aba de sobrescrever silenciosamente o que outra salvou.
//
// Versões do banco:
//   v1 (ATLAS v0.4, schema de dados 2)
//   v2 (ATLAS V2, schema 3): na própria transação de atualização, grava a cópia `pre-schema3` com as viagens
//      exatamente como estavam e só então grava as viagens migradas. Falhou → a transação é abortada e o banco
//      continua v1, intacto. Depois disso, o código da v0.4 não consegue mais abrir o banco (VersionError) e,
//      portanto, não grava dados no formato antigo por cima dos novos.
import { normTrip, dataIssues } from './model.js';

export const DB_VERSION = 2;
export const DEFAULT_DB = 'atlas';
export const SNAPSHOT_ID = 'pre-schema3';
const NAME_RE = /^atlas(-[a-z0-9]{1,30})?$/;
const HOMOLOG_RE = /^atlas-[a-z0-9]{1,30}$/;

/**
 * Configuração do banco (falha fechada — nunca cai no banco de produção por engano):
 *   <meta name="atlas-env">  OBRIGATÓRIA: "production" ou "homolog" (Fase D: ausente/vazia/outra → erro)
 *   <meta name="atlas-db">   vazio/ausente = "atlas" (só em produção) · "atlas-<nome>"
 * Homologação exige "atlas-<nome>". Qualquer configuração ausente ou inválida → erro `config`, nenhum banco é aberto —
 * inclusive quando as duas metas foram removidas de uma cópia de homologação.
 * Mesma origem + nomes diferentes = bancos diferentes.
 */
export function resolveDbConfig(doc = globalThis.document) {
  if (!doc?.querySelector) return { name: DEFAULT_DB, env: 'production' }; // Node (testes)
  const meta = n => doc.querySelector(`meta[name="${n}"]`);
  const envMeta = meta('atlas-env'), dbMeta = meta('atlas-db');
  if (!envMeta) return { error: 'config', env: null };
  const env = envMeta.content?.trim() || '', db = dbMeta?.content?.trim() || '';
  if (env === 'homolog') return HOMOLOG_RE.test(db) ? { name: db, env } : { error: 'config', env };
  if (env !== 'production') return { error: 'config', env };
  if (!db) return { name: DEFAULT_DB, env };
  return NAME_RE.test(db) ? { name: db, env } : { error: 'config', env };
}
/** Nome do banco configurado, ou null se a configuração for inválida (o app não abre nenhum banco). */
export const configuredDbName = () => resolveDbConfig().name || null;
export const isValidDbName = n => NAME_RE.test(n);

export class StoreError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.code = code;
    this.cause = cause;
  }
}

const MSG = {
  quota: 'Sem espaço de armazenamento. Nada foi salvo. Exporte um backup e remova fotos antigas.',
  conflict: 'Esta viagem foi alterada em outra aba ou janela. Recarreguei os dados; refaça a alteração.',
  io: 'Não foi possível salvar. Nada foi alterado.',
  unavailable: 'Este navegador não permite armazenamento local (verifique o modo anônimo).',
  newer: 'Seus dados foram atualizados por uma versão mais nova do ATLAS. Recarregue a página para usar a versão atual.',
  migration: 'Não foi possível atualizar o formato dos seus dados. Nada foi alterado; os dados antigos continuam intactos. Recarregue para tentar de novo e, se persistir, exporte um backup.',
  blocked: 'Para concluir a atualização dos dados, feche as outras abas ou janelas do ATLAS.',
  config: 'Configuração do banco de dados ausente ou inválida nesta cópia do ATLAS. Por segurança, nenhum dado foi aberto.',
};
export const STORE_MSG = MSG;

function wrap(e) {
  if (e instanceof StoreError) return e;
  if (e?.name === 'QuotaExceededError') return new StoreError('quota', MSG.quota, e);
  return new StoreError('io', MSG.io, e);
}

/** Migração padrão de uma viagem do banco v1 para o schema 3 (pura e idempotente). */
export const migrateTripRecord = (raw, { travelerNames } = {}) => {
  const t = normTrip(raw, travelerNames ? { travelerNames } : {});
  t.rev = (Number(raw?.rev) || 0) + 1;
  return t;
};

/**
 * Atualiza a estrutura e os dados dentro da transação `versionchange` (atômica).
 * opts.migrate permite injetar a função de migração (testes de falha).
 */
function upgrade(db, tx, oldVersion, opts, fail) {
  if (!db.objectStoreNames.contains('trips')) db.createObjectStore('trips', { keyPath: 'id' });
  if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' }).createIndex('tripId', 'tripId');
  if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
  if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
  if (oldVersion < 1 || oldVersion >= 2) return; // banco novo: nada a migrar
  const trips = tx.objectStore('trips'), meta = tx.objectStore('meta');
  const all = trips.getAll();
  all.onsuccess = () => {
    const raw = all.result;
    const names = meta.get('travelerNames');
    names.onsuccess = () => {
      const photoKeys = tx.objectStore('photos').getAllKeys();
      photoKeys.onsuccess = () => {
        try {
          const travelerNames = Array.isArray(names.result?.value) ? names.result.value : undefined;
          const now = new Date().toISOString();
          tx.objectStore('snapshots').put({ id: SNAPSHOT_ID, createdAt: now, fromDbVersion: oldVersion, fromSchema: 2, trips: raw, photoIds: photoKeys.result });
          const migrate = opts.migrate || migrateTripRecord;
          const migrated = raw.map(t => migrate(t, { travelerNames }));
          migrated.forEach(t => trips.put(t));
          let issues = null;
          try { issues = dataIssues(migrated); } catch { /* migração injetada (testes) */ }
          meta.put({ key: 'migratedSchema3', value: { at: now, trips: raw.length, fromDbVersion: oldVersion, issues } });
        } catch (e) {
          fail(e);
        }
      };
    };
  };
}

const connections = new Map();
let blockedHandler = null;
/** Chamado quando a atualização do banco espera outras abas fecharem (o app mostra um aviso). */
export const onBlocked = fn => { blockedHandler = fn; };

/**
 * Abre (e, se preciso, atualiza) o banco `name`. Usado pelo app via open(); exportado para testes.
 * opts: { version, migrate, onBlocked }
 */
export function openDatabase(name = configuredDbName(), opts = {}) {
  if (!name || !NAME_RE.test(name)) return Promise.reject(new StoreError('config', MSG.config));
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new StoreError('unavailable', MSG.unavailable));
    let r, failure = null;
    try { r = indexedDB.open(name, opts.version || DB_VERSION); } catch (e) { return reject(new StoreError('unavailable', MSG.unavailable, e)); }
    r.onupgradeneeded = e => {
      const fail = err => { failure = new StoreError('migration', MSG.migration, err); try { r.transaction.abort(); } catch { /* já encerrada */ } };
      try { upgrade(r.result, r.transaction, e.oldVersion, opts, fail); } catch (err) { fail(err); }
    };
    r.onblocked = () => { (opts.onBlocked || blockedHandler)?.(new StoreError('blocked', MSG.blocked)); };
    r.onsuccess = () => {
      const d = r.result;
      // Outra aba (versão mais nova) pediu atualização: fecha para não bloquear; a próxima operação reabre.
      d.onversionchange = () => { d.close(); connections.delete(name); };
      resolve(d);
    };
    r.onerror = e => {
      e.preventDefault?.();
      const er = r.error;
      if (failure) reject(failure);
      else if (er?.name === 'VersionError') reject(new StoreError('newer', MSG.newer, er));
      else if (er?.name === 'AbortError') reject(new StoreError('migration', MSG.migration, er));
      else reject(new StoreError('unavailable', MSG.unavailable, er));
    };
  });
}

/** Conexão do app com o banco configurado (reaproveitada; reaberta depois de um versionchange). */
export function open(name = configuredDbName()) {
  if (!name) return Promise.reject(new StoreError('config', MSG.config));
  if (!connections.has(name)) {
    const p = openDatabase(name).catch(e => { connections.delete(name); throw e; });
    connections.set(name, p);
  }
  return connections.get(name);
}

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/** Executa `fn` numa transação. Resolve só quando a transação é confirmada (oncomplete). */
async function run(stores, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    let tx, result, failure;
    try { tx = d.transaction(stores, mode); } catch (e) { return reject(wrap(e)); }
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || wrap(tx.error));
    const abort = e => { failure = failure || wrap(e); try { tx.abort(); } catch { /* já encerrada */ } };
    try {
      Promise.resolve(fn(tx)).then(v => { result = v; }, abort);
    } catch (e) {
      abort(e);
    }
  });
}

export const getAllTrips = () => run(['trips'], 'readonly', tx => req(tx.objectStore('trips').getAll()));
export const getTrip = id => run(['trips'], 'readonly', tx => req(tx.objectStore('trips').get(id)));

/** Grava a viagem se a revisão no banco for `expectedRev` (0 = viagem nova). */
export function saveTrip(trip, expectedRev) {
  return run(['trips'], 'readwrite', async tx => {
    const s = tx.objectStore('trips');
    const cur = await req(s.get(trip.id));
    if ((cur ? cur.rev || 0 : 0) !== expectedRev || (!cur && expectedRev !== 0)) throw new StoreError('conflict', MSG.conflict);
    await req(s.put(trip));
    return trip;
  });
}

/** Exclui a viagem e suas fotos — exceto as citadas pelas cópias de segurança (continuam recuperáveis). */
export const deleteTrip = id =>
  run(['trips', 'photos', 'snapshots'], 'readwrite', async tx => {
    tx.objectStore('trips').delete(id);
    const keep = snapshotIdsFrom(await req(tx.objectStore('snapshots').getAll()));
    const keys = await req(tx.objectStore('photos').index('tripId').getAllKeys(id));
    keys.filter(k => !keep.has(k)).forEach(k => tx.objectStore('photos').delete(k));
  });

/**
 * Escrita em lote numa única transação (importação/migração). mode 'replace' apaga viagens e fotos antes —
 * exceto as fotos citadas pelas cópias de segurança (snapshots), para que a recuperação continue completa.
 */
export const writeAll = ({ trips, photos, replace = false }) =>
  run(['trips', 'photos', 'snapshots'], 'readwrite', async tx => {
    if (replace) {
      tx.objectStore('trips').clear();
      const keep = snapshotIdsFrom(await req(tx.objectStore('snapshots').getAll()));
      const keys = await req(tx.objectStore('photos').getAllKeys());
      keys.filter(k => !keep.has(k)).forEach(k => tx.objectStore('photos').delete(k));
    }
    photos.forEach(p => tx.objectStore('photos').put(p));
    trips.forEach(t => tx.objectStore('trips').put(t));
  });

export const putPhoto = p => run(['photos'], 'readwrite', tx => req(tx.objectStore('photos').put(p)));
export const getPhoto = id => run(['photos'], 'readonly', tx => req(tx.objectStore('photos').get(id)));
export const getAllPhotos = () => run(['photos'], 'readonly', tx => req(tx.objectStore('photos').getAll()));
/** Apaga fotos — nunca as citadas pelas cópias de segurança (recuperação completa). Retorna os ids apagados. */
export const deletePhotos = ids => run(['photos', 'snapshots'], 'readwrite', async tx => {
  const keep = snapshotIdsFrom(await req(tx.objectStore('snapshots').getAll()));
  const del = ids.filter(id => !keep.has(id));
  del.forEach(id => tx.objectStore('photos').delete(id));
  return del;
});
export const getAllPhotoKeys = () => run(['photos'], 'readonly', tx => req(tx.objectStore('photos').getAllKeys()));

export const getMeta = key => run(['meta'], 'readonly', async tx => (await req(tx.objectStore('meta').get(key)))?.value);
export const setMeta = (key, value) => run(['meta'], 'readwrite', tx => req(tx.objectStore('meta').put({ key, value })));

/** Pede ao navegador para não apagar os dados automaticamente. */
export async function requestPersist() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) || false;
  } catch {
    return false;
  }
}

// ---------------- cópias anteriores à migração ----------------
export const getSnapshot = (id = SNAPSHOT_ID) => run(['snapshots'], 'readonly', tx => req(tx.objectStore('snapshots').get(id)));
export const deleteSnapshot = (id = SNAPSHOT_ID) => run(['snapshots'], 'readwrite', tx => req(tx.objectStore('snapshots').delete(id)));
/** Fotos citadas pelas cópias de segurança: não podem ser removidas pela limpeza de órfãs enquanto a cópia existir. */
export const snapshotPhotoIds = async () => snapshotIdsFrom(await run(['snapshots'], 'readonly', tx => req(tx.objectStore('snapshots').getAll())));
function snapshotIdsFrom(all) {
  const ids = new Set();
  for (const s of all) for (const t of s.trips || []) {
    if (t?.coverPhotoId) ids.add(t.coverPhotoId);
    for (const m of t?.memories || []) for (const p of m?.photoIds || []) ids.add(p);
  }
  return ids;
}

// Aviso entre abas: outra aba recarrega a viagem alterada. Canal separado por banco (homologação × produção).
const dbForChannel = configuredDbName();
const chName = dbForChannel === DEFAULT_DB ? 'atlas' : 'atlas:' + dbForChannel;
export const channelName = dbForChannel ? chName : null;
const channel = dbForChannel && 'BroadcastChannel' in globalThis ? new BroadcastChannel(chName) : null;
channel?.unref?.(); // Node (testes): não segura o processo aberto
export const notify = msg => { try { channel?.postMessage(msg); } catch { /* sem canal */ } };
export const onRemote = fn => { if (channel) channel.onmessage = e => fn(e.data); };
