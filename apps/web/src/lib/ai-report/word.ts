import 'server-only';

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  AlignmentType, Bookmark, BorderStyle, Document, Footer, Header, HeadingLevel, HeightRule, ImageRun, ImportedXmlComponent, LeaderType, LevelFormat, Packer, PageBreak,
  PageNumber, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableOfContents, TableRow, TextRun, VerticalAlign, WidthType,
  type IParagraphOptions, type IRunOptions, type ParagraphChild,
} from 'docx';
import katex from 'katex';
import { mml2omml } from 'mathml2omml';
import { isNumeric, keepTogether, parseInline, plainText, readyTex } from '@/lib/ai-assistant/answer-markdown';
import { mathProblem } from '@/lib/ai-assistant/math-safety';
import type { Report } from '@/lib/ai-assistant/report-format';
import { chartImage } from './chart-image';
import { COLORS, hasContents, ISSUER, longDate, ORIGIN, PAGE_WIDTH, reportParts, typographic, type ReportPart, type TableLayout } from './content';
import { drawable, sansWidth } from './fonts';

/** Fontes que todo Windows tem: o arquivo é para ser editado por quem o recebe. */
const SERIF = 'Cambria';
const SANS = 'Segoe UI';
const hex = (color: string) => color.slice(1).toUpperCase();
/** O Word mede em vigésimos de ponto, e a letra em meios pontos. */
const twips = (points: number) => Math.round(points * 20);
const half = (points: number) => Math.round(points * 2);
const WIDTH = twips(PAGE_WIDTH);
const NONE = { style: BorderStyle.NONE, size: 0, color: 'auto' } as const;
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE } as const;

const words = (text: string) => drawable(keepTogether(typographic(text)));

/** O KaTeX separa a letra do acento ("ç" vira c + ¸), e a equação do Word sairia sem ele. */
const MARKS: Record<string, string> = { '¸': '\u0327', '˜': '\u0303', '~': '\u0303', 'ˊ': '\u0301', '´': '\u0301', 'ˋ': '\u0300', '`': '\u0300', '^': '\u0302', 'ˆ': '\u0302', '¨': '\u0308' };
const joinAccents = (math: string) =>
  math
    .replace(/<mover accent="true"><mtext>(\p{L})<\/mtext><mo[^>]*>(.)<\/mo><\/mover>/gu, (whole, letter: string, mark: string) => (MARKS[mark] ? `<mtext>${(letter + MARKS[mark]).normalize('NFC')}</mtext>` : whole))
    // Só dentro de um mesmo texto: numa fração, dois textos vizinhos são o de cima e o de baixo.
    .replace(/<mrow>((?:<mtext>[^<]*<\/mtext>)+)<\/mrow>/g, (_, inner: string) => inner.replace(/<\/mtext><mtext>/g, ''));

/** Fórmula que o Word edita como equação; se a conversão falhar, vai como texto. */
function equation(tex: string): ParagraphChild | null {
  if (mathProblem(tex)) return null;
  try {
    const page = katex.renderToString(readyTex(tex), { output: 'mathml', throwOnError: true, trust: false, strict: false, maxExpand: 500 });
    const math = page.slice(page.indexOf('<math'), page.indexOf('</math>') + 7).replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<\/?semantics>/g, '');
    const omml = mml2omml(joinAccents(math));
    if (!omml.startsWith('<m:oMath')) return null;
    return ImportedXmlComponent.fromXmlString(omml) as unknown as ParagraphChild;
  } catch {
    return null;
  }
}

function runs(text: string, look: IRunOptions = {}): ParagraphChild[] {
  return parseInline(text).flatMap((part): ParagraphChild[] => {
    if (part.type === 'strong') return runs(part.text, { ...look, bold: true });
    if (part.type === 'em') return runs(part.text, { ...look, italics: true });
    if (part.type === 'math') return [equation(part.text) ?? new TextRun({ ...look, text: words(part.text) })];
    return [new TextRun({ ...look, ...(part.type === 'code' ? { font: SANS } : {}), text: words(part.text) })];
  });
}

function table({ head, rows, numeric, totals, shares, size, padding }: TableLayout): Table {
  const widths = shares.map((share) => Math.round(share * WIDTH));
  const rule = (color: string) => ({ style: BorderStyle.SINGLE, size: 4, color: hex(color) });
  const row = (cells: string[], kind: 'head' | 'total' | 'body') =>
    new TableRow({
      tableHeader: kind === 'head',
      cantSplit: true,
      children: cells.map(
        (cell, i) =>
          new TableCell({
            width: { size: widths[i]!, type: WidthType.DXA },
            margins: { top: 60, bottom: 60, left: twips(padding), right: twips(padding) },
            verticalAlign: kind === 'head' ? VerticalAlign.BOTTOM : VerticalAlign.TOP,
            ...(kind === 'head' ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: hex(COLORS.pale) } } : {}),
            borders: { ...NO_BORDERS, top: kind === 'total' ? rule(COLORS.green) : NONE, bottom: rule(COLORS.line) },
            children: [
              new Paragraph({
                alignment: numeric[i] && (kind === 'head' || isNumeric(plainText(cell))) ? AlignmentType.RIGHT : AlignmentType.LEFT,
                spacing: { before: 0, after: 0, line: 252, lineRule: 'auto' },
                children: runs(cell, { font: SANS, size: half(size), color: hex(kind === 'head' ? COLORS.soft : COLORS.ink), bold: kind !== 'body' }),
              }),
            ],
          }),
      ),
    });
  return new Table({
    width: { size: WIDTH, type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders: { ...NO_BORDERS, insideHorizontal: NONE, insideVertical: NONE },
    rows: [row(head, 'head'), ...rows.map((cells, i) => row(cells, totals[i] ? 'total' : 'body'))],
  });
}

/** Bloco colorido de uma célula só: a capa e os destaques. */
const block = (fill: string, children: Paragraph[], { height, padding }: { height?: number; padding: number }) =>
  new Table({
    width: { size: WIDTH, type: WidthType.DXA },
    columnWidths: [WIDTH],
    layout: TableLayoutType.FIXED,
    borders: { ...NO_BORDERS, insideHorizontal: NONE, insideVertical: NONE },
    rows: [
      new TableRow({
        cantSplit: true,
        ...(height ? { height: { value: twips(height), rule: HeightRule.EXACT } } : {}),
        children: [
          new TableCell({
            width: { size: WIDTH, type: WidthType.DXA },
            borders: NO_BORDERS,
            shading: { type: ShadingType.CLEAR, color: 'auto', fill: hex(fill) },
            margins: { top: twips(padding), bottom: twips(padding), left: twips(padding), right: twips(padding) },
            children,
          }),
        ],
      }),
    ],
  });

const gap = (points: number) => new Paragraph({ spacing: { before: 0, after: 0, line: twips(points), lineRule: 'exact' }, children: [] });

function cover(report: Report, crest: Buffer): Array<Paragraph | Table> {
  const line = (text: string, look: IRunOptions, options: IParagraphOptions = {}) =>
    new Paragraph({ spacing: { before: 0, after: 0 }, ...options, children: [new TextRun({ font: SANS, ...look, text: words(text) })] });
  const long = report.title.length > 70;
  return [
    block(
      COLORS.green,
      [
        new Paragraph({ spacing: { after: 160 }, children: [new ImageRun({ type: 'png', data: crest, transformation: { width: 88, height: 86 }, altText: { name: 'Brasão', title: 'Brasão', description: 'Brasão do Estado do Acre' } })] }),
        line(ISSUER[0], { size: 22, bold: true, color: 'FFFFFF' }),
        line(ISSUER[1], { size: 22, color: hex(COLORS.mint) }),
        line(report.title, { font: SERIF, size: long ? 50 : 60, bold: true, color: 'FFFFFF' }, { spacing: { before: twips(long ? 120 : 150), after: 0, line: 264, lineRule: 'auto' } }),
      ],
      { height: 430, padding: 26 },
    ),
    ...(report.subtitle ? [line(report.subtitle, { font: SERIF, size: 27, color: hex(COLORS.ink) }, { spacing: { before: 480, after: 0 } })] : []),
    line(`Rio Branco, ${longDate(report.date)}`, { size: 18, bold: true, color: hex(COLORS.ink) }, { spacing: { before: twips(report.subtitle ? 90 : 150), after: 40 } }),
    line(ORIGIN, { size: 18, color: hex(COLORS.soft) }),
  ];
}

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];

export async function reportWord(report: Report): Promise<Buffer> {
  const parts = reportParts(report, sansWidth);
  let lists = 0;
  const entries: Array<{ title: string; level: number; href: string }> = [];
  const convert = (part: ReportPart): Array<Paragraph | Table> => {
    switch (part.type) {
      case 'heading': {
        const title = `${part.number}  ${words(part.text)}`;
        const href = `secao_${part.number.replaceAll('.', '_')}`;
        if (part.level < 3) entries.push({ title, level: part.level, href });
        return [new Paragraph({ heading: HEADINGS[part.level - 1], keepNext: true, children: [new Bookmark({ id: href, children: [new TextRun(title)] })] })];
      }
      case 'paragraph':
        return [new Paragraph({ children: runs(part.text) })];
      case 'bullets':
        return part.items.map((item) => new Paragraph({ numbering: { reference: 'marcas', level: 0 }, spacing: { after: 80 }, children: runs(item) }));
      case 'numbers': {
        // Cada lista recomeça a própria contagem.
        lists += 1;
        const instance = lists;
        return part.items.map((item) => new Paragraph({ numbering: { reference: `numeros-${part.start}`, level: 0, instance }, spacing: { after: 80 }, children: runs(item) }));
      }
      case 'math':
        return [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 160 }, children: [equation(part.text) ?? new TextRun(words(part.text))] })];
      case 'code':
        return part.text.split('\n').map((row) => new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ font: 'Consolas', size: 18, text: drawable(row) })] }));
      case 'table':
        return [table(part.table), gap(12)];
      case 'quote':
        return [block(COLORS.pale, part.parts.flatMap(convert).filter((item) => item instanceof Paragraph), { padding: 9 }), gap(10)];
      case 'chart': {
        const { png, width, height } = chartImage(part.spec);
        // Em pixels de 96 por polegada, como o Word mede imagens. Gráfico alto demais encolhe para caber.
        const scale = Math.min((PAGE_WIDTH * 96) / 72 / width, 830 / height);
        return [
          new Paragraph({
            spacing: { before: 120, after: 160 },
            children: [new ImageRun({ type: 'png', data: png, transformation: { width: Math.round(width * scale), height: Math.round(height * scale) }, altText: { name: part.spec.title, title: part.spec.title, description: `Gráfico: ${part.spec.title}` } })],
          }),
        ];
      }
    }
  };

  const crest = await readFile(path.join(process.cwd(), 'assets', 'report-brasao.png'));
  const body = parts.flatMap(convert);
  const starts = [...new Set(parts.flatMap((part) => (part.type === 'numbers' ? [part.start] : [])))];
  const small = (children: IRunOptions['children'], look: IRunOptions = {}) => new TextRun({ font: SANS, size: 16, color: hex(COLORS.soft), ...look, children });
  const heading = (size: number, color: string, before: number, after: number) => ({
    run: { font: SANS, size: half(size), bold: true, color: hex(color) },
    paragraph: { spacing: { before: twips(before), after: twips(after) }, keepNext: true },
  });
  const contents = (level: 0 | 1) => ({
    run: { font: SANS, size: 20, bold: level === 0, color: hex(COLORS.ink) },
    paragraph: { indent: { left: level * 360 }, spacing: { before: level === 0 ? 120 : 20, after: 20 } },
  });
  const page = { size: { width: twips(595.3), height: twips(841.9) }, margin: { top: 1500, bottom: 1400, left: 1418, right: 1418, header: 700, footer: 700 } };

  const file = new Document({
    title: report.title,
    description: report.subtitle,
    creator: ISSUER[1],
    lastModifiedBy: ISSUER[1],
    styles: {
      default: {
        document: { run: { font: SERIF, size: 22, color: hex(COLORS.ink), language: { value: 'pt-BR' } }, paragraph: { spacing: { after: 140, line: 290, lineRule: 'auto' } } },
        heading1: heading(16, COLORS.green, 22, 6),
        heading2: heading(12.5, COLORS.ink, 15, 4),
        heading3: heading(10.5, COLORS.soft, 12, 3),
      },
      paragraphStyles: [
        { id: 'TOC1', name: 'toc 1', basedOn: 'Normal', next: 'Normal', ...contents(0) },
        { id: 'TOC2', name: 'toc 2', basedOn: 'Normal', next: 'Normal', ...contents(1) },
      ],
    },
    numbering: {
      config: [
        { reference: 'marcas', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { run: { color: hex(COLORS.green) }, paragraph: { indent: { left: 360, hanging: 260 } } } }] },
        ...starts.map((start) => ({
          reference: `numeros-${start}`,
          levels: [{ level: 0, start, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { run: { font: SANS, bold: true, color: hex(COLORS.green) }, paragraph: { indent: { left: 400, hanging: 400 } } } }],
        })),
      ],
    },
    sections: [
      { properties: { page }, children: cover(report, crest) },
      {
        properties: { page: { ...page, pageNumbers: { start: 1 } } },
        headers: { default: new Header({ children: [new Paragraph({ children: [small([words(report.title.length > 90 ? `${report.title.slice(0, 88).replace(/\s+\S*$/, '')}…` : report.title)])] })] }) },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                tabStops: [{ type: 'right', position: WIDTH }],
                children: [small([`SEPLAN/AC, ${longDate(report.date)}`]), small(['\t', PageNumber.CURRENT], { size: 18, bold: true, color: hex(COLORS.green) })],
              }),
            ],
          }),
        },
        children: hasContents(parts)
          ? [
              new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ font: SANS, size: 32, bold: true, color: hex(COLORS.green), text: 'Sumário' })] }),
              // Sem número de página até a pessoa mandar atualizar: assim o Word abre sem perguntar nada.
              new TableOfContents('Sumário', { hyperlink: true, headingStyleRange: '1-2', beginDirty: false, cachedEntries: entries, tabLeader: LeaderType.NONE }),
              new Paragraph({ children: [new PageBreak()] }),
              ...body,
            ]
          : body,
      },
    ],
  });
  return Packer.toBuffer(file);
}
