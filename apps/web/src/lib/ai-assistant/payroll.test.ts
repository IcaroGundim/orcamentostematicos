import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDBInstance } from '@duckdb/node-api';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import type { AssistantDataSource } from './data-sources';
import type { Args } from './tool-args';
import { getPayroll, getPayrollMovement, getPensions, getPowersPayroll, pickMonths, searchPayroll } from './tools-payroll';

/* eslint-disable @typescript-eslint/no-explicit-any */
const dir = mkdtempSync(join(tmpdir(), 'folha-'));
const snapshot = {
  year: 2026, month: 3, headcount: 9, grossTotal: 900, deductionsTotal: 90,
  groups: [
    { dimension: 'CONTRACT_TYPE', key: 'EFETIVO', secondaryKey: null, headcount: 8, grossTotal: 800, deductionsTotal: 80 },
    { dimension: 'CONTRACT_TYPE', key: 'ELETIVO', secondaryKey: null, headcount: 1, grossTotal: 100, deductionsTotal: 10 },
  ],
};
const source = {
  payrollMonths: async () => [snapshot],
  payroll: async (year: number, month: number) => (year === 2026 && month === 3 ? snapshot : null),
} as unknown as AssistantDataSource;
const ask = async (tool: (source: AssistantDataSource, args: Args) => Promise<{ data: unknown }>, args: Args): Promise<any> =>
  (await tool(source, args)).data;

beforeAll(async () => {
  const db = await (await DuckDBInstance.create(':memory:')).connect();
  const out = (name: string) => `'${join(dir, name).replace(/\\/g, '/')}'`;
  for (const name of ['2026-01', '2026-02', 'classificacao', 'poderes']) mkdirSync(join(dir, name));
  for (const month of [1, 2]) {
    // 12 professores na SEE (matrícula 1 com dois vínculos), 6 na SESACRE e 2 num cargo raro.
    await db.run(`CREATE OR REPLACE TABLE v AS
      SELECT 2026 AS ano, ${month} AS mes, 'MAT' || i AS matricula, 1 AS contrato, 'NOME SECRETO ' || i AS nome,
             CASE WHEN i <= 12 THEN 'SECRETARIA DA EDUCACAO' ELSE 'SECRETARIA DE SAUDE' END AS orgao,
             CASE WHEN i <= 12 THEN 'SEE' ELSE 'SESACRE' END AS sigla, 'SETOR ' || (i % 2) AS lotacao,
             CASE WHEN i <= 6 THEN 'PROFESSOR PS-2 30 H - CLASSE II' WHEN i <= 12 THEN 'PROFESSOR PS2 30H' WHEN i <= 18 THEN 'ENFERMEIRO' ELSE 'CARGO RARO' END AS cargo_efetivo,
             NULL::VARCHAR AS cargo_comissao, DATE '2020-01-01' AS admissao, 'EFETIVO' AS tipo_contrato, 'ATIVO' AS situacao
      FROM range(1, 21) t(i)
      UNION ALL SELECT 2026, ${month}, 'MAT1', 2, 'NOME SECRETO 1', 'SECRETARIA DA EDUCACAO', 'SEE', 'SETOR 1', 'PROFESSOR PS2 30H', NULL, DATE '2020-01-01', 'EFETIVO', 'ATIVO'`);
    await db.run(`COPY v TO ${out(`2026-0${month}/vinculos.parquet`)} (FORMAT parquet)`);
    await db.run(`COPY (SELECT ano, mes, matricula, contrato, 'NORMAL' AS tipo_folha_grupo, 100::DECIMAL(18,2) AS bruto, 10::DECIMAL(18,2) AS desconto FROM v
      UNION ALL SELECT ano, mes, matricula, contrato, 'DECIMO', 50, 0 FROM v WHERE mes = 2) TO ${out(`2026-0${month}/folhas.parquet`)} (FORMAT parquet)`);
    await db.run(`COPY (SELECT ano, mes, matricula, contrato, 'NORMAL' AS tipo_folha_grupo, '1' AS cod, 'VENCIMENTO' AS descricao, 'C' AS tipo, 80::DECIMAL(18,2) AS valor FROM v
      UNION ALL SELECT ano, mes, matricula, contrato, 'NORMAL', NULL, 'ADIC PLANTAO', 'C', 20 FROM v
      UNION ALL SELECT ano, mes, matricula, contrato, 'NORMAL', '9', 'IRRF', 'D', 10 FROM v) TO ${out(`2026-0${month}/rubricas.parquet`)} (FORMAT parquet)`);
  }
  writeFileSync(join(dir, 'classificacao', 'classif_cargos.csv'),
    '\ufefftipo_cargo;cargo;carreira\nefetivo;PROFESSOR PS-2 30 H - CLASSE II;Magistério\nefetivo;PROFESSOR PS2 30H;Magistério\nefetivo;ENFERMEIRO;Enfermagem\n');
  writeFileSync(join(dir, 'classificacao', 'classif_rubricas.csv'),
    '\ufefftipo;cod;descricao;grupo\nC;1;VENCIMENTO;Vencimento\nC;;ADIC PLANTAO;Plantões\nD;9;IRRF;Imposto de renda\n');
  await db.run(`COPY (SELECT * FROM (VALUES
      ('2026-02', false, NULL, NULL, NULL, true, 'ATIVO', 'EFETIVO', 'SEE', 7),
      ('2026-02', true, 'ATIVO', 'EFETIVO', 'SEE', true, 'ATIVO', 'EFETIVO', 'SESACRE', 2),
      ('2026-02', true, 'ATIVO', 'EFETIVO', 'SEE', false, NULL, NULL, NULL, 3))
    t(ano_mes, ant_presente, ant_situacao, ant_tipo_contrato, ant_sigla, atu_presente, atu_situacao, atu_tipo_contrato, atu_sigla, vinculos)) TO ${out('movimentacao.parquet')} (FORMAT parquet)`);
  await db.run(`COPY (SELECT * FROM (VALUES
      ('2026-02', 'aposentado', 'ENFERMEIRO', 40, 4000, 5, 10, 0, 0, 0), ('2026-02', 'aposentado', 'PROFESSOR PS2 30H', 2, 900, 0, 0, 0, 0, 0),
      ('2026-02', 'aposentadoria', 'ENFERMEIRO', 3, 0, 0, 0, 0, 0, 0))
    t(ano_mes, grupo, cargo_efetivo, vinculos, beneficio, indenizacao, c2030, c2028, c2080, abono)) TO ${out('previdencia.parquet')} (FORMAT parquet)`);
  await db.run(`COPY (SELECT orgao, ano_mes, 'Servidores' AS quadro, 'P' || i AS matricula, 'NOME SECRETO' AS nome, 'ANALISTA' AS cargo, NULL::VARCHAR AS lotacao, 200::DECIMAL(18,2) AS bruto, 20::DECIMAL(18,2) AS descontos
    FROM range(6) t(i), (VALUES ('ALEAC', '2026-01'), ('TJAC', '2026-01'), ('TJAC', '2026-02')) o(orgao, ano_mes)) TO ${out('poderes/folha.parquet')} (FORMAT parquet)`);
  writeFileSync(join(dir, 'poderes', 'meta.json'), JSON.stringify({
    orgaos: [{ orgao: 'ALEAC', nome: 'Assembleia', norma: 'só bruto', meses: ['2026-01'] }, { orgao: 'TJAC', nome: 'Tribunal', norma: null, meses: ['2026-01', '2026-02'] }],
  }));
  process.env.PAYROLL_DATA_DIR = dir;
});
afterAll(() => {
  delete process.env.PAYROLL_DATA_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe('folha detalhada', () => {
  it('separa pessoas de vínculos e a folha normal do 13º', async () => {
    const data = await ask(getPayroll, {});
    expect(data).toMatchObject({ period: '02/2026', totals: { people: 20, bonds: 21, gross: 3150, deductions: 210, net: 2940, normalPayrollGross: 2100 } });
    expect(data.notes.at(-1)).toContain('03/2026');
  });

  it('traz todos os meses só quando pedido', async () => {
    const data = await ask(getPayroll, { groupBy: 'month' });
    expect(data.groups).toMatchObject([{ month: '2026-01', gross: 2100 }, { month: '2026-02', gross: 3150, normalPayrollGross: 2100 }]);
    expect((await ask(getPayroll, { sumMonths: true })).totals).toMatchObject({ people: 20, gross: 5250 });
  });

  it('junta grafias do mesmo cargo', async () => {
    const data = await ask(getPayroll, { groupBy: 'position', month: 1, year: 2026 });
    expect(data.groups).toMatchObject([
      { position: 'PROFESSOR PS2 30H', people: 12, bonds: 13, gross: 1300 },
      { position: 'ENFERMEIRO', people: 6, gross: 600 },
      { position: 'CARGO RARO', people: 2, gross: 200 },
    ]);
  });

  it('acha a pessoa pelo nome ou pela matrícula, com vínculos, verbas e meses', async () => {
    const data = await ask(getPayroll, { person: 'mat1' });
    expect(data.totals).toMatchObject({ people: 1, bonds: 2, gross: 300, net: 280 });
    expect(data.applied.person).toEqual(['NOME SECRETO 1 — matrícula MAT1']);
    expect(data.bondDetails).toMatchObject([{ bond: '1', organization: 'SEE', admission: '2020-01-01' }, { bond: '2' }]);
    expect((await ask(getPayroll, { person: 'mat1', groupBy: 'payItem' })).groups).toMatchObject([
      { payItem: 'VENCIMENTO', credits: 160 }, { payItem: 'ADIC PLANTAO', credits: 40 }, { payItem: 'IRRF', discounts: 20 },
    ]);
    expect(() => JSON.stringify(data)).not.toThrow();
    expect((await ask(getPayroll, { person: 'mat1', groupBy: 'month' })).groups).toHaveLength(2);
    expect((await ask(getPayroll, { groupBy: 'person', limit: 1 })).groups).toMatchObject([{ person: 'NOME SECRETO 1 — matrícula MAT1' }]);
  });

  it('avisa de homônimos e de quem não existe', async () => {
    const data = await ask(getPayroll, { person: 'nome secreto' });
    expect(data.notes[0]).toContain('mais de uma pessoa');
    await expect(getPayroll(source, { person: 'fulano inexistente' })).rejects.toThrow('get_powers_payroll');
    expect(await ask(getPowersPayroll, { person: 'nome secreto', branch: 'TJAC', groupBy: 'person' })).toMatchObject({ totalGroups: 6 });
    expect(await searchPayroll('mat20')).toMatchObject({ filters: { person: { total: 1 } } });
  });

  it('consulta por verba sem multiplicar valores nem somar crédito com desconto', async () => {
    const data = await ask(getPayroll, { payItem: 'plantão', groupBy: 'organization', year: 2026, month: 1 });
    expect(data.totals).toMatchObject({ credits: 420, discounts: 0 });
    expect(data.groups).toMatchObject([{ organization: 'SEE', credits: 260 }, { organization: 'SESACRE', credits: 160 }]);
    const kinds = await ask(getPayroll, { groupBy: 'payItemGroup' });
    expect(kinds.groups.map((item: any) => [item.payItemGroup, item.kind, item.credits, item.discounts])).toEqual([
      ['Vencimento', 'crédito', 1680, 0], ['Plantões', 'crédito', 420, 0], ['Imposto de renda', 'desconto', 0, 210],
    ]);
  });

  it('texto do modelo não vira SQL, e filtro sem resultado é avisado', async () => {
    await expect(getPayroll(source, { position: "x' OR 1=1 --" })).rejects.toThrow('Nada com');
    await expect(getPayroll(source, { organization: '721' })).rejects.toThrow('sigla');
    await expect(getPayroll(source, { year: 2024 })).rejects.toThrow('Meses disponíveis: 01/2026, 02/2026');
    expect(() => pickMonths(['2026-01'], { month: 5 }, true)).toThrow();
  });

  it('mês que só tem resumo usa o banco', async () => {
    const data = await ask(getPayroll, { year: 2026, month: 3 });
    expect(data).toMatchObject({ source: expect.stringContaining('resumo'), statewide: { gross: 900 }, totalGroups: 2 });
    expect(data.groups[1]).toMatchObject({ name: 'ELETIVO', bonds: 1, gross: 100 });
    await expect(getPayroll(source, { year: 2026, month: 3, person: 'secreto' })).rejects.toThrow('Meses com detalhe');
    await expect(getPayroll(source, { year: 2026, month: 3, payItem: 'plantão' })).rejects.toThrow('Meses com detalhe');
  });

  it('sem a pasta, o resumo continua funcionando', async () => {
    process.env.PAYROLL_DATA_DIR = join(dir, 'nao-existe');
    try {
      expect((await ask(getPayroll, {})).source).toContain('resumo');
      await expect(getPensions(source, {})).rejects.toThrow('não está disponível');
      expect(await searchPayroll('professor')).toBeNull();
    } finally {
      process.env.PAYROLL_DATA_DIR = dir;
    }
  });
});

describe('demais consultas da folha', () => {
  it('troca de órgão é saída de um e entrada no outro, sem mexer no total', async () => {
    const data = await ask(getPayrollMovement, { groupBy: 'organization' });
    expect(data.totals).toMatchObject({ entered: 7, left: 3, balance: 4 });
    expect(data.groups).toEqual([
      { organization: 'SEE', entered: 7, enteredFromOutside: 7, left: 5, leftPayroll: 3, balance: 2 },
      { organization: 'SESACRE', entered: 2, enteredFromOutside: 0, left: 0, leftPayroll: 0, balance: 2 },
    ]);
    expect((await ask(getPayrollMovement, { organization: 'SEE' })).totals).toMatchObject({ entered: 7, left: 5 });
  });

  it('aposentadoria nova é fluxo e não entra no estoque', async () => {
    const [month] = (await ask(getPensions, { groupBy: 'career' })).months;
    expect(month.newRetirements).toBe(3);
    expect(month.groups).toMatchObject([{ name: 'Enfermagem', bonds: 40, regularPay: 4000 }, { name: 'Magistério', bonds: 2, regularPay: 900 }]);
  });

  it('Poderes com meses diferentes não recebem um total só', async () => {
    const latest = await ask(getPowersPayroll, {});
    expect(latest.totals).toBeUndefined();
    expect(latest.groups).toHaveLength(2);
    expect((await ask(getPowersPayroll, { year: 2026, month: 1 })).totals).toMatchObject({ people: 12, gross: 2400 });
    expect((await ask(getPowersPayroll, { year: 2026, month: 2 })).notes.join()).toContain('Sem dado do período: ALEAC');
  });

  it('a busca geral mostra em que filtro o termo aparece', async () => {
    expect(await searchPayroll('plantão')).toMatchObject({ next: 'get_payroll', filters: { payItem: { total: 1 } } });
  });
});
