import { describe, expect, it } from 'vitest';
import { prepareSearchText, resolveEntity, searchItems, tokenize } from './text-search';
import { serializeToolOutput } from './tool-output';

const search = (items: string[], query: string, broken = false) =>
  searchItems(items, query, prepareSearchText, { toleratesBrokenWords: broken });

describe('searchItems', () => {
  it('ignora acento, caixa, palavras vazias e plural nos dois sentidos', () => {
    const items = ['CONSTRUÇÃO DE ESCOLA RURAL', 'REFORMA DO HOSPITAL', 'APOIO ÀS MULHERES'];
    expect(search(items, 'construções de escolas').items).toEqual([items[0]]);
    expect(search(items, 'hospitais').items).toEqual([items[1]]);
    expect(search(items, 'mulher').items).toEqual([items[2]]);
    expect(search(['REDE DE HOSPITAIS'], 'hospital').items).toHaveLength(1);
    expect(tokenize('da de do')).toEqual(['da', 'de', 'do']);
  });

  it('acha palavra que o QDD partiu no meio, só quando pedido', () => {
    const items = ['UNIDADE GESTORA DA FOLHA DE PAGAMEN TO DE PESSOAL'];
    expect(search(items, 'folha de pagamento', true).mode).toBe('all');
    expect(search(items, 'folha de pagamento', false).mode).toBe('partial');
  });

  it('aceita alternativas separadas por |', () => {
    const items = ['ALIMENTAÇÃO ESCOLAR', 'TRANSPORTE ESCOLAR', 'MERENDA'];
    const result = search(items, 'merenda | alimentação escolar');
    expect(result.mode).toBe('all');
    expect([...result.items].sort()).toEqual(['ALIMENTAÇÃO ESCOLAR', 'MERENDA']);
  });

  it('separa resultado completo de aproximado e diz o termo que não existe', () => {
    const items = ['OBRA DE PONTE', 'OBRA DE CRECHE'];
    const result = search(items, 'ponte estaiada');
    expect(result).toEqual({ mode: 'partial', items: ['OBRA DE PONTE'], missingTerms: ['estaiada'] });
    expect(search(items, 'aeroporto').mode).toBe('none');
  });

  it('no resultado aproximado, o termo raro vale mais que o comum', () => {
    const items = ['GESTÃO ESCOLAR', 'REFORMA ESCOLAR', 'TRANSPORTE ESCOLAR', 'ALIMENTAÇÃO E NUTRIÇÃO'];
    const result = search(items, 'alimentação escolar');
    expect(result.mode).toBe('partial');
    expect(result.items[0]).toBe('ALIMENTAÇÃO E NUTRIÇÃO');
    expect(result.items).toHaveLength(4);
  });

  it('não casa sigla curta dentro de palavra nem confunde FUNDES com FUNDEB', () => {
    expect(search(['REVISE O PLANO'], 'ISE').mode).toBe('none');
    expect(search(['RECURSOS DO FUNDEB'], 'FUNDES').mode).toBe('none');
  });
});

describe('resolveEntity', () => {
  const organizations = [
    { code: '721', name: 'SECRETARIA DE ESTADO DE SAÚDE - SESACRE', acronym: 'SESACRE' },
    { code: '717', name: 'SECRETARIA DE ESTADO DE EDUCAÇÃO E CULTURA - SEE', acronym: 'SEE' },
    { code: '608', name: 'POLÍCIA MILITAR - PMAC', acronym: 'PMAC' },
    { code: '451', name: 'POLÍCIA CIVIL - PCAC', acronym: 'PCAC' },
  ];

  it('resolve por código, sigla ou nome', () => {
    for (const query of ['721', 'sesacre', 'saúde', '721 — SESACRE']) {
      expect(resolveEntity(query, organizations)).toMatchObject({ status: 'found', entity: { code: '721' } });
    }
  });

  it('devolve candidatas em vez de escolher uma', () => {
    const result = resolveEntity('polícia', organizations);
    expect(result).toMatchObject({ status: 'ambiguous' });
    expect(result.status !== 'found' && result.candidates.map((c) => c.code)).toEqual(['608', '451']);
    expect(resolveEntity('turismo', organizations).status).toBe('missing');
  });
});

describe('serializeToolOutput', () => {
  it('devolve intacto o que cabe', () => {
    expect(serializeToolOutput({ a: 1 }, 1000)).toBe('{"a":1}');
    expect(serializeToolOutput(undefined, 1000)).toBe('null');
  });

  it('corta itens inteiros, mantém os totais e avisa quantos havia', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ id: i, name: `Ação número ${i}`, value: i * 1000 }));
    const output = serializeToolOutput({ totals: { value: 123 }, rows }, 6000);
    expect(output.length).toBeLessThanOrEqual(6000);
    const parsed = JSON.parse(output);
    expect(parsed.totals).toEqual({ value: 123 });
    expect(parsed.rows.length).toBeGreaterThan(20);
    expect(parsed.rows.at(-1)).toEqual(rows[parsed.rows.length - 1]);
    expect(parsed._truncated.lists).toContainEqual({ list: 'rows', total: 500 });
  });

  it('continua sendo JSON válido mesmo quando nada pode ser cortado', () => {
    const wide = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`campo${i}`, 'x'.repeat(200)]));
    expect(JSON.parse(serializeToolOutput(wide, 5000))).toHaveProperty('error');
  });
});
