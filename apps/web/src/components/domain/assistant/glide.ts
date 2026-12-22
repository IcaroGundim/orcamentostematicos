import { flushSync } from 'react-dom';

export const stillMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const GLIDE_MS = 420;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const ROUND = 'round 30px 30px 10px 30px';

/**
 * Abre ou fecha o documento num movimento só. A janela já nasce no tamanho final, e o que se anima
 * é o recorte dela e o lugar da conversa: o texto se arruma uma vez, em vez de a cada quadro.
 * `settle` roda com o desenho novo pronto, antes de ele aparecer.
 */
export function glide(shell: HTMLElement | null, change: () => void, settle: () => void = () => {}) {
  if (!shell || shell.dataset.open !== 'true' || stillMotion()) {
    flushSync(change);
    settle();
    return;
  }
  const part = (name: string) => shell.querySelector<HTMLElement>(`[data-part="${name}"]`);
  // Um clique no meio do movimento começa do lugar final do anterior.
  shell.getAnimations({ subtree: true }).forEach((item) => item.id === 'glide' && item.finish());
  const from = shell.getBoundingClientRect();
  const chatFrom = part('chat')!.getBoundingClientRect();
  shell.style.transition = 'none';
  flushSync(change);
  settle();
  const to = shell.getBoundingClientRect();
  const chat = part('chat')!;
  const chatTo = chat.getBoundingClientRect();
  if (Math.abs(from.width - to.width) < 1 && Math.abs(chatFrom.width - chatTo.width) < 1) {
    shell.style.transition = '';
    return;
  }

  const play = (element: Element | null, frames: Keyframe[], duration = GLIDE_MS) => element?.animate(frames, { id: 'glide', duration, easing: EASE });
  const opening = shell.dataset.document === 'true';
  const inset = [from.top - to.top, to.right - from.right, to.bottom - from.bottom, from.left - to.left].map((value) => `${value}px`).join(' ');
  // Ao encolher, a janela antiga é maior que a nova: a sombra verde é o fundo do que ainda aparece.
  shell.style.boxShadow = '0 0 0 3000px var(--g)';
  const frame = play(shell, [{ clipPath: `inset(${inset} ${ROUND})` }, { clipPath: `inset(0px 0px 0px 0px ${ROUND})` }]);
  const done = () => {
    shell.style.transition = '';
    shell.style.boxShadow = '';
  };
  frame?.finished.then(done, done);

  const covered = !chat.checkVisibility({ visibilityProperty: true });
  if (!covered) play(chat, [{ transform: `translate(${chatFrom.left - chatTo.left}px, ${chatFrom.bottom - chatTo.bottom}px)` }, { transform: 'none' }]);
  if (opening) play(part('document'), [{ transform: `translateX(${covered ? 72 : 40}px)`, opacity: covered ? 0 : 1 }, { transform: 'none', opacity: 1 }]);
  // O texto mudou de largura e se arrumou de novo: o novo entra em vez de saltar.
  if (Math.abs(chatFrom.width - chatTo.width) > 60) {
    for (const name of ['text', 'rail']) play(part(name), [{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1 }]);
  } else if (from.top > to.top) {
    // A barra de cima acompanha a borda da janela.
    for (const name of ['rail', 'window']) play(part(name), [{ transform: `translateY(${from.top - to.top}px)` }, { transform: 'none' }]);
  }
}

/** O documento sai antes de a janela encolher. */
export async function dismissDocument(shell: HTMLElement | null) {
  const element = shell?.querySelector('[data-part="document"]');
  if (!element || stillMotion()) return;
  await element
    .animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(24px)' }], { duration: 130, easing: 'ease-in', fill: 'forwards' })
    .finished.catch(() => {});
}
