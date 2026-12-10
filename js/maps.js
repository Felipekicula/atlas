// ATLAS — links do Google Maps (sem API key) e mapa Leaflet/OpenStreetMap.
// Política de uso dos tiles do OSM: identificar o site de origem. Só os tiles enviam a ORIGEM (sem caminho nem dados);
// o restante do app continua com <meta name="referrer" content="no-referrer"> (Fase G2).
export const TILE_REFERRER = 'origin';
import { esc } from './util.js';

export const maplink = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);

const hasCoords = e => Number.isFinite(e.lat) && Number.isFinite(e.lng);
/** Texto usado para localizar o item no Google Maps: endereço/nome do local ou coordenadas. */
export const itemQuery = e => e.place || (hasCoords(e) ? `${e.lat},${e.lng}` : '');
/** Link "abrir no mapa" do item (link original do Google Maps quando houver). */
export const itemLink = e => e.mapsUrl || (itemQuery(e) ? maplink(itemQuery(e)) : '');

/** Paradas com local, sem repetir paradas consecutivas iguais (igual ao protótipo). */
export function routeStops(list) {
  return list.filter(itemQuery).filter((e, i, a) => i === 0 || itemQuery(e) !== itemQuery(a[i - 1]));
}

export function routeURL(stops, mode = 'driving') {
  const p = stops.map(itemQuery);
  if (p.length === 1) return maplink(p[0]);
  return 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(p[0]) + '&destination=' + encodeURIComponent(p.at(-1)) +
    '&travelmode=' + mode + (p.length > 2 ? '&waypoints=' + encodeURIComponent(p.slice(1, -1).join('|')) : '');
}

/** Trechos de até 5 paradas (a última de um trecho é a primeira do próximo). */
export function routeChunks(stops) {
  const chunks = [];
  for (let i = 0; i < stops.length; i += 4) {
    const part = stops.slice(i, i + 5);
    if (part.length > 1 || !chunks.length) chunks.push(part);
  }
  return chunks.filter(c => c.length);
}

export const hasCoordsItem = hasCoords;

/** Mapa historico: um marcador por lugar visitado com coordenadas cadastradas (sem linha de rota). */
export function initHistoryMap(el, points) {
  const pts = points.filter(hasCoords);
  if (!globalThis.L || !el || !pts.length) return null;
  el.classList.remove('hidden');
  const L = globalThis.L;
  const map = L.map(el, { zoomAnimation: false }).setView([pts[0].lat, pts[0].lng], 12, { animate: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors', referrerPolicy: TILE_REFERRER }).addTo(map);
  for (const p of pts) L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: '#173e35', fillOpacity: 0.95, className: 'atlas-visited' }).addTo(map).bindPopup(esc(p.title) + (p.tripTitle ? ' · ' + esc(p.tripTitle) : ''));
  if (pts.length > 1) map.fitBounds(pts.map(p => [p.lat, p.lng]), { padding: [30, 30], animate: false });
  return map;
}

/**
 * Desenha o mapa: pinos = atividades do dia (com linha tracejada da sequência planejada),
 * círculos laranja = sugestões, círculo azul = localização atual. Retorna a instância (ou null).
 */
export function initMap(el, list, { places = [], myLoc = null } = {}) {
  const stops = routeStops(list).filter(hasCoords);
  const sugg = places.filter(hasCoords);
  if (!globalThis.L || !el || (!stops.length && !sugg.length && !myLoc)) return null;
  el.classList.remove('hidden');
  const L = globalThis.L;
  const first = stops[0] || sugg[0] || myLoc;
  const map = L.map(el, { zoomAnimation: false }).setView([first.lat, first.lng], 13, { animate: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors', referrerPolicy: TILE_REFERRER }).addTo(map);
  const pts = stops.map(e => {
    L.marker([e.lat, e.lng], { title: e.title }).addTo(map).bindPopup(esc(e.title));
    return [e.lat, e.lng];
  });
  if (pts.length > 1) L.polyline(pts, { color: '#315f4b', dashArray: '6 7' }).addTo(map).bindTooltip('Sequência planejada (linha reta, não é rota por ruas)');
  const all = [...pts];
  for (const p of sugg) {
    L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: '#c66a43', fillOpacity: 0.95, className: 'atlas-sugg' }).addTo(map).bindPopup('Sugestão: ' + esc(p.title));
    all.push([p.lat, p.lng]);
  }
  if (myLoc) {
    L.circleMarker([myLoc.lat, myLoc.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#2f6fd6', fillOpacity: 1, className: 'atlas-me' }).addTo(map).bindPopup('Você está aqui');
    map.setView([myLoc.lat, myLoc.lng], 15, { animate: false });
  } else if (all.length > 1) map.fitBounds(all, { padding: [35, 35], animate: false });
  return map;
}

/** Fase F: mapa dos resultados da descoberta (círculos verdes) e, se houver, a origem (sua localização ou centro). */
export function initResultsMap(el, points, origin = null) {
  const pts = points.filter(hasCoords);
  if (!globalThis.L || !el || (!pts.length && !origin)) return null;
  el.classList.remove('hidden');
  const L = globalThis.L;
  const first = pts[0] || origin;
  const map = L.map(el, { zoomAnimation: false }).setView([first.lat, first.lng], 13, { animate: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors', referrerPolicy: TILE_REFERRER }).addTo(map);
  const all = [];
  for (const p of pts) {
    L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: '#315f4b', fillOpacity: 0.95, className: 'atlas-result' }).addTo(map).bindPopup(esc(p.title));
    all.push([p.lat, p.lng]);
  }
  if (origin) {
    L.circleMarker([origin.lat, origin.lng], { radius: 9, color: '#fff', weight: 3, fillColor: origin.near ? '#2f6fd6' : '#c66a43', fillOpacity: 1, className: 'atlas-origin' }).addTo(map).bindPopup(esc(origin.label || 'Origem'));
    all.push([origin.lat, origin.lng]);
  }
  if (all.length > 1) map.fitBounds(all, { padding: [30, 30], animate: false });
  return map;
}
