'use client';

import { useLayoutEffect, useRef } from 'react';
import styles from './assistant.module.css';

/**
 * O fundo do item escolhido, que desliza de um para o outro. Vai como primeiro filho de um
 * grupo de botões com `aria-pressed`; mede o escolhido a cada mudança e quando o grupo muda de
 * tamanho (a linha pode quebrar).
 */
export function SlidingPill() {
  const ref = useRef<HTMLElement | null>(null);

  function place() {
    const pill = ref.current;
    const target = pill?.parentElement?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!pill) return;
    pill.hidden = !target;
    if (!target) return;
    pill.style.translate = `${target.offsetLeft}px ${target.offsetTop}px`;
    pill.style.width = `${target.offsetWidth}px`;
    pill.style.height = `${target.offsetHeight}px`;
  }

  useLayoutEffect(place);
  useLayoutEffect(() => {
    const pill = ref.current;
    if (!pill?.parentElement) return;
    const observer = new ResizeObserver(place);
    observer.observe(pill.parentElement);
    // Só desliza depois do primeiro lugar: ao abrir, já nasce no item certo.
    const frame = requestAnimationFrame(() => pill.setAttribute('data-ready', 'true'));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  return <i ref={ref} className={styles.slider} aria-hidden />;
}
