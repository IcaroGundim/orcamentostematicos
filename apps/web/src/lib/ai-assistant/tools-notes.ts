/** Consultas do assistente sobre notas de empenho, liquidação e pagamento e sobre os credores delas. */

import { expenseElementName, EXPENSE_ELEMENTS, parseExpenseAccount, formatCategoryLabel, formatGroupLabel, formatModalityLabel } from '@/lib/expense-nature';
import {
  CREDITOR_GROUPS,
  CREDITOR_GROUP_LABELS,
  CREDITOR_SITUATIONS,
  CREDITOR_SORTS,
  NOTE_STAGES,
  PERSON_KEY,
  PERSON_LABEL,
  isNamedPerson,
  creditorLabel,
  formatDocument,
  type CreditorGroup,
  type CreditorRow,
  type NoteCoverage,
  type NoteStage,
} from '@/lib/expense-notes';
import {
  NOTE_BALANCES,
  NOTE_DIMENSIONS,
  findNotesByNumber,
  loadCreditorDetail,
  loadCreditorNames,
  loadCreditors,
  loadNoteDetail,
  loadNoteGroups,
  loadNotes,
  loadNotesCatalog,
  loadNotesReference,
  type CreditorName,
  type NoteDimension,
  type NoteQuery,
  type NotesReference,
} from '@/lib/expense-notes-store';
import { getFonteLabel } from '@/lib/fontes-recursos';
import { FUNCTIONS, SUBFUNCTIONS_BY_FUNCTION, formatFunctionLabel, formatSubfunctionLabel } from '@/lib/functional-classification';
import { organizationAcronym } from '@/lib/organization-acronym';
import type { AssistantDataSource } from './data-sources';
import { FilterError, SOURCE_ALIASES, matchCodes, requireEntity, requireUnit, round2 } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import { prepareSearchText, searchItems, type NamedEntity } from './text-search';
import {
  choiceArg,
  clip,
  flagArg,
  limitArg,
  numberArg,
  orderArg,
  organizationLabel,
  pageArg,
  paged,
  pagingField,
  plural,
  textArg,
  warningsField,
  withoutCpf,
  yearArg,
  type Args,
} from './tool-args';

const nameOf = (creditor: { key: string; name: string | null }) => withoutCpf(creditorLabel(creditor));
const historyOf = (history: string | null, max: number) => clip(history && withoutCpf(history), max);

const NOTES_NOTE =
  'Portal da Transparência do Acre. As notas da ALEAC, do TCE-AC e do TJAC não são publicadas lá. A nota não traz a ação do QDD nem o número do contrato em campo próprio: às vezes o histórico cita.';
const PERSONS_NOTE = 'Quem recebeu diária aparece pelo nome, com código "PF-…", sem CPF nem histórico. As outras pessoas físicas ficam juntas num credor só ("PF"), sem nome.';

const STAGE_LABELS: Record<NoteStage, [one: string, many: string]> = {
  empenho: ['empenho', 'empenhos'],
  liquidacao: ['liquidação', 'liquidações'],
  pagamento: ['pagamento', 'pagamentos'],
};

async function requireNotes(): Promise<NotesReference> {
  const reference = await loadNotesReference();
  if (!reference) throw new FilterError('As notas de empenho, liquidação e pagamento ainda não foram coletadas.');
  return reference;
}

/** Ano pedido e não coletado vira erro: as telas caem no mais recente, e o modelo não perceberia. */
function requireYear(year: number | undefined, years: readonly number[]): number | null {
  if (year === undefined) return null;
  if (!years.includes(year)) throw new FilterError(`Não há notas de ${year}. Anos coletados: ${years.join(', ')}.`);
  return year;
}

const collectedDay = (reference: NotesReference) => reference.collectedAt?.slice(0, 10) ?? null;

const organizationText = (code: string, names: Record<string, string>) => organizationLabel(code, names[code] ?? code);

function requireNoteOrganization(query: string, names: Record<string, string>): NamedEntity {
  return requireEntity(
    'órgão',
    query,
    Object.entries(names).map(([code, name]) => ({ code, name, acronym: organizationAcronym(code, name) })),
  );
}

const elementText = (code: string) => `${code} — ${expenseElementName(code)}`;
const elementOf = (nature: string) => nature.slice(4, 6);

function requireElement(query: string): string {
  const entities = Object.entries(EXPENSE_ELEMENTS).map(([code, name]) => ({ code, name }));
  return requireEntity('elemento de despesa', query, entities).code;
}

/** O catálogo de fontes é por exercício e começa em 2025: sem o do ano, vale o do mais recente. */
const sourceText = (code: string, year: number, latestYear: number) =>
  getFonteLabel(code, year) ?? getFonteLabel(code, latestYear) ?? 'Fonte não catalogada';

// ── Credor ───────────────────────────────────────────────────────────────────

const displayName = (creditor: CreditorName) => nameOf({ key: creditor.key, name: creditor.names[0] ?? null });

const creditorTextCache = new WeakMap<CreditorName, string>();

/** Credores pelo CNPJ (inteiro ou a raiz, com ou sem pontuação) ou por qualquer grafia do nome. */
function matchCreditors(all: readonly CreditorName[], query: string, allowPartial: boolean) {
  const persons = /^\s*(pf|pessoas? f[ií]sicas?)\s*$/i.test(query);
  const byKey = all.filter((item) => item.key === query.trim().toUpperCase());
  if (byKey.length > 0) return { items: byKey, mode: 'all' as const };
  const digits = query.replace(/[\s./-]/g, '');
  if (persons || /^\d{6,}$/.test(digits)) {
    const items = all.filter((item) => (persons ? item.key === PERSON_KEY : item.key.startsWith(digits.slice(0, 8))));
    return { items, mode: 'all' as const };
  }
  return searchItems(
    all,
    query,
    (item) => {
      let text = creditorTextCache.get(item);
      if (text === undefined) {
        text = prepareSearchText([...item.names, item.key].join(' '));
        creditorTextCache.set(item, text);
      }
      return text;
    },
    { allowPartial },
  );
}

const creditorOptions = (items: readonly CreditorName[]) =>
  items.slice(0, 15).map((item) => ({ code: item.key, name: displayName(item) }));

const NO_PERSONS = 'Pessoa física só é guardada pelo nome nas diárias.';

/**
 * Um credor só. Mais de um possível devolve as opções: nunca escolhe pelo modelo. Nome que não
 * é o do credor letra por letra vem com aviso: "MARIA SOUZA" pode achar outra pessoa.
 */
async function requireCreditor(reference: NotesReference, query: string): Promise<{ creditor: CreditorName; warnings: string[] }> {
  const all = await loadCreditorNames(reference.stamp);
  const { items, mode } = matchCreditors(all, query, true);
  const wanted = prepareSearchText(query);
  const exact = items.filter((item) =>
    item.names.some((name) => prepareSearchText(name) === wanted || prepareSearchText(withoutCpf(name)) === wanted),
  );
  if (exact.length === 1) return { creditor: exact[0]!, warnings: [] };
  if (items.length === 1 && mode === 'all') {
    const creditor = items[0]!;
    const byCode = creditor.key === PERSON_KEY || creditor.key === query.trim().toUpperCase() || /^[\d\s./-]+$/.test(query);
    return {
      creditor,
      warnings: byCode
        ? []
        : [`O único credor que corresponde a "${query}" é "${displayName(creditor)}" (${creditor.key}). Confirme que é o procurado e diga o nome dele na resposta.`],
    };
  }
  if (items.length === 0) throw new FilterError(`Nenhum credor corresponde a "${query}". ${NO_PERSONS}`);
  throw new FilterError(
    mode === 'partial'
      ? `Nenhum credor contém todos os termos de "${query}"; veja os parecidos. ${NO_PERSONS}`
      : `${items.length} credores correspondem a "${query}". Repita com o código (raiz do CNPJ ou "PF-…") de um deles.`,
    creditorOptions(items),
  );
}

const groupText = (group: string) => CREDITOR_GROUP_LABELS[group as CreditorGroup] ?? group;

const amounts = (row: { committed: number; liquidated: number; paid: number }) => ({
  committed: round2(row.committed),
  liquidated: round2(row.liquidated),
  paid: round2(row.paid),
});

/** O portal não atualiza todos os empenhos antigos: o saldo deles é pista, não dívida. */
const payableWarnings = (year: number | null, latestYear: number) =>
  year != null && year < latestYear
    ? [`O liquidado e não pago de empenhos anteriores a ${latestYear} é "a confirmar": o portal não atualiza todos. Não o apresente como dívida certa.`]
    : [];

export async function queryCreditorRanking(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const reference = await requireNotes();
  const year = requireYear(yearArg(args), reference.years);
  const organizationQuery = textArg(args, 'organization');
  const organization = organizationQuery ? requireNoteOrganization(organizationQuery, reference.organizationNames) : null;
  const elementQuery = textArg(args, 'element');
  const element = elementQuery ? requireElement(elementQuery) : null;
  const group = choiceArg(args, 'creditorGroup', CREDITOR_GROUPS) ?? null;
  const situation = choiceArg(args, 'situation', CREDITOR_SITUATIONS) ?? null;
  if (situation === 'novos' && (year ?? reference.latestYear) === reference.years[0]) {
    throw new FilterError(`${reference.years[0]} é o primeiro ano coletado: não dá para saber quem era novo.`);
  }
  const sort = choiceArg(args, 'sortBy', CREDITOR_SORTS) ?? 'paid';
  if (year != null && sort === 'priorPayable') {
    throw new FilterError('priorPayable é o saldo dos anos anteriores ao recorte: só existe sem year.');
  }
  const search = textArg(args, 'search');
  const found = search ? matchCreditors(await loadCreditorNames(reference.stamp), search, true) : null;
  if (found && (found.mode === 'partial' || found.items.length === 0)) {
    throw new FilterError(
      `Nenhum credor contém todos os termos de "${search}". ${found.items.length > 0 ? 'Veja os parecidos. ' : ''}${NO_PERSONS}`,
      creditorOptions(found.items),
    );
  }
  const hidePublicBodies = flagArg(args, 'hidePublicBodies');
  const pageSize = limitArg(args, 10, 40);
  const list = await loadCreditors({
    organization: organization?.code ?? null,
    year,
    group,
    element,
    hidePublicBodies,
    situation,
    search: '',
    keys: found ? new Set(found.items.map((item) => item.key)) : null,
    sort,
    page: pageArg(args),
    pageSize,
  });
  pageArg(args, list.pageCount);
  const { comparison, payableYear, totals } = list;
  const present = (row: CreditorRow) => ({
    creditor: nameOf(row),
    cnpjRoot: row.key,
    notes: row.noteCount,
    ...amounts(row),
    payable: round2(row.payable),
    ...(year == null ? { priorPayable: round2(row.priorPayable) } : {}),
    ...(row.publicBody ? { publicBody: true } : {}),
    mainElement: elementText(row.topElementCode),
    mainOrganization: organizationText(row.topOrganizationCode, reference.organizationNames),
    organizations: row.organizationCount,
    years: `${row.firstYear}–${row.lastYear}`,
    ...(comparison ? { committedInPeriod: round2(row.current), committedInPreviousPeriod: round2(row.previous) } : {}),
  });
  return {
    data: {
      collectedAt: collectedDay(reference),
      applied: {
        year: year ?? `todos (${reference.years.join(', ')})`,
        organization: organization ? organizationText(organization.code, reference.organizationNames) : undefined,
        element: element ? elementText(element) : undefined,
        creditorGroup: group ? groupText(group) : undefined,
        situation: situation ?? undefined,
        hidePublicBodies: hidePublicBodies || undefined,
        search,
      },
      note: `${NOTES_NOTE} ${PERSONS_NOTE} O ano é o do empenho. payable = liquidado e não pago dos empenhos de ${payableYear}${year == null ? '; priorPayable = o mesmo de anos anteriores, que o portal não atualiza por completo: não é dívida certa' : '. O saldo de anos anteriores só aparece sem year'}.`,
      ...warningsField(payableWarnings(year, reference.latestYear)),
      ...(comparison
        ? {
            comparison: `committedInPeriod é o empenhado de ${comparison.year} e committedInPreviousPeriod o de ${comparison.previousYear}${comparison.until ? `, ambos de janeiro até ${comparison.until.split('-').reverse().join('/')}` : ''}.`,
          }
        : {}),
      totals: {
        creditors: totals.creditors,
        notes: totals.noteCount,
        ...amounts(totals),
        payable: round2(totals.payable),
        ...(year == null ? { priorPayable: round2(totals.priorPayable) } : {}),
      },
      ...(list.overview.concentration != null && !search
        ? { top10SharePctOfPaid: round2(list.overview.concentration) }
        : {}),
      ...pagingField(list.page, list.pageCount, pageSize),
      creditors: list.rows.map(present),
    },
    summary: plural(list.matched, 'credor', 'credores'),
  };
}

export async function getCreditorProfile(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const reference = await requireNotes();
  const query = textArg(args, 'creditor');
  if (!query) throw new FilterError('Informe o nome ou o CNPJ do credor.');
  const { creditor: found, warnings } = await requireCreditor(reference, query);
  const { key } = found;
  const year = requireYear(yearArg(args), reference.years);
  const detail = await loadCreditorDetail(key, year);
  if (!detail) throw new FilterError(`Nenhum credor corresponde a "${query}".`);
  if (year != null && detail.year !== year) {
    throw new FilterError(
      `${nameOf(detail.creditor)} não tem empenho em ${year}. Anos com empenho: ${detail.byYear.map((row) => row.year).join(', ')}.`,
    );
  }
  const { creditor } = detail;
  const name = nameOf(creditor);
  return {
    data: {
      collectedAt: collectedDay(reference),
      applied: { creditor: name, year: year ?? 'todos os anos do empenho' },
      ...warningsField([...warnings, ...payableWarnings(year, detail.latestYear)]),
      note: `${NOTES_NOTE}${key === PERSON_KEY || isNamedPerson(key) ? ` ${PERSONS_NOTE}` : ''} Para as notas uma a uma: query_expense_notes com creditor "${key}". Para os contratos: get_supplier_profile com o nome em contractSuppliers.`,
      creditor: name,
      cnpjRoot: key,
      documents: detail.documents.slice(0, 20).map(formatDocument),
      ...(detail.names.length > 1 ? { otherSpellings: detail.names.slice(1, 8).map(withoutCpf) } : {}),
      ...(creditor.publicBody ? { publicBody: true } : {}),
      totals: {
        notes: creditor.noteCount,
        ...amounts(creditor),
        [`payableOf${detail.payableYear}`]: round2(creditor.payable),
        // Com um ano escolhido, os anteriores ficam fora do recorte: zero seria falso.
        ...(year == null ? { priorPayableToConfirm: round2(creditor.priorPayable) } : {}),
      },
      byYear: detail.byYear.map((row) => ({ year: row.year, notes: row.noteCount, ...amounts(row) })),
      byOrganization: detail.organizations.slice(0, 20).map((row) => ({
        organization: organizationText(row.code, reference.organizationNames),
        notes: row.noteCount,
        ...amounts(row),
      })),
      byElement: detail.elements.slice(0, 20).map((row) => ({ element: elementText(row.code), notes: row.noteCount, ...amounts(row) })),
      classes: detail.classes.slice(0, 10).map((row) => ({ class: row.name, notes: row.noteCount, committed: round2(row.committed) })),
      contractSuppliers: detail.contractSuppliers.map((row) => ({
        name: withoutCpf(row.name),
        contracts: row.contractCount,
        contractValue: round2(row.contractValue),
        ...(year != null ? { [`contractsOf${year}`]: row.yearCount, [`contractValueOf${year}`]: round2(row.yearValue) } : {}),
      })),
    },
    summary: `${clip(name, 60)}: ${plural(creditor.noteCount, 'empenho', 'empenhos')}`,
  };
}

// ── Notas ────────────────────────────────────────────────────────────────────

function dateArg(args: Args, key: string): string | null {
  const value = textArg(args, key);
  if (value === undefined) return null;
  const [, day, month, year] = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value) ?? [];
  const iso = year ? `${year}-${month}-${day}` : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(Date.parse(iso))) {
    throw new FilterError(`Data inválida em ${key}: "${value}". Use aaaa-mm-dd.`);
  }
  return iso;
}

/** Liquidações e pagamentos são lidos nota a nota; enquanto faltar parte, a soma é menor que a real. */
function coverageWarning(stage: NoteStage, coverage: NoteCoverage | null, wholeState: boolean): string[] {
  if (!coverage || coverage.pendingNotes === 0) return [];
  const many = STAGE_LABELS[stage][1];
  const share = coverage.share == null ? '' : ` Já foram lidos ${round2(coverage.share)}% do valor${wholeState ? ' do Estado' : ''} no período.`;
  return [
    `Lista de ${many} incompleta: ${plural(coverage.pendingNotes, 'empenho ainda tem', 'empenhos ainda têm')} ${many} por ler.${share} Para o total pago ou liquidado, use stage=empenho, que está completo.`,
  ];
}

function groupLabel(dimension: NoteDimension, key: string, labels: GroupLabels): string {
  switch (dimension) {
    case 'organization':
      return organizationText(key, labels.reference.organizationNames);
    case 'unit':
      return `${key} — ${labels.units.get(key) ?? 'Unidade não identificada'}`;
    case 'creditor':
      return labels.creditors.get(key) ?? key;
    case 'creditorGroup':
      return groupText(key);
    case 'element':
      return elementText(key);
    case 'source':
      return `${key} — ${sourceText(key, labels.year, labels.reference.latestYear)}`;
    case 'function':
      return formatFunctionLabel(key);
    case 'subfunction': {
      const [functionCode, code] = key.split('/');
      return formatSubfunctionLabel(code!, functionCode);
    }
    default:
      return key;
  }
}

interface GroupLabels {
  reference: NotesReference;
  year: number;
  units: Map<string, string>;
  creditors: Map<string, string>;
}

export async function queryExpenseNotes(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const reference = await requireNotes();
  const { years, organizationNames, stamp } = reference;
  const stage = choiceArg(args, 'stage', NOTE_STAGES) ?? 'empenho';
  const applied: Record<string, unknown> = { stage };

  const creditorQuery = textArg(args, 'creditor');
  const match = creditorQuery ? await requireCreditor(reference, creditorQuery) : null;
  const creditor = match?.creditor ?? null;
  const dateFrom = dateArg(args, 'dateFrom');
  const dateTo = dateArg(args, 'dateTo');
  const commitmentYear = requireYear(yearArg(args, 'commitmentYear'), years);
  const requestedYear = requireYear(yearArg(args), years);
  // Um recorte que já limita o tempo ou o credor não precisa do ano da tela.
  const allYears =
    requestedYear == null && (flagArg(args, 'allYears') || Boolean(creditor || dateFrom || dateTo || commitmentYear));
  const screenYear = await source.defaultYear();
  const year = allYears
    ? null
    : (requestedYear ?? (screenYear != null && years.includes(screenYear) ? screenYear : reference.latestYear));
  applied.year = year ?? `todos (${years.join(', ')})`;
  if (commitmentYear) applied.commitmentYear = commitmentYear;
  if (creditor) applied.creditor = `${displayName(creditor)} (${creditor.key})`;
  if (dateFrom || dateTo) applied.dates = `${dateFrom ?? 'início'} a ${dateTo ?? 'hoje'}`;

  const month = numberArg(args, 'month');
  if (month !== undefined && !(Number.isInteger(month) && month >= 1 && month <= 12)) throw new FilterError('month vai de 1 a 12.');
  if (month) applied.month = month;

  const catalog = await loadNotesCatalog(stamp);
  let organization: string | null = null;
  let units = catalog.units.map((unit) => ({ code: `${unit.organizationCode}/${unit.unitCode}`, name: unit.name }));
  const organizationQuery = textArg(args, 'organization');
  if (organizationQuery) {
    organization = requireNoteOrganization(organizationQuery, organizationNames).code;
    units = units.filter((unit) => unit.code.startsWith(`${organization}/`));
    applied.organization = organizationText(organization, organizationNames);
  }
  const unitQuery = textArg(args, 'unit');
  let unit: NoteQuery['unit'] = null;
  if (unitQuery) {
    const match = requireUnit(unitQuery, units);
    const [organizationCode, unitCode] = match.code.split('/') as [string, string];
    unit = { organizationCode, unitCode };
    applied.unit = `${match.code} — ${match.name}`;
  }
  const elementQuery = textArg(args, 'element');
  const element = elementQuery ? requireElement(elementQuery) : null;
  if (element) applied.element = elementText(element);
  const sourceQuery = textArg(args, 'source');
  let sources: string[] | null = null;
  if (sourceQuery) {
    const entities = catalog.sources.map((item) => ({ code: item.code, name: sourceText(item.code, item.year, reference.latestYear) }));
    const match = matchCodes('fonte de recurso', sourceQuery, entities, SOURCE_ALIASES);
    sources = [...match.codes];
    applied.source = match.labels.slice(0, 12);
  }
  const functionQuery = textArg(args, 'functionName');
  const functionCode = functionQuery
    ? requireEntity('função', functionQuery, Object.entries(FUNCTIONS).map(([code, name]) => ({ code, name }))).code
    : null;
  if (functionCode) applied.function = formatFunctionLabel(functionCode);
  const subfunctionQuery = textArg(args, 'subfunction');
  let subfunctionCode: string | null = null;
  if (subfunctionQuery) {
    const catalogs = functionCode ? [SUBFUNCTIONS_BY_FUNCTION[functionCode] ?? {}] : Object.values(SUBFUNCTIONS_BY_FUNCTION);
    const entities = new Map(catalogs.flatMap((items) => Object.entries(items)).map(([code, name]) => [code, { code, name }]));
    subfunctionCode = requireEntity('subfunção', subfunctionQuery, [...entities.values()]).code;
    applied.subfunction = formatSubfunctionLabel(subfunctionCode, functionCode ?? undefined);
  }
  const group = choiceArg(args, 'creditorGroup', CREDITOR_GROUPS) ?? null;
  if (group) applied.creditorGroup = groupText(group);
  const balance = choiceArg(args, 'balance', NOTE_BALANCES) ?? null;
  if (balance) applied.balance = balance;
  const minValue = numberArg(args, 'minValue') ?? null;
  const maxValue = numberArg(args, 'maxValue') ?? null;
  if (minValue != null || maxValue != null) applied.value = { min: minValue ?? undefined, max: maxValue ?? undefined };
  const search = textArg(args, 'query') ?? '';
  if (search) applied.text = search;

  const dimension = choiceArg(args, 'groupBy', NOTE_DIMENSIONS);
  const query: NoteQuery = {
    stage,
    year,
    allYears,
    commitmentYear,
    month: month ?? null,
    organization,
    unit,
    group,
    creditor: creditor?.key ?? null,
    element,
    sources,
    functionCode,
    subfunctionCode,
    dateFrom,
    dateTo,
    minValue,
    maxValue,
    balance,
    search,
    sort: choiceArg(args, 'sortBy', ['valor', 'data'] as const) ?? 'valor',
    ascending: orderArg(args) === 'asc',
    // Com agrupamento, a página é a dos grupos, e as notas viram só uma amostra.
    page: dimension ? 1 : pageArg(args),
    pageSize: dimension ? 5 : limitArg(args, 15, 40),
    skipBreakdowns: true,
  };
  const [list, groups, names] = await Promise.all([
    loadNotes(query),
    dimension ? loadNoteGroups(query, dimension) : null,
    dimension === 'creditor' ? loadCreditorNames(stamp) : null,
  ]);
  if (!dimension) pageArg(args, list.pageCount);

  const { totals } = list;
  const isCommitment = stage === 'empenho';
  const { rows: groupsOnPage, ...groupPaging } = groups
    ? paged(args, groups, dimension === 'month' ? 36 : 20, 60)
    : { rows: [] };
  const labels: GroupLabels = {
    reference,
    year: year ?? reference.latestYear,
    units: new Map(units.map((item) => [item.code, item.name])),
    creditors: new Map((names ?? []).map((item) => [item.key, `${displayName(item)} (${item.key})`])),
  };
  const warnings = [...(match?.warnings ?? []), ...coverageWarning(stage, list.coverage, !creditor)];
  if (isCommitment && (totals.liquidated ?? 0) - (totals.paid ?? 0) > 0.005) {
    warnings.push(...payableWarnings(year ?? commitmentYear ?? reference.years[0]!, reference.latestYear));
  }
  if (totals.count === 0) {
    warnings.push('Nenhuma nota neste recorte. Tente menos termos, sinônimos com "|", outro ano ou allYears.');
  }
  return {
    data: {
      collectedAt: collectedDay(reference),
      applied,
      ...warningsField(warnings),
      note: `${NOTES_NOTE} ${
        isCommitment
          ? 'O ano é o do empenho: liquidado e pago são tudo o que já saiu desses empenhos, em qualquer ano.'
          : 'O ano é o da própria nota: inclui restos a pagar de empenhos de anos anteriores.'
      }`,
      totals: {
        notes: totals.count,
        [isCommitment ? 'committed' : 'value']: round2(totals.value),
        ...(isCommitment
          ? {
              liquidated: round2(totals.liquidated ?? 0),
              paid: round2(totals.paid ?? 0),
              toLiquidate: round2(totals.value - (totals.liquidated ?? 0)),
              toPay: round2((totals.liquidated ?? 0) - (totals.paid ?? 0)),
            }
          : {}),
        creditors: totals.creditors,
        largest: round2(totals.largest),
      },
      ...(groups && dimension
        ? {
            groupBy: dimension,
            totalGroups: groups.length,
            ...groupPaging,
            groups: groupsOnPage.map((row) => ({
              key: groupLabel(dimension, row.key, labels),
              notes: row.count,
              [isCommitment ? 'committed' : 'value']: round2(row.value),
              ...(isCommitment ? { liquidated: round2(row.liquidated ?? 0), paid: round2(row.paid ?? 0) } : {}),
              ...(dimension !== 'creditor' && !creditor ? { creditors: row.creditors } : {}),
            })),
          }
        : pagingField(list.page, list.pageCount, list.pageSize)),
      [dimension ? 'largestNotes' : 'notes']: list.rows.map((row) => ({
        id: row.noteId,
        number: row.number,
        ...(isCommitment ? {} : { commitment: `${row.noteNumber}/${row.noteYear}` }),
        date: row.date,
        ...(isCommitment ? amounts(row) : { value: round2(row.value) }),
        creditor: nameOf({ key: row.creditorKey, name: row.creditorName }),
        cnpj: row.creditorDocument ? formatDocument(row.creditorDocument) : null,
        organization: organizationText(row.organizationCode, organizationNames),
        ...(unit ? {} : { unit: row.unitName }),
        element: elementText(elementOf(row.nature)),
        source: row.source,
        history: historyOf(row.history, 180),
      })),
    },
    summary: `${plural(totals.count, ...STAGE_LABELS[stage])}${year ? ` de ${year}` : ''}`,
  };
}

/** "2026-7216070184", "7216070184/2026", "7216070184" com o ano à parte ou a chave de uma linha. */
export function parseNoteReference(value: string, year: number | null): { number: string; year: number | null; id?: string } | null {
  const text = value.split('|')[0]!.replace(/\s+/g, '');
  const byId = /^(20\d{2})-(\d+)$/.exec(text);
  if (byId) return { number: byId[2]!, year: Number(byId[1]), id: text };
  const withYear = /^(\d+)\/(20\d{2})$/.exec(text);
  if (withYear) return { number: withYear[1]!, year: Number(withYear[2]) };
  const digits = text.replace(/\D/g, '');
  return digits ? { number: digits, year } : null;
}

export async function getExpenseNote(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const reference = await requireNotes();
  const raw = textArg(args, 'number');
  const wanted = raw ? parseNoteReference(raw, requireYear(yearArg(args), reference.years)) : null;
  if (!wanted) throw new FilterError('Informe o número da nota.');
  // O id é de um empenho só. Procurar pelo número dele acharia também as liquidações e os
  // pagamentos de outros: cada tipo de nota tem a sua sequência, e elas se cruzam.
  const direct = wanted.id ? await loadNoteDetail(wanted.id) : null;
  const stage = choiceArg(args, 'stage', NOTE_STAGES);
  const matches = direct
    ? []
    : (await findNotesByNumber(wanted.number, wanted.year)).filter((match) => !stage || match.stage === stage);
  const inYear = wanted.year ? ` em ${wanted.year}` : '';
  if (!direct && matches.length === 0) {
    throw new FilterError(
      `Nenhuma nota com o número ${wanted.number}${inYear}. Confira o número e o ano, ou procure com query_expense_notes. Liquidações e pagamentos recentes podem ainda não ter sido lidos.`,
    );
  }
  const ids = [...new Set(matches.map((match) => match.noteId))];
  // Um número pode estar em cada um dos três tipos, em cada ano coletado.
  const details = direct ? [direct] : await Promise.all(ids.slice(0, 24).map(loadNoteDetail));
  if (ids.length > 1) {
    const byId = new Map(details.flatMap((detail) => (detail ? [[detail.note.id, detail] as const] : [])));
    return {
      data: {
        note: `O número ${wanted.number} aparece em ${ids.length} empenhos${inYear}: empenho, liquidação e pagamento têm numeração própria, que se repete entre os anos. Escolha pelo tipo, credor ou data e repita com o id em "number"; na dúvida, pergunte ao usuário.`,
        options: matches.flatMap((match) => {
          const detail = byId.get(match.noteId);
          if (!detail) return [];
          return {
            id: match.noteId,
            foundAs: STAGE_LABELS[match.stage][0],
            date: match.date,
            value: round2(match.value),
            creditor: nameOf({ key: detail.note.creditorKey, name: detail.note.creditorName }),
            organization: organizationText(detail.note.organizationCode, reference.organizationNames),
            history: historyOf(detail.note.history, 120),
          };
        }),
      },
      summary: `${ids.length} notas com o número ${wanted.number}`,
    };
  }
  const detail = details[0];
  if (!detail) throw new FilterError(`Nenhuma nota com o número ${wanted.number}${inYear}.`);

  const { note } = detail;
  const nature = parseExpenseAccount(note.nature.replace(/^(\d)(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1 $2 $3 $4 $5 $6'));
  const foundAs = matches.every((match) => match.stage !== 'empenho') ? matches : [];
  const isPerson = note.creditorKey === PERSON_KEY;
  // As duas listas andam juntas: a mais curta só termina antes.
  const pageSize = limitArg(args, 50, 80);
  const pageCount = Math.max(1, Math.ceil(Math.max(detail.liquidations.length, detail.payments.length) / pageSize));
  const page = pageArg(args, pageCount);
  const onPage = <T>(rows: readonly T[]) => rows.slice((page - 1) * pageSize, page * pageSize);
  return {
    data: {
      collectedAt: collectedDay(reference),
      ...warningsField([
        ...(detail.liquidationsPending ? ['Há liquidações deste empenho ainda não lidas: a lista está incompleta, o total liquidado está certo.'] : []),
        ...(detail.paymentsPending ? ['Há pagamentos deste empenho ainda não lidos: a lista está incompleta, o total pago está certo.'] : []),
        ...(!note.history ? ['O histórico não é guardado quando pode citar pessoas físicas, ou o portal não o publicou.'] : []),
      ]),
      ...(foundAs.length > 0
        ? {
            foundAs: foundAs.map((match) => ({ type: STAGE_LABELS[match.stage][0], number: match.number, date: match.date, value: round2(match.value) })),
          }
        : {}),
      commitment: {
        id: note.id,
        number: note.number,
        year: note.year,
        date: note.issuedAt,
        organization: organizationText(note.organizationCode, reference.organizationNames),
        unit: `${note.unitCode} — ${note.unitName}`,
        creditor: isPerson ? PERSON_LABEL : nameOf({ key: note.creditorKey, name: note.creditorName }),
        cnpj: note.creditorDocument ? formatDocument(note.creditorDocument) : null,
        creditorClass: note.creditorClass,
        creditorGroup: groupText(note.creditorGroup),
        reason: note.reason,
        history: note.history && withoutCpf(note.history),
        nature: note.nature,
        ...(nature
          ? {
              category: formatCategoryLabel(nature.categoryCode),
              expenseGroup: formatGroupLabel(nature.groupCode),
              modality: formatModalityLabel(nature.modalityCode),
            }
          : {}),
        element: elementText(elementOf(note.nature)),
        source: `${note.source} — ${sourceText(note.source, note.year, reference.latestYear)}`,
        function: formatFunctionLabel(note.functionCode),
        subfunction: formatSubfunctionLabel(note.subfunctionCode, note.functionCode),
      },
      values: {
        original: round2(note.original),
        complemented: round2(note.complemented),
        cancelled: round2(note.cancelled),
        ...amounts(note),
        toLiquidate: round2(note.committed - note.liquidated),
        toPay: round2(note.liquidated - note.paid),
      },
      liquidationCount: detail.liquidations.length,
      paymentCount: detail.payments.length,
      ...pagingField(page, pageCount, pageSize),
      liquidations: onPage(detail.liquidations).map((row) => ({ number: row.number, date: row.date, value: round2(row.value), ...(row.history ? { history: historyOf(row.history, 260) } : {}) })),
      payments: onPage(detail.payments).map((row) => ({ number: row.number, date: row.date, value: round2(row.value) })),
    },
    summary: `Empenho ${note.number}/${note.year}: ${plural(detail.liquidations.length, 'liquidação', 'liquidações')}, ${plural(detail.payments.length, 'pagamento', 'pagamentos')}`,
  };
}

// ── Busca geral ──────────────────────────────────────────────────────────────

const TOP = 5;

export async function searchCreditorDomain(query: string) {
  const reference = await loadNotesReference();
  if (!reference) return null;
  const { items } = matchCreditors(await loadCreditorNames(reference.stamp), query, false);
  if (items.length === 0) return null;
  return {
    next: 'get_creditor_profile',
    years: 'todos',
    total: items.length,
    top: items.slice(0, TOP).map((item) => ({
      creditor: displayName(item),
      cnpjRoot: item.key,
      notes: item.noteCount,
      committed: round2(item.committed),
      paid: round2(item.paid),
      years: `${item.firstYear}–${item.lastYear}`,
    })),
  };
}

/** Um número longo procura a nota em todos os anos; o resto, o histórico dos empenhos de um ano. */
export async function searchNotesDomain(query: string, year: number | null) {
  const reference = await loadNotesReference();
  if (!reference) return null;
  const wanted = /^[\d\s/|-]{7,}$/.test(query) ? parseNoteReference(query, null) : null;
  if (wanted) {
    const matches = await findNotesByNumber(wanted.number, wanted.year);
    if (matches.length > 0) {
      return {
        next: 'get_expense_note',
        total: matches.length,
        top: matches.slice(0, 10).map((match) => ({ id: match.noteId, type: STAGE_LABELS[match.stage][0], date: match.date, value: round2(match.value) })),
      };
    }
  }
  const scoped = year != null && reference.years.includes(year) ? year : reference.latestYear;
  const list = await loadNotes({
    stage: 'empenho', year: scoped, month: null, organization: null, group: null, creditor: null, element: null,
    search: query, sort: 'valor', page: 1, pageSize: TOP, skipBreakdowns: true,
  });
  if (list.totals.count === 0) return null;
  return {
    next: 'query_expense_notes',
    year: scoped,
    total: list.totals.count,
    committed: round2(list.totals.value),
    paid: round2(list.totals.paid ?? 0),
    top: list.rows.map((row) => ({
      id: row.noteId,
      date: row.date,
      creditor: nameOf({ key: row.creditorKey, name: row.creditorName }),
      organization: organizationText(row.organizationCode, reference.organizationNames),
      committed: round2(row.committed),
      paid: round2(row.paid),
      history: historyOf(row.history, 140),
    })),
  };
}
