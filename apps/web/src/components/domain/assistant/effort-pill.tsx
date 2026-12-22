'use client';

import { useEffect, useRef, useState } from 'react';
import {
  EFFORT_LAST_INDEX,
  effortIndex,
  effortIndexAt,
  effortIndexForKey,
  nearestLevel,
  particleShare,
  particleSpeed,
  purpleShare,
  trackFraction,
} from '@/lib/ai-assistant/effort-scale';
import { AI_EFFORT_OPTIONS, type AiReasoningEffort } from '@/lib/ai-assistant/types';
import styles from './assistant.module.css';

/** Medidas da pílula, iguais às do CSS. */
const WIDTH = 176;
const HEIGHT = 32;
const PAD = 16;
const PARTICLES = 34;

interface Particle {
  x: number;
  y: number;
  /** Profundidade: as de perto são maiores e mais rápidas. */
  depth: number;
}

/** Estado da animação. Vive fora do React: muda a cada quadro. */
interface Motion {
  position: number;
  speed: number;
  particles: Particle[];
}

const startMotion = (position: number): Motion => ({
  position,
  speed: particleSpeed(position),
  // Cada partícula na sua raia, para os rastros não se fundirem.
  particles: Array.from({ length: PARTICLES }, (_, i) => ({
    x: Math.random() * WIDTH,
    y: 4.5 + ((i * 0.618034) % 1) * (HEIGHT - 9),
    depth: 0.45 + 0.55 * Math.random(),
  })),
});

function drawFrame(track: HTMLElement, canvas: HTMLCanvasElement, motion: Motion, seconds: number) {
  const { position, particles } = motion;
  const edge = PAD + position * (WIDTH - 2 * PAD);
  track.style.setProperty('--x', `${edge}px`);
  track.style.setProperty('--roxo', `${purpleShare(position) * 100}%`);

  const pen = canvas.getContext('2d');
  if (!pen) return;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(WIDTH * ratio)) {
    canvas.width = Math.round(WIDTH * ratio);
    canvas.height = Math.round(HEIGHT * ratio);
  }
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.clearRect(0, 0, WIDTH, HEIGHT);
  pen.lineCap = 'round';
  particles.forEach((particle, i) => {
    const speed = motion.speed * particle.depth;
    const tail = Math.min(30, speed * 0.075);
    particle.x += speed * seconds;
    if (particle.x - tail > WIDTH + 3) particle.x = -3 - Math.random() * 70;
    if (i / PARTICLES > particleShare(position)) return;
    // Dentro da cor são brancas; adiante da bola, só um rastro azul discreto.
    const inside = particle.x < edge + PAD - 2;
    pen.globalAlpha = inside ? 0.35 + 0.6 * particle.depth : 0.16 + 0.22 * particle.depth;
    pen.strokeStyle = inside ? '#fff' : '#2a66c8';
    pen.lineWidth = (1 + 1.5 * particle.depth) * (1 - 0.3 * position);
    pen.beginPath();
    pen.moveTo(particle.x - tail, particle.y);
    pen.lineTo(particle.x + 0.01, particle.y);
    pen.stroke();
  });
}

export interface EffortPillProps {
  value: AiReasoningEffort;
  onChange: (next: AiReasoningEffort) => void;
  /** Níveis do modelo em uso; sem isto, todos. */
  efforts?: AiReasoningEffort[];
  /** Na tela agora. Fora dela a animação para e não gasta nada. */
  active: boolean;
  disabled?: boolean;
}

/**
 * Esforço de raciocínio. A bola acompanha o ponteiro e encaixa no nível mais próximo ao
 * soltar — só aí a mudança vale, para o arraste não gravar cada parada do caminho.
 */
export function EffortPill({ value, onChange, efforts, active, disabled = false }: EffortPillProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const motionRef = useRef<Motion | null>(null);
  /** Posição do ponteiro durante o arraste; `null` em repouso. */
  const [drag, setDrag] = useState<number | null>(null);

  const levels = AI_EFFORT_OPTIONS.flatMap((item, i) => (!efforts || item.id === 'auto' || efforts.includes(item.id) ? [i] : []));
  const goal = drag ?? effortIndex(value) / EFFORT_LAST_INDEX;
  const goalRef = useRef({ goal, dragging: false });
  const index = nearestLevel(effortIndexAt(goal), levels);
  const option = AI_EFFORT_OPTIONS[index]!;

  useEffect(() => {
    goalRef.current = { goal, dragging: drag !== null };
    // Quem pediu menos movimento ao sistema vê a pílula parada, na posição certa.
    if (active && trackRef.current && canvasRef.current && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      motionRef.current ??= startMotion(goal);
      motionRef.current.position = goal;
      motionRef.current.speed = 0;
      drawFrame(trackRef.current, canvasRef.current, motionRef.current, 0);
    }
  }, [goal, drag, active]);

  useEffect(() => {
    const track = trackRef.current;
    const canvas = canvasRef.current;
    if (!active || !track || !canvas || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const motion = (motionRef.current ??= startMotion(goalRef.current.goal));
    let before = performance.now();
    let frame = requestAnimationFrame(function loop(now) {
      const seconds = Math.min(0.05, Math.max(0, (now - before) / 1000));
      before = now;
      const { goal: target, dragging } = goalRef.current;
      motion.position += (target - motion.position) * (1 - Math.exp(-seconds * (dragging ? 45 : 13)));
      if (Math.abs(target - motion.position) < 0.001) motion.position = target;
      // Ganha e perde velocidade aos poucos.
      motion.speed += (particleSpeed(motion.position) - motion.speed) * (1 - Math.exp(-seconds * 5));
      drawFrame(track, canvas, motion, seconds);
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);

  function fractionAt(clientX: number): number {
    const box = trackRef.current?.getBoundingClientRect();
    if (!box) return 0;
    const pad = (PAD / WIDTH) * box.width;
    return trackFraction(clientX, box.left + pad, box.width - 2 * pad);
  }

  function commit(next: number) {
    const id = AI_EFFORT_OPTIONS[nearestLevel(next, levels)]!.id;
    if (id !== value) onChange(id);
  }

  return (
    <div className={styles.effort}>
      <div
        ref={trackRef}
        className={styles.track}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Esforço de raciocínio"
        aria-valuemin={0}
        aria-valuemax={levels.at(-1)}
        aria-valuenow={index}
        aria-valuetext={`${option.label}. ${option.description}`}
        aria-disabled={disabled || undefined}
        title={option.description}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag(fractionAt(event.clientX));
        }}
        onPointerMove={(event) => {
          if (drag !== null) setDrag(fractionAt(event.clientX));
        }}
        onPointerUp={(event) => {
          if (drag === null) return;
          commit(effortIndexAt(fractionAt(event.clientX)));
          setDrag(null);
        }}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={(event) => {
          const next = disabled ? null : effortIndexForKey(event.key, effortIndex(value), levels);
          if (next === null) return;
          event.preventDefault();
          commit(next);
        }}
      >
        <i className={styles.fill} />
        <canvas ref={canvasRef} className={styles.dust} aria-hidden />
        <i className={styles.thumb} />
      </div>
      <b>{option.label}</b>
    </div>
  );
}
