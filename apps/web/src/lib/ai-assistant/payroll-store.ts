/**
 * Folha detalhada do projeto folha-acre, lida direto da versão publicada na mesma máquina.
 *
 * Nada é copiado para este repositório nem para o banco. Desde 2026-12-22, por decisão do dono do
 * produto, a consulta por pessoa é permitida: são os dados que o Portal da Transparência publica.
 * O texto que o modelo escreve não chega ao SQL: ele é trocado antes por valores que existem na base.
 *
 * As regras (carreira, cargo sem a classe, grupo da rubrica) são as de
 * `app/src/lib/sql/views_classificacao.sql` do folha-acre; mudou lá, muda aqui.
 */
import 'server-only';

import { readdir, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { FilterError } from './execution-query';

export const NO_INFO = '(sem informação)';

/** `current` aponta para a versão no ar e é trocado a cada publicação do folha-acre. */
const publishedDir = () =>
  process.env.PAYROLL_DATA_DIR || join(homedir(), 'folha-acre-deploy', 'current', 'app', 'dist', 'data');

export type Row = Record<string, string | number | boolean | null>;

export interface PayrollFiles {
  dir: string;
  /** "2026-10", do mais antigo ao mais novo. */
  months: string[];
}

/** Onde está a folha detalhada agora; `null` quando esta máquina não a tem. */
export async function payrollFiles(): Promise<PayrollFiles | null> {
  try {
    const dir = await realpath(/* turbopackIgnore: true */ publishedDir());
    const entries = await readdir(/* turbopackIgnore: true */ dir);
    const months = entries.filter((name) => /^\d{4}-\d{2}$/.test(name)).sort();
    return months.length > 0 ? { dir, months } : null;
  } catch {
    return null;
  }
}

export interface PowerBranch {
  code: string;
  name: string;
  note: string;
  months: string[];
}

export async function powerBranches({ dir }: PayrollFiles): Promise<PowerBranch[]> {
  const meta = JSON.parse(await readFile(/* turbopackIgnore: true */ join(dir, 'poderes', 'meta.json'), 'utf8')) as {
    orgaos: { orgao: string; nome: string; norma: string | null; meses: string[] }[];
  };
  return meta.orgaos.map((item) => ({
    code: item.orgao,
    name: item.nome,
    note: item.norma ?? '',
    months: [...item.meses].sort(),
  }));
}

// ── Conexão e memória ────────────────────────────────────────────────────────

let connection: Promise<DuckDBConnection> | null = null;

function connect(): Promise<DuckDBConnection> {
  connection ??= (async () => {
    // Só ao primeiro uso: sem o motor, falha a consulta da folha e não o assistente inteiro.
    const { DuckDBInstance } = await import('@duckdb/node-api');
    const instance = await DuckDBInstance.create(':memory:', {
      threads: '2',
      memory_limit: '2GB',
      preserve_insertion_order: 'false',
      // Sem rascunho em disco: ele deixaria cópia da folha fora da pasta do folha-acre.
      temp_directory: '',
      autoinstall_known_extensions: 'false',
    });
    return instance.connect();
  })().catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** Respostas da versão publicada em uso; esvaziada quando ela muda. */
const cache = { dir: '', rows: new Map<string, Promise<Row[]>>() };
const CACHE_LIMIT = 200;
let queue: Promise<unknown> = Promise.resolve();

export function query(files: PayrollFiles, sql: string): Promise<Row[]> {
  if (cache.dir !== files.dir) {
    cache.dir = files.dir;
    cache.rows.clear();
  }
  const known = cache.rows.get(sql);
  if (known) return known;
  // Uma de cada vez: o limite de memória é do motor inteiro.
  const rows = queue.then(async () => {
    const db = await connect();
    try {
      return (await db.runAndReadAll(sql)).getRowObjectsJS() as Row[];
    } catch (error) {
      if (!/out of memory/i.test(String(error))) throw error;
      throw new FilterError('Consulta grande demais. Escolha um ano ou mês, um órgão ou um recorte só.');
    }
  });
  queue = rows.catch(() => undefined);
  if (cache.rows.size >= CACHE_LIMIT) cache.rows.delete(cache.rows.keys().next().value!);
  cache.rows.set(sql, rows);
  rows.catch(() => cache.rows.delete(sql));
  return rows;
}

// ── SQL ──────────────────────────────────────────────────────────────────────

export const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;

const file = (files: PayrollFiles, ...parts: string[]) => quote([files.dir, ...parts].join('/').replace(/\\/g, '/'));
export const parquet = (files: PayrollFiles, ...parts: string[]) => `read_parquet(${file(files, ...parts)})`;
const monthly = (files: PayrollFiles, months: readonly string[], name: string) =>
  `read_parquet([${months.map((month) => file(files, month, `${name}.parquet`)).join(', ')}])`;
const csv = (files: PayrollFiles, name: string) =>
  `read_csv(${file(files, 'classificacao', name)}, delim = ';', header = true, all_varchar = true)`;
const MONTH = "printf('%04d-%02d', ano, mes)";

/** Carreira por cargo efetivo, para quem só tem o cargo (previdência). */
export const careersSql = (files: PayrollFiles) =>
  `SELECT cargo, any_value(carreira) AS career FROM ${csv(files, 'classif_cargos.csv')} WHERE tipo_cargo = 'efetivo' GROUP BY cargo`;

/** "NOME — matrícula 123": o nome sozinho juntaria homônimos. */
const personSql = (table: string) => `coalesce(trim(${table}.nome), '(sem nome)') || ' — matrícula ' || trim(${table}.matricula)`;

/** Um vínculo por mês, com as dimensões já classificadas. */
function bondsSql(files: PayrollFiles, months: readonly string[]): string {
  const cleaned = String.raw`regexp_replace(regexp_replace(regexp_replace(
    trim(regexp_replace(coalesce(v.cargo_efetivo, v.cargo_comissao), '\s*-?\s*C(LA|AL)SSE\s+(ESPECIAL|[IVX]+|\d+)\s*$', '')),
    '(\d+)\s*-?\s*H\b', '\1H', 'g'), '\b(PS|PE|P)-(\d)\b', '\1\2', 'g'), '([A-Z]\d)-(\d+H)\b', '\1 \2', 'g')`;
  return `
    SELECT ${MONTH} AS month, v.matricula, v.contrato, ${personSql('v')} AS person, v.sigla AS organization, v.orgao AS organizationName,
           v.admissao AS admission, v.lotacao AS workplace, v.situacao AS situation, v.tipo_contrato AS contractType,
           CASE WHEN v.cargo_efetivo IS NULL AND v.cargo_comissao IS NULL
                THEN CASE WHEN v.situacao = 'PENSIONISTA' THEN 'Pensionistas (sem cargo)' ELSE '(sem cargo)' END
                ELSE ${cleaned} END AS position,
           coalesce(ce.carreira, cc.carreira,
             CASE WHEN v.situacao = 'PENSIONISTA' THEN 'Pensionistas'
                  WHEN v.cargo_efetivo IS NULL AND v.cargo_comissao IS NULL AND v.situacao = 'INATIVO' THEN 'Aposentados sem cargo informado'
                  WHEN v.cargo_efetivo IS NULL AND v.cargo_comissao IS NULL AND v.situacao = 'EXONERADO/RESCISO' THEN 'Exonerados sem cargo informado' END,
             '(sem classificação)') AS career
    FROM ${monthly(files, months, 'vinculos')} v
    LEFT JOIN ${csv(files, 'classif_cargos.csv')} ce ON ce.tipo_cargo = 'efetivo' AND ce.cargo = v.cargo_efetivo
    LEFT JOIN ${csv(files, 'classif_cargos.csv')} cc ON cc.tipo_cargo = 'comissao' AND cc.cargo = v.cargo_comissao`;
}

/**
 * Linhas a somar, sempre com as mesmas colunas de medida. Por folha paga, ou por rubrica
 * quando a pergunta é sobre uma verba; as duas nunca se juntam, para não multiplicar valores.
 */
export function stateRowsSql(files: PayrollFiles, months: readonly string[], byPayItem: boolean): string {
  const money = byPayItem
    ? `SELECT ${MONTH} AS month, r.matricula, r.contrato, r.tipo_folha_grupo AS payrollType,
              r.descricao AS payItem, coalesce(c.grupo, '(não classificada)') AS payItemGroup, r.tipo AS kind,
              CASE WHEN r.tipo = 'C' THEN r.valor ELSE 0 END AS gross,
              CASE WHEN r.tipo = 'D' THEN r.valor ELSE 0 END AS deductions
       FROM ${monthly(files, months, 'rubricas')} r
       LEFT JOIN ${csv(files, 'classif_rubricas.csv')} c
         ON c.tipo = r.tipo AND coalesce(c.cod, '') = coalesce(r.cod, '') AND c.descricao = r.descricao`
    : `SELECT ${MONTH} AS month, matricula, contrato, tipo_folha_grupo AS payrollType, bruto AS gross, desconto AS deductions
       FROM ${monthly(files, months, 'folhas')}`;
  return `
    SELECT b.* EXCLUDE (matricula, contrato), m.* EXCLUDE (month, matricula, contrato),
           hash(b.matricula) AS pid, hash(b.matricula, b.contrato) AS bond,
           CASE WHEN m.payrollType = 'NORMAL' THEN m.gross ELSE 0 END AS normal
    FROM (${bondsSql(files, months)}) b JOIN (${money}) m USING (month, matricula, contrato)`;
}

/** Folha dos outros Poderes, só os meses pedidos de cada órgão, com as mesmas colunas de medida. */
export function powersRowsSql(
  files: PayrollFiles,
  periods: readonly { branch: string; months: readonly string[] }[],
  byPayItem: boolean,
): string {
  const chosen = periods
    .map(({ branch, months }) => `(p.orgao = ${quote(branch)} AND p.ano_mes IN (${months.map(quote).join(', ')}))`)
    .join(' OR ');
  const people = `
    SELECT p.ano_mes AS month, p.orgao AS branch, p.quadro AS staff, p.matricula, ${personSql('p')} AS person, p.cargo AS position,
           p.lotacao AS workplace, p.bruto AS gross, p.descontos AS deductions
    FROM ${parquet(files, 'poderes', 'folha.parquet')} p WHERE ${chosen}`;
  if (!byPayItem) {
    return `SELECT * EXCLUDE (matricula), hash(branch, matricula) AS pid, hash(branch, staff, matricula) AS bond, gross AS normal FROM (${people})`;
  }
  return `
    SELECT p.* EXCLUDE (matricula, gross, deductions), hash(p.branch, p.matricula) AS pid, hash(p.branch, p.staff, p.matricula) AS bond,
           c.componente AS payItem, c.grupo AS payItemGroup, c.tipo AS kind, 0 AS normal,
           CASE WHEN c.tipo = 'C' THEN c.valor ELSE 0 END AS gross, CASE WHEN c.tipo = 'D' THEN c.valor ELSE 0 END AS deductions
    FROM (${people}) p JOIN ${parquet(files, 'poderes', 'componentes.parquet')} c
      ON c.orgao = p.branch AND c.ano_mes = p.month AND c.quadro = p.staff AND c.matricula = p.matricula`;
}

export interface PayrollGroupRow {
  /** Um valor por dimensão pedida. */
  keys: string[];
  /** `C` crédito, `D` desconto; só quando se agrupa por verba. */
  kind: string | null;
  people: number;
  bonds: number;
  gross: number;
  deductions: number;
  normal: number;
  average: number | null;
  median: number | null;
}

/** Soma por até duas dimensões. */
export async function sumPayroll(
  files: PayrollFiles,
  rowsSql: string,
  where: readonly string[],
  dimensions: readonly string[],
  withKind: boolean,
): Promise<PayrollGroupRow[]> {
  const keys = dimensions.map((_, index) => `k${index}`);
  const picked = dimensions.map((dimension, index) => `coalesce(${dimension}, ${quote(NO_INFO)}) AS k${index}, `).join('');
  const result = await query(
    files,
    `WITH units AS (
       SELECT ${picked}${withKind ? 'kind' : "'-'"} AS kind, CAST(replace(month, '-', '') AS INTEGER) AS period, pid, bond,
              CAST(sum(gross) AS DOUBLE) AS gross, CAST(sum(deductions) AS DOUBLE) AS deductions, CAST(sum(normal) AS DOUBLE) AS normal
       FROM (${rowsSql}) ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} GROUP BY ALL
     ), amounts AS (SELECT *, CASE WHEN kind = 'D' THEN deductions ELSE nullif(gross, 0) END AS amount FROM units)
     SELECT ${[...keys, 'kind'].join(', ')}, CAST(count(DISTINCT pid) AS INTEGER) AS people,
            CAST(count(DISTINCT bond) AS INTEGER) AS bonds, sum(gross) AS gross, sum(deductions) AS deductions,
            sum(normal) AS normal, avg(amount) AS average, median(amount) AS median
     FROM amounts GROUP BY ALL`,
  );
  return result.map((row) => ({
    keys: keys.map((key) => String(row[key])),
    kind: row.kind === '-' ? null : String(row.kind),
    people: Number(row.people),
    bonds: Number(row.bonds),
    gross: Number(row.gross),
    deductions: Number(row.deductions),
    normal: Number(row.normal),
    average: row.average === null ? null : Number(row.average),
    median: row.median === null ? null : Number(row.median),
  }));
}

/** Nomes de todos os meses: quem já saiu da folha também precisa ser achado. */
export async function peopleOf(files: PayrollFiles, powers = false): Promise<string[]> {
  const from = powers ? parquet(files, 'poderes', 'folha.parquet') : monthly(files, files.months, 'vinculos');
  const rows = await query(files, `SELECT DISTINCT ${personSql('v')} AS value FROM ${from} v ORDER BY 1`);
  return rows.map((row) => String(row.value));
}

/** Situação funcional de cada vínculo no último mês do período em que a pessoa aparece. */
export function bondDetails(files: PayrollFiles, months: readonly string[], people: readonly string[]) {
  return query(
    files,
    `SELECT person, CAST(contrato AS VARCHAR) AS bond, max(month) AS month, arg_max(organization, month) AS organization, arg_max(workplace, month) AS workplace,
            arg_max(position, month) AS position, arg_max(career, month) AS career, arg_max(contractType, month) AS contractType,
            arg_max(situation, month) AS situation, CAST(arg_max(admission, month) AS VARCHAR) AS admission
     FROM (${bondsSql(files, months)}) WHERE person IN (${people.map(quote).join(', ')})
     GROUP BY person, contrato ORDER BY person, contrato LIMIT 30`,
  );
}

/** Meses em que essas pessoas aparecem na folha. */
export async function monthsOf(files: PayrollFiles, people: readonly string[]): Promise<string[]> {
  const rows = await query(
    files,
    `SELECT DISTINCT ${MONTH} AS month FROM ${monthly(files, files.months, 'vinculos')} v
     WHERE ${personSql('v')} IN (${people.map(quote).join(', ')}) ORDER BY 1`,
  );
  return rows.map((row) => String(row.month));
}

/** Valores que existem numa dimensão, para trocar o que o modelo escreveu por eles. */
export async function valuesOf(files: PayrollFiles, rowsSql: string, dimension: string): Promise<string[]> {
  const rows = await query(files, `SELECT DISTINCT ${dimension} AS value FROM (${rowsSql}) WHERE ${dimension} IS NOT NULL ORDER BY 1`);
  return rows.map((row) => String(row.value));
}

export async function organizationsIn(files: PayrollFiles, months: readonly string[]) {
  const rows = await query(
    files,
    `SELECT sigla AS code, arg_max(orgao, ano * 100 + mes) AS name FROM ${monthly(files, months, 'vinculos')} GROUP BY sigla ORDER BY sigla`,
  );
  return rows.map((row) => ({ code: String(row.code), name: String(row.name), acronym: String(row.code) }));
}
