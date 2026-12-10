// ATLAS — exportação, importação, migração do protótipo v0.1 e recuperação (cópia anterior à V2 e formato v0.4).
import { SCHEMA, LEGACY_KEY, parseBackup, planMerge, toLegacyTrip } from './model.js';
import { dataUrlToBlob, isoDate, uid } from './util.js';
import * as store from './store.js';
import { mergeLibrary, LIBRARY_KEY } from './library.js';
import { blobToDataUrl } from './ui.js';

export const backupFileName = (suffix = '') => `atlas-backup-${isoDate()}${suffix}.json`;

const photosToJson = photos => Promise.all(photos.map(async p => ({ id: p.id, tripId: p.tripId, type: p.type, data: await blobToDataUrl(p.blob) })));

/** Backup completo lido do banco (fonte de verdade), com fotos em base64. */
export async function buildBackup(activeId = null) {
  const trips = await store.getAllTrips();
  const photos = await store.getAllPhotos();
  return {
    app: 'atlas',
    schema: SCHEMA,
    exportedAt: new Date().toISOString(),
    activeId,
    trips,
    photos: await photosToJson(photos),
    library: (await store.getMeta(LIBRARY_KEY).catch(() => null)) || { v: 1, places: [] },
  };
}

/**
 * Recuperação integral do estado ANTERIOR à atualização para a V2: as viagens exatamente como estavam no
 * banco v1 (schema 2, valores originais em reais) + as fotos que elas citam. Importável na v0.4 e na V2.
 * Fotos apagadas depois da migração não existem mais e são contadas em `missingPhotos`
 * (a limpeza automática de fotos órfãs preserva as fotos citadas pela cópia).
 * Retorna null se o banco nunca foi migrado (não há cópia).
 */
export async function buildPreMigrationBackup() {
  const snap = await store.getSnapshot();
  if (!snap) return null;
  const want = new Set();
  for (const t of snap.trips) { if (t.coverPhotoId) want.add(t.coverPhotoId); (t.memories || []).forEach(m => (m.photoIds || []).forEach(id => want.add(id))); }
  const photos = (await store.getAllPhotos()).filter(p => want.has(p.id));
  return {
    backup: { app: 'atlas', schema: 2, exportedAt: new Date().toISOString(), snapshotCreatedAt: snap.createdAt, activeId: null, trips: snap.trips, photos: await photosToJson(photos) },
    missingPhotos: want.size - photos.length,
    trips: snap.trips.length,
  };
}

/**
 * Exportação de emergência no formato da v0.4 (schema 2) a partir dos dados ATUAIS — COM PERDAS:
 * não é restauração integral dos recursos financeiros novos (ver `toLegacyTrip`). `losses` soma o que se perde.
 */
export async function buildLegacyBackup() {
  const trips = await store.getAllTrips();
  const out = [], losses = {};
  for (const t of trips) {
    const { trip, losses: l } = toLegacyTrip(t);
    out.push(trip);
    for (const [k, v] of Object.entries(l)) losses[k] = (losses[k] || 0) + v;
  }
  // A v0.4 só conhece fotos de capa e de memórias; comprovantes ficam de fora.
  const want = new Set(out.flatMap(t => [t.coverPhotoId, ...t.memories.flatMap(m => m.photoIds)]).filter(Boolean));
  const photos = (await store.getAllPhotos()).filter(p => want.has(p.id));
  return { backup: { app: 'atlas', schema: 2, exportedAt: new Date().toISOString(), activeId: null, trips: out, photos: await photosToJson(photos) }, losses };
}

const photoRecord = (id, tripId, dataUrl) => {
  const blob = dataUrlToBlob(dataUrl);
  return { id, tripId, blob, type: blob.type, createdAt: new Date().toISOString() };
};

/**
 * Aplica um backup já validado (parseBackup).
 * merge: nunca sobrescreve — viagens existentes com conteúdo diferente entram como cópia.
 * replace: apaga tudo e grava o backup (exige confirmação explícita na interface).
 */
/**
 * Fotos importadas nunca sobrescrevem um arquivo que já existe no aparelho (inclusive as protegidas pela cópia
 * anterior à V2): ids coincidentes recebem um id novo, e a viagem importada passa a apontar para ele.
 */
export function avoidPhotoCollisions(trips, photos, taken) {
  const byTrip = new Map(trips.map(t => [t.id, t]));
  let renamed = 0;
  for (const p of photos) {
    if (!taken.has(p.id)) { taken.add(p.id); continue; }
    const old = p.id, nid = uid(), t = byTrip.get(p.tripId);
    p.id = nid; taken.add(nid); renamed++;
    if (!t) continue;
    if (t.coverPhotoId === old) t.coverPhotoId = nid;
    t.memories.forEach(m => { m.photoIds = m.photoIds.map(x => (x === old ? nid : x)); });
    (t.expenses || []).forEach(e => { e.receipts = (e.receipts || []).map(x => (x === old ? nid : x)); });
  }
  return renamed;
}

/**
 * Importa viagens e lugares salvos. A mescla dos lugares é calculada ANTES de gravar qualquer coisa
 * (uma recusa por limite não deixa importação parcial). Backup sem lugares salvos não apaga os existentes.
 */
export async function applyImport(parsed, existing, mode = 'merge') {
  let lib = null;
  if (parsed.library) lib = mergeLibrary(await store.getMeta(LIBRARY_KEY).catch(() => null), parsed.library, mode);
  const r = await applyTrips(parsed, existing, mode);
  r.saved = 0;
  if (lib) {
    const { added, ...clean } = lib;
    await store.setMeta(LIBRARY_KEY, clean);
    r.saved = mode === 'replace' ? clean.places.length : added || 0;
  }
  return r;
}

async function applyTrips(parsed, existing, mode) {
  const protectedIds = await store.snapshotPhotoIds().catch(() => new Set());
  if (mode === 'replace') {
    const revs = new Map(existing.map(t => [t.id, t.rev || 0]));
    const trips = parsed.trips.map(t => ({ ...structuredClone(t), rev: (revs.get(t.id) || 0) + (t.rev || 0) + 1 }));
    const photos = parsed.photos.map(p => ({ ...p }));
    // No "Substituir" só sobrevivem as fotos protegidas pela cópia: só elas podem colidir.
    const renamedPhotos = avoidPhotoCollisions(trips, photos, new Set(protectedIds));
    await store.writeAll({ trips, photos: photos.map(p => photoRecord(p.id, p.tripId, p.dataUrl)), replace: true });
    return { added: trips.length, copies: 0, skipped: 0, renamedPhotos };
  }
  const plan = planMerge(existing, parsed);
  const trips = [], photos = [];
  for (const { trip } of plan.add) {
    trips.push({ ...trip, rev: Math.max(1, trip.rev || 0) });
    parsed.photos.filter(p => p.tripId === trip.id).forEach(p => photos.push(photoRecord(p.id, trip.id, p.dataUrl)));
  }
  for (const { trip, photoIdMap, originalId } of plan.copies) {
    trips.push({ ...trip, rev: 1 });
    parsed.photos.filter(p => p.tripId === originalId).forEach(p => {
      const nid = photoIdMap.get(p.id);
      if (nid) photos.push(photoRecord(nid, trip.id, p.dataUrl));
    });
  }
  const taken = new Set([...(await store.getAllPhotoKeys()), ...protectedIds]);
  const raw = photos.map(p => ({ id: p.id, tripId: p.tripId, rec: p }));
  const renamedPhotos = avoidPhotoCollisions(trips, raw, taken);
  raw.forEach(r => { r.rec.id = r.id; });
  if (trips.length) await store.writeAll({ trips, photos: raw.map(r => r.rec) });
  return { added: plan.add.length, copies: plan.copies.length, skipped: plan.skipped.length, renamedPhotos };
}

/**
 * Migra o localStorage do protótipo (mesma origem) para o IndexedDB.
 * A chave antiga NÃO é apagada. Retorna null se não houver dados antigos.
 */
export async function migrateLegacy() {
  let raw = null;
  try { raw = localStorage.getItem(LEGACY_KEY); } catch { return null; }
  if (!raw) return null;
  const parsed = parseBackup(JSON.parse(raw));
  await store.writeAll({
    trips: parsed.trips.map(t => ({ ...t, rev: 1 })),
    photos: parsed.photos.map(p => photoRecord(p.id, p.tripId, p.dataUrl)),
  });
  await store.setMeta('migratedV1', new Date().toISOString());
  return parsed;
}
