/** O Markdown das respostas, em blocos (puro). Só texto: nada aqui vira HTML. */

export type Inline = { type: 'text' | 'strong' | 'em' | 'code' | 'math'; text: string };

export type AnswerBlock =
  | { type: 'heading'; text: string; level: number }
  | { type: 'paragraph'; text: string }
  | { type: 'math'; text: string }
  | { type: 'chart'; text: string }
  | { type: 'code'; text: string; language: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'quote'; blocks: AnswerBlock[] }
  | { type: 'numbers'; items: string[]; start: number }
  | { type: 'table'; title?: string; head: string[]; rows: string[][] };

/**
 * Fórmula entre `$` simples. "R$ 10 mi e R$ 20 mi" tem dois cifrões e não é fórmula: o
 * cifrão não pode vir colado a uma letra ou número, e o miolo precisa parecer LaTeX.
 */
const DOLLAR = /(?<![\p{L}\p{N}\\$])\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<![\sR])\$(?![\p{L}\p{N}$])/u;
const LOOKS_LIKE_TEX = /[\\^_={}<>]|^\p{L}$|^\p{L}\s*[+\-*/]\s*\p{L}$/u;

/** Itálico com `*` ou `_`. Colado a letra ou número não vale: "2026*" é nota e `get_payroll` é nome. */
const EMPHASIS = new RegExp(String.raw`(?<![\p{L}\p{N}*_\\])(?<mark>[*_])(?![\s*_])((?:\*\*[^*]+\*\*|(?!\k<mark>)[^\n])+?)(?<![\s*_])\k<mark>(?![\p{L}\p{N}*_])`, 'u');

const INLINE = new RegExp(
  [
    /(`[^`]+`)/,
    /\\\((.+?)\\\)/,
    /\\\[(.+?)\\\]/,
    /\$\$([^$]+?)\$\$/,
    DOLLAR,
    /\*\*((?:[^*]|\*(?!\*))+)\*\*/,
    EMPHASIS,
  ]
    .map((part) => part.source)
    .join('|'),
  'gu',
);

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const plain = (value: string) => {
    if (!value) return;
    const last = out.at(-1);
    if (last?.type === 'text') last.text += value;
    else out.push({ type: 'text', text: value });
  };
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, code, paren, bracket, double, dollar, strong, , em] = match;
    plain(text.slice(from, match.index));
    from = match.index + whole.length;
    const math = paren ?? bracket ?? double ?? (dollar && LOOKS_LIKE_TEX.test(dollar) ? dollar : undefined);
    if (code) out.push({ type: 'code', text: code.slice(1, -1) });
    else if (math) out.push({ type: 'math', text: math.trim() });
    else if (strong) out.push({ type: 'strong', text: strong });
    else if (em) out.push({ type: 'em', text: em });
    else plain(whole);
  }
  plain(text.slice(from));
  return out;
}

/** O texto sem as marcas, para planilha, imagem e nome de arquivo. */
export const plainText = (text: string): string =>
  parseInline(text)
    .map((part) => (part.type === 'strong' || part.type === 'em' ? plainText(part.text) : part.text))
    .join('');

/** "R$" não se separa do número, nem o número de "mi" ou "%", na quebra de linha. */
export const keepTogether = (text: string): string =>
  text.replace(/(R\$|US\$) (?=[-−]?\d)/g, '$1\u00a0').replace(/(\d) (?=(?:mil|mi|bi|milhão|milhões|bilhão|bilhões)(?![\p{L}])|%)/gu, '$1\u00a0');

/** Divide a linha da tabela sem cortar em `|` escapado, em código ou dentro de fórmula. */
export function tableCells(row: string): string[] {
  const cells = [''];
  const inner = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (const [piece] of inner.matchAll(/`[^`]*`|\\\(.*?\\\)|\$\$.*?\$\$|\\\||\||[^|`\\$]+|./gu)) {
    if (piece === '|') cells.push('');
    else cells[cells.length - 1] += piece === '\\|' ? '|' : piece;
  }
  return cells.map((cell) => cell.trim());
}

const FENCE = /^\s*(`{3,}|~{3,})\s*([\p{L}\w+-]*)\s*$/u;
const BULLET = /^\s*[-*•]\s+/;
const ORDERED = /^\s*\d+[.)]\s+/;
const HEADING = /^\s*(#{1,6})\s+(.+)$/;
const QUOTE = /^\s*>\s?/;
const RULE = /^\s*(-{3,}|\*{3,})\s*$/;
const DIVIDER = /^\|[\s:|-]+\|?$/;
const MATH_BLOCKS = [
  ['$$', '$$'],
  ['\\[', '\\]'],
] as const;

export const parseAnswer = (content: string): AnswerBlock[] => parseBlocks(content).map(({ block }) => block);

/** Cada bloco com as linhas que ocupa no texto (`to` já é a seguinte). */
export function parseBlocks(content: string): Array<{ block: AnswerBlock; from: number; to: number }> {
  const lines = content.split('\n').map((line) => line.trimEnd());
  const blocks: AnswerBlock[] = [];
  const places: Array<{ from: number; to: number }> = [];
  let i = 0;
  const take = (test: (line: string) => boolean): string[] => {
    const start = i;
    while (i < lines.length && test(lines[i]!)) i += 1;
    return lines.slice(start, i);
  };
  const isRow = (line: string | undefined) => line?.trim().startsWith('|') ?? false;

  /** Fórmula em destaque, numa linha ou em várias. Sem fechamento, é texto comum. */
  const takeMath = (): string | null => {
    const first = lines[i]!.trim();
    const pair = MATH_BLOCKS.find(([open]) => first.startsWith(open));
    if (!pair) return null;
    const [open, close] = pair;
    const body: string[] = [];
    for (let end = i; end < lines.length; end += 1) {
      const line = end === i ? first.slice(open.length) : lines[end]!.trim();
      const at = line.indexOf(close);
      if (at >= 0) {
        // Texto depois do fechamento: a fórmula está no meio de uma frase.
        if (!/^[.,;]?$/.test(line.slice(at + close.length).trim())) return null;
        i = end + 1;
        return [...body, line.slice(0, at)].join('\n').trim();
      }
      if (end > i && !line) return null;
      body.push(line);
    }
    return null;
  };

  while (i < lines.length) {
    const from = i;
    const line = lines[i]!;
    const fence = line.match(FENCE);
    const heading = line.match(HEADING);
    let math: string | null;
    if (fence) {
      i += 1;
      // Sem fechamento (resposta cortada), o bloco vai até o fim.
      const text = take((row) => !row.trim().startsWith(fence[1]!)).join('\n');
      i += 1;
      const language = fence[2]!.toLowerCase();
      if (/^(chart|gr[áa]fico)$/.test(language)) blocks.push({ type: 'chart', text });
      else if (language === 'math') blocks.push({ type: 'math', text });
      else blocks.push({ type: 'code', text, language });
    } else if (!line.trim() || RULE.test(line)) {
      i += 1;
    } else if (isRow(line) && isRow(lines[i + 1])) {
      const [head, ...rows] = take(isRow).map((row) => row.trim());
      const previous = blocks.at(-1);
      blocks.push({
        type: 'table',
        title: previous?.type === 'heading' ? plainText(previous.text) : undefined,
        head: tableCells(head!),
        rows: rows.filter((row) => !DIVIDER.test(row)).map(tableCells),
      });
    } else if ((math = takeMath()) !== null) {
      if (math) blocks.push({ type: 'math', text: math });
    } else if (heading) {
      blocks.push({ type: 'heading', text: heading[2]!, level: heading[1]!.length });
      i += 1;
    } else if (QUOTE.test(line)) {
      const inner = take((row) => QUOTE.test(row)).map((row) => row.replace(QUOTE, ''));
      blocks.push({ type: 'quote', blocks: parseAnswer(inner.filter((row) => !/^\[!\w+\]$/.test(row.trim())).join('\n')) });
    } else if (BULLET.test(line)) {
      blocks.push({ type: 'bullets', items: take((row) => BULLET.test(row)).map((row) => row.replace(BULLET, '')) });
    } else if (ORDERED.test(line)) {
      const start = Number.parseInt(line.trim(), 10);
      blocks.push({ type: 'numbers', start, items: take((row) => ORDERED.test(row)).map((row) => row.replace(ORDERED, '')) });
    } else {
      blocks.push({ type: 'paragraph', text: line });
      i += 1;
    }
    if (blocks.length > places.length) places.push({ from, to: i });
  }
  return blocks.map((block, n) => ({ block, ...places[n]! }));
}

/**
 * Ajusta para o KaTeX o que os modelos escrevem em português: "45,2%" perderia o resto da
 * linha (% é comentário), "R$" abriria outra fórmula e a vírgula decimal ganharia um espaço.
 */
export const readyTex = (tex: string): string =>
  tex
    .replace(/(?<!\\)([%$])/g, '\\$1')
    .replace(/(\d),(?=\d)/g, '$1{,}');

/** "R$ 1.234,50", "-3,2%", "15,5 bi", "(12)" e célula vazia; coluna só disso alinha à direita. */
const NUMBER = /^[-−+(]?\s*(?:R\$|US\$)?\s*[-−+]?\d[\d.,]*\s*(?:%|mil|mi|bi|milhões|milhão|bilhões|bilhão|p\.\s?p\.)?\s*\)?$/i;
export const isNumeric = (cell: string) => NUMBER.test(cell);
const BLANK = /^[-–—]?$/;

export function numericColumns(rows: string[][], count: number): boolean[] {
  return Array.from({ length: count }, (_, column) => {
    const cells = rows.map((row) => (row[column] ?? '').replace(/\*\*/g, '').trim());
    // A primeira coluna é o rótulo da linha, mesmo quando é um ano ou um código.
    return column > 0 && cells.some((cell) => NUMBER.test(cell)) && cells.every((cell) => NUMBER.test(cell) || BLANK.test(cell));
  });
}
