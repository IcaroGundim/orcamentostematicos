/** O trecho marcado no documento, junto do pedido de mudança (puro). */

import { BLOCK_LABELS, type ReportBlock } from './report-blocks';

export interface Passage {
  /** "Tabela", "Parágrafo", "3 trechos" */
  label: string;
  section?: string;
  /** Só no PDF: o Word, na tela, não tem as páginas dele. */
  page?: number;
  /** Copiado da página, e não do texto do relatório. */
  loose?: boolean;
  parts: string[];
}

/** Cabe, com a pergunta, no teto de uma mensagem da rota do chat. */
const MAX_PASSAGE = 4000;
export const MAX_REQUEST = 2000;

export function passageOf(blocks: readonly ReportBlock[], page?: number): Passage {
  const sections = [...new Set(blocks.map((block) => block.section).filter(Boolean))];
  return {
    label: blocks.length === 1 ? BLOCK_LABELS[blocks[0]!.kind] : `${blocks.length} trechos`,
    section: sections.length === 1 ? sections[0] : undefined,
    page,
    parts: blocks.map(({ kind, source, section }) => (kind === 'chart' ? `Gráfico “${source}”${section ? `, na seção ${section}` : ''}` : source)),
  };
}

export const passageLine = ({ label, section, page }: Passage) => `${label}${section ? ` em “${section.replace(/^[\d.]+ /, '')}”` : ''}${page ? `, página ${page}` : ''}`;

/** A pergunta como o modelo a lê. */
export function withPassage(question: string, passage: Passage | undefined, room = MAX_PASSAGE): string {
  if (!passage) return question;
  const text = passage.parts.join('\n\n');
  const cut = text.length > room ? `${text.slice(0, room / 2)}\n[…]\n${text.slice(-room / 2)}` : text;
  return [
    question,
    '',
    `[Trecho marcado pela pessoa no relatório aberto: ${passage.label}${passage.section ? `, seção ${passage.section}` : ''}${passage.page ? `, página ${passage.page}` : ''}. O pedido é sobre ele: leia a seção com read_report e mude só esse trecho com edit_report.${passage.loose ? ' Foi copiado da página: negrito, hífens e espaços podem diferir do texto do relatório.' : ''}]`,
    cut,
  ].join('\n');
}

const SUGGESTIONS: Partial<Record<string, string[]>> = {
  Gráfico: ['Trocar o tipo', 'Trocar as cores', 'Retirar'],
  Tabela: ['Transformar em gráfico', 'Mostrar só os principais', 'Retirar'],
  Fórmula: ['Explicar melhor', 'Retirar'],
  Título: ['Sugerir outro', 'Encurtar'],
};
export const suggestionsFor = ({ label }: Passage): string[] => SUGGESTIONS[label] ?? ['Resumir', 'Detalhar mais', 'Simplificar', 'Retirar'];
