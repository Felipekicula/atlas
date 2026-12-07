// ATLAS — exportação, importação e migração do protótipo v0.1.
import { SCHEMA, LEGACY_KEY, parseBackup, planMerge } from './model.js';
import { dataUrlToBlob, isoDate } from './util.js';
import * as store from './store.js';
import { blobToDataUrl } from './ui.js';

export const backupFileName = () => `atlas-backup-${isoDate()}.json`;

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
    photos: await Promise.all(photos.map(async p => ({ id: p.id, tripId: p.tripId, type: p.type, data: await blobToDataUrl(p.blob) }))),
  };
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
export async function applyImport(parsed, existing, mode = 'merge') {
  if (mode === 'replace') {
    const revs = new Map(existing.map(t => [t.id, t.rev || 0]));
    const trips = parsed.trips.map(t => ({ ...t, rev: (revs.get(t.id) || 0) + (t.rev || 0) + 1 }));
    const photos = parsed.photos.map(p => photoRecord(p.id, p.tripId, p.dataUrl));
    await store.writeAll({ trips, photos, replace: true });
    return { added: trips.length, copies: 0, skipped: 0 };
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
  if (trips.length) await store.writeAll({ trips, photos });
  return { added: plan.add.length, copies: plan.copies.length, skipped: plan.skipped.length };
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
