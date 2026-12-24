/**
 * Notas de empenho, liquidação e pagamento do Portal da Transparência do Estado
 * (contrato, seção 6.12).
 *
 * Módulo puro e **sem imports**: o coletor (`scripts/collect-expense-notes.mjs`) o lê
 * direto, com a remoção de tipos do Node, que não resolve caminho sem extensão nem `@/`.
 */

/** Primeiro ano coletado: o primeiro exercício do sistema. O portal começa em 1996. */
export const EXPENSE_NOTES_FIRST_YEAR = 2019;

/** Abaixo de meio centavo, dois valores são o mesmo. */
export const MONEY_EPSILON = 0.005;

// ── Grupos de credor ─────────────────────────────────────────────────────────

export const CREDITOR_GROUPS = [
  'FORNECEDORES',
  'PESSOAL',
  'DIARIAS',
  'TRANSFERENCIAS',
  'DIVIDA',
  'TRIBUTOS',
  'AUXILIOS',
  'JUDICIAL',
  'OUTROS',
] as const;
export type CreditorGroup = (typeof CREDITOR_GROUPS)[number];

export const CREDITOR_GROUP_LABELS: Record<CreditorGroup, string> = {
  FORNECEDORES: 'Fornecedores e prestadores',
  PESSOAL: 'Folha, encargos e previdência',
  DIARIAS: 'Diárias e suprimentos',
  TRANSFERENCIAS: 'Municípios, convênios e repasses',
  DIVIDA: 'Dívida pública',
  TRIBUTOS: 'Tributos e taxas',
  AUXILIOS: 'Bolsas e auxílios',
  JUDICIAL: 'Ações judiciais e indenizações',
  OUTROS: 'Outros',
};

/** Classes do portal (sem acento, em maiúsculas) de cada grupo. Prefixo termina em `*`. */
const CLASSES_BY_GROUP: Record<Exclude<CreditorGroup, 'OUTROS'>, readonly string[]> = {
  FORNECEDORES: [
    'FORNECEDOR',
    'PRESTADOR DE SERVICO',
    'ALUGUEIS*',
    'LOCACAO',
    'PRODUTOR',
    'OBRAS DE ARTE',
    'ASSISTENCIA MEDICA HOSPITALAR',
  ],
  PESSOAL: [
    'FOLHA DE PAGAMENTO',
    'ENCARGOS SOCIAIS',
    'RESCISAO CONTRATUAL',
    'GRATIFICACAO*',
    'JETON',
    'INDENIZACOES DE FERIAS',
    'INDENIZACOES TRABALHISTAS',
    'DIFERENCA SALARIAL',
    'VERBAS TRABALHIST*',
    'ABONOS',
    'ACORDO TRABALHISTA',
    'REPASSE PREVIDENCIARIO',
    'PLANO DE PREVIDENCIA PRIVADA',
    'FP REPARTICAO*',
    'AUXILIO FUNERAL',
    'ESTAGIARIO',
    'PENSAO ALIMENTICIA',
    'CUSTEIO PESSOAL',
    'CUSTEIO FUNCIONAL',
  ],
  DIARIAS: ['DIARIAS', 'AJUDA DE CUSTO', 'SUPRIMENTO DE FUNDO*', 'ADIANTAMENTO'],
  TRANSFERENCIAS: [
    'TRANSF.*',
    'TRANSFERENCIA FUNDO A FUNDO',
    'CONVENIO',
    'REPASSES',
    'DEVOLUCOES DE CONVENIO',
    'CONSORCIO',
    'CONTRAPARTIDA',
    'APOIO A E.S.CIVIL*',
    'RECURSOS DA FARMACIA BASICA',
  ],
  DIVIDA: ['AMORTIZACAO*', 'ENCARGOS DA DIVIDA*', 'PAGAMENTO DE JUROS'],
  TRIBUTOS: [
    'PASEP',
    'FINSOCIAL*',
    'TAXAS E LICENCIAMENTOS',
    'TRIBUTOS*',
    'MULTA',
    'TARIFAS',
    'SEGURO OBRIGATORIO*',
    'FUNSET*',
    'SALARIO EDUCACAO*',
  ],
  AUXILIOS: [
    'AJUDA FINANCEIRA',
    'BOLSISTA',
    'PREMIOS',
    'PROGRAMA BOLSA MORADIA',
    'ALUGUEL SOCIAL',
    'AUXILIO FINANCEIRO*',
    'MONITOR',
    'BONUS*',
    'INCENTIVO A PROD*',
  ],
  JUDICIAL: [
    'ACAO JUDICIAL',
    'SENTENCA JUDICIAL',
    'CUSTAS JUDICIAIS',
    'ACORDO EXTRAJUDICIAL',
    'INDENIZACOES',
    'INDENIZACOES DE IMOVEIS',
    'REEMBOLSO*',
    'RESSARCIMENTO',
    'ESPOLIO',
  ],
};

/** Maiúsculas, sem acento e com espaço simples. */
export function normalizeNoteText(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Grupo de uma classe de credor do portal. Classe desconhecida cai em `OUTROS`. */
export function creditorGroupOf(creditorClass: string | null | undefined): CreditorGroup {
  const name = normalizeNoteText(creditorClass);
  for (const [group, classes] of Object.entries(CLASSES_BY_GROUP) as [CreditorGroup, readonly string[]][]) {
    if (classes.some((item) => (item.endsWith('*') ? name.startsWith(item.slice(0, -1)) : name === item))) return group;
  }
  return 'OUTROS';
}

// ── Leitura do portal ────────────────────────────────────────────────────────

/** Linha de `POST /despesas/listar` (só os campos usados). */
export interface PortalExpenseRow {
  numeroempenho: string;
  anoempenho: string;
  dataempenho: string;
  motivoempenho: string | null;
  cpfcnpjcredor: string | null;
  classecredor: string | null;
  razaosocial: string | null;
  unidade: string | null;
  despesaorcamentaria: string | null;
  fonterecurso: string | null;
  funcao: string | null;
  subfuncao: string | null;
  historico: string | null;
  completo: string | null;
  valorempenhado: string | number | null;
  totalanulado: string | number | null;
  totalcomplemento: string | number | null;
  totalempenho: string | number | null;
  totalliquidacao: string | number | null;
  totalpago: string | number | null;
}

/** Empenho como vai para a tabela `ExpenseNote`. */
export interface ExpenseNoteRow {
  id: string;
  year: number;
  number: string;
  /** "aaaa-mm-dd". */
  issuedAt: string;
  organizationCode: string;
  unitCode: string;
  unitName: string;
  creditorKey: string;
  creditorDocument: string | null;
  creditorName: string | null;
  creditorClass: string;
  creditorGroup: CreditorGroup;
  reason: string | null;
  nature: string;
  source: string;
  functionCode: string;
  subfunctionCode: string;
  history: string | null;
  original: number;
  cancelled: number;
  complemented: number;
  committed: number;
  liquidated: number;
  paid: number;
}

/** "31/12/2025" → "2025-12-31"; `null` se não for uma data do portal. */
export function parsePortalDate(value: string | null | undefined): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? '').trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

/** Valor do portal ("2799.65"). Falha alto: um valor ilegível não pode virar zero calado. */
export function parsePortalMoney(value: string | number | null | undefined): number {
  if (value == null || value === '') return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Valor ilegível no portal: ${JSON.stringify(value)}`);
  return parsed;
}

/** "721 - FUNDO ESTADUAL DE SAÚDE" → código do **órgão** e nome da **unidade**: o portal junta os dois. */
export function parsePortalOrganization(value: string | null | undefined): { code: string; unitName: string } {
  const match = /^(\d+)\s+-\s+(.+)$/.exec(String(value ?? '').trim());
  if (!match) throw new Error(`Órgão sem código no portal: ${JSON.stringify(value)}`);
  return { code: match[1]!, unitName: match[2]!.replace(/\s+/g, ' ').trim() };
}

export const noteIdOf = (year: string | number, number: string) => `${year}-${number}`;

/** Identificador que `/despesas/liquidacao` e `/despesas/pagamento` pedem: número + ano. */
export const portalNoteId = (note: { year: number; number: string }) => `${note.number}${note.year}`;

export const isCompanyDocument = (document: string | null | undefined) => /^\d{14}$/.test(String(document ?? ''));

/** Chave das pessoas físicas quando os nomes não são guardados. */
export const PERSON_KEY = 'PF';

/** Pessoa física com nome guardado: "PF-139082-FULANA-DE-TAL". */
export const isNamedPerson = (key: string) => key.startsWith(`${PERSON_KEY}-`);

/** Os seis dígitos do CPF que o portal publica separam homônimos. */
const personKeyOf = (document: string | null, name: string) =>
  [PERSON_KEY, String(document ?? '').replace(/\D/g, ''), normalizeNoteText(name).replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')]
    .filter(Boolean)
    .join('-');

/**
 * Classe em que o nome de quem recebeu é público no sistema: a diária paga a servidor ou
 * colaborador. É a classe, e não o grupo `DIARIAS`: "ajuda de custo" paga pacientes em
 * tratamento fora de domicílio, e o nome deles seria dado de saúde.
 */
const PUBLIC_PERSON_CLASS = 'DIARIAS';

/** Suprimento e adiantamento saem no CNPJ do órgão com o nome do servidor. */
const NAME_IS_PERSON = /^(SUPRIMENTO DE FUNDO|ADIANTAMENTO)/;
/** Grupos em que o histórico cita beneficiário, paciente ou autor da ação. */
const HISTORY_CITES_PEOPLE: ReadonlySet<CreditorGroup> = new Set(['DIARIAS', 'AUXILIOS', 'JUDICIAL', 'PESSOAL']);

/**
 * Empenho do portal → linha da tabela. Sem `includePersons`, a pessoa física entra sem
 * nome, documento e histórico (nas diárias, com o nome), e as notas de CNPJ que citam pessoas perdem o histórico
 * (e o nome, no suprimento de fundos). Os valores entram sempre.
 */
export function normalizePortalNote(raw: PortalExpenseRow, options: { includePersons: boolean }): ExpenseNoteRow {
  const issuedAt = parsePortalDate(raw.dataempenho);
  if (!issuedAt) throw new Error(`Empenho ${raw.numeroempenho}/${raw.anoempenho} sem data legível.`);
  const organization = parsePortalOrganization(raw.completo);
  const creditorClass = String(raw.classecredor ?? '').trim() || 'SEM CLASSE';
  const creditorGroup = creditorGroupOf(creditorClass);
  const document = String(raw.cpfcnpjcredor ?? '').trim() || null;
  const name = String(raw.razaosocial ?? '').replace(/\s+/g, ' ').trim() || null;
  const history = String(raw.historico ?? '').replace(/\s+/g, ' ').trim() || null;
  const company = isCompanyDocument(document);
  const showPerson = !company && name != null && (options.includePersons || normalizeNoteText(creditorClass) === PUBLIC_PERSON_CLASS);
  const hideName = company ? !options.includePersons && NAME_IS_PERSON.test(normalizeNoteText(creditorClass)) : !showPerson;
  const hideHistory = !options.includePersons && (!company || HISTORY_CITES_PEOPLE.has(creditorGroup));
  return {
    id: noteIdOf(raw.anoempenho, raw.numeroempenho),
    year: Number(raw.anoempenho),
    number: raw.numeroempenho,
    issuedAt,
    organizationCode: organization.code,
    unitCode: String(raw.unidade ?? ''),
    unitName: organization.unitName,
    creditorKey: company
      ? document!.slice(0, 8)
      : showPerson
        ? personKeyOf(document, name)
        : PERSON_KEY,
    creditorDocument: company || options.includePersons ? document : null,
    creditorName: hideName ? null : name,
    creditorClass,
    creditorGroup,
    reason: String(raw.motivoempenho ?? '').trim() || null,
    nature: String(raw.despesaorcamentaria ?? ''),
    source: String(raw.fonterecurso ?? ''),
    functionCode: String(raw.funcao ?? ''),
    subfunctionCode: String(raw.subfuncao ?? ''),
    history: hideHistory ? null : history,
    original: parsePortalMoney(raw.valorempenhado),
    cancelled: parsePortalMoney(raw.totalanulado),
    complemented: parsePortalMoney(raw.totalcomplemento),
    committed: parsePortalMoney(raw.totalempenho),
    liquidated: parsePortalMoney(raw.totalliquidacao),
    paid: parsePortalMoney(raw.totalpago),
  };
}

export interface NoteTotals {
  committed: number;
  liquidated: number;
  paid: number;
}

export function sumNotes(notes: readonly NoteTotals[]): NoteTotals {
  const totals = { committed: 0, liquidated: 0, paid: 0 };
  for (const note of notes) {
    totals.committed += note.committed;
    totals.liquidated += note.liquidated;
    totals.paid += note.paid;
  }
  return totals;
}

/** Diferença aceita contra `/despesas/totais`: um centavo por milhão, com piso de um centavo. */
export function totalsMatch(collected: NoteTotals, portal: NoteTotals): boolean {
  return (['committed', 'liquidated', 'paid'] as const).every(
    (key) => Math.abs(collected[key] - portal[key]) <= Math.max(0.01, portal[key] / 1e8),
  );
}

// ── Natureza da despesa ──────────────────────────────────────────────────────

/** "3390390000" → "3.3.90.39.00.00", o formato de `parseExpenseAccount`. */
export function formatNatureCode(code: string): string {
  const match = /^(\d)(\d)(\d{2})(\d{2})(\d{2})?(\d{2})?$/.exec(code);
  return match ? match.slice(1).filter(Boolean).join('.') : code;
}

/** "21361698000221" → "21.361.698/0002-21". */
export function formatDocument(document: string | null | undefined): string {
  const value = String(document ?? '');
  return isCompanyDocument(value)
    ? value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    : value;
}

// ── Detalhe pendente ─────────────────────────────────────────────────────────

/** Total atual diferente do total de quando o detalhe foi lido. */
export function isDetailPending(total: number, synced: number | null): boolean {
  return Math.abs(total - (synced ?? 0)) > MONEY_EPSILON;
}

// ── Credores ─────────────────────────────────────────────────────────────────

/** Uma linha por credor, nome, grupo, órgão e elemento, como a consulta agrega. */
export interface CreditorSlice extends NoteTotals {
  creditorKey: string;
  creditorName: string | null;
  creditorGroup: string;
  organizationCode: string;
  /** Elemento de despesa ("39"): o que foi comprado. */
  elementCode: string;
  noteCount: number;
  firstYear: number;
  lastYear: number;
  /** Liquidado e não pago dos empenhos anteriores ao ano de referência. */
  priorPayable: number;
}

/**
 * Entes públicos que o portal classifica como fornecedores, pela raiz do CNPJ. São órgãos,
 * autarquias e fundações públicas; empresa estatal (Correios, Banco do Brasil) disputa
 * contrato como as outras e fica com as empresas.
 */
const PUBLIC_BODY_ROOTS: ReadonlySet<string> = new Set([
  '04034484', // Estado do Acre
  '63602940', // Fundação Hospital Estadual do Acre
  '07756076', // Acreprevidência
  '02405085', // Saneacre (ex-Depasa)
  '01634845', // Saerb
  '34700153', // Funtac
  '09061977', // Iapen
  '03124410', // Fundação Elias Mansour
  '15449024', // Fapac
  '00726078', // Fundo estadual de controle ambiental
]);
const PUBLIC_BODY_NAME =
  /^(PREFEITURA|MUNICIPIO D|SECRETARIA |MINISTERIO |TRIBUNAL |UNIVERSIDADE FED|INSTITUTO FEDERAL|JUNTA COMERCIAL|CAMARA MUNICIPAL|POLICIA |DELEGACIA |DEPARTAMENTO ESTADUAL|TESOURO |ANATEL |FUNDO (MUNICIPAL|ESTADUAL|NACIONAL))/;

export function isPublicBody(creditor: { key: string; name: string | null }): boolean {
  return PUBLIC_BODY_ROOTS.has(creditor.key) || PUBLIC_BODY_NAME.test(normalizeNoteText(creditor.name));
}

/** Despesa de exercícios anteriores: diz quando se reconheceu, e não o que se comprou. */
const PRIOR_EXPENSE_ELEMENT = '92';

export interface CreditorSummary extends NoteTotals {
  key: string;
  /** `null` = nome não guardado (pessoa física). */
  name: string | null;
  noteCount: number;
  /** Liquidado e ainda não pago dos empenhos do ano de referência. */
  payable: number;
  /** O mesmo, dos empenhos anteriores a ele. O portal não atualiza todos: não é dívida certa. */
  priorPayable: number;
  publicBody: boolean;
  /** Elemento de maior empenhado, e a parcela dele (0–100). */
  topElementCode: string;
  topElementShare: number | null;
  elementCount: number;
  organizationCount: number;
  topOrganizationCode: string;
  /** Parcela do principal órgão no empenhado (0–100); `null` sem valor. */
  topOrganizationShare: number | null;
  firstYear: number;
  lastYear: number;
}

/**
 * Um resumo por credor. O nome exibido é o de maior empenhado entre as notas de
 * fornecedor; sem nenhuma, o de maior empenhado entre todas.
 */
export function foldCreditors(slices: readonly CreditorSlice[]): CreditorSummary[] {
  interface Entry extends Omit<CreditorSummary, 'payable' | 'publicBody' | 'topElementCode' | 'topElementShare' | 'elementCount' | 'organizationCount' | 'topOrganizationCode' | 'topOrganizationShare'> {
    orgs: Map<string, number>;
    elements: Map<string, number>;
    names: Map<string, { supplier: number; total: number }>;
  }
  const map = new Map<string, Entry>();
  for (const slice of slices) {
    let entry = map.get(slice.creditorKey);
    if (!entry) {
      entry = {
        key: slice.creditorKey,
        name: null,
        noteCount: 0,
        committed: 0,
        liquidated: 0,
        paid: 0,
        priorPayable: 0,
        firstYear: slice.firstYear,
        lastYear: slice.lastYear,
        orgs: new Map(),
        elements: new Map(),
        names: new Map(),
      };
      map.set(slice.creditorKey, entry);
    }
    entry.noteCount += slice.noteCount;
    entry.committed += slice.committed;
    entry.liquidated += slice.liquidated;
    entry.paid += slice.paid;
    entry.priorPayable += slice.priorPayable;
    entry.elements.set(slice.elementCode, (entry.elements.get(slice.elementCode) ?? 0) + slice.committed);
    entry.firstYear = Math.min(entry.firstYear, slice.firstYear);
    entry.lastYear = Math.max(entry.lastYear, slice.lastYear);
    entry.orgs.set(slice.organizationCode, (entry.orgs.get(slice.organizationCode) ?? 0) + slice.committed);
    if (slice.creditorName) {
      const weight = entry.names.get(slice.creditorName) ?? { supplier: 0, total: 0 };
      weight.total += slice.committed;
      // `+ 1`: nota de fornecedor toda anulada (valor zero) ainda diz o nome da empresa.
      if (slice.creditorGroup === 'FORNECEDORES') weight.supplier += slice.committed + 1;
      entry.names.set(slice.creditorName, weight);
    }
  }
  return [...map.values()].map(({ orgs, elements, names, ...entry }) => {
    const [name] = [...names].sort(
      ([nameA, a], [nameB, b]) => b.supplier - a.supplier || b.total - a.total || nameA.localeCompare(nameB, 'pt-BR'),
    )[0] ?? [null];
    const [topOrganizationCode, topValue] = [...orgs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
    // O elemento 92 só aparece quando é o único: ele não diz o que foi comprado.
    const [topElementCode, topElement] = [...elements].sort(
      (a, b) =>
        Number(a[0] === PRIOR_EXPENSE_ELEMENT) - Number(b[0] === PRIOR_EXPENSE_ELEMENT) || b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]!;
    return {
      ...entry,
      name,
      publicBody: isPublicBody({ key: entry.key, name }),
      topElementCode,
      topElementShare: entry.committed > 0 ? (topElement / entry.committed) * 100 : null,
      elementCount: elements.size,
      payable: entry.liquidated - entry.paid - entry.priorPayable,
      organizationCount: orgs.size,
      topOrganizationCode,
      topOrganizationShare: entry.committed > 0 ? (topValue / entry.committed) * 100 : null,
    };
  });
}

/** Situação do credor no Estado inteiro, sem contar empenho todo anulado (contrato, seção 6.12). */
export const CREDITOR_SITUATIONS = ['novos', 'parados', 'sem-pagamento'] as const;
export type CreditorSituation = (typeof CREDITOR_SITUATIONS)[number];

/** Uma linha por credor e ano do empenho. */
export interface CreditorYearSlice {
  creditorKey: string;
  year: number;
  committed: number;
  /** Só das notas emitidas até o dia e o mês do corte. */
  untilCutoff: number;
}

/** Empenhado por ano e a comparação do ano de referência com o anterior, no mesmo período. */
export interface CreditorTrend {
  /** Um valor por ano coletado, na ordem de `years`. */
  yearly: number[];
  current: number;
  previous: number;
}

export function foldTrends(slices: readonly CreditorYearSlice[], years: readonly number[], referenceYear: number): Map<string, CreditorTrend> {
  const map = new Map<string, CreditorTrend>();
  for (const slice of slices) {
    let trend = map.get(slice.creditorKey);
    if (!trend) map.set(slice.creditorKey, (trend = { yearly: years.map(() => 0), current: 0, previous: 0 }));
    const index = years.indexOf(slice.year);
    if (index >= 0) trend.yearly[index]! += slice.committed;
    if (slice.year === referenceYear) trend.current += slice.untilCutoff;
    if (slice.year === referenceYear - 1) trend.previous += slice.untilCutoff;
  }
  return map;
}

export type CreditorRow = CreditorSummary & CreditorTrend;

export const CREDITOR_SORTS = ['paid', 'committed', 'liquidated', 'payable', 'priorPayable', 'growth', 'drop', 'noteCount', 'name'] as const;
export type CreditorSort = (typeof CREDITOR_SORTS)[number];

export const PERSON_LABEL = 'Outras pessoas físicas (nomes não guardados)';

/** Nome para exibir: a razão social, as pessoas físicas juntas ou o CNPJ sem nome guardado. */
export function creditorLabel(creditor: { key: string; name: string | null }): string {
  if (creditor.name) return creditor.name;
  return creditor.key === PERSON_KEY ? PERSON_LABEL : `CNPJ ${creditor.key} (nome não guardado)`;
}

export interface CreditorTotals extends NoteTotals {
  creditors: number;
  noteCount: number;
  payable: number;
  priorPayable: number;
}

export function creditorTotals(list: readonly CreditorSummary[]): CreditorTotals {
  const totals: CreditorTotals = { creditors: list.length, noteCount: 0, committed: 0, liquidated: 0, paid: 0, payable: 0, priorPayable: 0 };
  for (const item of list) {
    totals.noteCount += item.noteCount;
    totals.committed += item.committed;
    totals.liquidated += item.liquidated;
    totals.paid += item.paid;
    totals.payable += item.payable;
    totals.priorPayable += item.priorPayable;
  }
  return totals;
}

/** Parcela (0–100) dos `n` maiores no total pago; `null` sem pagamento. */
export function creditorConcentration(list: readonly CreditorSummary[], n = 10): number | null {
  const paid = list.map((item) => item.paid).sort((a, b) => b - a);
  const total = paid.reduce((acc, value) => acc + value, 0);
  return total > 0 ? (paid.slice(0, n).reduce((acc, value) => acc + value, 0) / total) * 100 : null;
}

/** Busca (nome sem acento ou CNPJ), ordem e página. Os totais seguem a busca. */
export function queryCreditors<T extends CreditorSummary & Partial<CreditorTrend>>(
  list: readonly T[],
  query: { search: string; sort: CreditorSort; page: number; pageSize: number },
): { rows: T[]; totals: CreditorTotals; matched: number; page: number; pageCount: number } {
  const text = normalizeNoteText(query.search);
  const digits = text.replace(/[\s./-]/g, '');
  // A chave é a raiz do CNPJ: um CNPJ inteiro na busca vale pelos 8 primeiros dígitos.
  const root = /^\d{3,}$/.test(digits) ? digits.slice(0, 8) : null;
  const terms = text.split(' ').filter(Boolean);
  const found = list.filter((item) => {
    if (!text) return true;
    if (root && item.key.startsWith(root)) return true;
    const name = normalizeNoteText(creditorLabel(item));
    return terms.every((term) => name.includes(term));
  });
  const byName = (a: CreditorSummary, b: CreditorSummary) => creditorLabel(a).localeCompare(creditorLabel(b), 'pt-BR');
  const { sort } = query;
  const change = (item: T) => (item.current ?? 0) - (item.previous ?? 0);
  const weight = (item: T) => {
    if (sort === 'name') return 0;
    if (sort === 'growth') return change(item);
    return sort === 'drop' ? -change(item) : item[sort];
  };
  found.sort((a, b) => weight(b) - weight(a) || byName(a, b));
  const pageCount = Math.max(1, Math.ceil(found.length / query.pageSize));
  const page = Math.min(Math.max(1, Math.trunc(query.page) || 1), pageCount);
  return {
    rows: found.slice((page - 1) * query.pageSize, page * query.pageSize),
    totals: creditorTotals(found),
    matched: found.length,
    page,
    pageCount,
  };
}

/** Comprimentos em que o portal corta a razão social. */
const NAME_CUTS: ReadonlySet<number> = new Set([40, 60]);
/** Forma jurídica no fim do nome: muda entre os portais e com o tempo, e a empresa é a mesma. */
const LEGAL_FORM = /(?: (?:LTDA|LTD|EPP|ME|EIRELI|S A|SA))+$/;

/**
 * Fornecedores do TCE-AC com o mesmo nome de um credor do portal, sem contar pontuação e
 * forma jurídica ("X LTDA" = "X EIRELI - ME"). As duas pontas passam por `normalize`.
 * Sem a forma jurídica, o nome precisa de duas palavras: uma só ("MASTER") serve a muitas
 * empresas. Nome no comprimento de corte aceita o prefixo, se ele levar a uma empresa só.
 */
export function matchContractSuppliers<T extends { key: string }>(
  names: readonly string[],
  suppliers: readonly T[],
  normalize: (name: string) => string,
): T[] {
  const plain = (key: string) => key.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const coreOf = (key: string) => {
    const full = plain(key);
    const core = full.replace(LEGAL_FORM, '');
    return core.includes(' ') ? core : full;
  };
  const byCore = new Map<string, T[]>();
  for (const supplier of suppliers) {
    const core = coreOf(supplier.key);
    byCore.set(core, [...(byCore.get(core) ?? []), supplier]);
  }
  const matched = new Map<string, T>();
  for (const name of names) {
    const key = normalize(name);
    if (!key) continue;
    let found = byCore.get(coreOf(key));
    if (!found && NAME_CUTS.has(name.length)) {
      const prefix = plain(key);
      // Contra o nome inteiro: o corte pode cair no meio de "LTDA".
      const candidates = suppliers.filter((supplier) => plain(supplier.key).startsWith(prefix));
      const cores = new Set(candidates.map((supplier) => coreOf(supplier.key)));
      if (cores.size === 1) found = byCore.get([...cores][0]!);
    }
    for (const supplier of found ?? []) matched.set(supplier.key, supplier);
  }
  return [...matched.values()];
}

// ── DTOs das rotas ───────────────────────────────────────────────────────────

export const NOTE_STAGES = ['empenho', 'liquidacao', 'pagamento'] as const;
export type NoteStage = (typeof NOTE_STAGES)[number];

export const NOTE_SORTS = ['data', 'valor'] as const;
export type NoteSort = (typeof NOTE_SORTS)[number];

/** Uma linha da lista: o empenho e, nas outras duas listas, a nota do estágio. */
export interface NoteListRow extends NoteTotals {
  /** Chave da linha (a nota do estágio). */
  key: string;
  /** Empenho a que ela pertence. */
  noteId: string;
  /** Número e data da nota do estágio. */
  number: string;
  date: string;
  /** Valor da nota do estágio (no empenho, o empenhado). */
  value: number;
  noteNumber: string;
  noteYear: number;
  organizationCode: string;
  unitName: string;
  creditorKey: string;
  creditorName: string | null;
  creditorDocument: string | null;
  creditorClass: string;
  history: string | null;
  nature: string;
  source: string;
}

export interface NoteCoverage {
  /** Empenhos com liquidação ou pagamento ainda não lidos nota a nota. */
  pendingNotes: number;
  /** Parcela (0–100) do valor do estágio que já tem as notas lidas; `null` sem valor. */
  share: number | null;
}

/** Teto de linhas da exportação, para a resposta não passar de alguns MB. */
export const NOTES_EXPORT_LIMIT = 20_000;

export interface NoteListDto {
  /** `false`: as tabelas não existem ou nenhum ano foi coletado. */
  ready: boolean;
  collectedAt: string | null;
  years: number[];
  stage: NoteStage;
  year: number | null;
  organizationNames: Record<string, string>;
  /** `liquidated` e `paid` são dos empenhos: `null` nas listas de liquidações e pagamentos. */
  totals: { count: number; value: number; liquidated: number | null; paid: number | null; creditors: number; largest: number };
  byMonth: { month: number; count: number; value: number }[];
  byOrganization: { code: string; count: number; value: number }[];
  coverage: NoteCoverage | null;
  rows: NoteListRow[];
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface NoteDetailDto {
  note: Omit<ExpenseNoteRow, 'creditorGroup'> & { creditorGroup: string };
  organizationName: string | null;
  liquidationsPending: boolean;
  paymentsPending: boolean;
  liquidations: { number: string; date: string; value: number; history: string | null }[];
  payments: { number: string; date: string; value: number }[];
}

export interface CreditorYearRow extends NoteTotals {
  year: number;
  noteCount: number;
}

export interface CreditorOrganizationRow extends NoteTotals {
  code: string;
  noteCount: number;
  creditorCount: number;
}

export interface CreditorListDto {
  ready: boolean;
  collectedAt: string | null;
  years: number[];
  scope: {
    organization: string | null;
    year: number | null;
    group: CreditorGroup | null;
    element: string | null;
    hidePublicBodies: boolean;
    situation: CreditorSituation | null;
  };
  /** Ano do "a pagar": o escolhido ou, sem escolha, o mais recente coletado. */
  payableYear: number | null;
  /**
   * Comparação da tendência. `until` ("MM-DD") é o último empenho do ano ainda em curso, e vale
   * nos dois anos; `null` = anos inteiros. Sem ano anterior coletado, não há comparação.
   */
  comparison: { year: number; previousYear: number; until: string | null } | null;
  organizationNames: Record<string, string>;
  /** Totais da busca. */
  totals: CreditorTotals;
  overview: {
    /** Totais do recorte, sem a busca. */
    overall: CreditorTotals;
    concentration: number | null;
    topPayable: CreditorSummary[];
    organizations: CreditorOrganizationRow[];
    /** Mesma forma dos órgãos; `code` é o elemento de despesa. */
    elements: CreditorOrganizationRow[];
    byYear: CreditorYearRow[];
  };
  rows: CreditorRow[];
  matched: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface CreditorDetailDto {
  creditor: CreditorSummary;
  /** Ano do empenho que recorta tudo, menos `byYear`, os nomes e os CNPJs; `null` = todos. */
  year: number | null;
  payableYear: number;
  /** Ano mais recente coletado: saldo de ano anterior a ele fica "a confirmar". */
  latestYear: number;
  /** CNPJs (matriz e filiais) e as grafias do nome, do maior valor ao menor. */
  documents: string[];
  names: string[];
  classes: { name: string; noteCount: number; committed: number }[];
  byYear: CreditorYearRow[];
  organizations: CreditorOrganizationRow[];
  elements: CreditorOrganizationRow[];
  organizationNames: Record<string, string>;
  /** Fornecedores do TCE-AC com o mesmo nome (chave de `/api/suppliers/detail`). */
  contractSuppliers: {
    key: string;
    name: string;
    contractCount: number;
    contractValue: number;
    /** Só os contratos do ano escolhido; sem ano, iguais aos totais. */
    yearCount: number;
    yearValue: number;
  }[];
}
