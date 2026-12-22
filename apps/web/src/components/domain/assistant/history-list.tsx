'use client';

import { Trash2Icon } from 'lucide-react';
import { Fragment, useState } from 'react';
import { periodOf, searchConversations, type ConversationSummary } from '@/lib/ai-assistant/history';
import styles from './assistant.module.css';

interface HistoryListProps {
  /** `null` enquanto carrega. */
  items: ConversationSummary[] | null;
  problem: string | null;
  current: string;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onRetry: () => void;
}

const timeOf = (updatedAt: string, period: string) => {
  const date = new Date(updatedAt);
  return period === 'Hoje' || period === 'Ontem'
    ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

/** As conversas guardadas de quem está logado: busca, reabre e apaga. */
export function HistoryList({ items, problem, current, onOpen, onDelete, onRetry }: HistoryListProps) {
  const [text, setText] = useState('');
  /** Conversa esperando a confirmação para ser apagada. */
  const [removing, setRemoving] = useState<string | null>(null);
  const found = searchConversations(items ?? [], text);
  const now = new Date();

  return (
    <div className={styles.history}>
      <h2 className={styles.hello}>Histórico</h2>
      {problem && (
        <p role="alert" className={styles.error}>
          {problem}{' '}
          <button type="button" className={styles.link} onClick={onRetry}>
            Tentar de novo
          </button>
        </p>
      )}
      {!items && !problem && (
        <p role="status" className={styles.waiting}>
          <i className={styles.ring} aria-hidden /> Carregando…
        </p>
      )}
      {items?.length === 0 && <p className={styles.stopped}>Suas perguntas vão aparecer aqui. Só você as vê.</p>}
      {items && items.length > 0 && (
        <>
          <div className={styles.field}>
            <input
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Buscar nas suas perguntas"
              aria-label="Buscar nas suas perguntas"
            />
          </div>
          {found.length === 0 && <p className={styles.none}>Nenhuma pergunta com “{text.trim()}”.</p>}
          <ul>
            {found.map(({ item, shown }, i) => {
              const period = periodOf(item.updatedAt, now);
              const count = item.questions.length;
              return (
                <Fragment key={item.id}>
                  {(i === 0 || periodOf(found[i - 1]!.item.updatedAt, now) !== period) && <li className={styles.period}>{period}</li>}
                  <li className={styles.past} aria-current={item.id === current}>
                    <button type="button" className={styles.pastOpen} title={shown} onClick={() => onOpen(item.id)}>
                      <span>{shown}</span>
                      <small>
                        {timeOf(item.updatedAt, period)}
                        {count > 1 && `, ${count} perguntas`}
                      </small>
                    </button>
                    {removing === item.id ? (
                      <span className={styles.sure}>
                        <button
                          type="button"
                          autoFocus
                          className={`${styles.link} ${styles.remove}`}
                          onClick={() => {
                            setRemoving(null);
                            onDelete(item.id);
                          }}
                        >
                          Apagar
                        </button>
                        <button type="button" className={styles.link} onClick={() => setRemoving(null)}>
                          Manter
                        </button>
                      </span>
                    ) : (
                      <button type="button" className={styles.eye} aria-label={`Apagar do histórico: ${shown}`} title="Apagar" onClick={() => setRemoving(item.id)}>
                        <Trash2Icon />
                      </button>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
