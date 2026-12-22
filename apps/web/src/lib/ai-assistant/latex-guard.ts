/**
 * Pedido "em LaTeX" é pedido de documento: a pessoa recebe o PDF, nunca o código. As instruções
 * já dizem isso ao modelo; aqui se garante (puro).
 */

const FENCED = /^[ \t]*(`{3,}|~{3,})[ \t]*([\w+-]*)[ \t]*\n([\s\S]*?)(?:\n[ \t]*\1[ \t]*$|$(?![\s\S]))/gm;
const DOCUMENT = /\\(?:documentclass|usepackage|(?:sub)*section\b|begin\s*\{(?:document|table|tabular|longtable|figure|tikzpicture|itemize|enumerate)\*?\})/;
/** Sem a cerca de código, do preâmbulo ao fim do documento. */
const BARE = /\\documentclass[\s\S]*?(?:\\end\s*\{document\}|$(?![\s\S]))/g;

/** A pessoa quer mesmo o código-fonte. */
export const wantsSource = (question: string): boolean =>
  !/(?:\bsem|n[ãa]o)\b.{0,30}c[óo]digo/i.test(question) &&
  (/\.tex\b|\boverleaf\b|c[óo]digo[- ]fonte/i.test(question) || (/latex/i.test(question) && /c[óo]digo/i.test(question)));

/** Tira o código de documento; uma fórmula sozinha em bloco de LaTeX vira fórmula desenhada. */
export function withoutLatex(reply: string): { text: string; removed: boolean } {
  let removed = false;
  const drop = () => ((removed = true), '');
  const text = reply
    .replace(FENCED, (whole, _fence, language: string, code: string) => {
      if (DOCUMENT.test(code)) return drop();
      if (!/^(la)?tex$/i.test(language)) return whole;
      return `$$\n${code.trim().replace(/^(?:\\\[|\$\$)\s*|\s*(?:\\\]|\$\$)$/g, '')}\n$$`;
    })
    .replace(BARE, drop);
  return { text: removed ? text.replace(/\n{3,}/g, '\n\n').trim() : text, removed };
}

export const DELIVER_NOTE =
  '[Aviso do sistema] A pessoa quer o documento pronto, não o código LaTeX. Entregue agora o mesmo conteúdo com `create_report`, em formats: ["pdf"]: texto em Markdown, tabelas em Markdown e cada gráfico criado antes com `create_chart`, com os mesmos números que você já levantou. Não escreva código LaTeX na resposta.';

export const NOT_DELIVERED = 'Não consegui montar o PDF desta vez. Peça de novo ou escolha outro modelo.';
