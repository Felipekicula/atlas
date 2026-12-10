// ATLAS Connect v1 — protocolo de troca com o ChatGPT. Módulo puro (sem DOM), testável no Node.
// Contrato: docs/ATLAS_CONNECT.md · Guia prático: docs/ATLAS_CONNECT_GUIA.md
import { clampStr, isValidDate, TIME_RE, normText, num, uid, dates, fmtRange, dayName, fmt, insertByTime } from './util.js';
import { normItem, CATEGORIES, allItems } from './model.js';
import { summarize } from './finance.js';
import { formatCents } from './money.js';

export const CONNECT = Object.freeze({
  schema: 'atlas.connect', v: 1,
  maxItems: 50,              // itens por pacote
  maxJson: 64 * 1024,        // JSON decodificado (caracteres)
  maxLink: 120000,           // fragmento aceito (caracteres)
  recommendedLink: 8000,     // acima disso, prefira colar o JSON
});

export class ConnectError extends Error {}

// ---------------- codificação ----------------
const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });

export function b64urlEncode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDecode(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new ConnectError('Link corrompido: base64url inválido.');
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  let bin;
  try { bin = atob(s + '==='.slice((s.length + 3) % 4)); } catch { throw new ConnectError('Link corrompido: base64url inválido.'); }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function readAll(stream, limit) {
  const reader = stream.getReader(), chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { reader.cancel().catch(() => {}); throw new ConnectError('Conteúdo grande demais para um link. Use a importação de JSON.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
const deflate = bytes => readAll(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw')), Infinity);
const inflate = (bytes, limit) => readAll(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')), limit);

/** Codifica um objeto: 'j' (percent-encoding, padrão), 'b' (base64url) ou 'z' (deflate-raw + base64url). */
export async function encodePayload(obj, enc = 'j') {
  const json = JSON.stringify(obj);
  // Codifica também ! ' ( ) * — o link não quebra dentro de Markdown nem em texto com parênteses.
  if (enc === 'j') return 'j.' + encodeURIComponent(json).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const bytes = te.encode(json);
  if (enc === 'b') return 'b.' + b64urlEncode(bytes);
  if (enc === 'z') return 'z.' + b64urlEncode(await deflate(bytes));
  throw new ConnectError('Codificação desconhecida: ' + enc);
}

/** Decodifica o valor após "#import=". Retorna o objeto JSON (ainda não validado). */
export async function decodePayload(str) {
  if (typeof str !== 'string' || !str) throw new ConnectError('Link de importação vazio.');
  if (str.length > CONNECT.maxLink) throw new ConnectError('Link grande demais. Peça ao ChatGPT o JSON e use “Colar resposta”.');
  const m = /^([jbz])\.(.*)$/s.exec(str);
  if (!m) throw new ConnectError('Formato de link desconhecido (esperado j., b. ou z.).');
  let json;
  if (m[1] === 'j') {
    try { json = decodeURIComponent(m[2]); } catch { json = m[2]; }
  } else {
    let bytes = b64urlDecode(m[2]);
    if (m[1] === 'z') {
      try { bytes = await inflate(bytes, CONNECT.maxJson * 4); } catch (e) { throw e instanceof ConnectError ? e : new ConnectError('Link corrompido: não foi possível descompactar.'); }
    }
    try { json = td.decode(bytes); } catch { throw new ConnectError('Link corrompido: texto inválido.'); }
  }
  if (json.length > CONNECT.maxJson) throw new ConnectError('Conteúdo grande demais (máximo de 64 KB). Divida as sugestões em mais de um link.');
  try { return JSON.parse(json); } catch { throw new ConnectError('O conteúdo recebido não é um JSON válido.'); }
}

/** Endereço base do app (sem fragmento, sem "index.html"). */
export function appBase(href) {
  const u = new URL(href);
  u.hash = '';
  u.search = '';
  u.pathname = u.pathname.replace(/index\.html$/, '');
  return u.href;
}
export async function makeLink(payload, base, enc = 'j') {
  return appBase(base) + '#import=' + (await encodePayload(payload, enc));
}
/** Extrai o payload de um fragmento ("#import=…") ou null. */
export const hashPayload = hash => { const m = /^#?import=(.+)$/s.exec(hash || ''); return m ? m[1] : null; };

/**
 * Lê o que o usuário colou: link com #import=, objeto JSON (Connect) ou lista JSON (sugestões simples).
 * Tolera texto em volta (ex.: a resposta inteira do ChatGPT).
 */
export async function readPasted(text) {
  const s = String(text || '').trim();
  if (!s) throw new ConnectError('Cole o link ou o JSON recebido.');
  const link = /#import=([^\s"'<>`\]]+)/.exec(s);
  if (link) {
    // Tolera pontuação colada ao fim do link (ponto final, parêntese de Markdown etc.).
    let raw = link[1];
    for (;;) {
      try { return { kind: 'connect', data: await decodePayload(raw) }; } catch (e) {
        if (!/[).,;:!?]$/.test(raw)) throw e;
        raw = raw.slice(0, -1);
      }
    }
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fence ? fence[1].trim() : s;
  const a = body.indexOf('{'), b = body.indexOf('['), start = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  if (start < 0) throw new ConnectError('Não encontrei um link do ATLAS nem um JSON no texto colado.');
  const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  const raw = body.slice(start, end + 1);
  if (raw.length > CONNECT.maxJson) throw new ConnectError('Conteúdo grande demais (máximo de 64 KB).');
  let data;
  try { data = JSON.parse(raw); } catch { throw new ConnectError('JSON inválido: confira vírgulas, aspas e chaves.'); }
  if (Array.isArray(data)) return { kind: 'list', data };
  if (data && Array.isArray(data.items) && data.schema === undefined && data.v === undefined) return { kind: 'list', data: data.items };
  return { kind: 'connect', data };
}

// ---------------- validação ----------------
const extId = v => (typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,100}$/.test(v) ? v : '');
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

/** Valida o envelope e normaliza os itens. Itens inválidos são contados e ignorados. */
export function parseConnect(obj) {
  if (!isObj(obj)) throw new ConnectError('Conteúdo inválido: esperado um objeto do ATLAS Connect.');
  if (obj.schema !== CONNECT.schema) throw new ConnectError('Este conteúdo não é do ATLAS Connect (campo "schema").');
  if (obj.v !== CONNECT.v) {
    throw new ConnectError(typeof obj.v === 'number' && obj.v > CONNECT.v
      ? `Versão ${obj.v} do ATLAS Connect não é suportada por este app (suporta a v${CONNECT.v}).`
      : 'Versão do ATLAS Connect ausente ou inválida (use "v": 1).');
  }
  if (!Array.isArray(obj.items) || !obj.items.length) throw new ConnectError('Nenhum item recebido.');
  if (obj.items.length > CONNECT.maxItems) throw new ConnectError(`Itens demais (${obj.items.length}). O máximo é ${CONNECT.maxItems} por importação.`);
  const h = isObj(obj.trip) ? obj.trip : {};
  const trip = { title: clampStr(h.title, 100), city: clampStr(h.city, 150), start: isValidDate(h.start) ? h.start : '', end: isValidDate(h.end) ? h.end : '' };
  if (trip.start && (!trip.end || trip.end < trip.start)) trip.end = trip.start;
  if (!trip.start) trip.end = '';
  const items = [], reschedules = [];
  let invalid = 0;
  obj.items.forEach((r, i) => {
    if (!isObj(r)) { invalid++; return; }
    if (r.type === 'place' || r.type === 'activity') {
      if (typeof r.title !== 'string' || !r.title.trim()) { invalid++; return; }
      const price = isObj(r.price) ? r.price : null;
      const day = isValidDate(r.day) ? r.day : isValidDate(r.suggestedDay) ? r.suggestedDay : '';
      const time = TIME_RE.test(r.time || '') ? r.time : TIME_RE.test(r.suggestedTime || '') ? r.suggestedTime : '';
      const item = normItem({
        title: r.title, cat: r.cat, note: r.note, place: r.place, lat: r.lat, lng: r.lng, mapsUrl: r.mapsUrl,
        durationMin: r.durationMin, cost: price ? price.amount : r.cost, currency: price ? price.currency : r.currency,
        infoUrl: r.infoUrl, ticketUrl: r.ticketUrl, source: r.source, verifiedAt: r.verifiedAt,
        suggestedDay: day, suggestedTime: time, origin: 'connect', extId: extId(r.id),
      }, { place: true });
      items.push({ key: 'i' + i, type: r.type, item, perGroup: price?.per === 'group', day, time });
    } else if (r.type === 'reschedule') {
      const ref = isObj(r.ref) ? r.ref : {};
      const title = clampStr(ref.title, 150);
      const time = TIME_RE.test(r.time || '') ? r.time : '', day = isValidDate(r.day) ? r.day : '';
      if (!title || (!time && !day)) { invalid++; return; }
      reschedules.push({ key: 'r' + i, ref: { title, day: isValidDate(ref.day) ? ref.day : '', time: TIME_RE.test(ref.time || '') ? ref.time : '' }, time, day, reason: clampStr(r.reason, 300) });
    } else invalid++;
  });
  if (!items.length && !reschedules.length) throw new ConnectError('Nenhum item válido recebido.');
  return { id: extId(obj.id), source: clampStr(obj.source, 60) || 'ChatGPT', trip, items, reschedules, invalid };
}

// ---------------- viagem de destino, duplicidades e alterações ----------------
const hasCoords = e => Number.isFinite(e.lat) && Number.isFinite(e.lng);
export function distanceM(a, b) {
  const R = 6371000, rad = x => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Viagem sugerida como destino: só quando inequívoca. Retorna id, 'new' ou ''. */
export function matchTrip(hint, trips) {
  if (!trips.length) return 'new';
  if (!hint.title && !hint.city) return trips.length === 1 ? trips[0].id : '';
  const keys = [hint.title, hint.city].map(normText).filter(Boolean);
  let c = trips.filter(t => keys.includes(normText(t.title)) || (t.city && keys.includes(normText(t.city))) || keys.includes(normText(String(t.city).split(',')[0])));
  if (hint.start && c.length > 1) {
    const overlap = c.filter(t => t.start && t.start <= hint.end && hint.start <= t.end);
    if (overlap.length) c = overlap;
  }
  return c.length === 1 ? c[0].id : '';
}

/**
 * Procura duplicidade de um item recebido.
 * forte: mesmo id externo, ou mesmo nome + (mesmo endereço ou coordenadas a até 75 m).
 * fraca: só o nome, só o endereço ou só a proximidade — o item continua selecionado.
 */
export function findDuplicate(item, existing) {
  const t = normText(item.title), p = normText(item.place);
  let weak = null;
  for (const e of existing) {
    if (item.extId && e.extId === item.extId) return { level: 'strong', match: e };
    const sameTitle = t && normText(e.title) === t;
    const samePlace = p && normText(e.place) === p;
    const near = hasCoords(item) && hasCoords(e) && distanceM(item, e) <= 75;
    if (sameTitle && (samePlace || near)) return { level: 'strong', match: e };
    if (!weak && (sameTitle || samePlace || near)) weak = e;
  }
  return weak ? { level: 'weak', match: weak } : null;
}

/** Localiza a atividade de uma proposta de alteração. */
export function findRescheduleTarget(trip, ref) {
  const out = [];
  const lists = [...Object.entries(trip.days).map(([k, l]) => [k, l]), ['none', trip.unscheduled]];
  for (const [key, list] of lists) {
    for (const item of list) {
      if (normText(item.title) !== normText(ref.title)) continue;
      if (ref.day && key !== ref.day) continue;
      if (ref.time && item.time !== ref.time) continue;
      out.push({ key, item });
    }
  }
  return out.length === 1 ? out[0] : out.length ? { ambiguous: true } : null;
}

/**
 * Aplica as escolhas do usuário numa cópia da viagem (o chamador grava).
 * choices.items: { [key]: 'explore' | 'none' | 'AAAA-MM-DD' }; choices.reschedules: [key].
 * Nunca remove itens existentes; atividades concluídas não são alteradas.
 */
export function applyConnect(d, parsed, choices) {
  const valid = new Set(dates(d.start, d.end));
  const r = { explore: 0, itinerary: 0, moved: 0 };
  for (const it of parsed.items) {
    const dest = choices.items[it.key];
    if (!dest) continue;
    const base = { ...it.item, id: uid() };
    if (it.perGroup && base.cost != null) {
      base.cost = Math.round((base.cost / Math.max(1, d.people)) * 100) / 100;
      base.note = clampStr(`${base.note} (preço informado para o grupo)`.trim(), 2000);
    }
    if (dest === 'explore') { d.places.push(normItem(base, { place: true })); r.explore++; continue; }
    const list = dest !== 'none' && valid.has(dest) ? (d.days[dest] ||= []) : d.unscheduled;
    insertByTime(list, normItem({ ...base, time: it.time || '', status: 'planned' }));
    r.itinerary++;
  }
  for (const rs of parsed.reschedules) {
    if (!choices.reschedules.includes(rs.key)) continue;
    const m = findRescheduleTarget(d, rs.ref);
    if (!m || m.ambiguous || m.item.status === 'done') continue;
    const from = m.key === 'none' ? d.unscheduled : d.days[m.key];
    from.splice(from.indexOf(m.item), 1);
    const moved = { ...m.item, time: rs.time || m.item.time };
    const to = rs.day ? (valid.has(rs.day) ? (d.days[rs.day] ||= []) : d.unscheduled) : from;
    insertByTime(to, moved);
    r.moved++;
  }
  return r;
}

// ---------------- ATLAS → ChatGPT ----------------
export const INTENTS = {
  planDay: ['Planejar um dia', 'Monte um roteiro para o dia selecionado (ou para os dias livres), com horários realistas, deslocamentos e pausas.'],
  nearby: ['Lugares próximos', 'Sugira lugares interessantes perto da minha localização ou das paradas do roteiro, que dê para ir a pé ou em pouco tempo.'],
  experiences: ['Experiências diferentes', 'Sugira experiências diferentes e menos óbvias, de acordo com os meus interesses.'],
  improve: ['Melhorar meu roteiro', 'Revise meu roteiro: aponte conflitos de horário, deslocamentos longos e lugares fechados; proponha ajustes de horário quando fizer sentido.'],
  rain: ['Alternativas para chuva', 'Sugira alternativas cobertas para dias de chuva, próximas das paradas do roteiro.'],
  nextTrips: ['Próximas viagens', 'Com base nas viagens que já fiz, sugira próximos destinos de viagem, explicando o porquê de cada um.'],
  custom: ['Pergunta personalizada', ''],
};

const line = (k, v) => (v ? `${k}: ${v}` : '');

/**
 * Contexto textual. Nunca inclui: hospedagem/endereço, anotações, observações das atividades,
 * despesas detalhadas, memórias e fotos. Orçamento, viagens anteriores e localização só com opt-in.
 */
export function buildContext(trip, trips, o = {}) {
  const inc = o.include || {};
  const out = ['## Contexto (gerado pelo ATLAS)', line('Hoje', o.today)];
  if (trip) {
    const ds = dates(trip.start, trip.end);
    out.push(line('Viagem', trip.title + (trip.city && normText(trip.city) !== normText(trip.title) ? ` — ${trip.city}` : '')));
    out.push(line('Datas', trip.start ? `${fmtRange(trip.start, trip.end)} (${trip.start} a ${trip.end}, ${ds.length} dia${ds.length > 1 ? 's' : ''})` : 'a definir'));
    out.push(line('Viajantes', String(trip.people)));
    if (o.day && o.day !== 'all' && ds.includes(o.day)) out.push(line('Dia selecionado', `${dayName(o.day)}, ${fmt(o.day)} (${o.day})`));
    if (inc.budget && trip.finance?.budgetCents) {
      const f = summarize(trip);
      out.push(line('Orçamento', `${formatCents(f.budget)} no total (grupo); gasto registrado até agora: ${formatCents(f.paid)}` + (f.planned ? `; previsto a pagar: ${formatCents(f.planned)}` : '')));
    }
    if (inc.itinerary) {
      const rows = [];
      const fmtItem = e => `${e.time ? e.time + ' ' : ''}${e.title}${e.place && e.cat !== 'stay' ? ' — ' + e.place : ''}${e.status === 'done' ? ' [concluída]' : ''}`;
      const keys = o.day && o.day !== 'all' && ds.includes(o.day) ? [o.day] : ds;
      for (const k of keys) rows.push(`- ${k} (${dayName(k)}): ${(trip.days[k] || []).map(fmtItem).join('; ') || 'livre'}`);
      if (trip.unscheduled.length) rows.push(`- Sem dia definido: ${trip.unscheduled.map(fmtItem).join('; ')}`);
      out.push('Roteiro atual:', ...(rows.length ? rows : ['- vazio']));
    }
    if (inc.pending) {
      const inRoute = new Set(allItems(trip).map(i => i.fromPlaceId).filter(Boolean));
      const pend = trip.places.filter(p => !inRoute.has(p.id)).map(p => p.title);
      if (pend.length) out.push(line('Sugestões já salvas (ainda fora do roteiro)', pend.slice(0, 40).join('; ')));
    }
    if (inc.visited) {
      const done = allItems(trip).filter(i => i.status === 'done').map(i => i.title);
      if (done.length) out.push(line('Já visitados nesta viagem', done.slice(0, 40).join('; ')));
    }
  } else out.push('Viagem: nenhuma selecionada');
  if (inc.visited) {
    const past = trips.filter(t => t.status === 'past' && t !== trip).map(t => `${t.title}${t.start ? ' (' + t.start.slice(0, 4) + ')' : ''}`);
    if (past.length) out.push(line('Viagens anteriores', past.slice(0, 30).join('; ')));
  }
  out.push(line('Interesses', clampStr(o.interests, 300)));
  out.push(line('Tempo disponível', clampStr(o.timeAvailable, 200)));
  if (inc.location && o.location && Number.isFinite(o.location.lat)) {
    out.push(line('Minha localização aproximada (~1 km)', `${o.location.lat.toFixed(2)}, ${o.location.lng.toFixed(2)}`));
  }
  return out.filter(Boolean).join('\n');
}

/** Prompt completo: contexto + pedido + instruções do protocolo ATLAS Connect. */
export function buildPrompt(trip, trips, o = {}) {
  const intent = INTENTS[o.intent] ? o.intent : 'planDay';
  const ask = intent === 'custom' ? clampStr(o.question, 1000) || 'Tenho uma pergunta sobre a viagem (descrevo a seguir).' : INTENTS[intent][1];
  const hint = trip ? { title: trip.title, ...(trip.start ? { start: trip.start, end: trip.end } : {}) } : { title: 'Próximas viagens' };
  const base = o.appUrl || 'https://ENDERECO-DO-ATLAS/';
  return [
    buildContext(trip, trips, o),
    '',
    '## Pedido',
    ask,
    '',
    '## Como responder',
    '1. Pesquise na web informações atuais (funcionamento, horários, preços, endereços) e indique a fonte de cada sugestão. Se não conseguir confirmar um dado, deixe-o de fora: não invente preços, horários nem coordenadas.',
    '2. Responda em português, de forma breve.',
    '3. No final, entregue as sugestões no formato ATLAS Connect v1, em um bloco ```json``` (eu colo no app). Se puder executar código, gere também o link:',
    `   ${base}#import=j.<encodeURIComponent do JSON compacto>`,
    '',
    'Formato (só "schema", "v", "items", "type" e "title" são obrigatórios):',
    JSON.stringify({ schema: 'atlas.connect', v: 1, id: 'identificador-unico-do-pacote', source: 'ChatGPT', trip: hint, items: [] }),
    'Itens:',
    '- {"type":"place","title":"…","cat":"…","note":"…","place":"endereço","lat":0,"lng":0,"durationMin":90,"price":{"amount":0,"currency":"BRL","per":"person"},"suggestedDay":"AAAA-MM-DD","suggestedTime":"HH:MM","infoUrl":"https://…","ticketUrl":"https://…","source":"…","verifiedAt":"AAAA-MM-DD"}',
    '- {"type":"activity", (mesmos campos), "day":"AAAA-MM-DD","time":"HH:MM"}  → entra direto no roteiro',
    '- {"type":"reschedule","ref":{"title":"atividade existente","day":"AAAA-MM-DD","time":"HH:MM"},"time":"HH:MM","day":"AAAA-MM-DD","reason":"…"}  → proposta de novo horário',
    `Categorias: ${Object.keys(CATEGORIES).join(', ')}. Máximo de ${CONNECT.maxItems} itens. Omita campos desconhecidos. Use "price.per":"group" quando o valor for do grupo todo.`,
  ].join('\n');
}
