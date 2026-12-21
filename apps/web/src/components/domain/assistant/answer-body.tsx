import { Fragment, type ReactNode } from 'react';
import styles from './assistant.module.css';

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

const cellsOf = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

/** "R$ 1.234,50", "-3,2%", "15,5 bi", "(12)" e célula vazia; coluna só disso alinha à direita. */
const NUMBER = /^[-−+(]?\s*(?:R\$|US\$)?\s*[-−+]?\d[\d.,]*\s*(?:%|mil|mi|bi|milhões|milhão|bilhões|bilhão|p\.\s?p\.)?\s*\)?$/i;
const BLANK = /^[-–—]?$/;

function numericColumns(rows: string[][], count: number): boolean[] {
  return Array.from({ length: count }, (_, column) => {
    const cells = rows.map((row) => (row[column] ?? '').replace(/\*\*/g, '').trim());
    // A primeira coluna é o rótulo da linha, mesmo quando é um ano ou um código.
    return column > 0 && cells.some((cell) => NUMBER.test(cell)) && cells.every((cell) => NUMBER.test(cell) || BLANK.test(cell));
  });
}

function Table({ lines }: { lines: string[] }) {
  const head = cellsOf(lines[0]!);
  const rows = lines.slice(1).filter((line) => !/^\|[\s:|-]+\|?$/.test(line)).map(cellsOf);
  const numeric = numericColumns(rows, head.length);
  return (
    <div className={styles.table} tabIndex={0} role="region" aria-label="Tabela da resposta">
      <table>
        <thead>
          <tr>
            {head.map((cell, i) => (
              <th key={i} scope="col" className={numeric[i] ? styles.number : undefined}>
                {inline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className={numeric[j] ? styles.number : undefined}>
                  {inline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const BULLET = /^\s*[-*•]\s+/;
const ORDERED = /^\s*\d+\.\s+/;

/** A resposta do modelo: o Markdown que ele costuma usar, sempre como texto, nunca como HTML. */
export function AnswerBody({ content }: { content: string }) {
  const lines = content.split('\n').map((line) => line.trimEnd());
  const blocks: ReactNode[] = [];
  let i = 0;
  const take = (test: (line: string) => boolean): string[] => {
    const start = i;
    while (i < lines.length && test(lines[i]!)) i += 1;
    return lines.slice(start, i);
  };
  const isRow = (line: string | undefined) => line?.trim().startsWith('|') ?? false;

  while (i < lines.length) {
    const line = lines[i]!;
    const key = i;
    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (!line.trim() || /^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      i += 1;
    } else if (isRow(line) && isRow(lines[i + 1])) {
      blocks.push(<Table key={key} lines={take(isRow).map((row) => row.trim())} />);
    } else if (heading) {
      blocks.push(<h3 key={key}>{inline(heading[1]!)}</h3>);
      i += 1;
    } else if (BULLET.test(line)) {
      const items = take((row) => BULLET.test(row));
      blocks.push(<ul key={key}>{items.map((item, j) => <li key={j}>{inline(item.replace(BULLET, ''))}</li>)}</ul>);
    } else if (ORDERED.test(line)) {
      const start = Number.parseInt(line.trim(), 10);
      const items = take((row) => ORDERED.test(row));
      blocks.push(
        <ol key={key} start={start}>
          {items.map((item, j) => (
            <li key={j}>{inline(item.replace(ORDERED, ''))}</li>
          ))}
        </ol>,
      );
    } else {
      blocks.push(<p key={key}>{inline(line)}</p>);
      i += 1;
    }
  }
  return <div className={styles.answer}>{blocks}</div>;
}
