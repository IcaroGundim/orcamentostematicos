/**
 * Desenha o arquivo de verdade (PDF ou Word) na tela. Os dois leitores são pesados: só são
 * baixados quando alguém abre um documento.
 */

import type { ReportFormat } from '@/lib/ai-assistant/report-format';
import type { PageBox, PageItem } from '@/lib/ai-assistant/report-blocks';

export interface DocumentView {
  element: HTMLElement;
  /** As folhas, na ordem: as marcações entram nelas. */
  pages: HTMLElement[];
  /** Os textos e as imagens de cada folha, com o lugar deles. Só depois de entrar na tela. */
  items: () => Promise<PageItem[]>;
  /** Deixa pronto o que vai aparecer em `top`, para a troca de versão não piscar. */
  prepare: (top: number, height: number) => Promise<void>;
  /** Largura da página, em pixels da tela. */
  resize: (width: number) => void;
  selection: () => Selection | null;
  /** Onde fica o texto do documento, dentro de cada folha. */
  text: string;
  destroy: () => void;
}

const GAP = 14;

const readPdf = () => import('pdfjs-dist/legacy/build/pdf.mjs');
const readWord = () => import('docx-preview');
export const loadReader = (format: ReportFormat): Promise<unknown> => (format === 'pdf' ? readPdf() : readWord());

/** As marcações ficam sobre a folha, em porcentagem dela: acompanham qualquer tamanho. */
const MARK_STYLE = `
  .marca { position: absolute; z-index: 3; pointer-events: none; border-radius: 7px; box-sizing: border-box; }
  .marca[data-kind='hover'] { box-shadow: 0 0 0 1.5px rgb(53 120 79 / 0.45); }
  .marca[data-kind='picked'], .marca[data-kind='busy'] { background: rgb(53 120 79 / 0.13); box-shadow: 0 0 0 2px #35784f; }
  .marca[data-kind='line'] { background: rgb(53 120 79 / 0.24); border-radius: 3px; }
  .marca[data-kind='changed'] { background: rgb(255 214 92 / 0.42); box-shadow: 0 0 0 2px rgb(226 172 20 / 0.7); mix-blend-mode: multiply; }
  .marca[data-label]::before { content: attr(data-label); position: absolute; right: 8px; bottom: 100%; padding: 2px 9px 1px; border-radius: 8px 8px 0 0; background: #35784f; color: #fff; font: 600 11.5px/1.5 system-ui, sans-serif; white-space: nowrap; }
  @media (prefers-reduced-motion: no-preference) {
    .marca[data-kind='busy'] { animation: marca-pulsa 1.4s ease-in-out infinite alternate; }
    .marca[data-kind='changed'] { animation: marca-chega 0.5s ease-out; }
    @keyframes marca-pulsa { to { background: rgb(53 120 79 / 0.3); } }
    @keyframes marca-chega { from { opacity: 0; } }
  }
`;
const styleOf = (css: string) => Object.assign(document.createElement('style'), { textContent: css });

export type MarkKind = 'hover' | 'picked' | 'line' | 'busy' | 'changed';
/** Folga em volta do trecho, em pixels. */
const PAD = 5;

/** Troca as marcações de um tipo pelas novas. */
export function mark(view: DocumentView, kind: MarkKind, boxes: readonly PageBox[], label?: string) {
  for (const page of view.pages) page.querySelectorAll(`:scope > .marca[data-kind='${kind}']`).forEach((old) => old.remove());
  boxes.forEach((box, i) => {
    const element = document.createElement('i');
    element.className = 'marca';
    element.dataset.kind = kind;
    if (label && i === 0) element.dataset.label = label;
    const pad = kind === 'line' ? 1 : PAD;
    Object.assign(element.style, {
      left: `calc(${box.left * 100}% - ${pad + 3}px)`,
      top: `calc(${box.top * 100}% - ${pad}px)`,
      width: `calc(${(box.right - box.left) * 100}% + ${(pad + 3) * 2}px)`,
      height: `calc(${(box.bottom - box.top) * 100}% + ${pad * 2}px)`,
    });
    view.pages[box.page]?.append(element);
  });
}

/** Cabeçalho e rodapé se repetem em toda folha e não fazem parte do texto. */
export const HEAD = 0.08;
export const FOOT = 0.925;

export async function pdfView(file: Blob, scroller: HTMLElement, firstWidth: number): Promise<DocumentView> {
  // A versão `legacy` roda também em navegador que ficou alguns anos para trás.
  const { GlobalWorkerOptions, OPS, TextLayer, getDocument } = await readPdf();
  // Um processo por documento: dividido, abrir uma versão enquanto a outra fecha dá erro.
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));

  let width = firstWidth;
  let gone = false;
  const element = document.createElement('div');
  element.append(styleOf(MARK_STYLE));
  const sheets = pages.map((page, i) => {
    const base = page.getViewport({ scale: 1 });
    const sheet = document.createElement('div');
    sheet.className = 'pdf-page';
    sheet.setAttribute('role', 'group');
    sheet.setAttribute('aria-label', `Página ${i + 1} de ${pages.length}`);
    element.append(sheet);
    return { page, base, sheet, canvas: null as HTMLCanvasElement | null, drawnAt: 0, busy: null as Promise<void> | null, hasText: false };
  });
  type Sheet = (typeof sheets)[number];

  function place() {
    for (const { sheet, base } of sheets) {
      const scale = width / base.width;
      Object.assign(sheet.style, { width: `${width}px`, height: `${base.height * scale}px`, margin: `0 auto ${GAP}px` });
      sheet.style.setProperty('--total-scale-factor', String(scale));
    }
  }

  async function paint(item: Sheet) {
    const at = width;
    const canvas = document.createElement('canvas');
    // Telas muito densas gastariam memória sem ganho visível.
    const viewport = item.page.getViewport({ scale: (at / item.base.width) * Math.min(window.devicePixelRatio || 1, 2.5) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await item.page.render({ canvas, viewport }).promise;
    if (gone) return;
    item.canvas?.remove();
    item.sheet.prepend(canvas);
    item.canvas = canvas;
    item.drawnAt = at;
    if (item.hasText) return;
    item.hasText = true;
    const container = document.createElement('div');
    container.className = 'pdf-text';
    item.sheet.append(container);
    await new TextLayer({ textContentSource: item.page.streamTextContent(), container, viewport: item.base }).render();
    // Arrastar pelo espaço em branco pegaria a folha inteira: enquanto se seleciona, esta camada o ocupa.
    const rest = document.createElement('div');
    rest.className = 'pdf-rest';
    container.append(rest);
  }

  /** As imagens da folha: o leitor diz onde desenha cada uma, num quadrado unitário transformado. */
  async function imagesOf({ page, base }: Sheet, index: number): Promise<PageItem[]> {
    const { fnArray, argsArray } = await page.getOperatorList();
    const found: PageItem[] = [];
    let now = base.transform as number[];
    const stack: number[][] = [];
    const times = (m: number[], n: number[]) => [
      m[0]! * n[0]! + m[2]! * n[1]!, m[1]! * n[0]! + m[3]! * n[1]!,
      m[0]! * n[2]! + m[2]! * n[3]!, m[1]! * n[2]! + m[3]! * n[3]!,
      m[0]! * n[4]! + m[2]! * n[5]! + m[4]!, m[1]! * n[4]! + m[3]! * n[5]! + m[5]!,
    ];
    fnArray.forEach((fn: number, i: number) => {
      const args = argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push(now);
      else if (fn === OPS.restore) now = stack.pop() ?? now;
      else if (fn === OPS.transform) now = times(now, args as number[]);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(now);
        if (args?.[0]) now = times(now, Array.from(args[0] as ArrayLike<number>));
      } else if (fn === OPS.paintFormXObjectEnd) now = stack.pop() ?? now;
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        const xs = [now[4]!, now[4]! + now[0]!, now[4]! + now[2]!];
        const ys = [now[5]!, now[5]! + now[1]!, now[5]! + now[3]!];
        found.push({ page: index, text: '', image: true, left: Math.min(...xs) / base.width, right: Math.max(...xs) / base.width, top: Math.min(...ys) / base.height, bottom: Math.max(...ys) / base.height });
      }
    });
    return found;
  }

  async function itemsOf(sheet: Sheet, index: number): Promise<PageItem[]> {
    const { base, page } = sheet;
    const { items } = await page.getTextContent();
    const texts = items.flatMap((item): PageItem[] => {
      if (!('str' in item) || !item.str.trim()) return [];
      const [, , c, d, x, y] = item.transform as number[];
      const size = Math.hypot(c!, d!);
      const line = base.height - y!;
      return [{ page: index, text: item.str, left: x! / base.width, right: (x! + item.width) / base.width, top: (line - size * 0.86) / base.height, bottom: (line + size * 0.26) / base.height }];
    });
    return [...texts, ...(await imagesOf(sheet, index))].filter((item) => item.bottom > HEAD && item.top < FOOT);
  }

  function draw(item: Sheet): Promise<void> {
    if (gone || Math.abs(item.drawnAt - width) < 2) return Promise.resolve();
    item.busy ??= paint(item)
      .catch((error: unknown) => {
        if (!gone) console.error('[relatorio] página não desenhada:', error);
        item.drawnAt = width; // não insiste numa página com defeito
      })
      .finally(() => (item.busy = null));
    return item.busy;
  }

  const near = new Set<Sheet>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const item = sheets.find(({ sheet }) => sheet === entry.target)!;
        if (entry.isIntersecting) {
          near.add(item);
          void draw(item);
        } else {
          near.delete(item);
          // Documento longo: guarda em memória só as páginas por perto.
          if (item.canvas) {
            item.canvas.width = 0;
            item.canvas.remove();
          }
          item.canvas = null;
          item.drawnAt = 0;
        }
      }
    },
    { root: scroller, rootMargin: '120% 0px' },
  );

  place();
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    element,
    pages: sheets.map(({ sheet }) => sheet),
    async items() {
      const all: PageItem[] = [];
      // Uma folha por vez, para não disputar com o desenho das que estão na tela.
      for (const [i, sheet] of sheets.entries()) {
        if (gone) break;
        all.push(...(await itemsOf(sheet, i)));
      }
      return all;
    },
    async prepare(top, height) {
      let at = 0;
      const seen = sheets.filter(({ base }) => {
        const start = at;
        at += (base.height * width) / base.width + GAP;
        return at > top && start < top + height;
      });
      await Promise.all((seen.length > 0 ? seen : sheets.slice(-1)).map(draw));
      if (started) return;
      started = true;
      // Só depois de entrar na tela: fora dela, nenhuma página seria vista como próxima.
      requestAnimationFrame(() => !gone && sheets.forEach(({ sheet }) => observer.observe(sheet)));
    },
    resize(next) {
      if (Math.abs(next - width) < 1) return;
      width = next;
      place();
      clearTimeout(timer);
      timer = setTimeout(() => near.forEach((item) => void draw(item)), 160);
    },
    selection: () => window.getSelection(),
    text: '.pdf-text',
    destroy() {
      gone = true;
      clearTimeout(timer);
      observer.disconnect();
      void task.destroy();
    },
  };
}

const WORD_STYLE = `
  :host { all: initial; }
  section.docx { position: relative; margin: 0 auto ${GAP}px; background: #fff; box-sizing: border-box; overflow: hidden; }
  ::selection { background: #cfe4d5; }
`;

export async function wordView(file: Blob, firstWidth: number): Promise<DocumentView> {
  const { renderAsync } = await readWord();
  const element = document.createElement('div');
  // Os estilos do documento e os da página não podem se misturar.
  const root = element.attachShadow({ mode: 'open' });
  const [styles, own, content] = [document.createElement('div'), document.createElement('style'), document.createElement('div')];
  own.textContent = WORD_STYLE + MARK_STYLE;
  root.append(styles, own, content);
  await renderAsync(file, content, styles, { inWrapper: false, useBase64URL: true, ignoreLastRenderedPageBreak: true });

  const section = content.querySelector<HTMLElement>('section');
  const natural = section?.style.width ? (parseFloat(section.style.width) * 96) / 72 : 794;
  const resize = (width: number) => content.style.setProperty('zoom', String(width / natural));
  resize(firstWidth);
  const pages = [...content.querySelectorAll<HTMLElement>('section.docx')];
  return {
    element,
    pages,
    items: async () =>
      pages.flatMap((page, index) => {
        const sheet = page.getBoundingClientRect();
        const place = (box: DOMRect) => ({ page: index, left: (box.left - sheet.left) / sheet.width, right: (box.right - sheet.left) / sheet.width, top: (box.top - sheet.top) / sheet.height, bottom: (box.bottom - sheet.top) / sheet.height });
        return [...page.querySelectorAll<HTMLElement>('article p, article img')].flatMap((item): PageItem[] => {
          const image = item.tagName === 'IMG';
          const text = image ? '' : (item.textContent ?? '');
          return image || text.trim() ? [{ ...place(item.getBoundingClientRect()), text, image }] : [];
        });
      }),
    prepare: async () => {},
    resize,
    // O Chrome e o Edge só mostram a seleção de dentro por aqui; os outros, pela página.
    selection: () => ((root as unknown as { getSelection?: () => Selection | null }).getSelection?.() ?? window.getSelection()),
    text: 'article',
    destroy: () => {},
  };
}
