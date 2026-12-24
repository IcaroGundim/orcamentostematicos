/**
 * Consultas das notas de empenho, liquidação e pagamento (contrato, seções 6.12, 7.11 e 7.12).
 *
 * São ~85 mil empenhos por ano: a soma, a busca e a página são feitas no banco, e não na
 * memória como em `procurement-store.ts`. O resultado de cada consulta fica em cache no
 * processo enquanto nenhuma coleta gravar.
 */
import 'server-only';
import { Prisma } from '@/lib/prisma-client';
import { prisma } from '@/lib/prisma';
import { normalizeEntityText, todayInRioBranco } from '@/lib/procurement';
import { loadSupplierData } from '@/lib/procurement-store';
import {
  CREDITOR_GROUPS,
  NOTES_EXPORT_LIMIT,
  PERSON_KEY,
  isNamedPerson,
  creditorConcentration,
  creditorTotals,
  foldCreditors,
  foldTrends,
  isDetailPending,
  matchContractSuppliers,
  normalizeNoteText,
  queryCreditors,
  type CreditorDetailDto,
  type CreditorGroup,
  type CreditorListDto,
  type CreditorOrganizationRow,
  type CreditorSituation,
  type CreditorSlice,
  type CreditorSort,
  type CreditorYearRow,
  type CreditorYearSlice,
  type NoteDetailDto,
  type NoteListDto,
  type NoteListRow,
  type NoteSort,
  type NoteStage,
} from '@/lib/expense-notes';

export const NOTES_PAGE_SIZE = 50;
/** Curta de propósito: o panorama vem logo depois da lista de credores. */
const CREDITORS_PAGE_SIZE = 15;

// ── Estado da coleta e cache ─────────────────────────────────────────────────

interface CollectionState {
  stamp: string;
  collectedAt: string | null;
  /** Anos coletados, do mais antigo ao mais recente. */
  years: number[];
}

/** A tabela ainda não existe no banco: o código pode ir ao ar antes do schema. */
function isMissingTable(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021';
}

/** Anos coletados e carimbo da última gravação; `null` sem tabela ou sem coleta. */
async function readCollection(): Promise<CollectionState | null> {
  try {
    const rows = await prisma.expenseNoteCollection.findMany({ orderBy: { year: 'asc' } });
    if (rows.length === 0) return null;
    const last = Math.max(...rows.map((row) => row.collectedAt.getTime()));
    const detail = Math.max(...rows.map((row) => row.detailUpdatedAt?.getTime() ?? 0));
    return {
      stamp: `${last}|${detail}`,
      collectedAt: new Date(last).toISOString(),
      years: rows.map((row) => row.year),
    };
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

const MAX_CACHE = 80;
let cacheStamp = '';
const cache = new Map<string, Promise<unknown>>();

/** Guarda a promessa (consultas iguais em paralelo viram uma) e esquece a que falhou. */
function cached<T>(stamp: string, key: string, read: () => Promise<T>): Promise<T> {
  if (stamp !== cacheStamp) {
    cache.clear();
    cacheStamp = stamp;
  }
  const hit = cache.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const promise = read();
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, promise);
  promise.catch(() => {
    if (cache.get(key) === promise) cache.delete(key);
  });
  return promise;
}

/**
 * Nome de cada órgão: o do cadastro no ano pedido (ou no mais recente) e, sem cadastro, o da
 * unidade 001 do portal, que é o próprio órgão. O nome no portal é sempre o da unidade.
 */
async function readOrganizationNames(stamp: string, year: number | null): Promise<Record<string, string>> {
  const [registered, portal] = await Promise.all([
    prisma.exerciseOrganization.findMany({ select: { year: true, code: true, name: true }, orderBy: { year: 'asc' } }),
    cached(stamp, 'portal-orgs', () =>
      prisma.$queryRaw<{ code: string; name: string }[]>`
        SELECT DISTINCT ON ("organizationCode") "organizationCode" AS code, "unitName" AS name
        FROM (SELECT "organizationCode", "unitCode", "unitName", max(year) AS year
              FROM "ExpenseNote" GROUP BY 1, 2, 3) t
        ORDER BY "organizationCode", "unitCode", year DESC`,
    ),
  ]);
  return Object.fromEntries([
    ...portal.map((row) => [row.code, row.name]),
    ...registered.map((row) => [row.code, row.name]),
    ...registered.filter((row) => row.year === year).map((row) => [row.code, row.name]),
  ]);
}

/** Nome da unidade no cadastro do exercício; o portal quebra a linha e cola palavras ("DOESTADO"). */
async function readUnitNames(notes: { year: number; organizationCode: string; unitCode: string }[]) {
  const pairs = new Map(notes.map((note) => [`${note.year}|${note.organizationCode}|${note.unitCode}`, note]));
  if (pairs.size === 0) return new Map<string, string>();
  const units = await prisma.exerciseUnit.findMany({
    where: { OR: [...pairs.values()].map(({ year, organizationCode, unitCode: code }) => ({ year, organizationCode, code })) },
    select: { year: true, organizationCode: true, code: true, name: true },
  });
  return new Map(units.map((unit) => [`${unit.year}|${unit.organizationCode}|${unit.code}`, unit.name]));
}

// ── Filtros ──────────────────────────────────────────────────────────────────

const ACCENTED = 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
const PLAIN = 'AAAAAEEEEIIIIOOOOOUUUUCAAAAAEEEEIIIIOOOOOUUUUC';
const MAX_TERMS = 6;

const and = (conditions: Prisma.Sql[]) =>
  conditions.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty;

/**
 * Cada termo tem de aparecer no número, no credor, no CNPJ ou no histórico. "|" separa
 * alternativas: basta uma delas inteira.
 */
function searchConditions(search: string, extra: Prisma.Sql): Prisma.Sql[] {
  const haystack = Prisma.sql`translate(upper(concat_ws(' ', n.number, n."creditorName", n."creditorDocument", n.history, ${extra})), ${ACCENTED}, ${PLAIN})`;
  const alternatives = search
    .split('|')
    .map((part) => normalizeNoteText(part).split(' ').filter(Boolean).slice(0, MAX_TERMS))
    .filter((terms) => terms.length > 0)
    .map((terms) =>
      terms.map((term) => {
        // CNPJ digitado com pontuação: o banco guarda só os dígitos.
        const digits = term.replace(/[./-]/g, '');
        const text = /^\d{8,}$/.test(digits) ? digits : term;
        return Prisma.sql`${haystack} LIKE ${`%${text.replace(/[\\%_]/g, '\\$&')}%`}`;
      }),
    );
  if (alternatives.length <= 1) return alternatives[0] ?? [];
  return [Prisma.sql`(${Prisma.join(alternatives.map((terms) => Prisma.sql`(${Prisma.join(terms, ' AND ')})`), ' OR ')})`];
}

// ── Notas ────────────────────────────────────────────────────────────────────

export interface NoteQuery {
  stage: NoteStage;
  /** Ano da nota do estágio; `null` = todos (só com um credor escolhido ou `allYears`). */
  year: number | null;
  allYears?: boolean;
  /** Ano do empenho, em qualquer estágio. */
  commitmentYear?: number | null;
  month: number | null;
  organization: string | null;
  group: CreditorGroup | null;
  creditor: string | null;
  /** Elemento de despesa do empenho. */
  element: string | null;
  search: string;
  sort: NoteSort;
  page: number;
  /** Todas as linhas do recorte, até `NOTES_EXPORT_LIMIT`. */
  all?: boolean;
  // Daqui para baixo, só o assistente usa.
  unit?: { organizationCode: string; unitCode: string } | null;
  sources?: readonly string[] | null;
  functionCode?: string | null;
  subfunctionCode?: string | null;
  /** "aaaa-mm-dd", na data da nota do estágio. */
  dateFrom?: string | null;
  dateTo?: string | null;
  /** Faixa do valor da nota do estágio. */
  minValue?: number | null;
  maxValue?: number | null;
  /** Saldo do empenho: empenhado sem liquidar ou liquidado sem pagar. */
  balance?: NoteBalance | null;
  ascending?: boolean;
  pageSize?: number;
  /** Sem os cortes por mês e por órgão, que custam uma varredura cada. */
  skipBreakdowns?: boolean;
}

export const NOTE_BALANCES = ['a-liquidar', 'a-pagar'] as const;
export type NoteBalance = (typeof NOTE_BALANCES)[number];

/** Tabela, data, valor e ano de cada estágio. O alias `n` é sempre o empenho. */
function stageSource(stage: NoteStage) {
  if (stage === 'empenho') {
    return {
      from: Prisma.sql`"ExpenseNote" n`,
      key: Prisma.sql`n.id`,
      number: Prisma.sql`n.number`,
      date: Prisma.sql`n."issuedAt"`,
      value: Prisma.sql`n.committed`,
      history: Prisma.sql`n.history`,
      stageTotals: Prisma.sql`coalesce(sum(n.liquidated), 0)::float8 AS liquidated, coalesce(sum(n.paid), 0)::float8 AS paid`,
      extraSearch: Prisma.sql`NULL::text`,
      yearIs: (year: number) => Prisma.sql`n.year = ${year}`,
    };
  }
  const child = stage === 'liquidacao' ? Prisma.sql`"ExpenseLiquidation"` : Prisma.sql`"ExpensePayment"`;
  return {
    from: Prisma.sql`${child} c JOIN "ExpenseNote" n ON n.id = c."noteId"`,
    key: Prisma.sql`c.id`,
    number: Prisma.sql`c.number`,
    date: Prisma.sql`c.date`,
    value: Prisma.sql`c.value`,
    history: stage === 'liquidacao' ? Prisma.sql`coalesce(c.history, n.history)` : Prisma.sql`n.history`,
    // Um empenho com três pagamentos apareceria três vezes: o total dele não se soma aqui.
    stageTotals: Prisma.sql`NULL::float8 AS liquidated, NULL::float8 AS paid`,
    extraSearch: stage === 'liquidacao' ? Prisma.sql`c.number || ' ' || coalesce(c.history, '')` : Prisma.sql`c.number`,
    // Faixa de datas em vez de `substr`, para usar o índice.
    yearIs: (year: number) => Prisma.sql`c.date >= ${`${year}-01-01`} AND c.date <= ${`${year}-12-31`}`,
  };
}

const EMPTY_NOTE_TOTALS: NoteListDto['totals'] = { count: 0, value: 0, liquidated: 0, paid: 0, creditors: 0, largest: 0 };

/** Ano que vale e as condições do recorte, com mês e órgão à parte (cada gráfico ignora o seu). */
function noteScope(query: NoteQuery, years: readonly number[]) {
  const source = stageSource(query.stage);
  // Ano não coletado cai no mais recente; sem credor, o ano é obrigatório.
  const latest = years.at(-1)!;
  const year = query.year != null && years.includes(query.year) ? query.year : query.creditor || query.allYears ? null : latest;

  const base: Prisma.Sql[] = [];
  if (year != null) base.push(source.yearIs(year));
  if (query.commitmentYear) base.push(Prisma.sql`n.year = ${query.commitmentYear}`);
  if (query.creditor) base.push(Prisma.sql`n."creditorKey" = ${query.creditor}`);
  if (query.group) base.push(Prisma.sql`n."creditorGroup" = ${query.group}`);
  if (query.element) base.push(Prisma.sql`substr(n.nature, 5, 2) = ${query.element}`);
  if (query.unit) base.push(Prisma.sql`n."organizationCode" = ${query.unit.organizationCode} AND n."unitCode" = ${query.unit.unitCode}`);
  if (query.sources) base.push(query.sources.length > 0 ? Prisma.sql`n.source IN (${Prisma.join([...query.sources])})` : Prisma.sql`false`);
  if (query.functionCode) base.push(Prisma.sql`n."functionCode" = ${query.functionCode}`);
  if (query.subfunctionCode) base.push(Prisma.sql`n."subfunctionCode" = ${query.subfunctionCode}`);
  if (query.dateFrom) base.push(Prisma.sql`${source.date} >= ${query.dateFrom}`);
  if (query.dateTo) base.push(Prisma.sql`${source.date} <= ${query.dateTo}`);
  if (query.minValue != null) base.push(Prisma.sql`${source.value} >= ${query.minValue}`);
  if (query.maxValue != null) base.push(Prisma.sql`${source.value} <= ${query.maxValue}`);
  if (query.balance === 'a-liquidar') base.push(Prisma.sql`n.committed - n.liquidated > 0.005`);
  if (query.balance === 'a-pagar') base.push(Prisma.sql`n.liquidated - n.paid > 0.005`);
  base.push(...searchConditions(query.search, source.extraSearch));
  const byMonth = query.month != null ? [Prisma.sql`substr(${source.date}, 6, 2) = ${String(query.month).padStart(2, '0')}`] : [];
  const byOrg = query.organization ? [Prisma.sql`n."organizationCode" = ${query.organization}`] : [];
  const full = and([...base, ...byMonth, ...byOrg]);
  // A chave sai do próprio SQL: filtro novo nunca fica de fora dela.
  return { source, year, base, byMonth, byOrg, full, key: JSON.stringify([query.stage, full.sql, full.values]) };
}

export async function loadNotes(query: NoteQuery): Promise<NoteListDto> {
  const collection = await readCollection();
  if (!collection) {
    return {
      ready: false,
      collectedAt: null,
      years: [],
      stage: query.stage,
      year: null,
      organizationNames: {},
      totals: EMPTY_NOTE_TOTALS,
      byMonth: [],
      byOrganization: [],
      coverage: null,
      rows: [],
      page: 1,
      pageSize: NOTES_PAGE_SIZE,
      pageCount: 1,
    };
  }
  const { stamp, years } = collection;
  const { source, year, base, byMonth, byOrg, full, key: scopeKey } = noteScope(query, years);
  const breakdowns = !query.skipBreakdowns;
  const summary = cached(stamp, `notes:${breakdowns}:${scopeKey}`, async () => {
    const [totals, months, organizations] = await Promise.all([
      prisma.$queryRaw<NoteListDto['totals'][]>`
        SELECT count(*)::int AS count, coalesce(sum(${source.value}), 0)::float8 AS value,
               ${source.stageTotals},
               count(DISTINCT n."creditorKey")::int AS creditors, coalesce(max(${source.value}), 0)::float8 AS largest
        FROM ${source.from} ${full}`,
      // Cada gráfico ignora o próprio filtro: é a comparação que o clique refina.
      !breakdowns ? [] : prisma.$queryRaw<{ month: number; count: number; value: number }[]>`
        SELECT substr(${source.date}, 6, 2)::int AS month, count(*)::int AS count, sum(${source.value})::float8 AS value
        FROM ${source.from} ${and([...base, ...byOrg])} GROUP BY 1 ORDER BY 1`,
      !breakdowns ? [] : prisma.$queryRaw<{ code: string; count: number; value: number }[]>`
        SELECT n."organizationCode" AS code, count(*)::int AS count, sum(${source.value})::float8 AS value
        FROM ${source.from} ${and([...base, ...byMonth])} GROUP BY 1 ORDER BY 3 DESC, 1`,
    ]);
    return { totals: totals[0] ?? EMPTY_NOTE_TOTALS, months, organizations };
  });

  const names = readOrganizationNames(stamp, year);
  const { totals, months, organizations } = await summary;
  const pageSize = query.all ? NOTES_EXPORT_LIMIT : (query.pageSize ?? NOTES_PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(totals.count / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(query.page) || 1), pageCount);
  const direction = query.ascending ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const order =
    query.sort === 'valor'
      ? Prisma.sql`${source.value} ${direction}, ${source.key}`
      : Prisma.sql`${source.date} ${direction}, ${source.key} ${direction}`;
  const [rows, organizationNames, coverage] = await Promise.all([
    prisma.$queryRaw<(NoteListRow & { unitCode: string })[]>`
      SELECT ${source.key} AS key, n.id AS "noteId", ${source.number} AS number, ${source.date} AS date,
             ${source.value} AS value, n.number AS "noteNumber", n.year AS "noteYear",
             n."organizationCode", n."unitCode", n."unitName", n."creditorKey", n."creditorName", n."creditorDocument", n."creditorClass",
             ${source.history} AS history, n.committed, n.liquidated, n.paid, n.nature, n.source
      FROM ${source.from} ${full} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    names,
    query.stage === 'empenho' ? null : readCoverage(stamp, query.stage, year, query.creditor, query.commitmentYear ?? null),
  ]);
  const unitNames = await readUnitNames(rows.map((row) => ({ ...row, year: row.noteYear })));
  return {
    ready: true,
    collectedAt: collection.collectedAt,
    years,
    stage: query.stage,
    year,
    organizationNames,
    totals,
    byMonth: months,
    byOrganization: organizations,
    coverage,
    rows: rows.map(({ unitCode, ...row }) => ({
      ...row,
      unitName: unitNames.get(`${row.noteYear}|${row.organizationCode}|${unitCode}`) ?? row.unitName,
    })),
    page,
    pageSize,
    pageCount,
  };
}

// ── Consultas do assistente ──────────────────────────────────────────────────

/** O que foi coletado em cada ano; vazio sem a tabela. */
export async function loadNoteCollections() {
  try {
    return await prisma.expenseNoteCollection.findMany({ orderBy: { year: 'desc' } });
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export interface NotesReference {
  stamp: string;
  collectedAt: string | null;
  years: number[];
  latestYear: number;
  organizationNames: Record<string, string>;
}

/** Anos e órgãos que existem nas notas, para validar filtros antes de consultar; `null` sem coleta. */
export async function loadNotesReference(): Promise<NotesReference | null> {
  const collection = await readCollection();
  if (!collection) return null;
  return {
    ...collection,
    latestYear: collection.years.at(-1)!,
    organizationNames: await readOrganizationNames(collection.stamp, null),
  };
}

export interface CreditorName {
  key: string;
  /** Todas as grafias, da de maior empenhado à de menor; vazio nas pessoas físicas sem nome guardado. */
  names: string[];
  noteCount: number;
  committed: number;
  paid: number;
  firstYear: number;
  lastYear: number;
}

/** Todos os credores com todas as grafias, para achar um deles pelo nome ou pelo CNPJ. */
export function loadCreditorNames(stamp: string): Promise<CreditorName[]> {
  return cached(stamp, 'creditor-names', async () => {
    const rows = await prisma.$queryRaw<(Omit<CreditorName, 'names'> & { name: string | null })[]>`
      SELECT "creditorKey" AS key, "creditorName" AS name, count(*)::int AS "noteCount", sum(committed)::float8 AS committed,
             sum(paid)::float8 AS paid, min(year) AS "firstYear", max(year) AS "lastYear"
      FROM "ExpenseNote" GROUP BY 1, 2 ORDER BY 4 DESC, 2`;
    const map = new Map<string, CreditorName>();
    for (const { name, ...row } of rows) {
      const entry = map.get(row.key);
      if (!entry) {
        map.set(row.key, { ...row, names: name ? [name] : [] });
        continue;
      }
      if (name) entry.names.push(name);
      entry.noteCount += row.noteCount;
      entry.committed += row.committed;
      entry.paid += row.paid;
      entry.firstYear = Math.min(entry.firstYear, row.firstYear);
      entry.lastYear = Math.max(entry.lastYear, row.lastYear);
    }
    return [...map.values()].sort((a, b) => b.committed - a.committed);
  });
}

/** Unidades e fontes de recurso que aparecem nas notas. */
export function loadNotesCatalog(stamp: string) {
  return cached(stamp, 'notes-catalog', async () => {
    const [units, sources, registered] = await Promise.all([
      prisma.$queryRaw<{ organizationCode: string; unitCode: string; name: string }[]>`
        SELECT DISTINCT ON ("organizationCode", "unitCode") "organizationCode", "unitCode", "unitName" AS name
        FROM (SELECT "organizationCode", "unitCode", "unitName", max(year) AS year FROM "ExpenseNote" GROUP BY 1, 2, 3) t
        ORDER BY "organizationCode", "unitCode", year DESC`,
      prisma.$queryRaw<{ code: string; year: number }[]>`
        SELECT source AS code, max(year) AS year FROM "ExpenseNote" GROUP BY 1 ORDER BY 1`,
      prisma.exerciseUnit.findMany({ select: { organizationCode: true, code: true, name: true }, orderBy: { year: 'asc' } }),
    ]);
    // O portal cola palavras no nome da unidade: vale o do cadastro mais recente.
    const names = new Map(registered.map((unit) => [`${unit.organizationCode}/${unit.code}`, unit.name]));
    return {
      units: units.map((unit) => ({ ...unit, name: names.get(`${unit.organizationCode}/${unit.unitCode}`) ?? unit.name })),
      sources,
    };
  });
}

const GROUP_COLUMNS = {
  organization: () => Prisma.sql`n."organizationCode"`,
  unit: () => Prisma.sql`n."organizationCode" || '/' || n."unitCode"`,
  creditor: () => Prisma.sql`n."creditorKey"`,
  creditorGroup: () => Prisma.sql`n."creditorGroup"`,
  creditorClass: () => Prisma.sql`n."creditorClass"`,
  element: () => Prisma.sql`substr(n.nature, 5, 2)`,
  source: () => Prisma.sql`n.source`,
  function: () => Prisma.sql`n."functionCode"`,
  subfunction: () => Prisma.sql`n."functionCode" || '/' || n."subfunctionCode"`,
  reason: () => Prisma.sql`coalesce(n.reason, 'Sem motivo informado')`,
  commitmentYear: () => Prisma.sql`n.year::text`,
  year: (date: Prisma.Sql) => Prisma.sql`substr(${date}, 1, 4)`,
  month: (date: Prisma.Sql) => Prisma.sql`substr(${date}, 1, 7)`,
} satisfies Record<string, (date: Prisma.Sql) => Prisma.Sql>;
export type NoteDimension = keyof typeof GROUP_COLUMNS;
export const NOTE_DIMENSIONS = Object.keys(GROUP_COLUMNS) as NoteDimension[];

export interface NoteGroupRow {
  key: string;
  count: number;
  value: number;
  /** Dos empenhos; `null` nas liquidações e nos pagamentos. */
  liquidated: number | null;
  paid: number | null;
  creditors: number;
}

/** Soma das notas do recorte por uma dimensão. Anos e meses em ordem; o resto, do maior ao menor. */
export async function loadNoteGroups(query: NoteQuery, dimension: NoteDimension): Promise<NoteGroupRow[]> {
  const collection = await readCollection();
  if (!collection) return [];
  const { source, full, key } = noteScope(query, collection.years);
  const inTime = dimension === 'month' || dimension === 'year' || dimension === 'commitmentYear';
  return cached(collection.stamp, `note-groups:${dimension}:${key}`, () =>
    prisma.$queryRaw<NoteGroupRow[]>`
      SELECT ${GROUP_COLUMNS[dimension](source.date)} AS key, count(*)::int AS count, sum(${source.value})::float8 AS value,
             ${source.stageTotals}, count(DISTINCT n."creditorKey")::int AS creditors
      FROM ${source.from} ${full} GROUP BY 1 ORDER BY ${inTime ? Prisma.sql`1` : Prisma.sql`3 DESC, 1`}`,
  );
}

export interface NoteMatch {
  noteId: string;
  /** Em qual das três notas o número foi achado. */
  stage: NoteStage;
  number: string;
  date: string;
  value: number;
}

/** Notas dos três estágios com este número. Ele se repete de um ano para outro. */
export async function findNotesByNumber(number: string, year: number | null): Promise<NoteMatch[]> {
  const collection = await readCollection();
  if (!collection) return [];
  const ids = (year != null ? [year] : collection.years).map((item) => `${item}-${number}`);
  // Ano dito para uma liquidação ou um pagamento pode ser o da nota ou o do empenho.
  const childYear = year != null ? Prisma.sql`AND (date LIKE ${`${year}-%`} OR "noteId" LIKE ${`${year}-%`})` : Prisma.empty;
  const [notes, liquidations, payments] = await Promise.all([
    prisma.$queryRaw<NoteMatch[]>`
      SELECT id AS "noteId", 'empenho' AS stage, number, "issuedAt" AS date, committed AS value
      FROM "ExpenseNote" WHERE id IN (${Prisma.join(ids)})`,
    prisma.$queryRaw<NoteMatch[]>`
      SELECT "noteId", 'liquidacao' AS stage, number, date, value FROM "ExpenseLiquidation" WHERE number = ${number} ${childYear}`,
    prisma.$queryRaw<NoteMatch[]>`
      SELECT "noteId", 'pagamento' AS stage, number, date, value FROM "ExpensePayment" WHERE number = ${number} ${childYear}`,
  ]);
  return [...notes, ...liquidations, ...payments].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Quanto do estágio já foi lido nota a nota. No ano `y` entram os empenhos de `y` e do ano
 * anterior: são os que podem ter liquidação ou pagamento nele (restos a pagar).
 */
function readCoverage(stamp: string, stage: NoteStage, year: number | null, creditor: string | null, commitmentYear: number | null) {
  const total = stage === 'liquidacao' ? Prisma.sql`liquidated` : Prisma.sql`paid`;
  const synced = stage === 'liquidacao' ? Prisma.sql`coalesce("syncedLiquidated", 0)` : Prisma.sql`coalesce("syncedPaid", 0)`;
  const conditions: Prisma.Sql[] = [];
  if (year != null) conditions.push(Prisma.sql`year IN (${year}, ${year - 1})`);
  if (commitmentYear) conditions.push(Prisma.sql`year = ${commitmentYear}`);
  if (creditor) conditions.push(Prisma.sql`"creditorKey" = ${creditor}`);
  return cached(stamp, `coverage:${stage}:${year}:${commitmentYear}:${creditor}`, async () => {
    const [row] = await prisma.$queryRaw<{ pending: number; total: number; read: number }[]>`
      SELECT count(*) FILTER (WHERE abs(${total} - ${synced}) > 0.005)::int AS pending,
             coalesce(sum(${total}), 0)::float8 AS total,
             coalesce(sum(${total}) FILTER (WHERE abs(${total} - ${synced}) <= 0.005), 0)::float8 AS read
      FROM "ExpenseNote" ${and(conditions)}`;
    return { pendingNotes: row?.pending ?? 0, share: row && row.total > 0 ? (row.read / row.total) * 100 : null };
  });
}

export async function loadNoteDetail(id: string): Promise<NoteDetailDto | null> {
  const row = await prisma.expenseNote.findUnique({
    where: { id },
    include: {
      liquidations: { orderBy: [{ date: 'asc' }, { number: 'asc' }] },
      payments: { orderBy: [{ date: 'asc' }, { number: 'asc' }] },
    },
  });
  if (!row) return null;
  const { liquidations, payments, syncedLiquidated, syncedPaid, ...note } = row;
  const collection = await readCollection();
  const names = collection ? await readOrganizationNames(collection.stamp, note.year) : {};
  const unitName = [...(await readUnitNames([note])).values()][0] ?? note.unitName;
  return {
    note: { ...note, unitName },
    organizationName: names[note.organizationCode] ?? null,
    liquidationsPending: isDetailPending(note.liquidated, syncedLiquidated),
    paymentsPending: isDetailPending(note.paid, syncedPaid),
    liquidations: liquidations.map(({ number, date, value, history }) => ({ number, date, value, history })),
    payments: payments.map(({ number, date, value }) => ({ number, date, value })),
  };
}

// ── Credores ─────────────────────────────────────────────────────────────────

export interface CreditorQuery {
  organization: string | null;
  year: number | null;
  group: CreditorGroup | null;
  element: string | null;
  hidePublicBodies: boolean;
  situation: CreditorSituation | null;
  search: string;
  sort: CreditorSort;
  page: number;
  /** Todos os credores do recorte, até `NOTES_EXPORT_LIMIT`. */
  all?: boolean;
  /** Só estes credores, já achados pelo nome (assistente). */
  keys?: ReadonlySet<string> | null;
  pageSize?: number;
}

const ELEMENT = Prisma.sql`substr(nature, 5, 2)`;
/** Colunas de `CreditorSlice`, para `GROUP BY 1, 2, 3, 4, 5`. */
const sliceColumns = (payableYear: number) => Prisma.sql`"creditorKey", "creditorName", "creditorGroup", "organizationCode",
  ${ELEMENT} AS "elementCode", coalesce(sum(liquidated - paid) FILTER (WHERE year < ${payableYear}), 0)::float8 AS "priorPayable",
  count(*)::int AS "noteCount", min(year) AS "firstYear", max(year) AS "lastYear",
  sum(committed)::float8 AS committed, sum(liquidated)::float8 AS liquidated, sum(paid)::float8 AS paid`;

/** Credores de uma situação, pela história deles em todos os órgãos e anos coletados. */
function situationCondition(situation: CreditorSituation, referenceYear: number, latestYear: number) {
  const valid = Prisma.sql`FILTER (WHERE committed > 0.005)`;
  const having = {
    novos: Prisma.sql`min(year) ${valid} = ${referenceYear}`,
    parados: Prisma.sql`max(year) ${valid} < ${latestYear - 1}`,
    'sem-pagamento': Prisma.sql`sum(committed) > 0.005 AND sum(paid) <= 0.005`,
  }[situation];
  // As pessoas físicas sem nome dividem uma chave só: a história delas não é a de um credor.
  return Prisma.sql`"creditorKey" IN (SELECT "creditorKey" FROM "ExpenseNote" WHERE "creditorKey" <> ${PERSON_KEY} GROUP BY 1 HAVING ${having})`;
}

/** Dia e mês do último empenho do ano mais recente, o único que pode estar incompleto. */
function readCutoff(stamp: string, latestYear: number): Promise<string> {
  return cached(stamp, 'cutoff', async () => {
    const [row] = await prisma.$queryRaw<{ last: string | null }[]>`
      SELECT max("issuedAt") AS last FROM "ExpenseNote" WHERE year = ${latestYear}`;
    return row?.last?.slice(5, 10) ?? '12-31';
  });
}

const EMPTY_CREDITOR_TOTALS = creditorTotals([]);

export async function loadCreditors(query: CreditorQuery): Promise<CreditorListDto> {
  const collection = await readCollection();
  if (!collection) {
    return {
      ready: false,
      collectedAt: null,
      years: [],
      scope: { organization: null, year: null, group: query.group, element: null, hidePublicBodies: query.hidePublicBodies, situation: null },
      payableYear: null,
      comparison: null,
      organizationNames: {},
      totals: EMPTY_CREDITOR_TOTALS,
      overview: { overall: EMPTY_CREDITOR_TOTALS, concentration: null, topPayable: [], organizations: [], elements: [], byYear: [] },
      rows: [],
      matched: 0,
      page: 1,
      pageSize: CREDITORS_PAGE_SIZE,
      pageCount: 1,
    };
  }
  const { stamp, years } = collection;
  const year = query.year != null && years.includes(query.year) ? query.year : null;
  const latestYear = years.at(-1)!;
  const payableYear = year ?? latestYear;
  const organizationNames = await readOrganizationNames(stamp, year);
  const organization = query.organization && organizationNames[query.organization] ? query.organization : null;
  const { group, element, hidePublicBodies } = query;

  // Vale para todos os cortes, como o tipo de credor.
  const byGroup = group ? [Prisma.sql`"creditorGroup" = ${group}`] : [];
  if (hidePublicBodies) {
    const publicKeys = await readPublicKeys(stamp);
    if (publicKeys.length > 0) byGroup.push(Prisma.sql`"creditorKey" NOT IN (${Prisma.join(publicKeys)})`);
  }
  // No primeiro ano coletado todos seriam novos: a pergunta não tem resposta.
  const situation = query.situation === 'novos' && payableYear === years[0] ? null : query.situation;
  if (situation) byGroup.push(situationCondition(situation, payableYear, latestYear));
  const byElement = element ? [Prisma.sql`${ELEMENT} = ${element}`] : [];
  const byYear = year != null ? [Prisma.sql`year = ${year}`] : [];
  const byOrg = organization ? [Prisma.sql`"organizationCode" = ${organization}`] : [];
  const base = `${group}:${hidePublicBodies}:${situation}:${situation === 'novos' ? payableYear : ''}`;
  const until = payableYear === latestYear ? await readCutoff(stamp, latestYear) : '12-31';
  const [creditors, organizations, elements, yearRows, trends] = await Promise.all([
    cached(stamp, `creditors:${base}:${year}:${organization}:${element}`, async () =>
      foldCreditors(
        await prisma.$queryRaw<CreditorSlice[]>`
          SELECT ${sliceColumns(payableYear)} FROM "ExpenseNote"
          ${and([...byGroup, ...byYear, ...byOrg, ...byElement])} GROUP BY 1, 2, 3, 4, 5`,
      ),
    ),
    // Cada gráfico ignora o próprio filtro: é a comparação que o clique refina.
    cached(stamp, `creditor-orgs:${base}:${year}:${element}`, () =>
      readShares(Prisma.sql`"organizationCode"`, [...byGroup, ...byYear, ...byElement]),
    ),
    cached(stamp, `creditor-elements:${base}:${year}:${organization}`, () => readShares(ELEMENT, [...byGroup, ...byYear, ...byOrg])),
    cached(stamp, `creditor-years:${base}:${organization}:${element}`, () => readYears([...byGroup, ...byOrg, ...byElement])),
    // A tendência atravessa os anos: segue todos os filtros, menos o do ano.
    cached(stamp, `creditor-trends:${base}:${payableYear}:${organization}:${element}`, async () =>
      foldTrends(
        await prisma.$queryRaw<CreditorYearSlice[]>`
          SELECT "creditorKey", year, sum(committed)::float8 AS committed,
                 coalesce(sum(committed) FILTER (WHERE substr("issuedAt", 6, 5) <= ${until}), 0)::float8 AS "untilCutoff"
          FROM "ExpenseNote" ${and([...byGroup, ...byOrg, ...byElement])} GROUP BY 1, 2`,
        years,
        payableYear,
      ),
    ),
  ]);

  const pageSize = query.all ? NOTES_EXPORT_LIMIT : (query.pageSize ?? CREDITORS_PAGE_SIZE);
  const { keys } = query;
  const noTrend = { yearly: years.map(() => 0), current: 0, previous: 0 };
  const listed = (keys ? creditors.filter((item) => keys.has(item.key)) : creditors).map((item) => ({ ...item, ...(trends.get(item.key) ?? noTrend) }));
  const result = queryCreditors(listed, { ...query, pageSize });
  return {
    ready: true,
    collectedAt: collection.collectedAt,
    years,
    scope: { organization, year, group, element, hidePublicBodies, situation },
    payableYear,
    comparison: years.includes(payableYear - 1)
      ? { year: payableYear, previousYear: payableYear - 1, until: until === '12-31' ? null : until }
      : null,
    organizationNames,
    totals: result.totals,
    overview: {
      overall: creditorTotals(creditors),
      concentration: creditorConcentration(creditors),
      topPayable: creditors
        .filter((item) => item.payable > 0.005)
        .sort((a, b) => b.payable - a.payable)
        .slice(0, 10),
      organizations,
      elements,
      byYear: yearRows,
    },
    rows: result.rows,
    matched: result.matched,
    page: result.page,
    pageSize,
    pageCount: result.pageCount,
  };
}

/** Raízes de CNPJ dos entes públicos, pelo nome que o credor tem em todos os anos. */
function readPublicKeys(stamp: string): Promise<string[]> {
  return cached(stamp, 'public-keys', async () => {
    const slices = await prisma.$queryRaw<CreditorSlice[]>`SELECT ${sliceColumns(0)} FROM "ExpenseNote" GROUP BY 1, 2, 3, 4, 5`;
    return foldCreditors(slices)
      .filter((item) => item.publicBody)
      .map((item) => item.key);
  });
}

/** Valores por órgão ou por elemento de despesa. */
function readShares(column: Prisma.Sql, conditions: Prisma.Sql[]) {
  return prisma.$queryRaw<CreditorOrganizationRow[]>`
    SELECT ${column} AS code, count(*)::int AS "noteCount", count(DISTINCT "creditorKey")::int AS "creditorCount",
           sum(committed)::float8 AS committed, sum(liquidated)::float8 AS liquidated, sum(paid)::float8 AS paid
    FROM "ExpenseNote" ${and(conditions)} GROUP BY 1 ORDER BY 6 DESC, 1`;
}

function readYears(conditions: Prisma.Sql[]) {
  return prisma.$queryRaw<CreditorYearRow[]>`
    SELECT year, count(*)::int AS "noteCount",
           sum(committed)::float8 AS committed, sum(liquidated)::float8 AS liquidated, sum(paid)::float8 AS paid
    FROM "ExpenseNote" ${and(conditions)} GROUP BY 1 ORDER BY 1`;
}

/** Perfil de um credor em todos os órgãos e classes, num ano do empenho ou em todos. */
export async function loadCreditorDetail(key: string, requestedYear: number | null = null): Promise<CreditorDetailDto | null> {
  const collection = await readCollection();
  if (!collection) return null;
  const { stamp } = collection;
  const latestYear = collection.years.at(-1)!;
  const mine = [Prisma.sql`"creditorKey" = ${key}`];
  const byYear = await readYears(mine);
  // Ano sem empenho deste credor vale como nenhum: a tela oferece só os que ele tem.
  const year = byYear.some((row) => row.year === requestedYear) ? requestedYear : null;
  const payableYear = year ?? latestYear;
  const scoped = year != null ? [...mine, Prisma.sql`year = ${year}`] : mine;
  const today = todayInRioBranco();
  const [slices, scopedSlices, organizations, elements, documents, classes, names, contracts, yearContracts] = await Promise.all([
    prisma.$queryRaw<CreditorSlice[]>`SELECT ${sliceColumns(payableYear)} FROM "ExpenseNote" ${and(mine)} GROUP BY 1, 2, 3, 4, 5`,
    year != null
      ? prisma.$queryRaw<CreditorSlice[]>`SELECT ${sliceColumns(payableYear)} FROM "ExpenseNote" ${and(scoped)} GROUP BY 1, 2, 3, 4, 5`
      : null,
    readShares(Prisma.sql`"organizationCode"`, scoped),
    readShares(ELEMENT, scoped),
    prisma.$queryRaw<{ document: string }[]>`
      SELECT "creditorDocument" AS document FROM "ExpenseNote"
      WHERE "creditorKey" = ${key} AND "creditorDocument" IS NOT NULL GROUP BY 1 ORDER BY sum(committed) DESC, 1`,
    prisma.$queryRaw<{ name: string; noteCount: number; committed: number }[]>`
      SELECT "creditorClass" AS name, count(*)::int AS "noteCount", sum(committed)::float8 AS committed
      FROM "ExpenseNote" ${and(scoped)} GROUP BY 1 ORDER BY 3 DESC, 1`,
    readOrganizationNames(stamp, null),
    loadSupplierData(today),
    year != null ? loadSupplierData(today, { organization: null, year }) : null,
  ]);
  const [whole] = foldCreditors(slices);
  if (!whole) return null;
  // O nome não muda com o ano escolhido.
  const creditor = scopedSlices ? { ...foldCreditors(scopedSlices)[0]!, name: whole.name, publicBody: whole.publicBody } : whole;
  const contractsOfYear = new Map((yearContracts ?? contracts).suppliers.map((supplier) => [supplier.key, supplier]));

  const spellings = new Map<string, number>();
  for (const slice of slices) {
    if (slice.creditorName) spellings.set(slice.creditorName, (spellings.get(slice.creditorName) ?? 0) + slice.committed);
  }
  const creditorNames = [...spellings].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return {
    creditor,
    year,
    payableYear,
    latestYear,
    documents: documents.map((row) => row.document),
    names: creditorNames,
    classes,
    byYear,
    organizations,
    elements,
    organizationNames: Object.fromEntries(
      organizations.flatMap(({ code }) => (names[code] ? [[code, names[code]]] : [])),
    ),
    // A ligação é pelo nome: a de uma pessoa cairia na empresa individual de um homônimo.
    contractSuppliers: matchContractSuppliers(isNamedPerson(key) ? [] : creditorNames, contracts.suppliers, normalizeEntityText).map(
      ({ key: supplier, name, contractCount, contractValue }) => ({
        key: supplier,
        name,
        contractCount,
        contractValue,
        yearCount: contractsOfYear.get(supplier)?.contractCount ?? 0,
        yearValue: contractsOfYear.get(supplier)?.contractValue ?? 0,
      }),
    ),
  };
}

/** Elemento de despesa vindo da URL: dois dígitos ou nada. */
export function parseElement(value: string | null): string | null {
  return /^\d{2}$/.exec(value ?? '')?.[0] ?? null;
}

export function parseCreditorGroup(value: string | null): CreditorGroup | null {
  return CREDITOR_GROUPS.find((group) => group === value) ?? null;
}
