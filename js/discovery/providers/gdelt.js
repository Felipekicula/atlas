// ATLAS — Provedor de notícias: GDELT DOC 2.0 API (gratuito, sem credencial, CORS "*").
// Regra informada pelo próprio serviço (HTTP 429): "uma requisição a cada 5 segundos" → intervalo mínimo de 6 s.
// Usamos só título, link, domínio e data em que o GDELT registrou a notícia; sem imagem (licença desconhecida)
// e sem texto completo (não republicamos artigos). A consulta contém apenas a cidade e termos fixos.
import { makeResult, plainText, extUrl, titleKey } from '../normalize.js';
import { normText } from '../../util.js';

export const GDELT_API = 'https://api.gdeltproject.org/api/v2/doc/doc';
export const GDELT_MIN_INTERVAL_MS = 6000;
const TERMS = ['show', 'exposição', 'festival', 'feira', 'espetáculo', 'museu', 'evento', 'programação', 'inauguração', 'interditado', 'fechado', 'cancelado', 'adiado', 'gastronomia', 'restaurante', 'parque', 'turismo', 'concerto', 'teatro', 'natal'];

/** Consulta construída localmente: cidade + termos de interesse turístico. Nada do roteiro, nomes ou finanças. */
export function buildNewsQuery(city) {
  const c = plainText(city, 60).replace(/["()]/g, '');
  if (!c) return '';
  return `${/\s/.test(c) ? `"${c}"` : c} (${TERMS.join(' OR ')}) sourcelang:portuguese`;
}
export const newsUrl = (city, { timespan = '4weeks', max = 75 } = {}) => `${GDELT_API}?${new URLSearchParams({ query: buildNewsQuery(city), mode: 'artlist', format: 'json', maxrecords: String(max), timespan, sort: 'datedesc' })}`;

/** Título interessa a quem viaja? (eventos, atrações, funcionamento, interdições, gastronomia e cultura) */
export const TRAVEL_RE = /\b(show|shows|exposic|festiva|feira|espetacul|muse|evento|programac|inaugur|interdit|fechad|reabert|cancel|adiad|gastronom|restaurante|parque|turis|concerto|teatro|natal|natalin|orquestra|cinema|danca|musica|cultura|atrac|passeio|visitac|ingresso|gratuit|apresentac|circo|bienal|mostra|carnaval|horario de funcionamento)/;

/** "20261207T114500Z" → ISO. */
export function seenToISO(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(s || ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : '';
}

export function parseArticles(json, { city = '', fetchedAt = '' } = {}) {
  const arts = Array.isArray(json?.articles) ? json.articles : [];
  const cityKey = normText(city);
  return arts.map(a => {
    const link = extUrl(a?.url);
    if (!link) return null;
    const r = makeResult({
      provider: 'gdelt', sourceId: link, sourceName: plainText(a.domain, 80) || new URL(link).hostname, sourceUrl: link,
      kind: 'news', title: a.title, city, publishedAt: seenToISO(a.seendate), fetchedAt,
    });
    const t = normText(r.title);
    r.relevant = TRAVEL_RE.test(t);
    r.mentionsCity = !!cityKey && t.includes(cityKey);
    return r;
  }).filter(Boolean);
}

const tokens = s => new Set(titleKey(s.replace(/\s[-|–]\s[^-|–]{2,40}$/, '')).split(' ').filter(w => w.length > 2));
/** Mesma notícia em vários sites (títulos quase iguais) → um item, com as outras fontes listadas. */
export function dedupeNews(list) {
  const out = [];
  for (const r of list) {
    const tk = tokens(r.title);
    const dup = out.find(o => {
      if (o.source.url === r.source.url) return true;
      const ok = o._tk; let inter = 0;
      for (const w of tk) if (ok.has(w)) inter++;
      const uni = ok.size + tk.size - inter;
      return uni > 0 && inter / uni >= 0.75;
    });
    if (dup) { if (!dup.alsoIn.includes(r.source.name)) dup.alsoIn.push(r.source.name); if (r.publishedAt && r.publishedAt < dup.publishedAt) dup.firstSeen = r.publishedAt; continue; }
    out.push(Object.assign(r, { _tk: tk, alsoIn: [] }));
  }
  return out.map(({ _tk, ...r }) => r);
}

export function gdeltProvider({ client, now = () => new Date() }) {
  async function news({ city }, { signal } = {}) {
    if (!buildNewsQuery(city)) return [];
    const j = await client.getJSON(newsUrl(city), { signal });
    return dedupeNews(parseArticles(j, { city, fetchedAt: now().toISOString() }));
  }
  return { news };
}
