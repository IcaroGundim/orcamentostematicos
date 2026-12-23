/** Parâmetros da aba Fornecedores na URL de `/orcamento` (contrato, seção 7.12). */
export const SUPPLIERS_TAB = 'fornecedores';
export const SUPPLIER_PARAMS = [
  'aba', 'visao', 'credor', 'ano_credor', 'busca', 'orgao', 'elemento', 'ano', 'tipo', 'situacao', 'sem_entes', 'ordem',
] as const;
export type SupplierParam = (typeof SUPPLIER_PARAMS)[number];

/** Aplica as mudanças a uma query string e conserva o resto; `null` ou vazio tira o parâmetro. */
export function mergeQuery(search: string, changes: Partial<Record<SupplierParam, string | null>>): string {
  const params = new URLSearchParams(search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  return params.toString();
}

/**
 * Escreve na URL sem recarregar: o Next integra `pushState` e `replaceState` ao
 * `useSearchParams`. `push` cria uma entrada no histórico, para o Voltar do navegador.
 */
export function writeUrlParams(changes: Partial<Record<SupplierParam, string | null>>, mode: 'push' | 'replace' = 'replace') {
  const { pathname, search } = window.location;
  const query = mergeQuery(search, changes);
  if (query === new URLSearchParams(search).toString()) return;
  const url = query ? `${pathname}?${query}` : pathname;
  if (mode === 'push') window.history.pushState(null, '', url);
  else window.history.replaceState(null, '', url);
}
