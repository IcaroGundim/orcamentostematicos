/**
 * Os trechos de um relatório (puro): o que se pode marcar na página para pedir uma mudança, e
 * onde cada um está no arquivo desenhado.
 */

import { parseBlocks, parseInline, plainText } from './answer-markdown';
import { parseChartJson } from './chart-spec';
import { sections } from './report-edit';

export type BlockKind = 'heading' | 'paragraph' | 'item' | 'table' | 'chart' | 'math' | 'quote' | 'code';

export const BLOCK_LABELS: Record<BlockKind, string> = {
  heading: 'Título', paragraph: 'Parágrafo', item: 'Item da lista', table: 'Tabela', chart: 'Gráfico', math: 'Fórmula', quote: 'Destaque', code: 'Texto',
};

export interface ReportBlock {
  kind: BlockKind;
  /** Como está escrito no relatório; do gráfico, só o título. */
  source: string;
  /** "2.1 Últimos seis anos" */
  section?: string;
  /** Pedaços de texto corrido, na ordem da página, para achar o trecho nela. */
  keys: string[];
}

/** Só letras e números: hifenização, aspas e espaços mudam entre o texto e a página. */
export const normal = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Fórmula no meio da frase sai com outros sinais: fica de fora, e o texto é partido nela. */
const keysOf = (text: string): string[] => {
  const out = [''];
  for (const part of parseInline(text)) {
    if (part.type === 'math') out.push('');
    else out[out.length - 1] += part.type === 'strong' || part.type === 'em' ? plainText(part.text) : part.text;
  }
  return out.map(normal).filter(Boolean);
};

export function reportBlocks(body: string): ReportBlock[] {
  const lines = body.split('\n');
  const starts: number[] = [];
  lines.reduce((at, line) => (starts.push(at), at + line.length + 1), 0);
  const parts = sections(body);
  const sectionAt = (line: number) => {
    const found = parts.findLast((item) => item.start <= starts[line]!);
    return found && `${found.number} ${found.title}`;
  };
  return parseBlocks(body).flatMap(({ block, from, to }): ReportBlock[] => {
    const base = { source: lines.slice(from, to).join('\n').trim(), section: sectionAt(from) };
    switch (block.type) {
      case 'bullets':
      case 'numbers':
        return block.items.map((item, i) => ({ ...base, kind: 'item', source: lines[from + i]!.trim(), keys: keysOf(item) }));
      case 'table':
        return [{ ...base, kind: 'table', keys: [block.head, ...block.rows].map((row) => normal(row.map(plainText).join(''))).filter(Boolean) }];
      case 'chart':
        return [{ ...base, kind: 'chart', source: parseChartJson(block.text).spec?.title ?? 'sem título', keys: [] }];
      case 'math':
        return [{ ...base, kind: 'math', keys: [] }];
      case 'quote':
        return [{ ...base, kind: 'quote', keys: base.source.split('\n').flatMap((line) => keysOf(line.replace(/^\s*>\s?([-*•]\s+|#+\s+)?/, ''))) }];
      case 'code':
        return [{ ...base, kind: 'code', keys: [normal(block.text)].filter(Boolean) }];
      case 'heading':
        // A numeração é do sistema: a que veio escrita no texto não sai na página.
        return [{ ...base, kind: 'heading', keys: keysOf(plainText(block.text).replace(/^\d{1,2}(?:\.\d{1,2})*(?:[.)]\s+|(?<=\.\d{1,2})\s+)/, '')) }];
      default:
        return [{ ...base, kind: block.type, keys: keysOf(block.text) }];
    }
  });
}

/** Retângulo numa página, em frações dela: vale em qualquer tamanho de tela. */
export interface PageBox {
  page: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Um pedaço de texto ou uma imagem da página, na ordem em que o arquivo o desenha. */
export interface PageItem extends PageBox {
  text: string;
  image?: boolean;
}

const START = 40;
const REACH = 6000;

const union = (items: readonly PageBox[]): PageBox[] => {
  const pages = new Map<number, PageBox>();
  for (const { page, left, top, right, bottom } of items) {
    const box = pages.get(page);
    pages.set(page, box ? { page, left: Math.min(box.left, left), top: Math.min(box.top, top), right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) } : { page, left, top, right, bottom });
  }
  return [...pages.values()].sort((a, b) => a.page - b.page);
};

/** Onde está cada trecho: uma caixa por página que ele ocupa; vazio quando não foi achado. */
export function locateBlocks(blocks: readonly ReportBlock[], all: readonly PageItem[]): PageBox[][] {
  const items = all.filter((item) => !item.image && normal(item.text));
  const owner: number[] = [];
  let stream = '';
  items.forEach((item, i) => {
    const text = normal(item.text);
    stream += text;
    for (let n = 0; n < text.length; n += 1) owner.push(i);
  });

  // Capa e sumário repetem os títulos: o texto começa na página do primeiro parágrafo.
  const first = blocks.reduce((at, { kind, keys }) => (at >= 0 || kind === 'heading' || (keys[0]?.length ?? 0) < 20 ? at : stream.indexOf(keys[0]!.slice(0, START))), -1);
  if (first < 0) return blocks.map(() => []);
  const firstPage = items[owner[first]!]!.page;
  let cursor = owner.findIndex((i) => items[i]!.page === firstPage);

  const find = (key: string, from: number, reach: number) => {
    const at = stream.indexOf(key, from);
    return at >= 0 && at - from <= reach ? at : -1;
  };
  const spans = blocks.map(({ kind, keys }, i): [from: number, to: number] | null => {
    const key = keys[0];
    if (!key) return null;
    // Palavra curta aparece em qualquer lugar: só vale logo adiante.
    const reach = key.length < 12 ? 400 : REACH;
    // Título curto também aparece no meio das frases: com o começo do trecho seguinte, não há engano.
    const next = kind === 'heading' ? blocks[i + 1]?.keys[0]?.slice(0, 16) : undefined;
    const paired = next ? find(key + next, cursor, REACH) : -1;
    const whole = paired >= 0 ? paired : find(key.slice(0, START), cursor, reach);
    const start = whole >= 0 || key.length < START / 2 ? whole : find(key.slice(0, START / 2), cursor, reach);
    if (start < 0) return null;
    let end = start + key.length;
    for (const more of keys.slice(1)) {
      const at = find(more.slice(0, START), end, 600);
      if (at >= 0) end = at + more.length;
    }
    end = Math.min(end, owner.length);
    // Folga de algumas letras: a página pode trazer o trecho um pouco mais curto que o texto.
    cursor = Math.max(start + 1, Math.floor(end - (end - start) * 0.15));
    return [owner[start]!, owner[end - 1]!];
  });
  // Nenhum avança sobre o seguinte.
  let next = Infinity;
  for (const span of [...spans].reverse()) {
    if (!span) continue;
    span[1] = Math.max(span[0], Math.min(span[1], next - 1));
    next = span[0];
  }

  const images = all.filter((item) => item.image && item.page >= firstPage);
  let image = 0;
  const found = blocks.map(({ kind }, i): PageBox[] => {
    if (kind === 'chart') {
      const box = images[image++];
      return box ? union([box]) : [];
    }
    const span = spans[i];
    if (span) return union(items.slice(span[0], span[1] + 1));
    // Fórmula: é o que sobra na página entre o trecho anterior e o seguinte.
    if (kind !== 'math') return [];
    const before = spans.slice(0, i).findLast(Boolean);
    const after = spans.slice(i + 1).find(Boolean);
    if (!before || !after) return [];
    // O número do item ou da seção seguinte vem antes do texto dela, na mesma linha.
    const line = items[after[0]]!;
    const middle = (line.top + line.bottom) / 2;
    return union(items.slice(before[1] + 1, after[0]).filter((item) => item.page !== line.page || item.bottom < middle || item.top > middle));
  });

  // Todas na largura da coluna: as caixas ficam alinhadas.
  const every = found.flat();
  const [left, right] = [Math.min(...every.map((box) => box.left)), Math.max(...every.map((box) => box.right))];
  return found.map((boxes) => boxes.map((box) => ({ ...box, left, right })));
}

/** O que há na versão nova e não havia na anterior. */
export function changedBlocks(before: readonly ReportBlock[], after: readonly ReportBlock[]): number[] {
  const known = new Set(before.map(({ kind, source }) => `${kind}:${source}`));
  return after.flatMap(({ kind, source }, i) => (known.has(`${kind}:${source}`) ? [] : [i]));
}
