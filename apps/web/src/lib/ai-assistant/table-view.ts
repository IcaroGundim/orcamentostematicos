/** Ordenar e filtrar uma tabela já escrita em português (puro). */

import { isNumeric } from './answer-markdown';

export interface TableSort {
  column: number;
  descending: boolean;
}

const SCALE: Array<[RegExp, number]> = [
  [/(bi|bilhão|bilhões)\s*\)?$/i, 1e9],
  [/(mi|milhão|milhões)\s*\)?$/i, 1e6],
  [/mil\s*\)?$/i, 1e3],
];

/** O número que a célula representa: "R$ 1,92 bi" é 1.920.000.000. */
export function cellNumber(cell: string): number | null {
  if (!isNumeric(cell)) return null;
  const digits = cell.replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  // Vírgula é decimal. Ponto é milhar, a não ser que não separe grupos de três.
  const plain = digits.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(digits) ? digits.replace(/\./g, '').replace(',', '.') : digits;
  const value = Number(plain) * (SCALE.find(([suffix]) => suffix.test(cell.trim()))?.[1] ?? 1);
  if (!Number.isFinite(value)) return null;
  return /^\s*\(|[-−]/.test(cell) ? -value : value;
}

/** "15/12/2025" ou "12/2025" como número que se ordena. */
export const cellDate = (cell: string): number | null => {
  const match = cell.match(/^(?:(\d{1,2})\/)?(\d{1,2})\/(\d{4})$/);
  return match ? Number(match[3]) * 10000 + Number(match[2]) * 100 + Number(match[1] ?? 0) : null;
};

/** Sem acento, sem maiúscula e sem espaço sobrando. */
const normalizeSearch = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const isTotal = (row: string[]) => /^(sub)?total\b/i.test(row[0] ?? '');

/** As posições das linhas a mostrar. O total fica no fim, e some no filtro porque não é o total do que se vê. */
export function tableOrder(rows: string[][], sort: TableSort | null, filter: string): number[] {
  const wanted = normalizeSearch(filter);
  const all = rows.map((_, i) => i);
  const shown = wanted
    ? all.filter((i) => !isTotal(rows[i]!) && wanted.split(' ').every((word) => normalizeSearch(rows[i]!.join(' ')).includes(word)))
    : all;
  if (!sort) return shown;
  const { column, descending } = sort;
  const cells = rows.map((row) => row[column] ?? '');
  const filled = cells.filter((cell) => !/^[-–—]?$/.test(cell));
  const read = [cellDate, cellNumber].find((reader) => filled.length > 0 && filled.every((cell) => reader(cell) !== null));
  const compare = (a: number, b: number) => {
    const [first, second] = [cells[a]!, cells[b]!];
    // Célula vazia vai para o fim nas duas direções.
    const blanks = Number(/^[-–—]?$/.test(first)) - Number(/^[-–—]?$/.test(second));
    if (blanks) return blanks;
    const order = read ? (read(first) ?? 0) - (read(second) ?? 0) : first.localeCompare(second, 'pt-BR', { numeric: true, sensitivity: 'base' });
    return descending ? -order : order;
  };
  return [...shown.filter((i) => !isTotal(rows[i]!)).sort(compare), ...shown.filter((i) => isTotal(rows[i]!))];
}
