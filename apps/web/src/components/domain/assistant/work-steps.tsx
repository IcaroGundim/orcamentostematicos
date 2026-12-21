'use client';

import { ArrowLeftRightIcon, CheckIcon, XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDuration, type WorkStep } from '@/lib/ai-assistant/work-log';
import styles from './assistant.module.css';

/** Depois disso, uma rodada do modelo merece explicação. */
const SLOW_MS = 20_000;

/** Tempo correndo. É componente à parte para só ele se redesenhar a cada segundo. */
function useElapsed(since: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, now - since);
}

function Elapsed({ since }: { since: number }) {
  // Segundos inteiros: décimos correndo distraem de quem lê.
  const seconds = Math.floor(useElapsed(since) / 1000);
  return <time>{seconds < 60 ? `${seconds} s` : formatDuration(seconds * 1000)}</time>;
}

function SlowHint({ since }: { since: number }) {
  if (useElapsed(since) < SLOW_MS) return null;
  return <p className={styles.stepDetail}>O modelo ainda está pensando. Quanto maior o esforço, mais ele demora aqui.</p>;
}

function Step({ step }: { step: WorkStep }) {
  const running = step.state === 'running';
  return (
    <li className={styles.step} data-state={step.state} data-kind={step.kind}>
      <i className={styles.mark} aria-hidden>
        {step.kind === 'switch' ? <ArrowLeftRightIcon /> : step.state === 'done' ? <CheckIcon /> : step.state === 'failed' ? <XIcon /> : null}
      </i>
      <div>
        <p className={styles.stepTitle}>
          <span key={step.title}>{step.title}</span>
          <small aria-hidden>
            {running ? <Elapsed since={step.startedAt} /> : step.durationMs !== undefined && formatDuration(step.durationMs)}
          </small>
        </p>
        {step.detail && <p className={styles.stepDetail}>{step.detail}</p>}
        {step.result && <p className={styles.stepResult}>{step.result}</p>}
        {running && <i className={styles.flow} aria-hidden />}
        {running && step.kind === 'model' && <SlowHint since={step.startedAt} />}
        {step.reasoning && (
          <details className={styles.reasoning}>
            <summary>Ver o raciocínio</summary>
            <p>{step.reasoning}</p>
          </details>
        )}
      </div>
    </li>
  );
}

/** O trabalho em andamento, etapa por etapa: o que procura, o que voltou e quanto demorou. */
export function WorkSteps({ steps, startedAt, live }: { steps: WorkStep[]; startedAt: number; live: boolean }) {
  const queries = steps.filter((step) => step.kind === 'query').length;
  const current = steps.findLast((step) => step.state === 'running');
  return (
    <div className={styles.work}>
      {live && (
        <p className={styles.workHead} aria-hidden>
          Trabalhando há <Elapsed since={startedAt} />
          {queries > 0 && <span key={queries}>{queries === 1 ? '1 consulta' : `${queries} consultas`}</span>}
        </p>
      )}
      <ol>
        {steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </ol>
      {live && (
        <p role="status" className="sr-only">
          {current && [current.title, current.detail].filter(Boolean).join(': ')}
        </p>
      )}
    </div>
  );
}
