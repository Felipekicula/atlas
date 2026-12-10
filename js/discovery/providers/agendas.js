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
