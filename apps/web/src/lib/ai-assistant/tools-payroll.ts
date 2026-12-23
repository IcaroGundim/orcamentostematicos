/** Consultas do assistente sobre a folha: detalhe, entradas e saídas, previdência e outros Poderes. */

import type { AssistantDataSource } from './data-sources';
import { FilterError, round2 } from './execution-query';
import type { ToolExecutionOutput } from './harness';
import {
  NO_INFO,
  bondDetails, careersSql, monthsOf, organizationsIn, parquet, payrollFiles, peopleOf, powerBranches, powersRowsSql, query, quote,
  stateRowsSql, sumPayroll, valuesOf,
  type PayrollFiles, type PayrollGroupRow,
} from './payroll-store';
import {
  CONTRACT_TYPES, MOVEMENT_GROUPS, PAYROLL_GROUPS, PAYROLL_SORTS, PAYROLL_TYPES, PENSION_SEGMENTS, POWERS_GROUPS, POWER_CODES, SEGMENTS, SITUATIONS,
} from './payroll-options';
import { prepareSearchText, resolveEntity, searchItems } from './text-search';
import { choiceArg, flagArg, limitArg, numberArg, orderArg, paged, plural, textArg, yearArg, type Args } from './tool-args';

const SOURCE = 'Portal da Transparência, base detalhada do projeto folha-acre';
const isPayItem = (dimension: string) => dimension === 'payItem' || dimension === 'payItemGroup';
const monthName = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;

// ── Período ──────────────────────────────────────────────────────────────────

/** Um mês, os meses de um ano ou tudo. Mês pedido que não existe vira erro, nunca outro mês. */
export function pickMonths(available: readonly string[], args: Args, everyMonth: boolean): string[] {
  const year = yearArg(args);
  const month = numberArg(args, 'month');
  const matching = available.filter(
    (item) => (year === undefined || item.startsWith(`${year}-`)) && (month === undefined || Number(item.slice(5)) === month),
  );
  if (matching.length === 0) {
    throw new FilterError(`Não há folha detalhada para esse período. Meses disponíveis: ${available.map(monthName).join(', ')}.`);
  }
  return everyMonth && month === undefined ? matching : matching.slice(-1);
}

// ── Filtros: o texto do modelo vira valores que existem na base ──────────────

async function organizationFilter(files: PayrollFiles, months: readonly string[], text: string) {
  const entities = await organizationsIn(files, months);
  const match = resolveEntity(text, entities);
  if (match.status === 'found') return match.entity;
  throw new FilterError(
    match.status === 'ambiguous'
      ? `"${text}" serve para mais de um órgão da folha. Escolha um pela sigla.`
      : `Não achei o órgão "${text}" na folha. Use a sigla (ex.: SEE, SESACRE); o código do orçamento não existe nesta base.`,
    match.candidates.map(({ code, name }) => ({ code, name })),
  );
}

/** Pessoa pelo nome ou pela matrícula, em qualquer mês da base. */
async function personFilter(files: PayrollFiles, text: string, powers = false): Promise<string[]> {
  const all = await peopleOf(files, powers);
  // Matrícula vale inteira: "123" não pode trazer também a 1234.
  const id = text.replace(/^matr[ií]cula\s*/i, '').trim().toLowerCase();
  const exact = all.filter((name) => name.split(' — matrícula ').at(-1)!.toLowerCase() === id);
  if (exact.length > 0) return exact;
  const found = searchItems(all, text, prepareSearchText);
  if (found.mode !== 'all' || found.items.length === 0) {
    throw new FilterError(
      `Ninguém com "${text}" ${powers ? 'na folha dos outros Poderes. Os servidores do Executivo estão em get_payroll' : 'na folha do Executivo. ALEAC, MPAC, TCE-AC e TJAC estão em get_powers_payroll'}. Confira a grafia ou use só parte do nome.`,
      found.items.slice(0, 12).map((name) => ({ name })),
    );
  }
  if (found.items.length > 200) {
    const plain = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const same = found.items.filter((name) => plain(name.split(' — matrícula ')[0]!) === plain(text));
    if (same.length > 0) return same;
  }
  if (found.items.length > 200) throw new FilterError(`"${text}" serve para ${found.items.length} pessoas. Use mais um nome ou a matrícula.`);
  return found.items;
}

async function textFilter(files: PayrollFiles, rowsSql: string, dimension: string, text: string): Promise<string[]> {
  const values = await valuesOf(files, rowsSql, dimension);
  const found = searchItems(values, text, prepareSearchText);
  if (found.mode === 'all' && found.items.length > 0) return found.items;
  throw new FilterError(`Nada com "${text}" neste período.`, found.items.slice(0, 12).map((name) => ({ name })));
}

const inList = (dimension: string, values: readonly string[]) => `${dimension} IN (${values.map(quote).join(', ')})`;
const listed = (values: readonly string[]) =>
  values.length > 15 ? [...values.slice(0, 15), `… e mais ${values.length - 15}`] : values;

// ── Apresentação ─────────────────────────────────────────────────────────────

const present = (row: PayrollGroupRow, byPayItem: boolean) => ({
  people: row.people,
  bonds: row.bonds,
  ...(byPayItem
    ? { credits: round2(row.gross), discounts: round2(row.deductions) }
    : { gross: round2(row.gross), deductions: round2(row.deductions), net: round2(row.gross - row.deductions) }),
  ...(row.average === null || row.people < 2 ? {} : { average: round2(row.average), median: round2(row.median ?? 0) }),
});

function sortRows(rows: PayrollGroupRow[], args: Args, monthIndex: number) {
  if (monthIndex >= 0) {
    return rows.sort(
      (a, b) =>
        a.keys[monthIndex]!.localeCompare(b.keys[monthIndex]!) ||
        b.gross + b.deductions - a.gross - a.deductions,
    );
  }
  const sortBy = choiceArg(args, 'sortBy', PAYROLL_SORTS) ?? 'gross';
  const direction = orderArg(args) === 'asc' ? -1 : 1;
  const measure = (row: PayrollGroupRow) =>
    sortBy === 'people' ? row.people
    : sortBy === 'average' ? (row.average ?? 0)
    : sortBy === 'deductions' ? row.deductions
    : row.kind === 'D' ? row.deductions
    : row.gross;
  return rows.sort((a, b) => direction * (measure(b) - measure(a)));
}

/** Total e grupos de um recorte, na mesma forma para as duas folhas. */
async function summarize(
  files: PayrollFiles,
  rowsSql: string,
  where: string[],
  dimensions: string[],
  args: Args,
  byPayItem: boolean,
  perMonthNormal: boolean,
) {
  const total = (await sumPayroll(files, rowsSql, where, [], false))[0];
  if (!total) throw new FilterError('Nenhum pagamento com esses filtros neste período.');
  const totals = { ...present(total, byPayItem), ...(perMonthNormal ? { normalPayrollGross: round2(total.normal) } : {}) };
  if (dimensions.length === 0) return { totals };

  const monthIndex = dimensions.indexOf('month');
  const rows = sortRows(await sumPayroll(files, rowsSql, where, dimensions, dimensions.some(isPayItem)), args, monthIndex);
  const { rows: groupsOnPage, ...paging } = paged(args, rows, monthIndex >= 0 ? 60 : 20, 120);
  return {
    totals,
    totalGroups: rows.length,
    ...paging,
    groups: groupsOnPage.map((row) => ({
      ...Object.fromEntries(dimensions.map((dimension, i) => [dimension, row.keys[i]])),
      ...(row.kind ? { kind: row.kind === 'D' ? 'desconto' : 'crédito' } : {}),
      ...present(row, byPayItem),
      ...(perMonthNormal && monthIndex >= 0 ? { normalPayrollGross: round2(row.normal) } : {}),
    })),
  };
}

function dimensionsArg<T extends string>(args: Args, allowed: readonly T[]): T[] {
  const first = choiceArg(args, 'groupBy', allowed);
  const second = choiceArg(args, 'thenBy', allowed);
  if (first && first === second) throw new FilterError('groupBy e thenBy precisam ser diferentes.');
  return [first, second].filter((item): item is T => item !== undefined);
}

// ── Folha do Executivo ───────────────────────────────────────────────────────

export async function getPayroll(source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const files = await payrollFiles();
  const summaries = files ? await source.payrollMonths().catch(() => []) : await source.payrollMonths();
  const summaryMonths = summaries.map((item) => `${item.year}-${String(item.month).padStart(2, '0')}`);
  const year = yearArg(args);
  const month = numberArg(args, 'month');
  const onlyInSummary =
    year !== undefined && month !== undefined && !files?.months.includes(`${year}-${String(month).padStart(2, '0')}`) &&
    summaryMonths.includes(`${year}-${String(month).padStart(2, '0')}`);
  if (!files || onlyInSummary) return payrollSummary(source, args, files?.months ?? []);

  const dimensions = dimensionsArg(args, PAYROLL_GROUPS);
  const sumMonths = flagArg(args, 'sumMonths');
  const months = pickMonths(files.months, args, sumMonths || dimensions.includes('month'));
  const payItem = textArg(args, 'payItem');
  const byPayItem = payItem !== undefined || dimensions.some(isPayItem);
  const rowsSql = stateRowsSql(files, months, byPayItem);

  const where: string[] = [];
  const applied: Record<string, unknown> = {};
  const person = textArg(args, 'person');
  const people = person ? await personFilter(files, person) : [];
  if (person) {
    const present = await monthsOf(files, people);
    if (!present.some((item) => months.includes(item))) {
      throw new FilterError(`${listed(people).join('; ')}: sem pagamento em ${monthName(months.at(-1)!)}. Aparece na folha de ${present.map(monthName).join(', ')}.`);
    }
    where.push(inList('person', people));
    applied.person = listed(people);
  }
  const organization = textArg(args, 'organization');
  if (organization) {
    const { code, name } = await organizationFilter(files, months, organization);
    where.push(inList('organization', [code]));
    applied.organization = `${code} — ${name}`;
  }
  for (const [key, allowed] of [
    ['situation', SITUATIONS], ['contractType', CONTRACT_TYPES], ['payrollType', PAYROLL_TYPES],
  ] as const) {
    const value = choiceArg<string>(args, key, allowed);
    if (!value) continue;
    where.push(inList(key, [value]));
    applied[key] = value;
  }
  for (const key of ['career', 'position', 'workplace'] as const) {
    const value = textArg(args, key);
    if (!value) continue;
    const values = await textFilter(files, stateRowsSql(files, months, false), key, value);
    where.push(inList(key, values));
    applied[key] = listed(values);
  }
  if (payItem) {
    const values = await textFilter(files, rowsSql, 'payItem', payItem);
    where.push(inList('payItem', values));
    applied.payItem = listed(values);
  }

  const result = await summarize(files, rowsSql, where, dimensions, args, byPayItem, !byPayItem);
  const newer = summaryMonths.filter((item) => item > files.months.at(-1)!);
  return {
    data: {
      source: SOURCE,
      period: months.length === 1 ? monthName(months[0]!) : `${monthName(months[0]!)} a ${monthName(months.at(-1)!)} (soma de ${months.length} meses)`,
      applied,
      ...result,
      ...(person ? { bondDetails: await bondDetails(files, months, people) } : {}),
      notes: [
        ...(people.length > 1 ? ['O nome serve para mais de uma pessoa: os totais somam todas. Separe com groupBy person ou use a matrícula.'] : []),
        'people = pessoas distintas; bonds = vínculos. Uma pessoa pode ter mais de um vínculo e aparecer em mais de um grupo ou mês: não some pessoas.',
        byPayItem
          ? 'average e median: por vínculo que recebeu a verba, em cada mês. Créditos e descontos não se somam.'
          : 'average e median: bruto por vínculo em cada mês. O bruto inclui 13º, adiantamento e complementar; normalPayrollGross é só a folha mensal regular, melhor para comparar meses.',
        ...(organization ? ['Aposentados e pensionistas ficam quase todos no ACREPREVID, e não no órgão em que trabalharam.'] : []),
        ...(newer.length > 0 ? [`Já existe resumo, sem este detalhe, de ${newer.map(monthName).join(', ')}: peça year e month.`] : []),
      ],
      availableMonths: `${monthName(files.months[0]!)} a ${monthName(files.months.at(-1)!)}`,
    },
    summary: `Folha de ${monthName(months.at(-1)!)}${months.length > 1 ? ` (${plural(months.length, 'mês', 'meses')})` : ''}: ${
      'groups' in result ? plural(result.totalGroups!, 'grupo', 'grupos') : plural(result.totals.people, 'pessoa', 'pessoas')
    }`,
  };
}

const SUMMARY_DIMENSIONS: Record<string, string> = {
  contractType: 'CONTRACT_TYPE', organization: 'ORGANIZATION', position: 'CAREER',
};

/** Resumo mensal do banco: vale sem a base detalhada, ou para o mês que ela ainda não tem. */
async function payrollSummary(source: AssistantDataSource, args: Args, detailed: readonly string[]): Promise<ToolExecutionOutput> {
  const months = await source.payrollMonths();
  if (months.length === 0) throw new FilterError('Nenhuma folha de pagamento foi coletada até agora.');
  const year = yearArg(args);
  const month = numberArg(args, 'month');
  const chosen = months.find(
    (item) => (year === undefined || item.year === year) && (month === undefined || item.month === month),
  );
  const availableMonths = months.map((item) => `${String(item.month).padStart(2, '0')}/${item.year}`);
  const snapshot = chosen && (await source.payroll(chosen.year, chosen.month));
  if (!snapshot) {
    throw new FilterError(`Não há folha coletada para esse período. Meses disponíveis: ${availableMonths.join(', ')}.`);
  }

  const search = textArg(args, 'organization') ?? textArg(args, 'position');
  const groupBy =
    choiceArg(args, 'groupBy', PAYROLL_GROUPS) ?? (textArg(args, 'organization') ? 'organization' : textArg(args, 'position') ? 'position' : 'contractType');
  const dimension = SUMMARY_DIMENSIONS[groupBy];
  const unsupported = ['person', 'career', 'workplace', 'situation', 'contractType', 'payrollType', 'payItem', 'thenBy', 'sumMonths'].filter(
    (key) => args[key] !== undefined && args[key] !== '' && args[key] !== false,
  );
  if (!dimension || unsupported.length > 0 || (search && groupBy === 'contractType')) {
    throw new FilterError(
      `Deste mês só há o resumo, por organization, position ou contractType, sem outros filtros. ${
        detailed.length > 0 ? `Meses com detalhe: ${monthName(detailed[0]!)} a ${monthName(detailed.at(-1)!)}.` : 'A base detalhada não está disponível agora.'
      }`,
    );
  }
  const all = snapshot.groups
    .filter((group) => group.dimension === dimension)
    .map((group) => ({
      keys: [group.key, ...(group.secondaryKey ? [group.secondaryKey] : [])],
      kind: null,
      people: group.headcount,
      bonds: group.headcount,
      gross: group.grossTotal,
      deductions: group.deductionsTotal,
      normal: 0,
      average: null,
      median: null,
    }));
  const matched = search
    ? searchItems(all, search, (group) => prepareSearchText(group.keys.join(' ')), { allowPartial: false }).items
    : all;
  if (matched.length === 0) throw new FilterError(`Nada com "${search}" na folha de ${snapshot.month}/${snapshot.year}.`);
  const rows = sortRows([...matched], args, -1);
  const { rows: groupsOnPage, ...paging } = paged(args, rows, 20, 120);
  const show = (row: { people: number; gross: number; deductions: number }) => ({
    bonds: row.people, gross: round2(row.gross), deductions: round2(row.deductions), net: round2(row.gross - row.deductions),
  });
  const sum = (key: 'people' | 'gross' | 'deductions') => matched.reduce((total, row) => total + row[key], 0);
  return {
    data: {
      source: 'Portal da Transparência, resumo mensal',
      period: `${String(snapshot.month).padStart(2, '0')}/${snapshot.year}`,
      note: 'Conta vínculos, não pessoas. O total do Estado inclui aposentados e pensionistas.',
      statewide: show({ people: snapshot.headcount, gross: snapshot.grossTotal, deductions: snapshot.deductionsTotal }),
      ...(search ? { search, matchedTotals: show({ people: sum('people'), gross: sum('gross'), deductions: sum('deductions') }) } : {}),
      totalGroups: rows.length,
      ...paging,
      groups: groupsOnPage.map((row) => ({ name: row.keys.join(' / '), ...show(row) })),
      availableMonths,
    },
    summary: `Folha de ${snapshot.month}/${snapshot.year}: ${plural(rows.length, 'grupo', 'grupos')}`,
  };
}

async function requireFiles(): Promise<PayrollFiles> {
  const files = await payrollFiles();
  if (!files) throw new FilterError('A base detalhada da folha não está disponível agora. O resumo está em get_payroll.');
  return files;
}

// ── Entradas e saídas ────────────────────────────────────────────────────────

interface Side {
  present: boolean;
  situation: string;
  contractType: string;
  organization: string;
}

export async function getPayrollMovement(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const files = await requireFiles();
  const table = await query(files, `SELECT * REPLACE (CAST(vinculos AS INTEGER) AS vinculos) FROM ${parquet(files, 'movimentacao.parquet')}`);
  const groupBy = choiceArg(args, 'groupBy', MOVEMENT_GROUPS) ?? 'month';
  const available = [...new Set(table.map((row) => String(row.ano_mes)))].sort();
  const months = pickMonths(available, args, true);

  const applied: Record<string, string> = {};
  const wanted: Partial<Record<'organization' | 'situation' | 'contractType', string>> = {};
  const organization = textArg(args, 'organization');
  if (organization) {
    const { code, name } = await organizationFilter(files, files.months, organization);
    wanted.organization = code;
    applied.organization = `${code} — ${name}`;
  }
  const situation = choiceArg(args, 'situation', SITUATIONS);
  if (situation) applied.situation = wanted.situation = situation;
  const contractType = choiceArg(args, 'contractType', CONTRACT_TYPES);
  if (contractType) applied.contractType = wanted.contractType = contractType;

  const matches = (side: Side) =>
    side.present && (Object.keys(wanted) as (keyof typeof wanted)[]).every((key) => side[key] === wanted[key]);
  const sideOf = (row: (typeof table)[number], prefix: 'ant' | 'atu'): Side => ({
    present: row[`${prefix}_presente`] === true,
    situation: String(row[`${prefix}_situacao`] ?? NO_INFO),
    contractType: String(row[`${prefix}_tipo_contrato`] ?? NO_INFO),
    organization: String(row[`${prefix}_sigla`] ?? NO_INFO),
  });
  const blank = () => ({ entered: 0, enteredFromOutside: 0, left: 0, leftPayroll: 0 });
  const totals = blank();
  const groups = new Map<string, ReturnType<typeof blank>>();
  const add = (target: ReturnType<typeof blank>, side: 'in' | 'out', bonds: number, outside: boolean) => {
    if (side === 'in') {
      target.entered += bonds;
      if (outside) target.enteredFromOutside += bonds;
    } else {
      target.left += bonds;
      if (outside) target.leftPayroll += bonds;
    }
  };
  const groupOf = (key: string) => groups.get(key) ?? groups.set(key, blank()).get(key)!;
  if (groupBy === 'month') months.forEach(groupOf);

  for (const row of table) {
    const month = String(row.ano_mes);
    if (!months.includes(month)) continue;
    const [before, after] = [sideOf(row, 'ant'), sideOf(row, 'atu')];
    const [was, is] = [matches(before), matches(after)];
    const bonds = Number(row.vinculos);
    if (is && !was) add(totals, 'in', bonds, !before.present);
    if (was && !is) add(totals, 'out', bonds, !after.present);
    const keyOf = (side: Side) => (groupBy === 'month' ? month : side[groupBy]);
    // Quem troca de órgão sai de um grupo e entra em outro, mesmo sem deixar a folha.
    const stays = was && is && keyOf(before) === keyOf(after);
    if (is && !stays) add(groupOf(keyOf(after)), 'in', bonds, !before.present);
    if (was && !stays) add(groupOf(keyOf(before)), 'out', bonds, !after.present);
  }
  const show = (item: ReturnType<typeof blank>) => ({ ...item, balance: item.entered - item.left });
  const list = [...groups].map(([name, item]) => ({ [groupBy]: name, ...show(item) }));
  if (groupBy !== 'month') list.sort((a, b) => Number(b.entered) + Number(b.left) - Number(a.entered) - Number(a.left));
  const { rows: groupsOnPage, ...paging } = paged(args, list, 60, 120);
  return {
    data: {
      source: SOURCE,
      period: months.length === 1 ? monthName(months[0]!) : `${monthName(months[0]!)} a ${monthName(months.at(-1)!)}`,
      applied,
      totals: show(totals),
      totalGroups: list.length,
      ...paging,
      groups: groupsOnPage,
      notes: [
        'Conta vínculos, comparando a folha de cada mês com a do mês anterior; não são datas de nomeação ou exoneração.',
        'entered e left valem para o recorte: incluem quem mudou de órgão, situação ou contrato. enteredFromOutside e leftPayroll contam só quem não estava ou deixou de estar na folha.',
        `Série desde ${monthName(available[0]!)}.`,
      ],
    },
    summary: `Entradas e saídas: ${totals.entered} e ${totals.left}`,
  };
}

// ── Previdência ──────────────────────────────────────────────────────────────

const MILITARY = 'Militares (PM/CBM)';
export async function getPensions(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const files = await requireFiles();
  const table = await query(
    files,
    `SELECT p.ano_mes AS month, p.grupo AS segment,
            coalesce(c.career, CASE WHEN p.grupo = 'pensao' THEN 'Pensionistas' WHEN p.cargo_efetivo IS NULL THEN 'Sem cargo informado' ELSE '(sem classificação)' END) AS career,
            CAST(sum(vinculos) AS INTEGER) AS bonds, CAST(sum(beneficio) AS DOUBLE) AS benefit,
            CAST(sum(indenizacao) AS DOUBLE) AS other, CAST(sum(c2030 + c2028) AS DOUBLE) AS civil,
            CAST(sum(c2080) AS DOUBLE) AS military, CAST(sum(abono) AS INTEGER) AS allowance
     FROM ${parquet(files, 'previdencia.parquet')} p LEFT JOIN (${careersSql(files)}) c ON c.cargo = p.cargo_efetivo
     GROUP BY ALL`,
  );
  const byCareer = choiceArg(args, 'groupBy', ['segment', 'career'] as const) === 'career';
  const segment = choiceArg(args, 'segment', PENSION_SEGMENTS);
  const history = flagArg(args, 'history');
  const months = pickMonths([...new Set(table.map((row) => String(row.month)))].sort(), args, history);

  const rowsOf = (month: string) => {
    const groups = new Map<string, { bonds: number; benefit: number; other: number; civil: number; military: number; allowance: number }>();
    for (const row of table) {
      if (row.month !== month || row.segment === 'aposentadoria' || (segment && row.segment !== segment)) continue;
      const name = byCareer ? String(row.career) : `${SEGMENTS[String(row.segment)] ?? row.segment}${row.career === MILITARY ? ', militares' : ''}`;
      const item = groups.get(name) ?? { bonds: 0, benefit: 0, other: 0, civil: 0, military: 0, allowance: 0 };
      for (const key of Object.keys(item) as (keyof typeof item)[]) item[key] += Number(row[key]);
      groups.set(name, item);
    }
    return [...groups]
      .sort((a, b) => b[1].benefit - a[1].benefit)
      .slice(0, limitArg(args, 40, 60))
      .map(([name, item]) => ({
              name,
              bonds: item.bonds,
              regularPay: round2(item.benefit),
              indemnitiesAndOccasional: round2(item.other),
              insuredContributionCivil: round2(item.civil),
              insuredContributionMilitary: round2(item.military),
              retentionAllowanceBonds: item.allowance,
      }));
  };
  return {
    data: {
      source: SOURCE,
      months: months.map((month) => ({
        month,
        groups: rowsOf(month),
        newRetirements: table
          .filter((row) => row.month === month && row.segment === 'aposentadoria')
          .reduce((total, row) => total + Number(row.bonds), 0),
      })),
      notes: [
        'Só a folha normal do mês, sem 13º. Conta vínculos.',
        'regularPay = proventos, pensões ou remuneração sem verbas indenizatórias e eventuais. As contribuições são as descontadas do segurado, sem a parte patronal.',
        'O fundo do servidor ativo é uma aproximação pela data de admissão do vínculo (corte em 30/06/2022, LC 494/2025).',
        'newRetirements = vínculos que passaram de ativo a inativo no mês (fluxo; não somar ao estoque).',
      ],
    },
    summary: `Previdência na folha: ${months.length === 1 ? monthName(months[0]!) : plural(months.length, 'mês', 'meses')}`,
  };
}

// ── Outros Poderes ───────────────────────────────────────────────────────────

export async function getPowersPayroll(_source: AssistantDataSource, args: Args): Promise<ToolExecutionOutput> {
  const files = await requireFiles();
  const all = await powerBranches(files);
  const branch = choiceArg(args, 'branch', POWER_CODES);
  const dimensions = dimensionsArg(args, POWERS_GROUPS);
  const everyMonth = flagArg(args, 'sumMonths') || dimensions.includes('month');
  const missing: string[] = [];
  const periods = all
    .filter((item) => !branch || item.code === branch)
    .flatMap((item) => {
      try {
        return [{ branch: item.code, months: pickMonths(item.months, args, everyMonth) }];
      } catch (error) {
        if (!(error instanceof FilterError)) throw error;
        missing.push(`${item.code} (tem de ${monthName(item.months[0]!)} a ${monthName(item.months.at(-1)!)})`);
        return [];
      }
    });
  if (periods.length === 0) throw new FilterError(`Não há folha desse período: ${missing.join('; ')}.`);

  const payItem = textArg(args, 'payItem');
  const byPayItem = payItem !== undefined || dimensions.some(isPayItem);
  const rowsSql = powersRowsSql(files, periods, byPayItem);
  const where: string[] = [];
  const applied: Record<string, unknown> = branch ? { branch } : {};
  const person = textArg(args, 'person');
  if (person) {
    const people = await personFilter(files, person, true);
    where.push(inList('person', people));
    applied.person = listed(people);
  }
  for (const key of ['staff', 'position', 'workplace', 'payItem'] as const) {
    const value = textArg(args, key);
    if (!value) continue;
    const values = await textFilter(files, rowsSql, key, value);
    where.push(inList(key, values));
    applied[key] = listed(values);
  }
  // Sem recorte pedido, cada Poder em separado: os meses mais recentes deles não coincidem.
  const chosen = dimensions.length === 0 && !branch && !person ? ['branch'] : dimensions;
  const result = await summarize(files, rowsSql, where, chosen, args, byPayItem, false);
  const last = new Set(periods.map((item) => item.months.at(-1)));
  // Somar abril de um órgão com setembro de outro daria um total que não é de mês nenhum.
  const { totals, ...groups } = result as typeof result & { groups?: unknown };
  return {
    data: {
      source: 'Portais de transparência de cada órgão, base do projeto folha-acre',
      periods: periods.map((item) => ({
        branch: item.branch,
        from: monthName(item.months[0]!),
        to: monthName(item.months.at(-1)!),
        months: item.months.length,
        publishes: all.find((entry) => entry.code === item.branch)?.note,
      })),
      applied,
      ...(last.size > 1 ? {} : { totals }),
      ...groups,
      notes: [
        ...(last.size > 1 || missing.length > 0 ? ['Os órgãos não têm os mesmos meses: compare só períodos iguais e não use o total como se fosse de um mês.'] : []),
        ...(missing.length > 0 ? [`Sem dado do período: ${missing.join('; ')}.`] : []),
        'A ALEAC publica só bruto e líquido, sem as verbas. O bruto inclui verbas eventuais e indenizatórias, como 13º, férias e auxílios.',
        'É a folha paga por cada órgão, e não o repasse (duodécimo) do get_powers_transfer. Não some à folha do Executivo sem avisar.',
      ],
    },
    summary: `Folha dos outros Poderes: ${periods.map((item) => item.branch).join(', ')}`,
  };
}

// ── Busca geral ──────────────────────────────────────────────────────────────

/** Onde o termo aparece: órgãos, carreiras, cargos, lotações e verbas do último mês, e pessoas de todos. */
export async function searchPayroll(text: string) {
  const files = await payrollFiles();
  if (!files) return null;
  const months = files.months.slice(-1);
  const bonds = stateRowsSql(files, months, false);
  const pairs = [
    ['career', bonds], ['position', bonds], ['workplace', bonds], ['payItem', stateRowsSql(files, months, true)],
  ] as const;
  const found: Record<string, { total: number; top: string[] }> = {};
  const add = (key: string, values: string[]) => {
    if (values.length > 0) found[key] = { total: values.length, top: values.slice(0, 5) };
  };
  const organizations = await organizationsIn(files, months);
  add(
    'organization',
    searchItems(organizations, text, (item) => prepareSearchText(`${item.code} ${item.name}`), { allowPartial: false }).items.map(
      (item) => `${item.code} — ${item.name}`,
    ),
  );
  for (const [key, sql] of pairs) {
    add(key, searchItems(await valuesOf(files, sql, key), text, prepareSearchText, { allowPartial: false }).items);
  }
  const named = async (powers: boolean) =>
    searchItems(await peopleOf(files, powers), text, prepareSearchText, { allowPartial: false }).items;
  add('person', await named(false));
  const others = await named(true);
  if (others.length > 0) found['person (get_powers_payroll)'] = { total: others.length, top: others.slice(0, 5) };
  return Object.keys(found).length > 0 ? { next: 'get_payroll', reference: monthName(months[0]!), filters: found } : null;
}
