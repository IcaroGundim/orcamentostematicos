'use client';

import { useRef, useState } from 'react';
import {
  EFFORT_COLORS,
  EFFORT_LAST_INDEX,
  effortIndex,
  effortIndexAt,
  effortIndexForKey,
  trackFraction,
} from '@/lib/ai-assistant/effort-scale';
import { AI_EFFORT_OPTIONS, type AiReasoningEffort } from '@/lib/ai-assistant/types';
import { cn } from '@/lib/utils';

export interface AssistantEffortTrackProps {
  value: AiReasoningEffort;
  onChange: (next: AiReasoningEffort) => void;
  disabled?: boolean;
  /** `compact`: uma linha, com o nível ao lado. `full`: nomes sob o trilho e a descrição. */
  variant?: 'compact' | 'full';
}

/**
 * Trilho arrastável do esforço de raciocínio. O polegar acompanha o ponteiro e encaixa
 * no nível mais próximo ao soltar — só aí a mudança vale, para arrastar não gravar cada
 * parada do caminho. Clicar em qualquer ponto e usar as setas também funciona.
 */
export function AssistantEffortTrack({
  value,
  onChange,
  disabled = false,
  variant = 'compact',
}: AssistantEffortTrackProps) {
  const railRef = useRef<HTMLDivElement | null>(null);
  /** Posição do ponteiro durante o arraste; `null` em repouso. */
  const [dragFraction, setDragFraction] = useState<number | null>(null);

  const dragging = dragFraction !== null;
  const index = dragging ? effortIndexAt(dragFraction) : effortIndex(value);
  const option = AI_EFFORT_OPTIONS[index]!;
  const position = `${(dragging ? dragFraction : index / EFFORT_LAST_INDEX) * 100}%`;
  const color = EFFORT_COLORS[option.id];
  const full = variant === 'full';
  const settle = !dragging && 'transition-[left,width] duration-150 motion-reduce:transition-none';

  function fractionOf(clientX: number): number {
    const rail = railRef.current?.getBoundingClientRect();
    return rail ? trackFraction(clientX, rail.left, rail.width) : 0;
  }

  function commit(nextIndex: number) {
    const next = AI_EFFORT_OPTIONS[nextIndex]!.id;
    if (next !== value) onChange(next);
  }

  return (
    <div className={cn('min-w-0', full ? 'w-full' : 'flex flex-1 items-center gap-2.5')}>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Esforço de raciocínio"
        aria-orientation="horizontal"
        aria-disabled={disabled || undefined}
        aria-valuemin={0}
        aria-valuemax={EFFORT_LAST_INDEX}
        aria-valuenow={index}
        aria-valuetext={`${option.label}. ${option.description}`}
        title={full ? undefined : `Esforço de raciocínio: ${option.label}. ${option.description}`}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragFraction(fractionOf(event.clientX));
        }}
        onPointerMove={(event) => {
          if (dragging) setDragFraction(fractionOf(event.clientX));
        }}
        onPointerUp={(event) => {
          if (!dragging) return;
          setDragFraction(null);
          commit(effortIndexAt(fractionOf(event.clientX)));
        }}
        onPointerCancel={() => setDragFraction(null)}
        onKeyDown={(event) => {
          const next = disabled ? null : effortIndexForKey(event.key, index);
          if (next === null) return;
          event.preventDefault();
          commit(next);
        }}
        className={cn(
          'group touch-none rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-(--as-acento)',
          full ? 'px-6 pt-1 pb-0.5' : 'max-w-52 min-w-24 flex-1 px-2.5',
          disabled ? 'cursor-not-allowed opacity-50' : dragging ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        <div ref={railRef} className={cn('relative', full ? 'h-7' : 'h-8')}>
          <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-(--as-linha)" />
          <span
            className={cn('absolute top-1/2 left-0 h-1.5 -translate-y-1/2 rounded-full', settle)}
            style={{ width: position, backgroundColor: color }}
          />
          {AI_EFFORT_OPTIONS.map((stop, stopIndex) => (
            <span
              key={stop.id}
              className={cn(
                'absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full',
                stopIndex <= index ? 'bg-white/80' : 'bg-(--as-suave)/60',
              )}
              style={{ left: `${(stopIndex / EFFORT_LAST_INDEX) * 100}%` }}
            />
          ))}
          <span
            className={cn(
              'absolute top-1/2 size-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] bg-white',
              settle,
              !disabled && 'group-hover:size-5',
              dragging && 'size-5',
            )}
            style={{ left: position, borderColor: color }}
          />
        </div>
        {full && (
          <div aria-hidden className="relative h-5 text-[11.5px]">
            {AI_EFFORT_OPTIONS.map((stop, stopIndex) => (
              <span
                key={stop.id}
                className={cn(
                  'absolute -translate-x-1/2 whitespace-nowrap',
                  stopIndex === index ? 'font-semibold text-(--as-texto)' : 'text-(--as-suave)',
                )}
                style={{ left: `${(stopIndex / EFFORT_LAST_INDEX) * 100}%` }}
              >
                {stop.label}
              </span>
            ))}
          </div>
        )}
      </div>
      {full ? (
        <p className="mt-1.5 text-[12px] text-(--as-suave)">{option.description}</p>
      ) : (
        <span aria-hidden className="w-12 shrink-0 text-[12px] font-medium text-(--as-texto)">
          {option.label}
        </span>
      )}
    </div>
  );
}
