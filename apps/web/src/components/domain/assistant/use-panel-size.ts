'use client';

import { useCallback, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { EDGE, type Spot } from './use-launcher-spot';

export interface PanelSize {
  width: number;
  height: number;
}

export type PanelEdge = 'left' | 'top' | 'corner';

const STORAGE_KEY = 'otac-ai-assistant-panel-size';
const MAXIMIZED_KEY = 'otac-ai-assistant-maximized';
const DEFAULT: PanelSize = { width: 430, height: 640 };
const EXPANDED: PanelSize = { width: 900, height: 780 };
/** Com um documento ao lado, a janela cresce para os dois caberem. */
const WITH_DOCUMENT: PanelSize = { width: 1280, height: 860 };
const MIN: PanelSize = { width: 360, height: 420 };
/** Folga até as bordas da janela do navegador, dos dois lados. */
const MARGIN = 48;
/** Quanto cada toque de seta muda. */
const KEY_STEP = 40;

const clamp = (size: PanelSize): PanelSize => ({
  width: Math.max(MIN.width, Math.min(size.width, window.innerWidth - MARGIN)),
  height: Math.max(MIN.height, Math.min(size.height, window.innerHeight - MARGIN)),
});

function saved(): PanelSize {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<PanelSize> | null;
    if (Number.isFinite(raw?.width) && Number.isFinite(raw?.height)) return raw as PanelSize;
  } catch {
    // tamanho guardado ilegível: vale o padrão
  }
  return DEFAULT;
}

/** Quase do tamanho da tela: voltar para um tamanho assim pareceria que o botão não fez nada. */
function fills(size: PanelSize): boolean {
  const { width, height } = clamp(size);
  return width >= (window.innerWidth - MARGIN) * 0.9 && height >= (window.innerHeight - MARGIN) * 0.9;
}

/**
 * Tamanho da janela: puxa pela borda, maximiza com um botão e fica guardado no navegador.
 * Maximizada, quem dá a medida é a folha de estilo; o tamanho escolhido fica esperando a volta.
 * Ela abre a partir do botão (`spot`) e se afasta dele só o que precisa para caber na tela.
 * Com um documento aberto (`beside`) vale outro tamanho, que não é guardado: ao fechar, volta o anterior.
 */
export function usePanelSize(spot: Spot, beside: boolean) {
  /** Canto de baixo à direita, preso enquanto se puxa uma borda: sem isso a janela andaria junto. */
  const [holding, setHolding] = useState<{ spot: Spot; beside: boolean } | null>(null);
  const held = holding?.beside === beside ? holding.spot : null;
  const setHeld = (next: Spot | null) => setHolding(next && { spot: next, beside });
  /** O que a pessoa escolheu; o que cabe na tela é calculado à parte, para voltar ao aumentar a janela. */
  const [alone, setAlone] = useState(DEFAULT);
  const [shared, setShared] = useState(WITH_DOCUMENT);
  const wanted = beside ? shared : alone;
  /** Enquanto se puxa a borda. */
  const [pulled, setPulled] = useState<PanelSize | null>(null);
  const [, refit] = useState(0);
  // Calculado na hora, e não num efeito: a janela muda junto com o que a fez mudar.
  const size = pulled ?? (typeof window === 'undefined' ? wanted : clamp(wanted));
  const [dragging, setDragging] = useState(false);
  /** `shared` vale só com o documento aberto por cima de uma janela pequena, e por isso não é guardado. */
  const [filled, setFilled] = useState({ alone: false, shared: false });
  const maximized = filled.alone || (beside && filled.shared);

  useEffect(() => {
    setAlone(saved());
    try {
      if (window.localStorage.getItem(MAXIMIZED_KEY) === 'yes') setFilled({ alone: true, shared: false });
    } catch {
      // sem armazenamento, a janela abre no tamanho normal
    }
  }, []);
  useEffect(() => {
    const fit = () => refit((n) => n + 1);
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  function hold(): Spot {
    const place = held ?? spot;
    const corner = {
      right: Math.max(EDGE, Math.min(place.right, window.innerWidth - EDGE - size.width)),
      bottom: Math.max(EDGE, Math.min(place.bottom, window.innerHeight - EDGE - size.height)),
    };
    setHeld(corner);
    return corner;
  }
  /** O tamanho pedido, sem passar da borda oposta ao canto preso. */
  const upTo = (corner: Spot, next: PanelSize): PanelSize =>
    clamp({
      width: Math.min(next.width, window.innerWidth - EDGE - corner.right),
      height: Math.min(next.height, window.innerHeight - EDGE - corner.bottom),
    });

  const keep = useCallback((next: PanelSize) => {
    if (beside) return setShared(next);
    setAlone(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // sem armazenamento, o tamanho vale até recarregar
    }
  }, [beside]);

  const normal = beside ? WITH_DOCUMENT : DEFAULT;

  function toggle() {
    setHeld(null);
    const next = maximized ? { alone: false, shared: false } : { ...filled, [beside ? 'shared' : 'alone']: true };
    setFilled(next);
    try {
      window.localStorage.setItem(MAXIMIZED_KEY, next.alone ? 'yes' : 'no');
    } catch {
      // sem armazenamento, vale até recarregar
    }
    if (maximized && fills(wanted)) keep(!beside && !fills(EXPANDED) ? EXPANDED : normal);
  }

  /** O canto de baixo à direita fica preso: puxar para a esquerda ou para cima aumenta. */
  function startDrag(edge: PanelEdge, event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY, ...size };
    const corner = hold();
    let latest = size;
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
    const move = (moved: PointerEvent) => {
      latest = upTo(corner, {
        width: edge === 'top' ? from.width : from.width + from.x - moved.clientX,
        height: edge === 'left' ? from.height : from.height + from.y - moved.clientY,
      });
      setPulled(latest);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      setDragging(false);
      setPulled(null);
      if (latest !== size) keep(latest); // só clicar não muda o que estava guardado
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end, { once: true });
  }

  /** As setas movem o canto de cima, como o arraste. */
  function resizeByKey(event: ReactKeyboardEvent) {
    const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!step) return;
    event.preventDefault();
    keep(upTo(hold(), { width: size.width + step[0]! * KEY_STEP, height: size.height + step[1]! * KEY_STEP }));
  }

  function reset() {
    setHeld(null);
    keep(normal);
  }

  return { size, place: held ?? spot, dragging, maximized, toggle, startDrag, resizeByKey, reset, release: () => setHeld(null) };
}
