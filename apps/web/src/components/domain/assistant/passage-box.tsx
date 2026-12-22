'use client';

import { ArrowUpIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MAX_REQUEST, passageLine, suggestionsFor, type Passage } from '@/lib/ai-assistant/passage';
import styles from './assistant.module.css';

/** O pedido de mudança, junto do trecho marcado. */
export function PassageBox({ passage, sending, onSend, onClose }: { passage: Passage; sending: boolean; onSend: (request: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLTextAreaElement | null>(null);
  // Marcar outro trecho não apaga o que já se escreveu.
  useEffect(() => field.current?.focus({ preventScroll: true }), [passage]);

  const send = (request: string) => {
    if (request.trim() && !sending) onSend(request.trim());
  };

  return (
    <form
      className={styles.passage}
      aria-label={`Mudar: ${passageLine(passage)}`}
      onSubmit={(event) => {
        event.preventDefault();
        send(text);
      }}
    >
      <p>
        <b>{passage.label}</b>
        {passage.section && <span title={passage.section}>{passage.section}</span>}
        <button type="button" className={styles.round} onClick={onClose} aria-label="Desmarcar o trecho" title="Desmarcar (Esc)">
          <XIcon />
        </button>
      </p>
      <div>
        <textarea
          ref={field}
          rows={1}
          maxLength={MAX_REQUEST}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            send(text);
          }}
          aria-label="O que mudar neste trecho"
          placeholder="O que mudar aqui?"
        />
        <button className={`${styles.round} ${styles.send}`} disabled={sending || !text.trim()} aria-label="Pedir a mudança" title={sending ? 'Espere a resposta em andamento' : 'Pedir a mudança'}>
          <ArrowUpIcon />
        </button>
      </div>
      <nav aria-label="Pedidos prontos">
        {suggestionsFor(passage).map((item) => (
          <button key={item} type="button" className={styles.link} disabled={sending} onClick={() => send(item)}>
            {item}
          </button>
        ))}
      </nav>
    </form>
  );
}
