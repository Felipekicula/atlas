// ATLAS — valores monetários em centavos inteiros (BRL, formato pt-BR). Sem DOM.
// A interpretação de texto é feita sobre os dígitos (string → inteiro), nunca com aritmética de ponto flutuante.

/** Maior valor aceito: R$ 1.000.000.000,00 (mesmo teto do schema 2, que aceitava até 1e9 reais). */
export const MAX_CENTS = 100_000_000_000;

export const isCents = c => Number.isSafeInteger(c) && c >= 0 && c <= MAX_CENTS;

const MSG = {
  empty: 'Informe um valor.',
  negative: 'O valor não pode ser negativo.',
  invalid: 'Valor inválido. Use, por exemplo, 1.234,56 ou 10,50.',
  decimals: 'Use no máximo duas casas decimais (centavos).',
  large: 'Valor acima do limite de R$ 1.000.000.000,00.',
};
const fail = error => ({ ok: false, error, message: MSG[error] });

/** Converte "reais" e "centavos" (strings de dígitos) em centavos inteiros, com verificação de limite. */
function toCents(intDigits, decDigits = '') {
  const i = intDigits.replace(/^0+(?=\d)/, '');
  if (i.length > 10) return fail('large');
  const cents = Number(i) * 100 + Number((decDigits + '00').slice(0, 2));
  return cents > MAX_CENTS ? fail('large') : { ok: true, cents };
}

/**
 * Interpreta um valor digitado em pt-BR. Retorna { ok, cents, ambiguous } ou { ok:false, error, message }.
 *
 * Regras:
 * - "R$", espaços (inclusive não separáveis) e "+" inicial são ignorados.
 * - Vírgula é o separador decimal (1 ou 2 casas). Pontos antes da vírgula só como milhar em grupos de 3: "1.234,56".
 * - Sem vírgula: "1.500" e "1.234.567" são milhares; "12.5" e "1.50" são lidos como decimal (formato de teclados
 *   e de backups antigos) — estes casos e "1.500" são marcados `ambiguous: true` para a interface mostrar o
 *   valor interpretado antes de salvar.
 * - Recusados: negativos, mais de duas casas decimais, misturas ("1,234.56"), letras e valores acima do limite.
 * - Zero é aceito pelo parser; quem chama decide se exige valor positivo.
 */
export function parseMoney(input) {
  let s = String(input ?? '').normalize('NFKC');
  s = s.replace(/r\$|brl/gi, '').replace(/[\s  ]/g, '');
  if (!s) return fail('empty');
  if (/^[-−‐–]/.test(s) || /^\(.*\)$/.test(s) || /[-−]$/.test(s)) return /\d/.test(s) ? fail('negative') : fail('invalid');
  if (s.startsWith('+')) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return fail('invalid');

  const commas = (s.match(/,/g) || []).length;
  if (commas > 1) return fail('invalid');
  if (commas === 1) {
    const [int, dec] = s.split(',');
    if (!/^\d+$/.test(dec) || !int) return fail('invalid');
    if (!/^\d+$/.test(int) && !/^\d{1,3}(\.\d{3})+$/.test(int)) return fail('invalid');
    if (dec.length > 2) return fail('decimals');
    return toCents(int.replaceAll('.', ''), dec);
  }
  if (/^\d+$/.test(s)) return toCents(s);
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    const r = toCents(s.replaceAll('.', ''));
    return r.ok ? { ...r, ambiguous: (s.match(/\./g) || []).length === 1 } : r;
  }
  const m = s.match(/^(\d+)\.(\d+)$/);
  if (m) {
    if (m[2].length > 2) return fail('decimals'); // ex.: "1234.567" (grupos de milhar começam com até 3 dígitos)
    const r = toCents(m[1], m[2]);
    return r.ok ? { ...r, ambiguous: true } : r;
  }
  return fail('invalid');
}

/**
 * Converte um valor legado (número em reais, schema 2) em centavos.
 * Regra: usa a representação decimal mais curta do número (a que o app exibia e o usuário digitou) e
 * arredonda para o centavo mais próximo; a metade (terceira casa ≥ 5) arredonda para cima.
 * Ex.: 0.29 → 29; 1.005 → 101; 1.255 → 126; 10.35 → 1035; 0.1 + 0.2 → 30.
 * (Math.round(v * 100) daria 100 para 1.005 e 125 para 1.255, por causa da representação binária.)
 * Retorna null para valores ausentes, negativos, não finitos ou acima do limite.
 */
export function legacyToCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  let s = String(n);
  if (/e/i.test(s)) {
    if (n < 1) return 0; // notação científica só aparece abaixo de 1e-6 → menos de meio centavo
    return null; // ≥ 1e21: muito acima do limite
  }
  const [int, dec = ''] = s.split('.');
  const d = (dec + '000').slice(0, 3);
  let cents = Number(int) * 100 + Number(d.slice(0, 2));
  if (Number(d[2]) >= 5) cents += 1;
  return cents <= MAX_CENTS ? cents : null;
}

const group = digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** "1234,56" — para preencher campos de edição. Vazio para null. */
export function centsToInput(c) {
  if (!Number.isSafeInteger(c)) return '';
  const a = Math.abs(c);
  return (c < 0 ? '-' : '') + Math.floor(a / 100) + ',' + String(a % 100).padStart(2, '0');
}

/** "R$ 1.234,56" (negativos: "-R$ 1.234,56"). Formatação feita com inteiros, igual em qualquer navegador. */
export function formatCents(c) {
  if (!Number.isSafeInteger(c)) return '—';
  const a = Math.abs(c);
  return (c < 0 ? '-' : '') + 'R$ ' + group(String(Math.floor(a / 100))) + ',' + String(a % 100).padStart(2, '0');
}

/** "1234,56" sem símbolo e sem milhar — usado no CSV (planilhas pt-BR). */
export const centsToCsv = c => (Number.isSafeInteger(c) ? centsToInput(c) : '');

/** Reais (número) a partir de centavos — só para exibição/compatibilidade com o schema 2. */
export const centsToReais = c => (Number.isSafeInteger(c) ? c / 100 : 0);
