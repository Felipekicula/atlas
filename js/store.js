// ATLAS — persistência em IndexedDB.
// Stores: trips (1 registro por viagem), photos (Blob, índice tripId), meta (chave/valor).
// Cada viagem tem `rev`: a gravação só acontece se a revisão no banco for a esperada,
// o que impede uma aba de sobrescrever silenciosamente o que outra salvou.

const DB_NAME = 'atlas';
const DB_VERSION = 1;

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
};

function wrap(e) {
  if (e instanceof StoreError) return e;
  if (e?.name === 'QuotaExceededError') return new StoreError('quota', MSG.quota, e);
  return new StoreError('io', MSG.io, e);
}

let dbPromise = null;

export function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new StoreError('unavailable', MSG.unavailable));
    let r;
    try { r = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { return reject(new StoreError('unavailable', MSG.unavailable, e)); }
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('trips')) d.createObjectStore('trips', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' }).createIndex('tripId', 'tripId');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => {
      const d = r.result;
      d.onversionchange = () => { d.close(); dbPromise = null; };
      resolve(d);
    };
    r.onerror = () => { dbPromise = null; reject(new StoreError('unavailable', MSG.unavailable, r.error)); };
  });
  return dbPromise;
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

export const deleteTrip = id =>
  run(['trips', 'photos'], 'readwrite', async tx => {
    tx.objectStore('trips').delete(id);
    const keys = await req(tx.objectStore('photos').index('tripId').getAllKeys(id));
    keys.forEach(k => tx.objectStore('photos').delete(k));
  });

/** Escrita em lote numa única transação (importação/migração). mode 'replace' apaga tudo antes. */
export const writeAll = ({ trips, photos, replace = false }) =>
  run(['trips', 'photos'], 'readwrite', tx => {
    if (replace) { tx.objectStore('trips').clear(); tx.objectStore('photos').clear(); }
    photos.forEach(p => tx.objectStore('photos').put(p));
    trips.forEach(t => tx.objectStore('trips').put(t));
  });

export const putPhoto = p => run(['photos'], 'readwrite', tx => req(tx.objectStore('photos').put(p)));
export const getPhoto = id => run(['photos'], 'readonly', tx => req(tx.objectStore('photos').get(id)));
export const getAllPhotos = () => run(['photos'], 'readonly', tx => req(tx.objectStore('photos').getAll()));
export const deletePhotos = ids => run(['photos'], 'readwrite', tx => { ids.forEach(id => tx.objectStore('photos').delete(id)); });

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

// Aviso entre abas: outra aba recarrega a viagem alterada.
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('atlas') : null;
export const notify = msg => { try { channel?.postMessage(msg); } catch { /* sem canal */ } };
export const onRemote = fn => { if (channel) channel.onmessage = e => fn(e.data); };
