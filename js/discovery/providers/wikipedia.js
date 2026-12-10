// ATLAS — Provedor de atrações permanentes: MediaWiki da Wikipedia em português (+ imagens do Wikimedia Commons).
// Política: Wikimedia API Access Policy (identificação por Api-User-Agent; leitura anônima com origin=*, CORS).
// Conteúdo textual CC BY-SA; imagens só com licença livre identificada (pilicense=free + extmetadata).
// Não usamos Nominatim nem Overpass (D-V2-48). Cidade → coordenadas pela própria Wikipedia.
import { makeResult, plainText, extUrl, titleKey, distanceKm } from '../normalize.js';
import { normText } from '../../util.js';

export const WIKI_API = 'https://pt.wikipedia.org/w/api.php';
// Identificação exigida pela política; sem dados pessoais. Contato público a definir antes da publicação (ver relatório).
// Identificação exigida pela Wikimedia (G2, B2): endereço público do projeto + contato funcional sem e-mail pessoal
// (Issues do repositório público). Só ASCII no cabeçalho.
export const WIKI_CONTACT = 'https://github.com/Felipekicula/atlas/issues';
export const WIKI_HEADERS = { 'Api-User-Agent': `ATLAS-PWA/0.5.0 (https://felipekicula.github.io/atlas/; contato: ${WIKI_CONTACT})` };
export const WIKI_SOURCE = 'Wikipedia (pt)';
export const url = params => WIKI_API + '?' + new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', ...params });

const PAGE_PROPS = {
  prop: 'coordinates|description|pageimages|categories|info|pageprops',
  colimit: 'max', coprimary: 'primary', piprop: 'thumbnail|name', pithumbsize: '480', pilicense: 'free',
  clshow: '!hidden', cllimit: 'max', inprop: 'url', ppprop: 'disambiguation',
};

/** Regras de classificação (texto normalizado de categorias + descrição + título). Ordem importa. */
export const CAT_RULES = [
  ['event', /\b(festiva(l|is)|carnava(l|is)|oktoberfest|eventos? (anua(l|is)|recorrentes?)|exposicoes|bienal)\b/],
  ['shopping', /\b(shopping|centros? comercia(l|is)|mercados? municipa(l|is)|feiras? de artesanato|feira do largo|lojas?|rua 24 horas|galerias? comercia)\b/],
  ['adventure', /\b(trilhas?|escalada|rapel|rafting|tirolesa|picos?|montanhas?|canions?|cavernas?|grutas?|ecoturismo)\b/],
  ['experience', /\b(torres?|mirantes?|observatorios?|aquarios?|planetarios?|rodas?-gigantes?|estadios?|arenas?|opera de arame|linha turismo|teleferico|parque de diversoes)\b/],
  ['nature', /\b(parques?|bosques?|jardi(m|ns) botanicos?|reservas?|lagos?|lagoas?|cachoeiras?|praias?|serras?|areas? verdes?|unidades? de conservacao|zoologicos?|ilhas?|rios?)\b/],
  ['food', /\b(restaurantes?|gastronomia|culinaria|cervejarias?|cafes? |padarias?|bares? |vinicolas?|confeitarias?)\b/],
  ['culture', /\b(museus?|teatros?|igrejas?|catedra(l|is)|capelas?|basilicas?|santuarios?|paroquias?|mosteiros?|palacios?|patrimonio|monumentos?|memoria(l|is)|bibliotecas?|centros? cultura(is|l)|edificios? historicos?|arquitetura|bens? tombados?|pracas?|centro historico|casas? historicas?|sinagogas?|mesquitas?|templos?|castelos?|fortes?|fortalezas?|ruinas?|universidades? historicas?)\b/],
];
/** Páginas que não são atrações (clubes, emissoras, órgãos, empresas, acidentes, bairros…). */
export const EXCLUDE = /\b(clubes? (de futebol|poliesportivos?|esportivos?)|futebol clube|foot ball club|emissoras?|televisao|radios?|jorna(l|is)|orgaos?|assembleias? legislativas?|camaras? municipa|partidos?|empresas?|companhias?|hospita(l|is)|faculdades?|escolas?|colegios?|incendios?|acidentes?|desastres?|crimes?|chacinas?|atentados?|bairros?|distritos?|municipios?|rodovias?|autarquias?|secretarias?|organizac(ao|oes)|sindicatos?|paginas? de desambiguacao|politicos?|pessoas?|nascidos)\b/;

/** Pessoas, obras e acontecimentos (não são lugares): verificados antes das regras, nas categorias e na descrição. */
export const NOT_PLACE = /\b(naturais de|nascidos em|mortos em|pintor(a|es)?|escritor(a|es)?|cantor(a|es)?|atore?s|atriz(es)?|chefs?|cozinheir[oa]s?|futebolistas?|politic[oa]s?|empresari[oa]s?|arquitet[oa]s?|filmes?|eleic(ao|oes)|telenovelas?|albu(m|ns)|livros?|bandas?|musicos?|series? de televisao|jogadores?|treinadores?|bispos?|prefeitos?|governadores?|deputad[oa]s?|senador(a|es)?)\b/;

/** Categoria de descoberta ou null (excluído). `strict`: sem regra → excluído (busca por proximidade). */
export function classify({ title = '', description = '', categories = [] }, { strict = true } = {}) {
  const cats = normText(categories.join(' | ').replace(/categoria:/gi, ''));
  const text = `${cats} | ${normText(description)} | ${normText(title)}`;
  const descTitle = `${normText(description)} | ${normText(title)}`;
  if (/^(lista|listas|anexo) de\b/.test(normText(title))) return null; // páginas de lista não são lugares
  if (EXCLUDE.test(descTitle) || NOT_PLACE.test(descTitle) || NOT_PLACE.test(cats)) return null;
  for (const [cat, re] of CAT_RULES) if (re.test(text)) return cat;
  if (EXCLUDE.test(cats)) return null;
  return strict ? null : 'other';
}

const fileKey = s => String(s || '').replace(/^[^:]+:/, '').replace(/_/g, ' ').trim();

/** Página da API → resultado normalizado (sem imagem até os créditos serem conhecidos). */
export function pageToResult(p, { city = '', fetchedAt = '', strict = true } = {}) {
  if (!p || p.missing || p.pageprops?.disambiguation !== undefined) return null;
  const categories = (p.categories || []).map(c => c.title);
  const cat = classify({ title: p.title, description: p.description, categories }, { strict });
  if (!cat) return null;
  const co = p.coordinates?.[0];
  return {
    ...makeResult({
      provider: 'wikipedia', sourceId: String(p.pageid), sourceName: WIKI_SOURCE, sourceUrl: p.fullurl || `https://pt.wikipedia.org/?curid=${p.pageid}`,
      kind: 'place', title: p.title, cat, description: p.description, city, lat: co?.lat, lng: co?.lon, fetchedAt,
    }),
    pendingImage: p.pageimage && p.thumbnail?.source ? { file: p.pageimage, url: p.thumbnail.source } : null,
  };
}

export function wikipediaProvider({ client, now = () => new Date() }) {
  const get = (params, signal) => client.getJSON(url(params), { signal, headers: WIKI_HEADERS });

  /** Cidade → candidatas com coordenadas (título exato primeiro; depois pesquisa explícita). */
  async function resolveCity(name, { signal } = {}) {
    const n = plainText(name, 80);
    if (!n) return [];
    const direct = await get({ titles: n, redirects: '1', prop: 'coordinates|description|pageprops|info', inprop: 'url', ppprop: 'disambiguation', colimit: 'max', coprimary: 'primary' }, signal);
    const ok = p => p && !p.missing && p.coordinates?.[0] && p.pageprops?.disambiguation === undefined;
    const toCity = p => ({ name: plainText(p.title, 80), description: plainText(p.description, 160), lat: p.coordinates[0].lat, lng: p.coordinates[0].lon, url: extUrl(p.fullurl), pageId: p.pageid });
    const first = (direct?.query?.pages || []).filter(ok).map(toCity);
    if (first.length) return first;
    const s = await get({ generator: 'search', gsrsearch: n, gsrlimit: '6', gsrnamespace: '0', prop: 'coordinates|description|pageprops|info', inprop: 'url', ppprop: 'disambiguation', colimit: 'max', coprimary: 'primary' }, signal);
    return (s?.query?.pages || []).sort((a, b) => (a.index ?? 99) - (b.index ?? 99)).filter(ok).map(toCity);
  }

  /** Atrações num raio (máx. 10 km pela API) em torno das coordenadas. */
  async function nearby({ lat, lng, city = '', radiusKm = 10, limit = 40 }, { signal } = {}) {
    const radius = String(Math.round(Math.min(10, Math.max(0.5, radiusKm)) * 1000));
    const j = await get({ generator: 'geosearch', ggscoord: `${(+lat).toFixed(4)}|${(+lng).toFixed(4)}`, ggsradius: radius, ggslimit: String(limit), ...PAGE_PROPS }, signal);
    const at = now().toISOString();
    return (j?.query?.pages || []).map(p => pageToResult(p, { city, fetchedAt: at, strict: true })).filter(Boolean).filter(r => titleKey(r.title) !== titleKey(city));
  }

  /** Pesquisa textual explícita (botão), restrita aos arredores da cidade quando há coordenadas. */
  async function search({ text, city = '', lat = null, lng = null }, { signal } = {}) {
    const q = plainText(text, 80);
    if (!q) return [];
    const j = await get({ generator: 'search', gsrsearch: city ? `${q} ${city}` : q, gsrlimit: '20', gsrnamespace: '0', ...PAGE_PROPS }, signal);
    const at = now().toISOString(), center = Number.isFinite(lat) ? { lat, lng } : null;
    return (j?.query?.pages || []).sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
      .map(p => pageToResult(p, { city, fetchedAt: at, strict: false })).filter(Boolean)
      .filter(r => titleKey(r.title) !== titleKey(city))
      .filter(r => !center || r.lat === null || distanceKm(center, r) <= 60);
  }

  /** Autor e licença das imagens (Commons, extmetadata). Imagem sem licença identificada é descartada. */
  async function credits(files, { signal } = {}) {
    const list = [...new Set(files.filter(Boolean))].slice(0, 50);
    if (!list.length) return {};
    const j = await get({ titles: list.map(f => 'File:' + f).join('|'), prop: 'imageinfo', iiprop: 'extmetadata|url', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|AttributionRequired|UsageTerms' }, signal);
    const out = {};
    for (const p of j?.query?.pages || []) {
      const m = p.imageinfo?.[0]?.extmetadata;
      if (!m) continue;
      const license = plainText(m.LicenseShortName?.value, 80);
      if (!license) continue;
      out[fileKey(p.title)] = { author: plainText(m.Artist?.value, 120) || 'Autor não informado na fonte', license, licenseUrl: extUrl(m.LicenseUrl?.value), page: extUrl(p.imageinfo[0].descriptionurl) };
    }
    return out;
  }

  /** Aplica créditos: só mantém imagem com licença conhecida. */
  function withImages(results, creditMap) {
    return results.map(({ pendingImage, ...r }) => {
      const c = pendingImage && creditMap[fileKey(pendingImage.file)];
      if (!c) return r;
      const full = makeResult({ ...flat(r), image: { url: pendingImage.url, ...c } });
      return { ...r, image: full.image };
    });
  }
  return { resolveCity, nearby, search, credits, withImages };
}

/** Converte um resultado normalizado de volta para a entrada de makeResult (para reaplicar a validação). */
export const flat = r => ({ provider: r.source.provider, sourceId: r.source.id, sourceName: r.source.name, sourceUrl: r.source.url, kind: r.kind, title: r.title, cat: r.cat, description: r.description, city: r.city, lat: r.lat, lng: r.lng, fetchedAt: r.fetchedAt });
