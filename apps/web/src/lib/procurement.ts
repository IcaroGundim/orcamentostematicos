/**
 * Domínio de Licitações e Contratos (Portal das Licitações do TCE-AC / Portal da
 * Transparência do Acre).
 *
 * Módulo puro (sem I/O e sem `server-only`), compartilhado entre:
 * - o coletor (`scripts/collect-procurements.mjs`),
 * - a rota `/api/procurements`,
 * - a aba `Licitações` em `/orcamento`.
 *
 * **Privacidade (contrato R9):** nomes de pessoas físicas de servidores (como
 * `Fiscal` em Fiscais de Contratos e `Responsável` em Dispensa/Inexigibilidade)
 * NÃO são persistidos. Apenas dados públicos de processo, órgão/unidade,
 * modalidade, objeto, fornecedor/contratado, função/situação e valores.
 */

export const PROCUREMENT_TYPES = [
  'LICITACAO',
  'ADESAO',
  'DISPENSA',
  'INEXIGIBILIDADE',
  'CREDENCIAMENTO',
  'CONTRATO',
  'FISCAL_CONTRATO',
  'EQUIVALENTE_CONTRATO',
] as const;

export type ProcurementType = (typeof PROCUREMENT_TYPES)[number];

export interface ProcurementTypeMeta {
  type: ProcurementType;
  label: string;
  shortLabel: string;
  path: string;
  detailPath: string;
  detailIdParam: string;
}

export const TCE_AC_BASE_URL = 'https://externo.tceac.tc.br/portaldaslicitacoes';
export const TCE_AC_COR_GRID = '288063';

export const PROCUREMENT_TYPE_META: Record<ProcurementType, ProcurementTypeMeta> = {
  LICITACAO: {
    type: 'LICITACAO',
    label: 'Licitações',
    shortLabel: 'Licitações',
    path: 'licitacoes_acre/licitacoes_acre.php',
    detailPath: 'licitacoes_acre/licitacoes_acre.php',
    detailIdParam: 'id_licitacao',
  },
  ADESAO: {
    type: 'ADESAO',
    label: 'Adesão / Carona',
    shortLabel: 'Adesão',
    path: 'adesao_govacre/adesao_govacre.php',
    detailPath: 'adesao_govacre/adesao_govacre.php',
    detailIdParam: 'id_carona',
  },
  DISPENSA: {
    type: 'DISPENSA',
    label: 'Dispensas',
    shortLabel: 'Dispensa',
    path: 'dispensa_govacre/dispensa_govacre.php',
    detailPath: 'dispensa_govacre/dispensa_govacre.php',
    detailIdParam: 'id_dispensa',
  },
  INEXIGIBILIDADE: {
    type: 'INEXIGIBILIDADE',
    label: 'Inexigibilidades',
    shortLabel: 'Inexigibilidade',
    path: 'inexigibilidade_govacre/inexigibilidade_govacre.php',
    detailPath: 'inexigibilidade_govacre/inexigibilidade_govacre.php',
    detailIdParam: 'id_inexigibilidade',
  },
  CREDENCIAMENTO: {
    type: 'CREDENCIAMENTO',
    label: 'Credenciamentos',
    shortLabel: 'Credenciamento',
    path: 'credenciamento_govacre/credenciamento_govacre.php',
    detailPath: 'credenciamento_govacre/credenciamento_govacre.php',
    detailIdParam: 'id_credenciamento',
  },
  CONTRATO: {
    type: 'CONTRATO',
    label: 'Contratos',
    shortLabel: 'Contratos',
    path: 'contrato_govacre/contrato_govacre.php',
    detailPath: 'contrato_govacre/contrato_govacre.php',
    detailIdParam: 'id_contrato',
  },
  FISCAL_CONTRATO: {
    type: 'FISCAL_CONTRATO',
    label: 'Fiscais de Contratos',
    shortLabel: 'Fiscais',
    path: 'fiscais_govacre/fiscais_govacre.php',
    detailPath: 'contrato_govacre/contrato_govacre.php',
    detailIdParam: 'id_contrato',
  },
  EQUIVALENTE_CONTRATO: {
    type: 'EQUIVALENTE_CONTRATO',
    label: 'Equivalentes de Contrato',
    shortLabel: 'Equivalentes',
    path: 'equivalentes_govacre/equivalentes_govacre.php',
    detailPath: 'equivalentes_govacre/equivalentes_govacre.php',
    detailIdParam: 'id_equivalente',
  },
};

/**
 * Primeiro ano coletado do Portal das Licitações. A coleta não depende de haver
 * QDD do ano: vai de 2021 até o ano corrente (decisão do dono do produto em
 * 2026-12-11; o portal tem registros desde 2012).
 */
export const PROCUREMENT_FIRST_YEAR = 2021;

/**
 * Ano do catálogo de órgãos (`ExerciseOrganization`/`ExerciseUnit`) usado para
 * vincular os registros de `target`: o próprio ano, se tiver catálogo; senão o ano
 * mais próximo que tenha (no empate, o mais recente). Anos sem QDD carregado, como
 * 2021–2023, ficam assim vinculados ao catálogo de 2024 — uma aproximação, porque a
 * estrutura de governo muda entre exercícios. `null` sem nenhum catálogo.
 */
export function nearestCatalogYear(target: number, catalogYears: readonly number[]): number | null {
  let best: number | null = null;
  for (const year of catalogYears) {
    if (best === null) {
      best = year;
      continue;
    }
    const distance = Math.abs(year - target);
    const bestDistance = Math.abs(best - target);
    if (distance < bestDistance || (distance === bestDistance && year > best)) best = year;
  }
  return best;
}

export function tceListUrl(type: ProcurementType, year: number): string {
  const meta = PROCUREMENT_TYPE_META[type];
  return `${TCE_AC_BASE_URL}/${meta.path}?COR_GRID=${TCE_AC_COR_GRID}&ANO=${year}`;
}

export function tceDetailUrl(type: ProcurementType, year: number, externalId: string | null): string | null {
  if (!externalId) return null;
  const meta = PROCUREMENT_TYPE_META[type];
  return `${TCE_AC_BASE_URL}/${meta.detailPath}?COR_GRID=${TCE_AC_COR_GRID}&ANO=${year}&acao=detalhe&${meta.detailIdParam}=${encodeURIComponent(externalId)}`;
}

// ── Normalização e parse numérico ────────────────────────────────────────────

export function normalizeEntityText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[–—]/g, '-')
    .replace(/[^A-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBrlMoney(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const raw = String(value ?? '').trim();
  if (!raw || raw === '-' || raw === '—') return 0;
  const cleaned = raw.replace(/R\$/gi, '').replace(/\s+/g, '');
  if (!cleaned) return 0;
  // Formato brasileiro "1.234.567,89" ou "26675002,90"
  if (cleaned.includes(',')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function cleanStr(value: unknown): string | null {
  const s = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s === '—' || s === '-' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined') {
    return null;
  }
  return s;
}

// ── Vínculo Entidade TCE-AC → Órgão / Unidade do Sistema de Orçamento ───────

export interface BudgetOrgCatalogItem {
  code: string;
  name: string;
}

export interface BudgetUnitCatalogItem {
  organizationCode: string;
  code: string;
  name: string;
  relocated?: boolean;
}

export interface EntityMatchResult {
  organizationCode: string | null;
  unitCode: string | null;
  strategy: 'override' | 'unit_acronym' | 'unit_name' | 'org_acronym' | 'org_name' | 'unmatched';
}

/**
 * Mapa explícito de siglas/nomes do TCE-AC que divergem da grafia do QDD.
 * Cada entrada aponta para códigos de unidade (`unitCode`) ou órgão (`orgCode`)
 * preferenciais, sempre conferidos contra o catálogo ativo daquele exercício.
 */
const ACRONYM_TO_PREFERRED_SCOPE: Record<
  string,
  { organizationCode: string; unitCode: string; fallbackOrgCodes?: string[] }
> = {
  // Secretarias e órgãos diretos (unitCode '001')
  SEGOV: { organizationCode: '445', unitCode: '001' },
  SECC: { organizationCode: '446', unitCode: '001' },
  CASACIVIL: { organizationCode: '446', unitCode: '001' },
  CASMIL: { organizationCode: '447', unitCode: '001' },
  CGE: { organizationCode: '448', unitCode: '001' },
  GABVICE: { organizationCode: '450', unitCode: '001' },
  PCAC: { organizationCode: '451', unitCode: '001' },
  CEPDEC: { organizationCode: '452', unitCode: '001' },
  PGE: { organizationCode: '510', unitCode: '001' },
  PMAC: { organizationCode: '608', unitCode: '001' },
  CBMAC: { organizationCode: '609', unitCode: '001' },
  SECOM: { organizationCode: '711', unitCode: '001' },
  SEPLAN: { organizationCode: '713', unitCode: '001' },
  SEAD: { organizationCode: '714', unitCode: '001' },
  SEFAZ: { organizationCode: '715', unitCode: '001' },
  SEE: { organizationCode: '717', unitCode: '001' },
  SEEL: { organizationCode: '718', unitCode: '001' },
  SEJUSP: { organizationCode: '719', unitCode: '001' },
  SEMA: { organizationCode: '720', unitCode: '001' },
  SESACRE: { organizationCode: '721', unitCode: '001' },
  SEPI: { organizationCode: '722', unitCode: '001' },
  SEHURB: { organizationCode: '744', unitCode: '001' },
  SEAGRI: { organizationCode: '753', unitCode: '001' },
  SEOP: { organizationCode: '754', unitCode: '001' },
  SETE: { organizationCode: '759', unitCode: '001' },
  SEASDH: { organizationCode: '760', unitCode: '001' },
  SEICT: { organizationCode: '761', unitCode: '001' },
  SEMULHER: { organizationCode: '762', unitCode: '001' },
  REPAC: { organizationCode: '444', unitCode: '001' },
  ALEAC: { organizationCode: '101', unitCode: '001' },
  TCE: { organizationCode: '102', unitCode: '001' },
  TCEAC: { organizationCode: '102', unitCode: '001' },
  TJAC: { organizationCode: '203', unitCode: '001' },
  MPAC: { organizationCode: '304', unitCode: '001' },
  DPE: { organizationCode: '305', unitCode: '001' },
  DPEAC: { organizationCode: '305', unitCode: '001' },

  // Autarquias, fundações e empresas públicas (unidades vinculadas)
  FUNDAC: { organizationCode: '711', unitCode: '308' },
  ACREPREVIDENCIA: { organizationCode: '714', unitCode: '211' },
  FDRHCD: { organizationCode: '717', unitCode: '306', fallbackOrgCodes: ['714'] },
  JUCEAC: { organizationCode: '715', unitCode: '205' },
  AGEAC: { organizationCode: '754', unitCode: '210', fallbackOrgCodes: ['715'] },
  AGEACRE: { organizationCode: '754', unitCode: '210', fallbackOrgCodes: ['715'] },
  CODISACRE: { organizationCode: '715', unitCode: '403' },
  COLONACRE: { organizationCode: '715', unitCode: '404' },
  COHAB: { organizationCode: '715', unitCode: '501' },
  COHABAC: { organizationCode: '715', unitCode: '501' },
  SANACRE: { organizationCode: '754', unitCode: '502', fallbackOrgCodes: ['715'] },
  CILA: { organizationCode: '715', unitCode: '504' },
  BANACRE: { organizationCode: '715', unitCode: '510' },
  CDSA: { organizationCode: '715', unitCode: '512' },
  IEPTEC: { organizationCode: '717', unitCode: '212' },
  FEM: { organizationCode: '717', unitCode: '303' },
  DETRAN: { organizationCode: '719', unitCode: '204' },
  DETRANAC: { organizationCode: '719', unitCode: '204' },
  IAPEN: { organizationCode: '719', unitCode: '209' },
  ISE: { organizationCode: '719', unitCode: '213' },
  PROCON: { organizationCode: '719', unitCode: '216', fallbackOrgCodes: ['760'] },
  PROCONAC: { organizationCode: '719', unitCode: '216', fallbackOrgCodes: ['760'] },
  IMAC: { organizationCode: '720', unitCode: '202' },
  ITERACRE: { organizationCode: '744', unitCode: '206', fallbackOrgCodes: ['720'] },
  IMC: { organizationCode: '720', unitCode: '215' },
  FUNDHACRE: { organizationCode: '721', unitCode: '302' },
  DERACRE: { organizationCode: '744', unitCode: '201' },
  SANEACRE: { organizationCode: '744', unitCode: '203', fallbackOrgCodes: ['754'] },
  IDAF: { organizationCode: '753', unitCode: '207' },
  CAGEACRE: { organizationCode: '753', unitCode: '401' },
  EMATER: { organizationCode: '753', unitCode: '402' },
  EMATERAC: { organizationCode: '753', unitCode: '402' },
  FADES: { organizationCode: '760', unitCode: '307' },
  IPEM: { organizationCode: '761', unitCode: '214' },
  IPEMAC: { organizationCode: '761', unitCode: '214' },
  FUNTAC: { organizationCode: '761', unitCode: '301' },
  FAPAC: { organizationCode: '761', unitCode: '309' },
  ACREDATA: { organizationCode: '761', unitCode: '503' },
  ANAC: { organizationCode: '761', unitCode: '506' },
  AZPE: { organizationCode: '761', unitCode: '511' },
  AZPEAC: { organizationCode: '761', unitCode: '511' },
  FUNDES: { organizationCode: '721', unitCode: '607' },
  CEJUR: { organizationCode: '510', unitCode: '621' },
};

const NAME_FRAGMENT_TO_ACRONYM: readonly [string, string][] = [
  ['CASA MILITAR', 'CASMIL'],
  ['GABINETE MILITAR', 'CASMIL'],
  ['CASA CIVIL', 'SECC'],
  ['CONTROLADORIA GERAL DO ESTADO', 'CGE'],
  ['PROCURADORIA GERAL DO ESTADO', 'PGE'],
  ['GABINETE DA VICE GOVERNADORA', 'GABVICE'],
  ['GABINETE DO VICE GOVERNADOR', 'GABVICE'],
  ['GABINETE DO VICE-GOVERNADOR', 'GABVICE'],
  ['GABINETE DA VICE-GOVERNADORA', 'GABVICE'],
  ['FUNDO ESTADUAL DE SAUDE', 'FUNDES'],
  ['ESTUDOS JURIDICOS', 'CEJUR'],
  ['REPRESENTACAO DO GOVERNO EM BRASILIA', 'REPAC'],
  ['ESCRITORIO DE REPRESENTACAO EM BRASILIA', 'REPAC'],
  ['PROTECAO E DEFESA CIVIL', 'CEPDEC'],
  ['POLICIA CIVIL', 'PCAC'],
  ['POLICIA MILITAR', 'PMAC'],
  ['CORPO DE BOMBEIRO', 'CBMAC'],
  ['CORPO DE BOMBEIROS', 'CBMAC'],
  ['HOSPITAL ESTADUAL DO ACRE', 'FUNDHACRE'],
  ['HOSPITAL DAS CLINICAS DO ACRE', 'FUNDHACRE'],
  ['AGUA E ESGOTO DO ESTADO DO ACRE', 'SANEACRE'],
  ['ESTRADAS DE RODAGEM', 'DERACRE'],
  ['EDUCACAO PROFISSIONAL E TECNOLOGICA', 'IEPTEC'],
  ['ELIAS MANSOUR', 'FEM'],
  ['ALDEIA DE COMUNICACAO', 'FUNDAC'],
  ['PREVIDENCIA DO ESTADO DO ACRE', 'ACREPREVIDENCIA'],
  ['JUNTA COMERCIAL', 'JUCEAC'],
  ['AGENCIA REGULADORA', 'AGEAC'],
  ['DESENVOLVIMENTO INDUSTRIAL', 'CODISACRE'],
  ['COLONIZACAO DO ACRE', 'COLONACRE'],
  ['HABITACAO DO ACRE', 'COHAB'],
  ['SANEAMENTO DO ACRE', 'SANACRE'],
  ['INDUSTRIAL DE LATICINIOS', 'CILA'],
  ['BANCO DO ESTADO DO ACRE', 'BANACRE'],
  ['SERVICOS AMBIENTAIS', 'CDSA'],
  ['DEPARTAMENTO ESTADUAL DE TRANSITO', 'DETRAN'],
  ['ADMINISTRACAO PENITENCIARIA', 'IAPEN'],
  ['SOCIO EDUCATIVO', 'ISE'],
  ['SOCIOEDUCATIVO', 'ISE'],
  ['DEFESA DO CONSUMIDOR', 'PROCON'],
  ['MEIO AMBIENTE DO ACRE', 'IMAC'],
  ['TERRAS DO ACRE', 'ITERACRE'],
  ['MUDANCAS CLIMATICAS', 'IMC'],
  ['DEFESA AGROPECUARIA', 'IDAF'],
  ['ARMAZENS GERAIS', 'CAGEACRE'],
  ['ASSISTENCIA TECNICA E EXTENSAO RURAL', 'EMATER'],
  ['PESOS E MEDIDAS', 'IPEM'],
  ['FUNDACAO DE TECNOLOGIA', 'FUNTAC'],
  ['AMPARO A PESQUISA', 'FAPAC'],
  ['PROCESSAMENTO DE DADOS', 'ACREDATA'],
  ['AGENCIA DE NEGOCIOS', 'ANAC'],
  ['ZONA DE PROCESSAMENTO DE EXPORTACAO', 'AZPE'],
  ['BEM ESTAR SOCIAL', 'FADES'],
  ['SECRETARIA DE ESTADO DE SAUDE', 'SESACRE'],
  ['SECRETARIA DE ESTADO DE EDUCACAO', 'SEE'],
  ['SECRETARIA DE ESTADO DA EDUCACAO', 'SEE'],
  ['SECRETARIA DE ESTADO DE PLANEJAMENTO', 'SEPLAN'],
  ['SECRETARIA DE ESTADO DE ADMINISTRACAO', 'SEAD'],
  ['SECRETARIA DE ESTADO DA FAZENDA', 'SEFAZ'],
  ['SECRETARIA DE ESTADO DE GOVERNO', 'SEGOV'],
  ['SECRETARIA DE ESTADO DE COMUNICACAO', 'SECOM'],
  ['SECRETARIA DE ESTADO DE JUSTICA', 'SEJUSP'],
  ['SECRETARIA DE ESTADO DO MEIO AMBIENTE', 'SEMA'],
  ['SECRETARIA DE ESTADO DE MEIO AMBIENTE', 'SEMA'],
  ['SECRETARIA DE ESTADO DE OBRAS PUBLICAS', 'SEOP'],
  ['SECRETARIA DE ESTADO DE HABITACAO', 'SEHURB'],
  ['SECRETARIA DE ESTADO DE AGRICULTURA', 'SEAGRI'],
  ['SECRETARIA DE ESTADO DE TURISMO', 'SETE'],
  ['SECRETARIA DE ESTADO DE ASSISTENCIA SOCIAL', 'SEASDH'],
  ['SECRETARIA DE ESTADO DE INDUSTRIA', 'SEICT'],
  ['SECRETARIA DE ESTADO DA MULHER', 'SEMULHER'],
  ['ESPORTE E LAZER', 'SEEL'],
  ['POVOS INDIGENAS', 'SEPI'],
];

function extractTrailingAcronym(normalized: string): string | null {
  const parts = normalized.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  const compact = last.replace(/[^A-Z0-9]/g, '');
  if (compact.length >= 2 && compact.length <= 16 && last.split(' ').length <= 2) {
    return compact;
  }
  return null;
}

function stripTrailingAcronym(normalized: string): string {
  const parts = normalized.split(/\s*-\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    if (last.length <= 18 && last.split(' ').length <= 2) {
      return parts.slice(0, -1).join(' ');
    }
  }
  return normalized;
}

export function buildEntityMatcher(
  organizations: BudgetOrgCatalogItem[],
  units: BudgetUnitCatalogItem[],
) {
  const orgByCode = new Map(organizations.map((o) => [o.code, o]));
  const unitSet = new Map<string, BudgetUnitCatalogItem>();
  // Prioriza unidades não realocadas quando o mesmo código de unidade aparece em 2 órgãos
  const unitsByCode = new Map<string, BudgetUnitCatalogItem[]>();
  for (const unit of units) {
    unitSet.set(`${unit.organizationCode}/${unit.code}`, unit);
    const list = unitsByCode.get(unit.code) ?? [];
    list.push(unit);
    unitsByCode.set(unit.code, list);
  }

  const pickPreferredUnit = (
    orgCode: string,
    unitCode: string,
    fallbackOrgCodes?: string[],
  ): { organizationCode: string; unitCode: string } | null => {
    if (unitCode === '001') {
      if (orgByCode.has(orgCode)) return { organizationCode: orgCode, unitCode: '001' };
      return null;
    }
    const direct = unitSet.get(`${orgCode}/${unitCode}`);
    if (direct && !direct.relocated) return { organizationCode: direct.organizationCode, unitCode: direct.code };
    for (const fb of fallbackOrgCodes ?? []) {
      const alt = unitSet.get(`${fb}/${unitCode}`);
      if (alt && !alt.relocated) return { organizationCode: alt.organizationCode, unitCode: alt.code };
    }
    if (direct) return { organizationCode: direct.organizationCode, unitCode: direct.code };
    const anyMatch = (unitsByCode.get(unitCode) ?? []).find((u) => !u.relocated) ?? unitsByCode.get(unitCode)?.[0];
    if (anyMatch) return { organizationCode: anyMatch.organizationCode, unitCode: anyMatch.code };
    // Se a unidade não existir naquele exercício, vincula ao órgão pai se ele existir
    if (orgByCode.has(orgCode)) return { organizationCode: orgCode, unitCode: '001' };
    return null;
  };

  // Índices dinâmicos por sigla e nome normalizado para entidades fora do mapa explícito
  const unitByAcronym = new Map<string, BudgetUnitCatalogItem>();
  const unitByName = new Map<string, BudgetUnitCatalogItem>();
  for (const unit of units) {
    if (unit.code === '001') continue;
    const norm = normalizeEntityText(unit.name);
    const acr = extractTrailingAcronym(norm);
    if (acr && (!unitByAcronym.has(acr) || !unit.relocated)) {
      unitByAcronym.set(acr, unit);
    }
    const base = stripTrailingAcronym(norm);
    if (base && (!unitByName.has(base) || !unit.relocated)) {
      unitByName.set(base, unit);
    }
  }

  const orgByAcronym = new Map<string, BudgetOrgCatalogItem>();
  const orgByName = new Map<string, BudgetOrgCatalogItem>();
  for (const org of organizations) {
    const norm = normalizeEntityText(org.name);
    const acr = extractTrailingAcronym(norm);
    if (acr) orgByAcronym.set(acr, org);
    orgByName.set(stripTrailingAcronym(norm), org);
  }

  return function matchEntity(entityName: string): EntityMatchResult {
    const norm = normalizeEntityText(entityName);
    if (!norm) return { organizationCode: null, unitCode: null, strategy: 'unmatched' };

    // 1. Sigla explícita no sufixo (ex.: "... - SESACRE", "... – SEAD", "... - COHAB-AC")
    const trailingAcr = extractTrailingAcronym(norm);
    if (trailingAcr && ACRONYM_TO_PREFERRED_SCOPE[trailingAcr]) {
      const pref = ACRONYM_TO_PREFERRED_SCOPE[trailingAcr];
      const resolved = pickPreferredUnit(pref.organizationCode, pref.unitCode, pref.fallbackOrgCodes);
      if (resolved) return { ...resolved, strategy: 'override' };
    }

    // 2. Fragmento de nome conhecido (ex.: "CASA MILITAR", "SECRETARIA DE ESTADO DA CASA CIVIL")
    for (const [fragment, acronym] of NAME_FRAGMENT_TO_ACRONYM) {
      if (norm.includes(fragment)) {
        const pref = ACRONYM_TO_PREFERRED_SCOPE[acronym];
        if (pref) {
          const resolved = pickPreferredUnit(pref.organizationCode, pref.unitCode, pref.fallbackOrgCodes);
          if (resolved) return { ...resolved, strategy: 'override' };
        }
      }
    }

    // 3. Fallback dinâmico por sigla de unidade / órgão
    if (trailingAcr) {
      const unit = unitByAcronym.get(trailingAcr);
      if (unit) return { organizationCode: unit.organizationCode, unitCode: unit.code, strategy: 'unit_acronym' };
      const org = orgByAcronym.get(trailingAcr);
      if (org) return { organizationCode: org.code, unitCode: '001', strategy: 'org_acronym' };
    }

    // 4. Fallback dinâmico por nome normalizado
    const base = stripTrailingAcronym(norm);
    const unitByExact = unitByName.get(base);
    if (unitByExact) {
      return { organizationCode: unitByExact.organizationCode, unitCode: unitByExact.code, strategy: 'unit_name' };
    }
    const orgByExact = orgByName.get(base);
    if (orgByExact) {
      return { organizationCode: orgByExact.code, unitCode: '001', strategy: 'org_name' };
    }

    return { organizationCode: null, unitCode: null, strategy: 'unmatched' };
  };
}

// ── Parser defensivo das páginas HTML do TCE-AC ──────────────────────────────

export interface ParsedProcurementRow {
  year: number;
  type: ProcurementType;
  externalId: string | null;
  number: string;
  processNumber: string | null;
  entityName: string;
  modality: string | null;
  object: string | null;
  supplier: string | null;
  phase: string | null;
  status: string | null;
  estimatedValue: number;
  adjudicatedValue: number;
  startDate: string | null;
  endDate: string | null;
  detailUrl: string | null;
}

/**
 * Extrai o array JSON embutido em `<script>` nas páginas do Portal das Licitações
 * do TCE-AC (ex.: `const RAW = [...]`, `const DADOS = [...]`, `var data = [...]`).
 * Encontra o primeiro array de objetos contendo campos típicos de licitação/contrato.
 */
export function extractEmbeddedDataArray(html: string): Record<string, unknown>[] {
  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  const candidates: Record<string, unknown>[][] = [];

  for (const match of html.matchAll(scriptRegex)) {
    const script = match[1];
    if (!script || script.length < 10) continue;

    // Procura atribuições de array: `= [{...}]` ou `= []`
    const assignRegex = /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(\[[\s\S]*?\])\s*;/g;
    for (const assign of script.matchAll(assignRegex)) {
      const raw = assign[1];
      if (!raw.startsWith('[{')) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) {
          candidates.push(parsed as Record<string, unknown>[]);
        }
      } catch {
        // Ignora arrays JS não-JSON (ex.: com funções ou chaves sem aspas)
      }
    }
  }

  if (candidates.length === 0) return [];
  // Retorna o maior array de objetos encontrado no HTML (o dataset completo do grid)
  candidates.sort((a, b) => b.length - a.length);
  return candidates[0];
}

function pickField(row: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  // Fallback case-insensitive
  const lowerMap = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
  for (const key of keys) {
    const v = lowerMap.get(key.toLowerCase());
    if (v !== undefined && v !== null && String(v).trim() !== '') return v;
  }
  return null;
}

/**
 * Converte um objeto bruto extraído do `<script>` do TCE-AC para o formato
 * normalizado `ParsedProcurementRow`, omitindo nomes de pessoas físicas
 * (`Fiscal` / `Responsável`) conforme regra R9.
 */
export function normalizeRawTceRow(
  type: ProcurementType,
  year: number,
  raw: Record<string, unknown>,
): ParsedProcurementRow {
  const externalId = cleanStr(
    pickField(raw, [
      'id',
      'id_licitacao',
      'id_carona',
      'id_dispensa',
      'id_inexigibilidade',
      'id_credenciamento',
      'id_contrato',
      'id_equivalente',
      'idLicitacao',
      'idContrato',
      'codigo',
    ]),
  );

  const entityName =
    cleanStr(pickField(raw, ['ent', 'entidade', 'Entidade', 'nm_entidade', 'nome_entidade'])) ??
    'ENTIDADE NÃO INFORMADA';

  const object = cleanStr(pickField(raw, ['objeto', 'Objeto', 'ds_objeto', 'descricao']));

  if (type === 'LICITACAO') {
    const number = cleanStr(pickField(raw, ['numero', 'Numero', 'num_licitacao', 'nr_licitacao'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['num_processo', 'processo', 'nr_processo'])),
      entityName,
      modality: cleanStr(pickField(raw, ['modal', 'modalidade', 'Modalidade', 'nm_modalidade'])),
      object,
      supplier: null,
      phase: cleanStr(pickField(raw, ['fase', 'Fase', 'ds_fase'])),
      status: cleanStr(pickField(raw, ['status', 'Status', 'situacao'])),
      estimatedValue: parseBrlMoney(
        pickField(raw, ['vl_est', 'valor_estimado', 'Valor_Estimado', 'vl_estimado', 'valorEstimado']),
      ),
      adjudicatedValue: parseBrlMoney(
        pickField(raw, ['vl_adj', 'valor_adjudicado', 'Valor_Adjudicado', 'vl_adjudicado', 'valorAdjudicado']),
      ),
      startDate: cleanStr(pickField(raw, ['abertura', 'data_abertura', 'Data_Abertura', 'dt_abertura'])),
      endDate: null,
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'ADESAO') {
    const number = cleanStr(pickField(raw, ['proc', 'num_processo', 'Num_Processo', 'numero', 'processo'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['pregao', 'num_pregao', 'Num_Pregao'])),
      entityName,
      modality: cleanStr(pickField(raw, ['natureza', 'modalidade'])) ?? 'Adesão / Carona',
      object,
      supplier: cleanStr(pickField(raw, ['detentores', 'orgao', 'orgao_gerenciador', 'Orgao_Gerenciador'])),
      phase: cleanStr(pickField(raw, ['elemento'])),
      status: cleanStr(pickField(raw, ['orgao'])),
      estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor', 'vl_adesao', 'vl_total'])),
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['adesao', 'data_adesao', 'Data_Adesao', 'dt_adesao'])),
      endDate: cleanStr(pickField(raw, ['validade', 'validade_ata', 'Validade_Ata', 'dt_validade'])),
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'DISPENSA') {
    const number = cleanStr(pickField(raw, ['numero', 'num_dispensa', 'Num_Dispensa'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['num_processo', 'processo'])),
      entityName,
      modality: cleanStr(pickField(raw, ['natureza_label', 'natureza', 'Natureza', 'tipo'])),
      object,
      // Responsável (PF) omitido intencionalmente (R9)
      supplier: cleanStr(pickField(raw, ['fornecedor', 'Fornecedor', 'contratado'])),
      phase: null,
      status: null,
      estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor', 'vl_dispensa', 'vl_total'])),
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['autorizacao', 'data_autorizacao', 'Data_Autorizacao', 'dt_autorizacao'])),
      endDate: null,
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'INEXIGIBILIDADE') {
    const number = cleanStr(pickField(raw, ['numero', 'num_processo', 'Num_Processo'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: null,
      entityName,
      modality: cleanStr(pickField(raw, ['natureza_label', 'natureza', 'Natureza', 'tipo'])),
      object,
      // Responsável (PF) omitido intencionalmente (R9); Fornecedor (contratado) preservado
      supplier: cleanStr(pickField(raw, ['fornecedor', 'Fornecedor', 'contratado'])),
      phase: null,
      status: null,
      estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor', 'vl_inexigibilidade', 'vl_total'])),
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['cadastro', 'data_cadastro', 'Data_Cadastro', 'dt_cadastro'])),
      endDate: null,
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'CREDENCIAMENTO') {
    const number = cleanStr(pickField(raw, ['credenciamento', 'num_credenciamento', 'Num_Credenciamento', 'numero'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['processo', 'num_processo', 'Num_Processo'])),
      entityName,
      modality: cleanStr(pickField(raw, ['natureza_label', 'natureza', 'Natureza', 'tipo'])),
      object,
      supplier: null,
      phase: null,
      status: null,
      estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor', 'vl_estimado'])),
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['inicio', 'inicio_vigencia', 'Inicio_Vigencia', 'dt_inicio'])),
      endDate: cleanStr(pickField(raw, ['fim', 'fim_vigencia', 'Fim_Vigencia', 'dt_fim'])),
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'CONTRATO') {
    const number = cleanStr(pickField(raw, ['numero', 'Numero', 'num_contrato', 'nr_contrato'])) ?? 'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['id_contabil', 'num_processo', 'processo'])),
      entityName,
      modality: cleanStr(pickField(raw, ['modalidade', 'Modalidade', 'nm_modalidade'])),
      object,
      supplier: cleanStr(pickField(raw, ['fornecedor', 'Fornecedor', 'contratado'])),
      phase: cleanStr(pickField(raw, ['fase', 'situacao', 'status'])),
      status: cleanStr(pickField(raw, ['publicacao'])),
      estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor', 'vl_contrato', 'vl_total'])),
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['vigencia_ini', 'vigencia_inicial', 'Vigencia_Inicial', 'dt_inicio'])),
      endDate: cleanStr(pickField(raw, ['vigencia_fim', 'vigencia_final', 'Vigencia_Final', 'dt_fim'])),
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  if (type === 'FISCAL_CONTRATO') {
    // Nome do fiscal (pessoa física) omitido intencionalmente (contrato R9)
    const number =
      cleanStr(pickField(raw, ['numero', 'num_cont', 'num_contabil', 'nr_contabil', 'numero_contrato'])) ??
      externalId ??
      'S/N';
    return {
      year,
      type,
      externalId,
      number,
      processNumber: cleanStr(pickField(raw, ['num_cont', 'num_contabil'])),
      entityName,
      modality: cleanStr(pickField(raw, ['funcao', 'Funcao', 'tp_funcao', 'papel'])),
      object,
      supplier: cleanStr(pickField(raw, ['fornecedor', 'Fornecedor', 'contratado'])),
      phase: cleanStr(pickField(raw, ['sit_contrato', 'situacao_contrato', 'status_contrato'])),
      status: cleanStr(pickField(raw, ['sit_desig', 'sit_designacao', 'situacao_designacao'])),
      estimatedValue: 0,
      adjudicatedValue: 0,
      startDate: cleanStr(pickField(raw, ['vigencia_ini', 'inicio', 'vig_inicial', 'vigencia_inicial'])),
      endDate: cleanStr(pickField(raw, ['vigencia_fim', 'fim', 'vig_final', 'vigencia_final'])),
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  }

  // EQUIVALENTE_CONTRATO
  const number = cleanStr(pickField(raw, ['numero', 'Numero', 'num_empenho'])) ?? 'S/N';
  return {
    year,
    type,
    externalId,
    number,
    processNumber: cleanStr(pickField(raw, ['origem', 'Origem'])),
    entityName,
    modality: cleanStr(pickField(raw, ['tipo_empenho', 'Tipo_Empenho', 'tipo'])),
    object,
    supplier: cleanStr(pickField(raw, ['fornecedor', 'Fornecedor'])),
    phase: null,
    status: null,
    estimatedValue: parseBrlMoney(pickField(raw, ['valor', 'Valor'])),
    adjudicatedValue: 0,
    startDate: cleanStr(pickField(raw, ['data_empenho', 'Data_Empenho', 'data'])),
    endDate: null,
    detailUrl: tceDetailUrl(type, year, externalId),
  };
}

export function parseTceHtml(type: ProcurementType, year: number, html: string): ParsedProcurementRow[] {
  const rawRows = extractEmbeddedDataArray(html);
  return rawRows.map((row) => normalizeRawTceRow(type, year, row));
}

// ── DTOs e agregações puras para a API e UI ──────────────────────────────────

export interface ProcurementRecordDto {
  id: string;
  year: number;
  type: ProcurementType;
  externalId: string | null;
  number: string;
  processNumber: string | null;
  entityName: string;
  organizationCode: string | null;
  unitCode: string | null;
  modality: string | null;
  object: string | null;
  supplier: string | null;
  /**
   * Todos os fornecedores do processo, depois de `mergeDuplicateProcurementRows`
   * (o TCE-AC repete o processo numa linha por fornecedor). Ausente = `[supplier]`.
   */
  suppliers?: string[];
  phase: string | null;
  status: string | null;
  estimatedValue: number;
  adjudicatedValue: number;
  /**
   * Presente quando o valor do portal foi corrigido (`procurement-corrections.ts`): o
   * adjudicado, na licitação, ou o valor, no contrato. Guarda o publicado e o empenho que prova.
   */
  correction?: { published: number; noteYear: number; noteNumber: string };
  startDate: string | null;
  endDate: string | null;
  detailUrl: string | null;
}

export interface ProcurementTypeSummary {
  type: ProcurementType;
  label: string;
  shortLabel: string;
  count: number;
  matchedCount: number;
  estimatedTotal: number;
  adjudicatedTotal: number;
}

export interface ProcurementOrgSummary {
  organizationCode: string | null;
  organizationName: string;
  count: number;
  estimatedTotal: number;
  adjudicatedTotal: number;
  byType: Record<ProcurementType, { count: number; value: number }>;
  units: {
    unitCode: string | null;
    unitName: string;
    count: number;
    estimatedTotal: number;
  }[];
}

export interface ProcurementDto {
  year: number;
  collectedAt: string | null;
  totalCount: number;
  matchedCount: number;
  unmatchedCount: number;
  unmatchedEntities: { entityName: string; count: number }[];
  byType: ProcurementTypeSummary[];
  byOrganization: ProcurementOrgSummary[];
  records: ProcurementRecordDto[];
  /** Anos coletados, do mais recente ao mais antigo (preenchido pela rota). */
  availableYears?: number[];
  /**
   * Ano do catálogo de órgãos usado nos nomes (`nearestCatalogYear`): difere de
   * `year` quando o ano não tem QDD carregado. `null` sem catálogo nenhum.
   */
  catalogYear?: number | null;
  /**
   * Contratos **de outros anos** ainda vigentes hoje (fim da vigência ≥ hoje). Entram
   * no alerta de vencimento da aba, que é sobre hoje e não sobre o ano escolhido.
   */
  activeContractsOtherYears?: ProcurementRecordDto[];
}

// ── Transporte compacto (rota → página) ──────────────────────────────────────
//
// Um ano inteiro em JSON comum chega a 5,7 MB (2026), porque cada registro repete
// o nome dos 19 campos. A rota manda colunas + linhas (2026: 3,2 MB) e a página
// reconstrói os registros; o painel não percebe. Nasceu para caber no limite de
// 4,5 MB da Vercel; na VPS do Estado o limite não existe, mas a resposta menor
// continua valendo na rede do Estado. `id` e `detailUrl` não viajam: o `id` do banco muda a cada coleta e o
// link sai de `tceDetailUrl`.

export const PROCUREMENT_WIRE_COLUMNS = [
  'year',
  'type',
  'externalId',
  'number',
  'processNumber',
  'entityName',
  'organizationCode',
  'unitCode',
  'modality',
  'object',
  'supplier',
  'suppliers',
  'phase',
  'status',
  'estimatedValue',
  'adjudicatedValue',
  'correction',
  'startDate',
  'endDate',
] as const satisfies readonly (keyof ProcurementRecordDto)[];

export interface ProcurementWireRecords {
  columns: readonly string[];
  rows: unknown[][];
}

export type ProcurementWireDto = Omit<ProcurementDto, 'records' | 'activeContractsOtherYears'> & {
  records: ProcurementWireRecords;
  activeContractsOtherYears: ProcurementWireRecords;
};

export function encodeProcurementRecords(records: readonly ProcurementRecordDto[]): ProcurementWireRecords {
  return {
    columns: PROCUREMENT_WIRE_COLUMNS,
    rows: records.map((rec) => PROCUREMENT_WIRE_COLUMNS.map((column) => rec[column] ?? null)),
  };
}

/**
 * Reconstrói os registros. O `id` vira a chave estável do portal (tipo, ano,
 * `externalId` ou número) mais a posição, para ser único mesmo entre designações de
 * fiscal que compartilham o contrato.
 */
export function decodeProcurementRecords(wire: ProcurementWireRecords): ProcurementRecordDto[] {
  const index = new Map(wire.columns.map((column, i) => [column, i]));
  const get = (row: unknown[], column: (typeof PROCUREMENT_WIRE_COLUMNS)[number]) => {
    const i = index.get(column);
    return i === undefined ? null : (row[i] ?? null);
  };
  return wire.rows.map((row, position) => {
    const type = get(row, 'type') as ProcurementType;
    const year = Number(get(row, 'year'));
    const externalId = get(row, 'externalId') as string | null;
    const number = (get(row, 'number') as string | null) ?? 'S/N';
    const suppliers = get(row, 'suppliers') as string[] | null;
    const correction = get(row, 'correction') as ProcurementRecordDto['correction'] | null;
    return {
      id: `${type}|${year}|${externalId ?? number}|${position}`,
      year,
      type,
      externalId,
      number,
      processNumber: get(row, 'processNumber') as string | null,
      entityName: (get(row, 'entityName') as string | null) ?? 'ENTIDADE NÃO INFORMADA',
      organizationCode: get(row, 'organizationCode') as string | null,
      unitCode: get(row, 'unitCode') as string | null,
      modality: get(row, 'modality') as string | null,
      object: get(row, 'object') as string | null,
      supplier: get(row, 'supplier') as string | null,
      ...(suppliers ? { suppliers } : {}),
      phase: get(row, 'phase') as string | null,
      status: get(row, 'status') as string | null,
      estimatedValue: Number(get(row, 'estimatedValue') ?? 0),
      adjudicatedValue: Number(get(row, 'adjudicatedValue') ?? 0),
      ...(correction ? { correction } : {}),
      startDate: get(row, 'startDate') as string | null,
      endDate: get(row, 'endDate') as string | null,
      detailUrl: tceDetailUrl(type, year, externalId),
    };
  });
}

/** Decodifica a resposta da rota `/api/procurements` para o formato do painel. */
export function decodeProcurementDto(wire: ProcurementWireDto): ProcurementDto {
  return {
    ...wire,
    records: decodeProcurementRecords(wire.records),
    activeContractsOtherYears: decodeProcurementRecords(wire.activeContractsOtherYears),
  };
}

export function summarizeProcurements(
  year: number,
  records: ProcurementRecordDto[],
  orgNameByCode: Map<string, string>,
  unitNameByKey: Map<string, string>,
  collectedAt: string | null,
): ProcurementDto {
  const typeMap = new Map<ProcurementType, ProcurementTypeSummary>(
    PROCUREMENT_TYPES.map((type) => [
      type,
      {
        type,
        label: PROCUREMENT_TYPE_META[type].label,
        shortLabel: PROCUREMENT_TYPE_META[type].shortLabel,
        count: 0,
        matchedCount: 0,
        estimatedTotal: 0,
        adjudicatedTotal: 0,
      },
    ]),
  );

  const orgMap = new Map<
    string,
    {
      organizationCode: string | null;
      organizationName: string;
      count: number;
      estimatedTotal: number;
      adjudicatedTotal: number;
      byType: Record<ProcurementType, { count: number; value: number }>;
      units: Map<string, { unitCode: string | null; unitName: string; count: number; estimatedTotal: number }>;
    }
  >();

  const unmatchedMap = new Map<string, number>();
  let matchedCount = 0;

  const emptyByType = (): Record<ProcurementType, { count: number; value: number }> => ({
    LICITACAO: { count: 0, value: 0 },
    ADESAO: { count: 0, value: 0 },
    DISPENSA: { count: 0, value: 0 },
    INEXIGIBILIDADE: { count: 0, value: 0 },
    CREDENCIAMENTO: { count: 0, value: 0 },
    CONTRATO: { count: 0, value: 0 },
    FISCAL_CONTRATO: { count: 0, value: 0 },
    EQUIVALENTE_CONTRATO: { count: 0, value: 0 },
  });

  for (const rec of records) {
    const tSummary = typeMap.get(rec.type)!;
    tSummary.count += 1;
    tSummary.estimatedTotal += rec.estimatedValue;
    tSummary.adjudicatedTotal += rec.adjudicatedValue;

    if (rec.organizationCode) {
      matchedCount += 1;
      tSummary.matchedCount += 1;
    } else {
      unmatchedMap.set(rec.entityName, (unmatchedMap.get(rec.entityName) ?? 0) + 1);
    }

    const orgKey = rec.organizationCode ?? '__UNMATCHED__';
    let orgEntry = orgMap.get(orgKey);
    if (!orgEntry) {
      orgEntry = {
        organizationCode: rec.organizationCode,
        organizationName: rec.organizationCode
          ? (orgNameByCode.get(rec.organizationCode) ?? `Órgão ${rec.organizationCode}`)
          : 'Sem vínculo no QDD',
        count: 0,
        estimatedTotal: 0,
        adjudicatedTotal: 0,
        byType: emptyByType(),
        units: new Map(),
      };
      orgMap.set(orgKey, orgEntry);
    }

    orgEntry.count += 1;
    orgEntry.estimatedTotal += rec.estimatedValue;
    orgEntry.adjudicatedTotal += rec.adjudicatedValue;
    orgEntry.byType[rec.type].count += 1;
    orgEntry.byType[rec.type].value += rec.estimatedValue;

    const unitKey = rec.organizationCode
      ? `${rec.organizationCode}/${rec.unitCode ?? '001'}`
      : rec.entityName;
    let unitEntry = orgEntry.units.get(unitKey);
    if (!unitEntry) {
      const resolvedUnitName = rec.organizationCode
        ? rec.unitCode === '001' || !rec.unitCode
          ? 'Unidade Gestora (Secretaria)'
          : (unitNameByKey.get(`${rec.organizationCode}/${rec.unitCode}`) ?? `Unidade ${rec.unitCode}`)
        : rec.entityName;
      unitEntry = {
        unitCode: rec.unitCode,
        unitName: resolvedUnitName,
        count: 0,
        estimatedTotal: 0,
      };
      orgEntry.units.set(unitKey, unitEntry);
    }
    unitEntry.count += 1;
    unitEntry.estimatedTotal += rec.estimatedValue;
  }

  const byOrganization: ProcurementOrgSummary[] = [...orgMap.values()]
    .map((o) => ({
      organizationCode: o.organizationCode,
      organizationName: o.organizationName,
      count: o.count,
      estimatedTotal: o.estimatedTotal,
      adjudicatedTotal: o.adjudicatedTotal,
      byType: o.byType,
      units: [...o.units.values()].sort((a, b) => b.estimatedTotal - a.estimatedTotal || b.count - a.count),
    }))
    .sort((a, b) => {
      if (a.organizationCode === null && b.organizationCode !== null) return 1;
      if (b.organizationCode === null && a.organizationCode !== null) return -1;
      return b.estimatedTotal - a.estimatedTotal || b.count - a.count;
    });

  const unmatchedEntities = [...unmatchedMap.entries()]
    .map(([entityName, count]) => ({ entityName, count }))
    .sort((a, b) => b.count - a.count || a.entityName.localeCompare(b.entityName, 'pt-BR'));

  return {
    year,
    collectedAt,
    totalCount: records.length,
    matchedCount,
    unmatchedCount: records.length - matchedCount,
    unmatchedEntities,
    byType: [...typeMap.values()],
    byOrganization,
    records,
  };
}

// ── Indicadores, situação e filtros da aba Licitações (puros) ────────────────
//
// Tudo o que a aba calcula a partir dos registros mora aqui (contrato, seção 10.7):
// o componente só filtra pelo estado da tela e desenha. `todayIso` entra como
// parâmetro ("AAAA-MM-DD") para as regras de vigência serem testáveis.

/** "dd/mm/aaaa" (com ou sem hora) ou "aaaa-mm-dd" → "aaaa-mm-dd"; senão `null`. */
export function parseProcurementDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = value.trim();
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (br) {
    const [, d, m, y] = br;
    const month = Number(m);
    const day = Number(d);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

/** Soma `days` dias a uma data "aaaa-mm-dd" (UTC, sem fuso). */
export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

/** Hoje em Rio Branco, "aaaa-mm-dd". */
export function todayInRioBranco(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Rio_Branco',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export type ProcurementSituation =
  | 'HOMOLOGADA'
  | 'EM_ANDAMENTO'
  | 'FRACASSADA_DESERTA'
  | 'REVOGADA_ANULADA'
  | 'VIGENTE'
  | 'ENCERRADO'
  | 'SEM_VIGENCIA';

export const PROCUREMENT_SITUATION_LABELS: Record<ProcurementSituation, string> = {
  HOMOLOGADA: 'Homologada',
  EM_ANDAMENTO: 'Em andamento',
  FRACASSADA_DESERTA: 'Fracassada ou deserta',
  REVOGADA_ANULADA: 'Revogada ou anulada',
  VIGENTE: 'Vigente',
  ENCERRADO: 'Encerrado',
  SEM_VIGENCIA: 'Sem vigência informada',
};

/** Ordem de exibição das situações (licitação primeiro, depois vigência). */
export const PROCUREMENT_SITUATIONS = Object.keys(PROCUREMENT_SITUATION_LABELS) as ProcurementSituation[];

/** Prazo, em dias, do alerta de contratos perto do fim da vigência. */
export const CONTRACT_EXPIRY_WINDOW_DAYS = 90;

/**
 * Valor adjudicado acima deste múltiplo do estimado é tratado como erro de
 * digitação no portal (ex.: R$ 18,9 bi adjudicados sobre R$ 19 mi estimados em
 * 2026) e fica fora da economia. O registro continua na listagem, com o valor
 * como veio.
 */
export const ADJUDICATION_OUTLIER_FACTOR = 3;

/**
 * Situação de um registro:
 * - **Licitação:** pelo `status` do TCE-AC (HOMOLOGADA, FRACASSADA/DESERTA,
 *   REVOGADA/ANULADA); `phase` CONCLUIDO sem status conta como homologada; o resto
 *   (aberta, em andamento, retificação, impugnação, reabertura) é "em andamento".
 * - **Fiscais:** pela situação do contrato informada no portal (`phase`).
 * - **Contrato, adesão e credenciamento:** pela data de fim de vigência contra hoje.
 * - **Dispensa, inexigibilidade e equivalente:** não têm situação (`null`).
 */
export function procurementSituation(
  rec: Pick<ProcurementRecordDto, 'type' | 'phase' | 'status' | 'endDate'>,
  todayIso: string,
): ProcurementSituation | null {
  switch (rec.type) {
    case 'LICITACAO': {
      const status = normalizeEntityText(rec.status ?? '');
      const phase = normalizeEntityText(rec.phase ?? '');
      if (status.includes('HOMOLOG')) return 'HOMOLOGADA';
      if (status.includes('FRACASS') || status.includes('DESERT')) return 'FRACASSADA_DESERTA';
      if (status.includes('REVOG') || status.includes('ANULAD') || status.includes('CANCEL')) {
        return 'REVOGADA_ANULADA';
      }
      if (!status && phase.includes('CONCLU')) return 'HOMOLOGADA';
      return 'EM_ANDAMENTO';
    }
    case 'FISCAL_CONTRATO': {
      const phase = normalizeEntityText(rec.phase ?? '');
      if (phase.includes('VIGENTE')) return 'VIGENTE';
      if (phase.includes('ENCERR')) return 'ENCERRADO';
      return 'SEM_VIGENCIA';
    }
    case 'CONTRATO':
    case 'ADESAO':
    case 'CREDENCIAMENTO': {
      const end = parseProcurementDate(rec.endDate);
      if (!end) return 'SEM_VIGENCIA';
      return end >= todayIso ? 'VIGENTE' : 'ENCERRADO';
    }
    default:
      return null;
  }
}

interface DerivedRecord {
  todayIso: string;
  situation: ProcurementSituation | null;
  startIso: string | null;
  endIso: string | null;
  haystack: string | null;
}

/**
 * Derivados por registro (situação, datas ISO e texto de busca), calculados uma vez
 * e reaproveitados entre filtros e agregações. A aba refiltra ~8 mil registros a
 * cada tecla da busca; sem o cache, cada passagem normalizava tudo de novo.
 */
const derivedCache = new WeakMap<object, DerivedRecord>();

function derivedOf(rec: ProcurementRecordDto, todayIso: string): DerivedRecord {
  let entry = derivedCache.get(rec);
  if (!entry || entry.todayIso !== todayIso) {
    entry = {
      todayIso,
      situation: procurementSituation(rec, todayIso),
      startIso: parseProcurementDate(rec.startDate),
      endIso: parseProcurementDate(rec.endDate),
      haystack: entry?.haystack ?? null,
    };
    derivedCache.set(rec, entry);
  }
  return entry;
}

function haystackOf(rec: ProcurementRecordDto, todayIso: string): string {
  const entry = derivedOf(rec, todayIso);
  if (entry.haystack == null) {
    entry.haystack = normalizeProcurementSearch(
      `${rec.number} ${rec.processNumber ?? ''} ${rec.entityName} ${rec.modality ?? ''} ${rec.object ?? ''} ${procurementSuppliersOf(rec).join(' ')} ${rec.phase ?? ''} ${rec.status ?? ''}`,
    );
  }
  return entry.haystack;
}

/** Situação com cache (a mesma regra de `procurementSituation`). */
export function cachedProcurementSituation(rec: ProcurementRecordDto, todayIso: string) {
  return derivedOf(rec, todayIso).situation;
}

/** Data de início "aaaa-mm-dd" com cache. */
export function cachedProcurementStart(rec: ProcurementRecordDto, todayIso: string) {
  return derivedOf(rec, todayIso).startIso;
}

/** Valor adjudicado aproveitável para a economia (ver `ADJUDICATION_OUTLIER_FACTOR`). */
export function hasReliableAdjudication(rec: Pick<ProcurementRecordDto, 'estimatedValue' | 'adjudicatedValue'>) {
  return (
    rec.estimatedValue > 0 &&
    rec.adjudicatedValue > 0 &&
    rec.adjudicatedValue <= rec.estimatedValue * ADJUDICATION_OUTLIER_FACTOR
  );
}

export interface ProcurementGroupStats {
  key: string;
  /** Todos os registros do grupo, inclusive designações de fiscal. */
  count: number;
  licitacao: {
    count: number;
    value: number;
    homologated: number;
    failed: number;
    cancelled: number;
    inProgress: number;
    /** Estimado e adjudicado das homologadas com adjudicação aproveitável. */
    savingsBase: number;
    savingsAdjudicated: number;
    savingsSample: number;
    /** Homologadas cujo adjudicado ficou fora (zerado ou discrepante). */
    savingsExcluded: number;
  };
  contratos: {
    count: number;
    value: number;
    active: number;
    activeValue: number;
    expiring: number;
    expiringValue: number;
  };
  /** Dispensas + inexigibilidades. */
  direct: { count: number; value: number; dispensaCount: number; inexigibilidadeCount: number };
  adesao: { count: number; value: number };
  credenciamento: { count: number };
  fiscais: { count: number; active: number };
  equivalentes: { count: number; value: number };
}

function emptyGroupStats(key: string): ProcurementGroupStats {
  return {
    key,
    count: 0,
    licitacao: {
      count: 0,
      value: 0,
      homologated: 0,
      failed: 0,
      cancelled: 0,
      inProgress: 0,
      savingsBase: 0,
      savingsAdjudicated: 0,
      savingsSample: 0,
      savingsExcluded: 0,
    },
    contratos: { count: 0, value: 0, active: 0, activeValue: 0, expiring: 0, expiringValue: 0 },
    direct: { count: 0, value: 0, dispensaCount: 0, inexigibilidadeCount: 0 },
    adesao: { count: 0, value: 0 },
    credenciamento: { count: 0 },
    fiscais: { count: 0, active: 0 },
    equivalentes: { count: 0, value: 0 },
  };
}

function addToGroupStats(stats: ProcurementGroupStats, rec: ProcurementRecordDto, todayIso: string) {
  stats.count += 1;
  const value = rec.estimatedValue;
  switch (rec.type) {
    case 'LICITACAO': {
      const l = stats.licitacao;
      l.count += 1;
      l.value += value;
      const situation = derivedOf(rec, todayIso).situation;
      if (situation === 'HOMOLOGADA') {
        l.homologated += 1;
        if (hasReliableAdjudication(rec)) {
          l.savingsBase += rec.estimatedValue;
          l.savingsAdjudicated += rec.adjudicatedValue;
          l.savingsSample += 1;
        } else {
          l.savingsExcluded += 1;
        }
      } else if (situation === 'FRACASSADA_DESERTA') l.failed += 1;
      else if (situation === 'REVOGADA_ANULADA') l.cancelled += 1;
      else l.inProgress += 1;
      break;
    }
    case 'CONTRATO': {
      const c = stats.contratos;
      c.count += 1;
      c.value += value;
      const end = derivedOf(rec, todayIso).endIso;
      if (end && end >= todayIso) {
        c.active += 1;
        c.activeValue += value;
        if (end <= addDaysIso(todayIso, CONTRACT_EXPIRY_WINDOW_DAYS)) {
          c.expiring += 1;
          c.expiringValue += value;
        }
      }
      break;
    }
    case 'DISPENSA':
      stats.direct.count += 1;
      stats.direct.value += value;
      stats.direct.dispensaCount += 1;
      break;
    case 'INEXIGIBILIDADE':
      stats.direct.count += 1;
      stats.direct.value += value;
      stats.direct.inexigibilidadeCount += 1;
      break;
    case 'ADESAO':
      stats.adesao.count += 1;
      stats.adesao.value += value;
      break;
    case 'CREDENCIAMENTO':
      stats.credenciamento.count += 1;
      break;
    case 'FISCAL_CONTRATO':
      stats.fiscais.count += 1;
      if (derivedOf(rec, todayIso).situation === 'VIGENTE') stats.fiscais.active += 1;
      break;
    case 'EQUIVALENTE_CONTRATO':
      stats.equivalentes.count += 1;
      stats.equivalentes.value += value;
      break;
  }
}

/** Agrupa os registros por `keyOf` (órgão, unidade…) com os indicadores de cada grupo. */
export function aggregateProcurementGroups(
  records: readonly ProcurementRecordDto[],
  keyOf: (rec: ProcurementRecordDto) => string,
  todayIso: string,
): Map<string, ProcurementGroupStats> {
  const groups = new Map<string, ProcurementGroupStats>();
  for (const rec of records) {
    const key = keyOf(rec);
    let stats = groups.get(key);
    if (!stats) {
      stats = emptyGroupStats(key);
      groups.set(key, stats);
    }
    addToGroupStats(stats, rec, todayIso);
  }
  return groups;
}

/** Indicadores de um conjunto inteiro (a régua da aba). */
export function procurementStats(records: readonly ProcurementRecordDto[], todayIso: string): ProcurementGroupStats {
  const stats = emptyGroupStats('ALL');
  for (const rec of records) addToGroupStats(stats, rec, todayIso);
  return stats;
}

/**
 * Taxa de êxito, em %: homologadas ÷ licitações encerradas (homologadas +
 * fracassadas/desertas + revogadas/anuladas). As em andamento ficam fora da base.
 * `null` sem nenhuma encerrada.
 */
export function procurementSuccessRate(stats: ProcurementGroupStats): number | null {
  const l = stats.licitacao;
  const closed = l.homologated + l.failed + l.cancelled;
  return closed > 0 ? (l.homologated / closed) * 100 : null;
}

/**
 * Economia das homologadas: estimado − adjudicado, em R$ e em % do estimado, só
 * nas que têm adjudicação aproveitável. `rate` é `null` sem amostra.
 */
export function procurementSavings(stats: ProcurementGroupStats): { value: number; rate: number | null } {
  const l = stats.licitacao;
  const value = l.savingsBase - l.savingsAdjudicated;
  return { value, rate: l.savingsBase > 0 ? (value / l.savingsBase) * 100 : null };
}

/**
 * Base das participações por forma de contratação: estimado das licitações +
 * adesões + dispensas + inexigibilidades.
 */
function contractingBase(stats: ProcurementGroupStats): number {
  return stats.licitacao.value + stats.adesao.value + stats.direct.value;
}

/**
 * Contratação direta, em %: (dispensas + inexigibilidades) ÷ (licitações +
 * adesões + dispensas + inexigibilidades). A adesão a ata de registro de preços
 * (carona) **não** conta como direta: a ata nasceu de uma licitação, muitas vezes
 * compartilhada por vários órgãos (decisão do dono do produto em 2026-12-09). Ela
 * entra só na base. `null` com base zero.
 */
export function procurementDirectShare(stats: ProcurementGroupStats): number | null {
  const base = contractingBase(stats);
  return base > 0 ? (stats.direct.value / base) * 100 : null;
}

/** Adesões (carona), em % da mesma base de `procurementDirectShare`. */
export function procurementAdesaoShare(stats: ProcurementGroupStats): number | null {
  const base = contractingBase(stats);
  return base > 0 ? (stats.adesao.value / base) * 100 : null;
}

export interface ProcurementSupplierSummary {
  supplier: string;
  count: number;
  value: number;
  organizationCount: number;
}

/** Tipos cujo `supplier` é o contratado (adesão traz o detentor da ata). */
const SUPPLIER_TYPES: ReadonlySet<ProcurementType> = new Set([
  'CONTRATO',
  'DISPENSA',
  'INEXIGIBILIDADE',
  'ADESAO',
  'EQUIVALENTE_CONTRATO',
]);

/**
 * Fornecedores por valor (contratos, dispensas, inexigibilidades, adesões e
 * equivalentes). O nome é agrupado sem acento/caixa; exibe a primeira grafia.
 * Processo com mais de um fornecedor (ata de adesão com vários detentores,
 * inexigibilidade de credenciados) tem o valor **rateado igualmente** entre eles:
 * o portal só informa o valor do processo, e o rateio faz o total fechar com a
 * soma dos processos.
 */
export function summarizeProcurementSuppliers(records: readonly ProcurementRecordDto[]): {
  suppliers: ProcurementSupplierSummary[];
  totalValue: number;
} {
  const map = new Map<string, { supplier: string; count: number; value: number; orgs: Set<string> }>();
  let totalValue = 0;
  for (const rec of records) {
    if (!SUPPLIER_TYPES.has(rec.type)) continue;
    const names = procurementSuppliersOf(rec);
    if (names.length === 0) continue;
    const share = rec.estimatedValue / names.length;
    for (const name of names) {
      const key = normalizeEntityText(name);
      let entry = map.get(key);
      if (!entry) {
        entry = { supplier: name, count: 0, value: 0, orgs: new Set() };
        map.set(key, entry);
      }
      entry.count += 1;
      entry.value += share;
      entry.orgs.add(rec.organizationCode ?? rec.entityName);
    }
    totalValue += rec.estimatedValue;
  }
  const suppliers = [...map.values()]
    .map((e) => ({ supplier: e.supplier, count: e.count, value: e.value, organizationCount: e.orgs.size }))
    .sort((a, b) => b.value - a.value || b.count - a.count || a.supplier.localeCompare(b.supplier, 'pt-BR'));
  return { suppliers, totalValue };
}

/** Fornecedores de um registro: a lista juntada ou o campo único. */
export function procurementSuppliersOf(rec: Pick<ProcurementRecordDto, 'supplier' | 'suppliers'>): string[] {
  if (rec.suppliers) return rec.suppliers;
  return rec.supplier ? [rec.supplier] : [];
}

/**
 * Junta as linhas que o TCE-AC repete para o mesmo processo. O portal lista uma
 * linha por fornecedor (adesão com vários detentores da ata, inexigibilidade com
 * vários credenciados) e, às vezes, a mesma linha várias vezes (uma inexigibilidade
 * de 2026 veio 54 vezes), sempre com o valor do processo inteiro. Somar as linhas
 * inflava a inexigibilidade de 2026 de R$ 153,6 mi para R$ 2,63 bi.
 *
 * - Chave: tipo + `externalId` (o id do processo no portal). Registro sem id fica
 *   como está.
 * - **Fiscais** são a exceção: cada linha é uma designação (titular, suplente), então
 *   só as linhas idênticas (mesma função e vigência) se juntam.
 * - Fica a primeira linha, com `suppliers` reunindo os fornecedores distintos, na
 *   ordem em que aparecem. Valor, número e objeto não variam dentro do grupo
 *   (conferido em 2024–2026).
 */
export function mergeDuplicateProcurementRows(records: readonly ProcurementRecordDto[]): ProcurementRecordDto[] {
  const out: ProcurementRecordDto[] = [];
  const byKey = new Map<string, { rec: ProcurementRecordDto; seen: Set<string> }>();
  for (const rec of records) {
    if (!rec.externalId) {
      out.push({ ...rec, suppliers: procurementSuppliersOf(rec) });
      continue;
    }
    const key =
      rec.type === 'FISCAL_CONTRATO'
        ? `${rec.year}|${rec.type}|${rec.externalId}|${rec.modality ?? ''}|${rec.startDate ?? ''}|${rec.endDate ?? ''}`
        : `${rec.year}|${rec.type}|${rec.externalId}`;
    const existing = byKey.get(key);
    if (!existing) {
      const merged = { ...rec, suppliers: [...procurementSuppliersOf(rec)] };
      byKey.set(key, { rec: merged, seen: new Set(merged.suppliers.map(normalizeEntityText)) });
      out.push(merged);
      continue;
    }
    for (const name of procurementSuppliersOf(rec)) {
      const norm = normalizeEntityText(name);
      if (existing.seen.has(norm)) continue;
      existing.seen.add(norm);
      existing.rec.suppliers!.push(name);
    }
  }
  return out;
}

/** Grupos das colunas mensais: licitações, adesões, contratação direta e contratos. */
export type ProcurementMonthGroup = 'licitacao' | 'adesao' | 'direta' | 'contrato';

export interface ProcurementMonthBucket {
  month: number;
  count: number;
  value: number;
  byGroup: Record<ProcurementMonthGroup, { count: number; value: number }>;
}

function monthGroupOf(type: ProcurementType): ProcurementMonthGroup | null {
  if (type === 'LICITACAO') return 'licitacao';
  if (type === 'ADESAO') return 'adesao';
  if (type === 'DISPENSA' || type === 'INEXIGIBILIDADE') return 'direta';
  if (type === 'CONTRATO') return 'contrato';
  return null;
}

/**
 * Processos por mês de início (abertura, autorização, adesão ou início da
 * vigência) dentro do exercício. O que começa fora do ano ou sem data vai para
 * `outside`, para o total fechar.
 */
export function procurementMonthlySeries(
  records: readonly ProcurementRecordDto[],
  year: number,
): { months: ProcurementMonthBucket[]; outside: { count: number; value: number } } {
  const months: ProcurementMonthBucket[] = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    count: 0,
    value: 0,
    byGroup: {
      licitacao: { count: 0, value: 0 },
      adesao: { count: 0, value: 0 },
      direta: { count: 0, value: 0 },
      contrato: { count: 0, value: 0 },
    },
  }));
  const outside = { count: 0, value: 0 };
  for (const rec of records) {
    const group = monthGroupOf(rec.type);
    if (!group) continue;
    const date = parseProcurementDate(rec.startDate);
    if (!date || Number(date.slice(0, 4)) !== year) {
      outside.count += 1;
      outside.value += rec.estimatedValue;
      continue;
    }
    const bucket = months[Number(date.slice(5, 7)) - 1];
    bucket.count += 1;
    bucket.value += rec.estimatedValue;
    bucket.byGroup[group].count += 1;
    bucket.byGroup[group].value += rec.estimatedValue;
  }
  return { months, outside };
}

/** Contratos com fim de vigência entre hoje e hoje + `days`, do mais próximo ao mais distante. */
export function expiringContracts(
  records: readonly ProcurementRecordDto[],
  todayIso: string,
  days = CONTRACT_EXPIRY_WINDOW_DAYS,
): (ProcurementRecordDto & { endIso: string })[] {
  const limit = addDaysIso(todayIso, days);
  const out: (ProcurementRecordDto & { endIso: string })[] = [];
  for (const rec of records) {
    if (rec.type !== 'CONTRATO') continue;
    const end = parseProcurementDate(rec.endDate);
    if (end && end >= todayIso && end <= limit) out.push({ ...rec, endIso: end });
  }
  return out.sort((a, b) => a.endIso.localeCompare(b.endIso) || b.estimatedValue - a.estimatedValue);
}

// ── Filtros da aba ───────────────────────────────────────────────────────────

export const PROCUREMENT_UNMATCHED_KEY = '__UNMATCHED__';

export type ProcurementPeriod = 'ALL' | `Q${1 | 2 | 3 | 4}` | `M${number}`;

export const PROCUREMENT_VALUE_RANGES = [
  { id: 'ALL', label: 'Valor: todos', min: 0, max: Infinity },
  { id: 'ATE_50K', label: 'Até R$ 50 mil', min: 0, max: 50_000 },
  { id: '50K_1M', label: 'R$ 50 mil a R$ 1 mi', min: 50_000, max: 1_000_000 },
  { id: '1M_10M', label: 'R$ 1 mi a R$ 10 mi', min: 1_000_000, max: 10_000_000 },
  { id: 'ACIMA_10M', label: 'Acima de R$ 10 mi', min: 10_000_000, max: Infinity },
] as const;

export type ProcurementValueRange = (typeof PROCUREMENT_VALUE_RANGES)[number]['id'];

export interface ProcurementFilters {
  type: 'ALL' | ProcurementType;
  /** Código do órgão, `PROCUREMENT_UNMATCHED_KEY` ou 'ALL'. */
  organization: string;
  /** Código da unidade (só com órgão escolhido) ou 'ALL'. */
  unit: string;
  modality: string;
  situation: 'ALL' | ProcurementSituation;
  period: ProcurementPeriod;
  valueRange: ProcurementValueRange;
  search: string;
}

export const EMPTY_PROCUREMENT_FILTERS: ProcurementFilters = {
  type: 'ALL',
  organization: 'ALL',
  unit: 'ALL',
  modality: 'ALL',
  situation: 'ALL',
  period: 'ALL',
  valueRange: 'ALL',
  search: '',
};

export function normalizeProcurementSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Meses (1–12) cobertos por um período. */
export function procurementPeriodMonths(period: ProcurementPeriod): [number, number] | null {
  if (period === 'ALL') return null;
  if (period.startsWith('Q')) {
    const q = Number(period.slice(1));
    return [(q - 1) * 3 + 1, q * 3];
  }
  const m = Number(period.slice(1));
  return [m, m];
}

/**
 * Aplica os filtros da aba. `omit` deixa um filtro de fora — usado para montar as
 * opções de um seletor com os demais filtros aplicados (as contagens refletem o
 * recorte sem zerar a própria escolha).
 */
export function filterProcurementRecords(
  records: readonly ProcurementRecordDto[],
  filters: ProcurementFilters,
  year: number,
  todayIso: string,
  omit: readonly (keyof ProcurementFilters)[] = [],
): ProcurementRecordDto[] {
  const skip = new Set(omit);
  const q = skip.has('search') ? '' : normalizeProcurementSearch(filters.search);
  const months = skip.has('period') ? null : procurementPeriodMonths(filters.period);
  const range = skip.has('valueRange')
    ? null
    : PROCUREMENT_VALUE_RANGES.find((r) => r.id === filters.valueRange && r.id !== 'ALL') ?? null;

  return records.filter((rec) => {
    if (!skip.has('type') && filters.type !== 'ALL' && rec.type !== filters.type) return false;
    if (!skip.has('organization') && filters.organization !== 'ALL') {
      if (filters.organization === PROCUREMENT_UNMATCHED_KEY) {
        if (rec.organizationCode !== null) return false;
      } else if (rec.organizationCode !== filters.organization) {
        return false;
      }
    }
    if (!skip.has('unit') && filters.unit !== 'ALL' && (rec.unitCode ?? '001') !== filters.unit) return false;
    if (!skip.has('modality') && filters.modality !== 'ALL' && (rec.modality ?? '') !== filters.modality) {
      return false;
    }
    if (
      !skip.has('situation') &&
      filters.situation !== 'ALL' &&
      derivedOf(rec, todayIso).situation !== filters.situation
    ) {
      return false;
    }
    if (months) {
      const date = derivedOf(rec, todayIso).startIso;
      if (!date || Number(date.slice(0, 4)) !== year) return false;
      const month = Number(date.slice(5, 7));
      if (month < months[0] || month > months[1]) return false;
    }
    // Sem valor informado (fiscais, credenciamentos) não cai em faixa nenhuma.
    if (range && (rec.estimatedValue <= 0 || rec.estimatedValue < range.min || rec.estimatedValue >= range.max)) {
      return false;
    }
    if (q && !haystackOf(rec, todayIso).includes(q)) return false;
    return true;
  });
}

/** Contagem por valor de um campo (opções dos seletores, mais frequente primeiro). */
export function countProcurementsBy<K extends string>(
  records: readonly ProcurementRecordDto[],
  keyOf: (rec: ProcurementRecordDto) => K | null,
): { key: K; count: number }[] {
  const map = new Map<K, number>();
  for (const rec of records) {
    const key = keyOf(rec);
    if (key == null) continue;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'pt-BR'));
}

/** Processos do grupo, sem as designações de fiscal (que não são contratação). */
export function procurementProcessCount(stats: ProcurementGroupStats): number {
  return stats.count - stats.fiscais.count;
}
