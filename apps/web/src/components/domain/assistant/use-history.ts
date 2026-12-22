'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantTurn } from '@/lib/ai-assistant/conversation';
import { MAX_CONVERSATION_CHARS, reopenTurns, saveMark, type ConversationSummary } from '@/lib/ai-assistant/history';
import { fitImages } from '@/lib/ai-assistant/images';
import { api } from '@/lib/api';

const pathOf = (id: string) => `/assistant/history/${encodeURIComponent(id)}`;
const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && !(error instanceof TypeError) && error.message.length < 200 ? error.message : fallback;

/** Grava no servidor a conversa aberta, a cada pergunta e a cada resposta, e mantém a lista das guardadas. */
export function useHistory(conversation: string, turns: AssistantTurn[], active: boolean) {
  const [items, setItems] = useState<ConversationSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** A última gravação falhou: a conversa só existe nesta tela. */
  const [unsaved, setUnsaved] = useState(false);
  const saved = useRef('');
  /** Uma gravação por vez: a mais velha não pode chegar depois da mais nova. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** Apagadas: uma gravação que estava na fila não pode trazê-las de volta. */
  const gone = useRef(new Set<string>());
  const latest = useRef({ conversation, turns });
  latest.current = { conversation, turns };

  const load = useCallback(async () => {
    setProblem(null);
    try {
      setItems(await api<ConversationSummary[]>('/assistant/history'));
    } catch (error) {
      setProblem(messageOf(error, 'Não foi possível carregar o histórico.'));
    }
  }, []);
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const save = useCallback((id: string, content: AssistantTurn[]) => {
    const body = JSON.stringify({ turns: fitImages(content, MAX_CONVERSATION_CHARS - 1000) });
    queue.current = queue.current.then(async () => {
      if (gone.current.has(id)) return;
      try {
        const summary = await api<ConversationSummary>(pathOf(id), { method: 'PUT', body });
        setItems((all) => [summary, ...(all ?? []).filter((item) => item.id !== id)]);
        if (latest.current.conversation === id) setUnsaved(false);
      } catch {
        if (latest.current.conversation === id) setUnsaved(true);
      }
    });
  }, []);

  const mark = turns.length > 0 ? `${conversation}/${saveMark(turns)}` : '';
  useEffect(() => {
    if (!mark) setUnsaved(false);
    if (!mark || mark === saved.current) return;
    saved.current = mark;
    save(latest.current.conversation, latest.current.turns);
  }, [mark, save]);

  /** Reabrir não é mudar: a conversa só volta ao topo da lista com uma pergunta nova. */
  async function read(id: string): Promise<AssistantTurn[] | null> {
    setProblem(null);
    try {
      await queue.current;
      const found = await api<{ turns: AssistantTurn[] }>(pathOf(id));
      const content = reopenTurns(found.turns);
      saved.current = `${id}/${saveMark(content)}`;
      return content;
    } catch (error) {
      setProblem(messageOf(error, 'Não foi possível abrir a conversa.'));
      return null;
    }
  }

  async function remove(id: string): Promise<boolean> {
    setProblem(null);
    gone.current.add(id);
    try {
      await queue.current;
      await api(pathOf(id), { method: 'DELETE' });
      setItems((all) => all?.filter((item) => item.id !== id) ?? null);
      return true;
    } catch (error) {
      gone.current.delete(id);
      setProblem(messageOf(error, 'Não foi possível apagar a conversa.'));
      return false;
    }
  }

  return { items, problem, unsaved, load, read, remove, retry: () => save(conversation, turns) };
}
