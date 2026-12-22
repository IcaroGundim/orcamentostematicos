/**
 * A conversa que estava na tela, para voltar a ela ao recarregar ou trocar de página. Vale só nesta
 * aba, e guarda apenas onde se estava: o conteúdo fica no servidor, que confere de quem ele é.
 */
export interface LastConversation {
  id: string;
  open: boolean;
  /** Resposta cujo relatório estava aberto ao lado. */
  document: string | null;
}

const KEY = 'otac-ai-assistant-last';

export function lastConversation(): LastConversation | null {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Partial<LastConversation> | null;
    if (typeof raw?.id !== 'string') return null;
    return { id: raw.id, open: raw.open === true, document: typeof raw.document === 'string' ? raw.document : null };
  } catch {
    return null;
  }
}

export function rememberConversation(last: LastConversation | null) {
  try {
    if (last) window.sessionStorage.setItem(KEY, JSON.stringify(last));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // sem armazenamento, a conversa continua no histórico
  }
}
