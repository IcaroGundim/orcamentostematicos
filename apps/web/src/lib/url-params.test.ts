import { describe, expect, it } from 'vitest';
import { SUPPLIER_PARAMS, mergeQuery } from './url-params';

describe('parâmetros da aba Fornecedores na URL', () => {
  it('muda só o pedido e conserva o exercício', () => {
    expect(mergeQuery('?exercicio=2025&aba=fornecedores', { credor: '04090759', ano: '' })).toBe('exercicio=2025&aba=fornecedores&credor=04090759');
  });

  it('sair da aba tira tudo o que é dela', () => {
    const search = `?exercicio=2025&${SUPPLIER_PARAMS.map((name) => `${name}=x`).join('&')}`;
    expect(mergeQuery(search, Object.fromEntries(SUPPLIER_PARAMS.map((name) => [name, null])))).toBe('exercicio=2025');
  });
});
