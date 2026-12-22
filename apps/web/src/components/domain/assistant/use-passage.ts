'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { passageOf, type Passage } from '@/lib/ai-assistant/passage';
import { BLOCK_LABELS, changedBlocks, locateBlocks, reportBlocks, type PageBox, type ReportBlock } from '@/lib/ai-assistant/report-blocks';
import type { Report, ReportFormat } from '@/lib/ai-assistant/report-format';
import { FOOT, HEAD, mark, type DocumentView } from './document-view';
import { stillMotion } from './glide';

interface Picked {
  passage: Passage;
  boxes: PageBox[];
  /** Trechos inteiros; vazio quando foi selecionado texto solto. */
  blocks: number[];
}

/** Onde o pedido aparece, no conteúdo que rola. */
export interface Anchor {
  top: number;
  left: number;
  width: number;
}

const BOX_WIDTH = 420;
const BOX_HEIGHT = 168;
const EDGE = 12;
/** Quanto tempo o que mudou fica destacado. */
const SHOW_CHANGES_MS = 9000;

const cleaned = (text: string) => text.replace(/(\p{L})-\s*\n\s*(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ').trim();
const inside = (box: PageBox, x: number, y: number, slack = 0) => x >= box.left - slack && x <= box.right + slack && y >= box.top - slack && y <= box.bottom + slack;

/** Junta os retângulos da mesma linha. */
function byLine(rects: PageBox[]): PageBox[] {
  const lines: PageBox[] = [];
  for (const rect of rects.sort((a, b) => a.page - b.page || a.top - b.top || a.left - b.left)) {
    const last = lines.at(-1);
    const middle = (rect.top + rect.bottom) / 2;
    if (last && last.page === rect.page && middle > last.top && middle < last.bottom) {
      Object.assign(last, { left: Math.min(last.left, rect.left), right: Math.max(last.right, rect.right), top: Math.min(last.top, rect.top), bottom: Math.max(last.bottom, rect.bottom) });
    } else lines.push({ ...rect });
  }
  return lines;
}

/** Marcar um trecho no documento: passar o mouse contorna, clicar escolhe, Shift junta, arrastar seleciona texto. */
export function usePassage(scroller: React.RefObject<HTMLDivElement | null>) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const page = useRef<{ view: DocumentView; paged: boolean; blocks: ReportBlock[]; boxes: PageBox[][] } | null>(null);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  /** Onde o clique começou, na tela e na folha: a rolagem pode andar durante o arrasto. */
  const down = useRef<{ x: number; y: number; at: { page: number; y: number } | null } | null>(null);
  const over = useRef(-1);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Abaixo do trecho; sem espaço, acima; sem nenhum dos dois, sobre o fim dele. */
  const place = useCallback((boxes: PageBox[]) => {
    const [now, root] = [page.current, scroller.current];
    if (!now || !root || boxes.length === 0) return;
    const frame = root.getBoundingClientRect();
    const rectOf = (box: PageBox) => {
      const sheet = now.view.pages[box.page]!.getBoundingClientRect();
      return { top: sheet.top + box.top * sheet.height - frame.top, bottom: sheet.top + box.bottom * sheet.height - frame.top, middle: sheet.left + ((box.left + box.right) / 2) * sheet.width - frame.left };
    };
    const [first, last] = [rectOf(boxes[0]!), rectOf(boxes.at(-1)!)];
    const width = Math.min(BOX_WIDTH, root.clientWidth - EDGE * 2);
    const room = root.clientHeight - EDGE;
    const top = last.bottom + 14 + BOX_HEIGHT <= room ? last.bottom + 14 : first.top - 30 - BOX_HEIGHT >= EDGE ? first.top - 30 - BOX_HEIGHT : room - BOX_HEIGHT;
    setAnchor({ top: top + root.scrollTop, left: Math.max(EDGE, Math.min(last.middle - width / 2, root.clientWidth - EDGE - width)), width });
  }, [scroller]);

  const show = useCallback((next: Picked | null) => {
    const view = page.current?.view;
    setPicked(next);
    if (!next) setAnchor(null);
    if (!view) return;
    mark(view, 'hover', []);
    over.current = -1;
    const loose = next !== null && next.blocks.length === 0;
    mark(view, 'picked', next && !loose ? next.boxes : []);
    mark(view, 'line', loose ? next.boxes : []);
    if (next) place(next.boxes);
  }, [place]);

  const clear = useCallback(() => show(null), [show]);

  /** Um documento novo entrou na tela. `before` só quando ele acabou de ser alterado. */
  const attach = useCallback(async (view: DocumentView, report: Report, format: ReportFormat, before?: Report) => {
    page.current = null;
    clearTimeout(timer.current);
    setPicked(null);
    setAnchor(null);
    over.current = -1;
    const blocks = reportBlocks(report.body);
    const items = await view.items();
    // Enquanto se lia, a pessoa pode ter trocado de versão.
    if (!view.element.isConnected) return;
    const boxes = locateBlocks(blocks, items);
    page.current = { view, paged: format === 'pdf', blocks, boxes };
    if (!before || (before.id && before.id !== report.id)) return;
    const news = changedBlocks(reportBlocks(before.body), blocks).flatMap((i) => boxes[i]!);
    const root = scroller.current;
    if (news.length === 0 || !root) return;
    mark(view, 'changed', news);
    const sheet = view.pages[news[0]!.page]!.getBoundingClientRect();
    const top = sheet.top + news[0]!.top * sheet.height - root.getBoundingClientRect().top;
    if (top < 40 || top > root.clientHeight - 120) root.scrollTo({ top: root.scrollTop + top - root.clientHeight * 0.25, behavior: stillMotion() ? 'auto' : 'smooth' });
    timer.current = setTimeout(() => mark(view, 'changed', []), SHOW_CHANGES_MS);
  }, [scroller]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    // Soltar fora do documento também encerra a seleção.
    const stop = () => scroller.current && (scroller.current.dataset.selecting = 'false');
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => {
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [scroller]);

  const pointAt = (clientX: number, clientY: number) => {
    const index = page.current?.view.pages.findIndex((sheet) => {
      const rect = sheet.getBoundingClientRect();
      return clientY >= rect.top && clientY <= rect.bottom && clientX >= rect.left && clientX <= rect.right;
    }) ?? -1;
    if (index < 0) return null;
    const rect = page.current!.view.pages[index]!.getBoundingClientRect();
    return { page: index, x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
  };
  const blockAt = (clientX: number, clientY: number) => {
    const at = pointAt(clientX, clientY);
    if (!at) return -1;
    const near = (slack: number) => page.current!.boxes.findIndex((boxes) => boxes.some((box) => box.page === at.page && inside(box, at.x, at.y, slack)));
    const exact = near(0);
    return exact >= 0 ? exact : near(0.004);
  };

  const outsideBox = (event: ReactPointerEvent) => !(event.target as Element).closest?.('[data-passage]');

  function onPointerMove(event: ReactPointerEvent) {
    const now = page.current;
    if (!now || event.pointerType !== 'mouse') return;
    const index = event.buttons === 0 && outsideBox(event) ? blockAt(event.clientX, event.clientY) : -1;
    if (index === over.current) return;
    over.current = index;
    const already = pickedRef.current?.blocks.includes(index);
    mark(now.view, 'hover', index < 0 || already ? [] : now.boxes[index]!, index < 0 ? undefined : BLOCK_LABELS[now.blocks[index]!.kind]);
    scroller.current!.dataset.over = String(index >= 0);
  }

  function onPointerLeave() {
    over.current = -1;
    if (page.current) mark(page.current.view, 'hover', []);
  }

  function onPointerDown(event: ReactPointerEvent) {
    down.current = event.button === 0 && outsideBox(event) ? { x: event.clientX, y: event.clientY, at: page.current && pointAt(event.clientX, event.clientY) } : null;
    if (down.current) scroller.current!.dataset.selecting = 'true';
  }

  /**
   * O texto selecionado e o lugar de cada linha. O navegador pega demais quando o arrasto passa por
   * um espaço em branco ou por um gráfico: só vale o que fica entre o começo e o fim do arrasto, sem
   * o cabeçalho e o rodapé.
   */
  function selected(from: { page: number; y: number }, to: { page: number; y: number }): Picked | null {
    const now = page.current!;
    const selection = now.view.selection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const [start, end] = from.page < to.page || (from.page === to.page && from.y <= to.y) ? [from, to] : [to, from];
    const rects: PageBox[] = [];
    let text = '';
    let line = '';
    for (let index = start.page; index <= end.page; index += 1) {
      const root = now.view.pages[index]!.querySelector(now.view.text);
      if (!root) continue;
      const sheet = now.view.pages[index]!.getBoundingClientRect();
      const nodes = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (nodes.nextNode()) {
        const node = nodes.currentNode as Text;
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (node === range.startContainer) part.setStart(node, range.startOffset);
        if (node === range.endContainer) part.setEnd(node, range.endOffset);
        const kept = [...part.getClientRects()].flatMap((rect): PageBox[] => {
          if (rect.width < 1 || rect.height < 1) return [];
          const box = { page: index, left: (rect.left - sheet.left) / sheet.width, right: (rect.right - sheet.left) / sheet.width, top: (rect.top - sheet.top) / sheet.height, bottom: (rect.bottom - sheet.top) / sheet.height };
          const slack = box.bottom - box.top;
          if (index === start.page && box.bottom + slack / 2 < start.y) return [];
          if (index === end.page && box.top - slack / 2 > end.y) return [];
          return now.paged && (box.bottom < HEAD || box.top > FOOT) ? [] : [box];
        });
        if (kept.length === 0) continue;
        const at = `${index}:${Math.round(kept[0]!.bottom * 300)}`;
        text += `${line && at !== line ? '\n' : ''}${part.toString()}`;
        line = at;
        rects.push(...kept);
      }
    }
    const boxes = byLine(rects);
    const first = boxes[0];
    text = cleaned(text);
    if (!first || text.length < 3) return null;
    const home = now.boxes.findIndex((list) => list.some((box) => box.page === first.page && inside(box, (first.left + first.right) / 2, (first.top + first.bottom) / 2, 0.004)));
    return { blocks: [], boxes, passage: { label: 'Texto selecionado', section: now.blocks[home]?.section, page: pageOf(first), loose: true, parts: [text] } };
  }
  const pageOf = (box: PageBox) => (page.current!.paged ? box.page + 1 : undefined);

  function onPointerUp(event: ReactPointerEvent) {
    const start = down.current;
    down.current = null;
    if (scroller.current) scroller.current.dataset.selecting = 'false';
    if (!start || !page.current) return;
    const { clientX, clientY, shiftKey } = event;
    const still = Math.hypot(clientX - start.x, clientY - start.y) < 5;
    // A seleção só fica pronta depois do evento.
    setTimeout(() => {
      const now = page.current;
      if (!now) return;
      const to = pointAt(clientX, clientY);
      const text = shiftKey || !start.at || !to ? null : selected(start.at, to);
      if (text) {
        show(text);
        now.view.selection()?.removeAllRanges(); // fica a marcação, que não some ao escrever o pedido
        return;
      }
      if (!still) return;
      const index = blockAt(clientX, clientY);
      if (index < 0) return clear();
      const before = shiftKey ? (pickedRef.current?.blocks ?? []) : [];
      const same = pickedRef.current?.blocks;
      if (!shiftKey && same?.length === 1 && same[0] === index) return clear();
      const blocks = (before.includes(index) ? before.filter((item) => item !== index) : [...before, index]).sort((a, b) => a - b);
      if (blocks.length === 0) return clear();
      const boxes = blocks.flatMap((item) => now.boxes[item]!);
      show({ blocks, boxes, passage: passageOf(blocks.map((item) => now.blocks[item]!), pageOf(boxes[0]!)) });
    }, 0);
  }

  /** O pedido foi enviado: o trecho fica pulsando até a versão nova chegar. */
  const wait = useCallback(() => {
    const view = page.current?.view;
    const boxes = pickedRef.current?.boxes ?? [];
    clear();
    if (view) mark(view, 'busy', boxes);
  }, [clear]);
  const rest = useCallback(() => {
    if (page.current) mark(page.current.view, 'busy', []);
  }, []);
  const follow = useCallback(() => {
    if (pickedRef.current) place(pickedRef.current.boxes);
  }, [place]);

  return {
    picked, anchor, attach, clear, wait, rest, follow,
    handlers: {
      onPointerMove, onPointerLeave, onPointerDown, onPointerUp,
      // Shift+clique junta trechos; sem isto o navegador estenderia a seleção de texto.
      onMouseDown: (event: React.MouseEvent) => {
        if (event.shiftKey && !(event.target as Element).closest?.('[data-passage]')) event.preventDefault();
      },
    },
  };
}
