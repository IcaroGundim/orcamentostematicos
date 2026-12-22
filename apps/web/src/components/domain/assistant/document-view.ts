/**
 * Desenha o arquivo de verdade (PDF ou Word) na tela. Os dois leitores são pesados: só são
 * baixados quando alguém abre um documento.
 */

export interface DocumentView {
  element: HTMLElement;
  /** Deixa pronto o que vai aparecer em `top`, para a troca de versão não piscar. */
  prepare: (top: number, height: number) => Promise<void>;
  /** Largura da página, em pixels da tela. */
  resize: (width: number) => void;
  selection: () => string;
  destroy: () => void;
}

const GAP = 14;

export async function pdfView(file: Blob, scroller: HTMLElement, firstWidth: number): Promise<DocumentView> {
  // A versão `legacy` roda também em navegador que ficou alguns anos para trás.
  const { GlobalWorkerOptions, TextLayer, getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Um processo por documento: dividido, abrir uma versão enquanto a outra fecha dá erro.
  GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));

  let width = firstWidth;
  let gone = false;
  const element = document.createElement('div');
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
    selection: () => window.getSelection()?.toString() ?? '',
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
  section.docx { margin: 0 auto ${GAP}px; background: #fff; box-sizing: border-box; overflow: hidden; }
  ::selection { background: #cfe4d5; }
`;

export async function wordView(file: Blob, firstWidth: number): Promise<DocumentView> {
  const { renderAsync } = await import('docx-preview');
  const element = document.createElement('div');
  // Os estilos do documento e os da página não podem se misturar.
  const root = element.attachShadow({ mode: 'open' });
  const [styles, own, content] = [document.createElement('div'), document.createElement('style'), document.createElement('div')];
  own.textContent = WORD_STYLE;
  root.append(styles, own, content);
  await renderAsync(file, content, styles, { inWrapper: false, useBase64URL: true, ignoreLastRenderedPageBreak: true });

  const section = content.querySelector<HTMLElement>('section');
  const natural = section?.style.width ? (parseFloat(section.style.width) * 96) / 72 : 794;
  const resize = (width: number) => content.style.setProperty('zoom', String(width / natural));
  resize(firstWidth);
  return {
    element,
    prepare: async () => {},
    resize,
    // O Chrome e o Edge só mostram a seleção de dentro por aqui; os outros, pela página.
    selection: () => ((root as unknown as { getSelection?: () => Selection | null }).getSelection?.() ?? window.getSelection())?.toString() ?? '',
    destroy: () => {},
  };
}
