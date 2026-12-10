// ATLAS — Agendas oficiais (acesso contextual, sem importação).
// Fontes avaliadas sem API/feed utilizável pelo navegador ficam aqui como link explícito:
// os eventos dessas agendas NÃO são importados (sem scraping, sem proxy de CORS). Ver docs/V2_FASE_F.md.
import { normText } from '../../util.js';

export const OFFICIAL_AGENDAS = [
  {
    city: 'curitiba',
    name: 'Guia Curitiba — agenda da Prefeitura',
    url: 'https://guia.curitiba.pr.gov.br/Evento/Listar/',
    why: 'Agenda oficial sem API ou feed público. O conjunto "Eventos PMC" do Portal de Dados Abertos não permite leitura pelo navegador (sem CORS) e, conferido em 10/12/2026, não traz eventos posteriores a 2022.',
  },
];

/** Agendas conhecidas para a cidade (comparação sem acentos/maiúsculas). */
export const agendasFor = city => {
  const k = normText(city).split(',')[0].trim();
  return k ? OFFICIAL_AGENDAS.filter(a => a.city === k) : [];
};

/** Pesquisa externa (aberta pelo usuário, fora do app). Nada é importado. */
export function webSearchUrl(city, period) {
  const months = period?.start ? new Date(period.start + 'T12:00:00Z').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  return 'https://www.google.com/search?q=' + encodeURIComponent(`agenda cultural eventos ${city} ${months}`.trim());
}

// ---------------------------------------------------------------- atalhos externos do Explorar (0.6.0, Fase 3)
// Links montados localmente com o contexto (cidade, hospedagem, período). Abrem FORA do app, por toque do usuário;
// o ATLAS não consulta nenhum serviço nem envia localização (em "perto de mim" é o próprio Google Maps que a usa).
const mapsSearch = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const webSearch = q => 'https://www.google.com/search?q=' + encodeURIComponent(q);
const monthYear = p => (p?.start ? new Date(p.start + 'T12:00:00Z').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
/** Lugares próximos: o próprio Google Maps usa a localização; o ATLAS não a pede nem a recebe. */
export const NEAR_ME_URL = mapsSearch('lugares interessantes perto de mim');
/** Hospedagem só conta quando é um endereço/nome de verdade (não "a confirmar"). */
export const usableStay = s => (typeof s === 'string' && s.trim() && !/a (confirmar|definir)/i.test(s) ? s.trim().slice(0, 200) : '');

/**
 * Atalhos do Explorar para o destino. { city, stay, period } → [{ id, label, desc, icon, url, kind }].
 * Sem cidade, só "Lugares próximos" (que não depende do destino). Nada é inventado: sem agenda oficial conhecida, o
 * atalho de agenda é uma pesquisa na web, rotulada como tal.
 */
export function exploreShortcuts({ city = '', stay = '', period = null } = {}) {
  const c = String(city || '').trim().slice(0, 80), h = usableStay(stay), when = monthYear(period);
  const near = { id: 'near', label: 'Lugares próximos', desc: 'Google Maps perto de você (a localização fica com o Google Maps)', icon: 'locate', url: NEAR_ME_URL, kind: 'maps' };
  if (!c) return [near];
  const agenda = agendasFor(c)[0];
  return [
    { id: 'sights', label: 'Pontos turísticos', desc: `Em ${c}, no Google Maps`, icon: 'landmark', url: mapsSearch(`pontos turísticos em ${c}`), kind: 'maps' },
    { id: 'food', label: 'Restaurantes', desc: h ? 'Perto da hospedagem, no Google Maps' : `Em ${c}, no Google Maps`, icon: 'food', url: mapsSearch(h ? `restaurantes perto de ${h}` : `restaurantes em ${c}`), kind: 'maps' },
    { id: 'events', label: 'Eventos', desc: when ? `Em ${c} · ${when} (pesquisa na web)` : `Em ${c} (pesquisa na web)`, icon: 'music', url: webSearch(`eventos em ${c} ${when}`.trim()), kind: 'web' },
    near,
    { id: 'shopping', label: 'Compras', desc: `Em ${c}, no Google Maps`, icon: 'bag', url: mapsSearch(`compras em ${c}`), kind: 'maps' },
    agenda
      ? { id: 'agenda', label: 'Agenda da cidade', desc: agenda.name, icon: 'calendar', url: agenda.url, kind: 'official' }
      : { id: 'agenda', label: 'Agenda da cidade', desc: 'Pesquisa na web (sem agenda oficial conhecida)', icon: 'calendar', url: webSearchUrl(c, period), kind: 'web' },
  ];
}
