/** Leitura dos argumentos que o modelo manda e formatação comum das respostas (puro). */

import { organizationAcronym } from '@/lib/organization-acronym';
import type { BudgetAction, ThemeBudget } from '@/types/domain';
import { FilterError } from './execution-query';

export type Args = Record<string, unknown>;

export const THEMES: readonly ThemeBudget[] = ['OCAD', 'OSG', 'CLIMATICO'];

/** Modelos mandam número como texto e código como número; os dois são aceitos. */
export function textArg(args: Args, key: string): string | undefined {
  const value = args[key];
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function numberArg(args: Args, key: string): number | undefined {
  const value = args[key];
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : undefined;
}

export function flagArg(args: Args, key: string): boolean {
  return args[key] === true || args[key] === 'true';
}

export function yearArg(args: Args, key = 'year'): number | undefined {
  const value = numberArg(args, key);
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 2000 || value > 2100) throw new FilterError(`Ano inválido: ${value}.`);
  return value;
}

/** Valor fora da lista vira erro com as opções, em vez de ser ignorado em silêncio. */
export function choiceArg<T extends string>(args: Args, key: string, values: readonly T[]): T | undefined {
  const value = textArg(args, key);
  if (value === undefined) return undefined;
  const match = values.find((option) => option.toLowerCase() === value.toLowerCase());
  if (!match) throw new FilterError(`Valor inválido para ${key}: "${value}". Use um de: ${values.join(', ')}.`);
  return match;
}

export function limitArg(args: Args, fallback: number, max: number): number {
  return Math.max(1, Math.min(max, Math.trunc(numberArg(args, 'limit') ?? fallback)));
}

/** Uma página da lista: sem isto, o que passa do limite ficaria fora do alcance do modelo. */
export function paged<T>(args: Args, rows: readonly T[], fallback: number, max: number) {
  const pageSize = limitArg(args, fallback, max);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = pageArg(args, pageCount);
  return {
    rows: rows.slice((page - 1) * pageSize, page * pageSize),
    ...pagingField(page, pageCount, pageSize),
  };
}

export function pageArg(args: Args, pageCount?: number): number {
  const page = Math.max(1, Math.trunc(numberArg(args, 'page') ?? 1));
  if (pageCount !== undefined && page > pageCount) {
    throw new FilterError(`A lista termina na página ${pageCount} com este limite.`);
  }
  return page;
}

/** Só aparece quando há mais de uma página. */
export const pagingField = (page: number, pageCount: number, pageSize: number) =>
  pageCount > 1 ? { paging: { page, pageCount, pageSize } } : {};

export const orderArg = (args: Args) => choiceArg(args, 'order', ['desc', 'asc'] as const);

export function clip(value: string | null | undefined, max = 280): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function organizationLabel(code: string, name: string): string {
  return `${code} — ${organizationAcronym(code, name)}`;
}

export const actionOrganization = (action: BudgetAction) =>
  organizationLabel(action.organizationCode, action.organizationName);

function isCpf(digits: string): boolean {
  if (/^(\d)\1+$/.test(digits)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(digits[i]) * (length + 1 - i);
    return ((sum * 10) % 11) % 10 === Number(digits[length]);
  };
  return check(9) && check(10);
}

/** Tira CPF do texto: a razão social do microempreendedor termina com o dele, e há histórico que cita. */
export function withoutCpf(text: string): string {
  return text
    .replace(/(?<!\d)(?:\d{3}\.\d{3}\.\d{3}-?\d{2}|\d{9}-?\d{2})(?!\d)/g, (match) =>
      isCpf(match.replace(/\D/g, '')) ? '[CPF omitido]' : match,
    )
    .replace(/\s*\[CPF omitido\]$/, '');
}

/** `warnings` só aparece quando há aviso, para não gastar texto com lista vazia. */
export const warningsField = (warnings: string[]) => (warnings.length > 0 ? { warnings } : {});
