/** O que cada consulta procura, em português, para quem acompanha o assistente (puro). */

import { isPalette, PALETTES } from './chart-colors';
import { CHART_KIND_LABELS } from './chart-spec';
import { SEGMENTS } from './payroll-options';
import { CREDITOR_GROUP_LABELS } from '@/lib/expense-notes';
import { PROCUREMENT_SITUATION_LABELS, PROCUREMENT_TYPE_META } from '@/lib/procurement';
import { REVENUE_CATEGORIES } from '@/lib/revenue';

const lookup =
  (labels: Record<string, string>) =>
  (value: string): string | null =>
    labels[value] ?? null;

const GROUPS: Record<string, string> = {
  organization: 'por órgão',
  unit: 'por unidade',
  action: 'por ação',
  function: 'por função',
  subfunction: 'por subfunção',
  category: 'por categoria da despesa',
  expenseGroup: 'por grupo de despesa',
  modality: 'por modalidade',
  element: 'por elemento de despesa',
  source: 'por fonte de recurso',
  amendmentType: 'por tipo de emenda',
  type: 'por tipo',
  year: 'por ano',
  situation: 'por situação',
  CONTRACT_TYPE: 'por tipo de contrato',
  ORGANIZATION: 'por órgão',
  CAREER: 'por carreira',
  ORGANIZATION_CONTRACT: 'por órgão e tipo de contrato',
  month: 'por mês',
  workplace: 'por lotação',
  contractType: 'por tipo de contrato',
  career: 'por carreira',
  position: 'por cargo',
  payrollType: 'por tipo de folha',
  payItem: 'por verba',
  payItemGroup: 'por tipo de verba',
  branch: 'por órgão',
  staff: 'por quadro',
  person: 'por pessoa',
  segment: 'por grupo de segurados',
  creditor: 'por credor',
  creditorGroup: 'por tipo de credor',
  creditorClass: 'por classe de credor',
  reason: 'por motivo',
  commitmentYear: 'por ano do empenho',
};

const PAYROLL_SITUATION_LABELS: Record<string, string> = {
  ATIVO: 'ativos',
  INATIVO: 'aposentados',
  PENSIONISTA: 'pensionistas',
  'EXONERADO/RESCISO': 'desligados no mês',
};

const CREDITOR_SITUATION_LABELS: Record<string, string> = {
  novos: 'credores novos',
  parados: 'credores parados',
  'sem-pagamento': 'nunca pagos',
};
const day = (value: string) => value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');

const reais = (value: string) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? `R$ ${amount.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}` : null;
};
const searched = (value: string) =>
  value
    .split('|')
    .map((term) => term.trim())
    .filter(Boolean)
    .map((term) => `“${term}”`)
    .join(' ou ');
const on = (label: string) => (value: string) => (value === 'true' ? label : null);

/**
 * Na ordem em que se lê. Filtro que não está aqui (ordenação, limite, código interno) não
 * aparece: melhor calar do que mostrar nome de parâmetro em inglês.
 */
const PARTS: Array<[key: string, describe: (value: string, args: Record<string, unknown>) => string | null]> = [
  ['chart', lookup(CHART_KIND_LABELS)],
  ['title', (value) => value],
  ['section', (value) => `seção “${value}”`],
  ['palette', (value) => (isPalette(value) ? `cores ${PALETTES[value].label.toLowerCase()}` : null)],
  ['stage', lookup({ empenho: 'empenhos', liquidacao: 'liquidações', pagamento: 'pagamentos' })],
  ['number', (value) => `nota ${value}`],
  ['creditor', searched],
  ['query', searched],
  ['text', searched],
  ['search', searched],
  ['name', searched],
  ['actionCode', (value) => `ação ${value}`],
  ['category', lookup(Object.fromEntries(REVENUE_CATEGORIES.map(({ key, label }) => [key, label])))],
  ['type', lookup(Object.fromEntries(Object.values(PROCUREMENT_TYPE_META).map(({ type, label }) => [type, label])))],
  ['month', (value, args) => (args.year ? `mês ${value} de ${String(args.year)}` : `mês ${value}`)],
  [
    'year',
    (value, args) => (args.month ? null : args.compareYear ? `${value} contra ${String(args.compareYear)}` : value),
  ],
  ['allYears', on('todos os anos')],
  ['dateFrom', (value) => `desde ${day(value)}`],
  ['dateTo', (value) => `até ${day(value)}`],
  ['commitmentYear', (value) => `empenhos de ${value}`],
  ['compareYear', (value, args) => (args.year ? null : `contra ${value}`)],
  ['history', on('histórico completo')],
  ['organization', (value) => `órgão ${value}`],
  ['unit', (value) => `unidade ${value}`],
  ['source', (value) => `fonte ${value}`],
  ['element', (value) => `elemento ${value}`],
  ['expenseGroup', (value) => `grupo ${value}`],
  ['functionName', (value) => `função ${value}`],
  ['subfunction', (value) => `subfunção ${value}`],
  ['creditorGroup', lookup(CREDITOR_GROUP_LABELS)],
  ['hidePublicBodies', on('sem entes públicos')],
  ['balance', lookup({ 'a-liquidar': 'com saldo a liquidar', 'a-pagar': 'com valor a pagar' })],
  ['theme', lookup({ OCAD: 'OCAD', OSG: 'OSG', CLIMATICO: 'Climático' })],
  ['amendmentsOnly', on('só emendas')],
  ['status', lookup({ RASCUNHO: 'em rascunho', ENVIADO: 'enviadas', DEVOLVIDO: 'devolvidas', APROVADO: 'aprovadas' })],
  ['municipality', (value) => `em ${value}`],
  [
    'situation',
    (value) => PROCUREMENT_SITUATION_LABELS[value as keyof typeof PROCUREMENT_SITUATION_LABELS] ?? PAYROLL_SITUATION_LABELS[value] ?? CREDITOR_SITUATION_LABELS[value] ?? null,
  ],
  ['branch', (value) => value],
  ['person', searched],
  ['staff', (value) => `quadro ${value}`],
  ['workplace', (value) => `lotação ${value}`],
  ['career', (value) => `carreira ${value}`],
  ['position', (value) => `cargo ${value}`],
  ['contractType', (value) => `contrato ${value.toLowerCase()}`],
  ['payrollType', (value) => `folha ${value.toLowerCase()}`],
  ['payItem', (value) => `verba ${value}`],
  ['segment', lookup(SEGMENTS)],
  ['sumMonths', on('soma dos meses')],
  ['onlyActive', on('só com contrato vigente')],
  ['expiringInDays', (value) => `vencem em até ${value} dias`],
  ['minValue', (value) => (reais(value) ? `a partir de ${reais(value)}` : null)],
  ['maxValue', (value) => (reais(value) ? `até ${reais(value)}` : null)],
  ['focus', lookup({ increases: 'acréscimos', reductions: 'reduções', net: 'saldo' })],
  ['groupBy', lookup(GROUPS)],
  ['thenBy', lookup(GROUPS)],
  ['dimension', lookup(GROUPS)],
  ['page', (value) => (Number(value) > 1 ? `página ${value}` : null)],
];

/** "“creches” · 2026 contra 2025 · por órgão"; vazio quando a consulta não tem filtro. */
export function describeQuery(args: Record<string, unknown>): string {
  return PARTS.flatMap(([key, describe]) => {
    const value = args[key];
    if (!['string', 'number', 'boolean'].includes(typeof value) || value === '') return [];
    return describe(String(value).trim(), args) ?? [];
  }).join(' · ');
}
