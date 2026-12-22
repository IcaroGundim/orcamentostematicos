'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

/** Distância do botão até as bordas direita e de baixo da tela. */
export interface Spot {
  right: number;
  bottom: number;
}

const STORAGE_KEY = 'otac-ai-assistant-launcher-spot';
/** Folga mínima até qualquer borda; é também o lugar de origem. A folha de estilo usa a mesma. */
export const EDGE = 24;
const HOME: Spot = { right: EDGE, bottom: EDGE };
/** Abaixo disto é um clique com a mão tremida, não um arraste. */
const SLACK = 5;
const KEY_STEP = 40;

const within = (value: number, limit: number) => Math.max(EDGE, Math.min(value, limit - EDGE));

function saved(): Spot {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Spot> | null;
    if (Number.isFinite(raw?.right) && Number.isFinite(raw?.bottom)) return raw as Spot;
  } catch {
    // lugar guardado ilegível: vale o canto
  }
  return HOME;
}

/** Lugar do botão na tela: arrasta com o mouse ou o dedo, move com as setas e fica guardado no navegador. */
export function useLauncherSpot(launcher: RefObject<HTMLButtonElement | null>) {
  /** O que a pessoa escolheu; o que cabe na tela é calculado à parte, para voltar ao aumentar a janela. */
  const [wanted, setWanted] = useState(HOME);
  const [spot, setSpot] = useState(HOME);
  const [moving, setMoving] = useState(false);
  const dragged = useRef(false);

  const clamp = useCallback(
    (next: Spot): Spot => {
      const { clientWidth, clientHeight } = document.documentElement;
      return {
        right: within(next.right, clientWidth - (launcher.current?.offsetWidth ?? 0)),
        bottom: within(next.bottom, clientHeight - (launcher.current?.offsetHeight ?? 0)),
      };
    },
    [launcher],
  );

  useEffect(() => setWanted(saved()), []);
  const fit = useCallback(() => {
    const next = clamp(wanted);
    setSpot((now) => (now.right === next.right && now.bottom === next.bottom ? now : next));
  }, [clamp, wanted]);
  // Sem lista de dependências: a largura do botão muda com o texto dele.
  useLayoutEffect(() => {
    if (!moving) fit();
  });
  useEffect(() => {
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [fit]);

  const keep = (next: Spot) => {
    setWanted(next);
    setSpot(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // sem armazenamento, o lugar vale até recarregar
    }
  };

  function startMove(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const from = { x: event.clientX, y: event.clientY, ...spot };
    let latest: Spot | null = null;
    dragged.current = false;
    handle.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent) => {
      const [x, y] = [moved.clientX - from.x, moved.clientY - from.y];
      if (!latest && Math.hypot(x, y) < SLACK) return;
      dragged.current = true;
      setMoving(true);
      latest = clamp({ right: from.right - x, bottom: from.bottom - y });
      setSpot(latest);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      if (!latest) return;
      keep(latest);
      setMoving(false);
      // O clique que encerra o arraste vem logo depois; passado ele, o botão volta a abrir.
      window.setTimeout(() => (dragged.current = false), 100);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end, { once: true });
  }

  function moveByKey(event: ReactKeyboardEvent) {
    const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    keep(clamp({ right: spot.right + step[0]! * KEY_STEP, bottom: spot.bottom + step[1]! * KEY_STEP }));
  }

  return { spot, moving, startMove, moveByKey, wasDragged: () => dragged.current };
}
