'use client';

import {
  ArrowLeftIcon,
  DownloadIcon,
  FileDownIcon,
  LogOutIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PayrollPanel, type PayrollDto } from '@/components/domain/payroll-panel';
import { ProcurementPanel } from '@/components/domain/procurement-panel';
import { RevenuePanel } from '@/components/domain/revenue-panel';
import { CreditorPanel } from '@/components/domain/creditor-panel';
import { ExpenseNotesPanel } from '@/components/domain/expense-notes-panel';
import { BudgetCreditsPanel } from '@/components/domain/budget-credits-panel';
import type {
  CreditFocus,
  CreditsActiveFilterValues,
  CreditsReportFormat,
} from '@/lib/credits-report';
import { FunctionalClassificationFilters } from '@/components/domain/functional-classification-filters';
import { FiscalSecretariatView } from '@/components/domain/fiscal-secretariat-view';
import {
  BubbleScatter,
  DonutChart,
  DumbbellChart,
  KpiStrip,
  LollipopList,
  SequentialLegend,
  ShareLegend,
  TreemapChart,
  VizBlock,
  VizEmpty,
  paintItems,
  readableLabel,
} from '@/components/domain/execution-visuals';
import { ExerciseSelect } from '@/components/domain/exercise-select';
import { BudgetAssistant } from '@/components/domain/assistant/budget-assistant';
import { requestOpenAssistantSettings } from '@/lib/ai-assistant/client-config';
import { homeRouteForRole } from '@/lib/roles';
import { OverviewScheduledActionsPanel } from '@/components/domain/overview-scheduled-actions-panel';
import { SearchableCombobox } from '@/components/domain/searchable-combobox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { filterFieldLabelClass } from '@/components/domain/filter-field-styles';
import { api, clearStoredSession, getStoredSession, type Session } from '@/lib/api';
import {
  CHART_CATEGORICAL,
  CHART_OTHER,
  categoricalColor,
  sequentialExecutionColor,
  sequentialExecutionInk,
} from '@/lib/chart-palette';
import { shareOf, topWithOther } from '@/lib/chart-geometry';
import {
  aggregateBudgetChangesByOrganization,
  treasuryAppropriationByOrganization,
  aggregateByAction,
  aggregateByElement,
  aggregateByOrganization,
  aggregateBySource,
  amendmentActions,
  centralPayrollActionsForTargets,
  restrictToSource,
  sourceOptionsOf,
  totalsOf,
  type BudgetChangeRow,
  type ExecutionRow,
  type ExecutionTotals,
} from '@/lib/execution-monitor';
import { DUODECIMO_ORGANIZATION_CODES } from '@/lib/duodecimo';
import { actionMatchesFunctionalFilters } from '@/lib/functional-classification';
import { getFonteLabel } from '@/lib/fontes-recursos';
import { compactMoney, formatPercent, signedCompactMoney } from '@/lib/number-format';
import { organizationAcronym } from '@/lib/organization-acronym';
import { readableName } from '@/lib/readable-name';
import { exerciseQuery, resolveLoadedYearMismatch, useExercise } from '@/lib/use-exercise';
import { payrollHeadcountForQddScope } from '@/lib/payroll-scope';
import { decodeProcurementDto, type ProcurementDto, type ProcurementWireDto } from '@/lib/procurement';
import type { RevenueDto } from '@/lib/revenue';
import { SUPPLIERS_TAB, SUPPLIER_PARAMS, writeUrlParams } from '@/lib/url-params';
import { cn } from '@/lib/utils';
import type { BudgetAction, Metadata, Organization } from '@/types/domain';

const allValue = 'ALL';

/**
 * Recortes da tela. Antes havia uma dimensão por recorte (elemento, ação, fonte), mas
 * as três exibiam o mesmo conjunto de gráficos em ordens diferentes — só mudavam de
 * posição. Foram fundidas em `geral`; as emendas continuam separadas porque ali o
 * recorte é feito apenas sobre as ações de emenda, e não sobre o total.
 */
type ViewId = 'geral' | 'amendments';
/**
 * Visualizações da execução. `Tabela` foi retirada em 2026-10-01; `Gráficos` saiu na
 * mesma data e voltou em 2026-10-14 (contrato, seção 9, item 26). `Receitas` entrou em
 * 2026-10-15, por último: depois do ciclo da despesa (seção 9, item 15).
 */
type ContentView =
  | 'actions'
  | 'overview'
  | 'credits'
  | 'fiscal'
  | 'payroll'
  | 'revenue'
  | 'notes'
  | 'procurement'
  | 'suppliers';

const VIEWS: { id: ViewId; label: string }[] = [
  { id: 'geral', label: 'Geral' },
  { id: 'amendments', label: 'Emendas parlamentares' },
];

const CONTENT_VIEWS: { id: ContentView; label: string }[] = [
  { id: 'actions', label: 'Ações' },
  { id: 'overview', label: 'Gráficos' },
  { id: 'credits', label: 'Créditos adicionais' },
  { id: 'fiscal', label: 'Órgão' },
  { id: 'payroll', label: 'Folha de pagamento' },
  { id: 'revenue', label: 'Receitas' },
  { id: 'notes', label: 'Notas' },
  { id: 'procurement', label: 'Licitações' },
  { id: 'suppliers', label: 'Fornecedores' },
];

/**
 * Grade da aba Gráficos: duas colunas só a partir de 1180px. Cada bloco tem gráfico e
 * legenda lado a lado, e abaixo de ~520px por coluna a legenda espreme os nomes
 * (contrato, seção 9, item 2).
 */
const gridClass = 'grid grid-cols-1 gap-x-10 gap-y-8 px-6 pb-10 pt-8 xl:px-10 min-[1180px]:grid-cols-2';

/** Margem lateral única da página (contrato, seção 3). */
const pagePadding = 'px-6 xl:px-10';

/** "Ações, Gráficos, Créditos adicionais, Órgão, Folha de pagamento e Receitas" — derivado para não desatualizar o rótulo. */
/**
 * Receitas, Notas, Licitações e Fornecedores têm API restrita à SEPLAN: para o visualizador
 * de orçamento as abas somem, em vez de abrirem com erro de permissão.
 */
const VIEWER_CONTENT_VIEWS = CONTENT_VIEWS.filter(
  (item) => item.id !== 'revenue' && item.id !== 'notes' && item.id !== 'procurement' && item.id !== 'suppliers',
);

const CONTENT_VIEWS_LABEL = new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(
  CONTENT_VIEWS.map((item) => item.label),
);

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}


/** Ordena por dotação atualizada: as agregações chegam pelo liquidado. */
function byBudget<T extends { updatedBudget: number }>(rows: T[]): T[] {
  return [...rows].filter((row) => row.updatedBudget > 0).sort((a, b) => b.updatedBudget - a.updatedBudget);
}

/**
 * Todos os órgãos que mudaram de dotação desde a lei, do maior saldo para o menor
 * em valor absoluto; o gráfico rola por dentro.
 */
function largestChanges(rows: BudgetChangeRow[]): BudgetChangeRow[] {
  return rows
    .filter((row) => Math.abs(row.netChange) > 0.005)
    .sort((a, b) => Math.abs(b.netChange) - Math.abs(a.netChange));
}

/** Bloco comum às duas grades: halteres da dotação, lei → atualizada. */
function BudgetChangeBlock({ rows }: { rows: BudgetChangeRow[] }) {
  const increases = rows.reduce((sum, row) => sum + row.increases, 0);
  const reductions = rows.reduce((sum, row) => sum + row.reductions, 0);
  const net = increases + reductions;
  const moved = largestChanges(rows);
  return (
    <VizBlock
      title="Como a dotação mudou desde a lei"
      summary={
        moved.length ? (
          <>
            Saldo de <b>{signedCompactMoney(net)}</b>: {compactMoney(increases)} em acréscimos e{' '}
            {compactMoney(-reductions)} em reduções, por linha do QDD.
          </>
        ) : undefined
      }
    >
      {moved.length ? (
        <DumbbellChart rows={moved} />
      ) : (
        <VizEmpty>
          Nenhuma alteração de dotação no recorte: a dotação atualizada é igual à da lei em todas as linhas.
        </VizEmpty>
      )}
    </VizBlock>
  );
}

/** Grade do recorte Geral (contrato, seção 3.5). */
const GeneralCharts = memo(function GeneralCharts({
  totals,
  elementRows,
  sourceRows,
  organizationRows,
  changeRows,
}: {
  totals: ExecutionTotals;
  elementRows: ExecutionRow[];
  sourceRows: ExecutionRow[];
  organizationRows: ExecutionRow[];
  changeRows: BudgetChangeRow[];
}) {
  const elements = byBudget(elementRows).slice(0, 10);
  const elementItems = elements.map((row) => ({
    key: row.key,
    label: row.label,
    short: readableName(row.shortLabel),
    value: row.updatedBudget,
    rate: row.executionRate,
    color: sequentialExecutionColor(row.executionRate),
    ink: sequentialExecutionInk(row.executionRate),
  }));
  const sourceItems = paintItems(
    topWithOther(
      byBudget(sourceRows).map((row) => ({ key: row.key, label: readableName(row.shortLabel), value: row.updatedBudget })),
      5,
      'Demais fontes',
      totals.updatedBudget,
    ),
    CHART_CATEGORICAL,
  );
  const organizations = organizationRows.filter((row) => row.updatedBudget > 0);
  const lowExecution = organizations.filter((row) => row.executionRate < 25).length;
  const firstElement = elements[0];
  const firstSource = sourceItems[0];

  return (
    <div className={gridClass}>
      <VizBlock
        title="Para onde vai a despesa"
        summary={
          firstElement ? (
            <>
              {readableName(firstElement.shortLabel)} é o maior elemento (<b>{compactMoney(firstElement.updatedBudget)}</b>).
              Área = dotação; cor = % executado.
            </>
          ) : undefined
        }
      >
        {elementItems.length ? (
          <>
            <TreemapChart items={elementItems} label="Dotação atualizada por elemento de despesa" />
            <SequentialLegend />
          </>
        ) : (
          <VizEmpty>Nenhum elemento de despesa com dotação no recorte.</VizEmpty>
        )}
      </VizBlock>
      <VizBlock
        title="De onde vem o recurso"
        summary={
          firstSource ? (
            <>
              {firstSource.label} financia <b>{formatPercent(shareOf(firstSource.value, totals.updatedBudget))}</b> da
              dotação.
            </>
          ) : undefined
        }
      >
        {sourceItems.length ? (
          <div className="grid items-center gap-x-7 gap-y-6 sm:grid-cols-[200px_minmax(0,1fr)]">
            <DonutChart
              items={sourceItems}
              total={totals.updatedBudget}
              center={compactMoney(totals.updatedBudget)}
              caption="dotação"
              label="Dotação atualizada por fonte de recurso"
            />
            <ShareLegend items={sourceItems} total={totals.updatedBudget} />
          </div>
        ) : (
          <VizEmpty>Nenhuma fonte de recurso com dotação no recorte.</VizEmpty>
        )}
      </VizBlock>
      <VizBlock
        title="Quem tem orçamento grande e execução baixa"
        summary={
          organizations.length ? (
            <>
              <b>
                {lowExecution} de {organizations.length}
              </b>{' '}
              {organizations.length === 1 ? 'órgão' : 'órgãos'} abaixo de 25% de execução. Área do círculo = valor pago.
            </>
          ) : undefined
        }
      >
        {organizations.length ? (
          <BubbleScatter rows={organizations} />
        ) : (
          <VizEmpty>Nenhum órgão com dotação no recorte.</VizEmpty>
        )}
      </VizBlock>
      <BudgetChangeBlock rows={changeRows} />
    </div>
  );
});

/** Grade do recorte Emendas parlamentares (contrato, seção 3.5). */
const AmendmentCharts = memo(function AmendmentCharts({
  totals,
  organizationRows,
  actionRows,
  elementRows,
  changeRows,
}: {
  totals: ExecutionTotals;
  organizationRows: ExecutionRow[];
  actionRows: ExecutionRow[];
  elementRows: ExecutionRow[];
  changeRows: BudgetChangeRow[];
}) {
  const organizations = byBudget(organizationRows);
  const organizationItems = organizations.slice(0, 12).map((row, index) => ({
    key: row.key,
    label: row.label,
    short: row.chartLabel ?? row.shortLabel,
    value: row.updatedBudget,
    color: index < CHART_CATEGORICAL.length ? categoricalColor(index) : CHART_OTHER,
    ink: '#ffffff',
  }));
  const largest = byBudget(actionRows)
    .slice(0, 6)
    .map((row) => ({ key: row.key, label: readableLabel(row.label), value: row.updatedBudget, rate: row.executionRate }));
  const elementItems = paintItems(
    topWithOther(
      byBudget(elementRows).map((row) => ({ key: row.key, label: readableName(row.shortLabel), value: row.updatedBudget })),
      5,
      'Demais elementos',
      totals.updatedBudget,
    ),
    CHART_CATEGORICAL,
  );
  const firstOrganization = organizations[0];
  const firstElement = elementItems[0];

  return (
    <div className={gridClass}>
      <VizBlock
        title="Quem recebe as emendas"
        summary={
          firstOrganization ? (
            <>
              {firstOrganization.chartLabel ?? firstOrganization.shortLabel} lidera, com{' '}
              <b>{compactMoney(firstOrganization.updatedBudget)}</b>.
            </>
          ) : undefined
        }
      >
        {organizationItems.length ? (
          <TreemapChart items={organizationItems} label="Dotação das emendas por órgão" />
        ) : (
          <VizEmpty>Nenhuma emenda parlamentar com dotação no recorte.</VizEmpty>
        )}
      </VizBlock>
      <VizBlock title="Maiores emendas" summary={largest.length ? 'As seis ações de emenda com maior dotação.' : undefined}>
        {largest.length ? (
          <LollipopList rows={largest} />
        ) : (
          <VizEmpty>Nenhuma ação de emenda com dotação no recorte.</VizEmpty>
        )}
      </VizBlock>
      <VizBlock
        title="Onde o dinheiro das emendas é aplicado"
        summary={
          firstElement ? (
            <>
              {firstElement.label} responde por <b>{formatPercent(shareOf(firstElement.value, totals.updatedBudget))}</b>.
            </>
          ) : undefined
        }
      >
        {elementItems.length ? (
          <div className="grid items-center gap-x-7 gap-y-6 sm:grid-cols-[200px_minmax(0,1fr)]">
            <DonutChart
              items={elementItems}
              total={totals.updatedBudget}
              center={compactMoney(totals.updatedBudget)}
              caption="em emendas"
              label="Dotação das emendas por elemento de despesa"
            />
            <ShareLegend items={elementItems} total={totals.updatedBudget} />
          </div>
        ) : (
          <VizEmpty>Nenhum elemento de despesa com dotação de emenda no recorte.</VizEmpty>
        )}
      </VizBlock>
      <BudgetChangeBlock rows={changeRows} />
    </div>
  );
});

function OrcamentoPageContent() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  const [actions, setActions] = useState<BudgetAction[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [view, setView] = useState<ViewId>('geral');
  /** Aba aberta, menos Fornecedores, que mora na URL (`?aba=fornecedores`) para ter link direto. */
  const [tab, setTab] = useState<ContentView>('actions');
  const searchParams = useSearchParams();
  const [payroll, setPayroll] = useState<PayrollDto | null>(null);
  /** Um resumo por ano coletado (série desde 2016); `undefined` = carregando. */
  const [revenue, setRevenue] = useState<RevenueDto[] | undefined>(undefined);
  const [revenueError, setRevenueError] = useState<string | null>(null);
  const [procurements, setProcurements] = useState<ProcurementDto | undefined>(undefined);
  const [procurementsError, setProcurementsError] = useState<string | null>(null);
  /** Ano escolhido na aba Licitações; `null` = o padrão da rota (ano corrente). */
  const [procurementYear, setProcurementYear] = useState<number | null>(null);
  const procurementSeqRef = useRef(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'csv' | 'json'>('xlsx');
  const [creditFocus, setCreditFocus] = useState<CreditFocus>('increases');
  const [creditsReportOpen, setCreditsReportOpen] = useState(false);
  const [creditsReportFormat, setCreditsReportFormat] = useState<CreditsReportFormat>('pdf');
  const [isExportingCreditsReport, setIsExportingCreditsReport] = useState(false);

  const [organizationCode, setOrganizationCode] = useState(allValue);
  const [unitFilter, setUnitFilter] = useState(allValue);
  const [sourceFilter, setSourceFilter] = useState(allValue);
  const [functionFilter, setFunctionFilter] = useState(allValue);
  const [subfunctionFilter, setSubfunctionFilter] = useState(allValue);
  const [search, setSearch] = useState('');

  const { requestedYear, year, setYear } = useExercise(metadata?.currentYear);
  const loadSeqRef = useRef(0);
  const setYearRef = useRef(setYear);
  setYearRef.current = setYear;
  /**
   * Exercício efetivamente carregado, conforme o servidor. Difere de `year` quando
   * a URL pede um exercício inexistente — nesse caso o servidor devolve o corrente,
   * e rotular os dados pelo ano da URL mostraria o catálogo de fontes errado.
   */
  const loadedYear = metadata?.year ?? null;

  const load = useCallback(async () => {
    const requestSeq = ++loadSeqRef.current;
    const targetYear = requestedYear;
    setIsLoading(true);
    try {
      // `requestedYear` (e não `year`) para não recarregar quando o metadata chega.
      const q = exerciseQuery(targetYear);
      const [loadedActions, loadedOrganizations, loadedMetadata] = await Promise.all([
        api<BudgetAction[]>(`/budget-actions${q}`),
        api<Organization[]>(`/organizations${q}`),
        api<Metadata>(`/metadata${q}`),
      ]);
      if (requestSeq !== loadSeqRef.current) return;
      setActions(loadedActions);
      setOrganizations(loadedOrganizations);
      setMetadata(loadedMetadata);

      // Se a URL pedia um exercício que não existe, o servidor devolveu o corrente:
      // alinhar só após a resposta evita sobrescrever uma troca ainda em andamento.
      const fallbackYear = resolveLoadedYearMismatch(targetYear, loadedMetadata.year);
      if (fallbackYear != null) {
        setYearRef.current(fallbackYear, loadedMetadata.currentYear);
      }

      // A folha vem de fonte externa e é opcional: se a coleta ainda não rodou ou o
      // portal estiver fora do ar, o resto do painel não pode deixar de carregar.
      // Ela NÃO acompanha o exercício: mostra sempre o mês mais recente publicado.
      api<PayrollDto>('/payroll')
        .then((data) => {
          if (requestSeq === loadSeqRef.current) setPayroll(data);
        })
        .catch(() => {
          if (requestSeq === loadSeqRef.current) setPayroll(null);
        });

      // Receitas: também externas (job semanal) e opcionais. Vêm todos os anos de uma
      // vez — a aba tem o próprio seletor de ano. Falha vira mensagem na própria aba.
      setRevenue(undefined);
      setRevenueError(null);
      api<{ summaries: RevenueDto[] }>('/revenue')
        .then((response) => {
          if (requestSeq === loadSeqRef.current) setRevenue(response.summaries);
        })
        .catch((error: unknown) => {
          if (requestSeq === loadSeqRef.current) {
            setRevenueError(error instanceof Error ? error.message : 'falha ao consultar a API.');
          }
        });

      // Licitações e contratos têm carga própria (efeito abaixo): não seguem o exercício.
    } finally {
      if (requestSeq === loadSeqRef.current) setIsLoading(false);
    }
  }, [requestedYear]);

  // Sessão e redirecionamento vivem num efeito próprio: juntá-los à carga faria o
  // redirect ser reavaliado a cada troca de exercício.
  useEffect(() => {
    const stored = getStoredSession();
    if (!stored) {
      router.push('/login');
      return;
    }
    // O visualizador de orçamento entra aqui e em mais lugar nenhum: é o único
    // papel cuja tela inicial é esta. Os demais voltam para a sua própria.
    if (stored.user.role !== 'SEPLAN_ADMIN' && stored.user.role !== 'ORCAMENTO_VISUALIZADOR') {
      router.push(homeRouteForRole(stored.user.role));
      return;
    }
    setSession(stored);
  }, [router]);

  useEffect(() => {
    if (!session) return;
    load().catch((error: unknown) => {
      toast.error(
        error instanceof Error ? error.message : 'Erro ao carregar os dados da execução orçamentária.',
      );
    });
  }, [session, load]);

  // Licitações e contratos (Portal das Licitações do TCE-AC, coletado por job): ano
  // próprio da aba, independente do exercício do cabeçalho (contrato, seção 7.9).
  // Todos os anos juntos passam de 30 MB, então cada ano é uma consulta — a exceção
  // registrada na R2. Enquanto o ano novo chega, o anterior segue na tela.
  // Só a SEPLAN: a rota recusa os demais papéis e a aba nem aparece para eles.
  useEffect(() => {
    if (session?.user.role !== 'SEPLAN_ADMIN') return;
    const requestSeq = ++procurementSeqRef.current;
    // Um erro do ano anterior não pode esconder a nova consulta: o painel volta a
    // mostrar os dados que tem, com "Carregando AAAA…", até a resposta chegar.
    setProcurementsError(null);
    api<ProcurementWireDto>(`/procurements${procurementYear != null ? `?ano=${procurementYear}` : ''}`)
      .then((response) => {
        if (requestSeq !== procurementSeqRef.current) return;
        // Resposta compacta (colunas + linhas), para caber no limite da Vercel.
        setProcurements(decodeProcurementDto(response));
        setProcurementsError(null);
      })
      .catch((error: unknown) => {
        if (requestSeq === procurementSeqRef.current) {
          setProcurementsError(error instanceof Error ? error.message : 'falha ao consultar a API.');
        }
      });
  }, [session, procurementYear]);

  // A estrutura do QDD muda entre exercícios: manter órgão/unidade/fonte de outro
  // ano deixaria a tela filtrada por algo que não existe no exercício escolhido.
  const changeYear = useCallback(
    (next: number) => {
      setOrganizationCode(allValue);
      setUnitFilter(allValue);
      setSourceFilter(allValue);
      setFunctionFilter(allValue);
      setSubfunctionFilter(allValue);
      setSearch('');
      setYear(next);
    },
    [setYear],
  );

  const isSeplan = session?.user.role === 'SEPLAN_ADMIN';
  const contentViews = isSeplan ? CONTENT_VIEWS : VIEWER_CONTENT_VIEWS;
  const contentView: ContentView = isSeplan && searchParams.get('aba') === SUPPLIERS_TAB ? 'suppliers' : tab;
  // Tela estreita ou link direto: a aba aberta fica à vista na faixa que rola de lado.
  const tabStripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = tabStripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !active) return;
    const bounds = strip.getBoundingClientRect();
    const box = active.getBoundingClientRect();
    if (box.right > bounds.right) strip.scrollLeft += box.right - bounds.right;
    else if (box.left < bounds.left) strip.scrollLeft -= bounds.left - box.left;
  }, [contentView]);
  /** Credor aberto ao sair de Fornecedores, para a volta à aba reencontrá-lo. */
  const leftCreditorRef = useRef<{ credor: string | null; ano_credor: string | null }>({ credor: null, ano_credor: null });
  const setContentView = useCallback((next: ContentView) => {
    const params = new URLSearchParams(window.location.search);
    const onSuppliers = params.get('aba') === SUPPLIERS_TAB;
    if (next === 'suppliers') {
      if (!onSuppliers) writeUrlParams({ aba: SUPPLIERS_TAB, ...leftCreditorRef.current });
      return;
    }
    if (onSuppliers) {
      leftCreditorRef.current = { credor: params.get('credor'), ano_credor: params.get('ano_credor') };
      writeUrlParams(Object.fromEntries(SUPPLIER_PARAMS.map((name) => [name, null])));
    }
    setTab(next);
  }, []);

  // Replica a transição lateral de "Informações Gerais". Campos e controles de
  // seleção preservam as setas para sua própria navegação.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable ||
        target.closest('[role="combobox"]') ||
        // Caixas de seleção (filtro de tributos da aba Receitas) são `button`, não `input`.
        target.closest('[role="checkbox"]') ||
        target.closest('[data-slot="tabs-trigger"]')
      ) {
        return;
      }
      const index = contentViews.findIndex((item) => item.id === contentView);
      const nextIndex =
        event.key === 'ArrowLeft'
          ? Math.max(0, index - 1)
          : Math.min(contentViews.length - 1, index + 1);
      setContentView(contentViews[nextIndex]?.id ?? contentView);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [contentViews, contentView, setContentView]);

  function signOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    clearStoredSession();
    router.push('/login');
  }

  // Órgãos derivados das ações do exercício carregado — como já acontece com
  // unidade e fonte. A estrutura de governo muda entre exercícios, então usar o
  // cadastro como fonte ofereceria órgãos que não existem no ano escolhido (e
  // omitiria os que só existem nele). O nome do cadastro é preferido quando há;
  // senão vale o do próprio QDD.
  const organizationEntries = useMemo(() => {
    const nameByCode = new Map(organizations.map((organization) => [organization.code, organization.name]));
    const byCode = new Map<string, string>();
    for (const action of actions) {
      if (byCode.has(action.organizationCode)) continue;
      byCode.set(
        action.organizationCode,
        nameByCode.get(action.organizationCode) ?? action.organizationName,
      );
    }
    return [...byCode.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'))
      .map(([code, name]) => ({ value: code, label: `${code} — ${name}` }));
  }, [actions, organizations]);

  // Sem rótulo visível na linha de filtros: o próprio valor diz o filtro.
  const organizationOptions = useMemo(
    () => [{ value: allValue, label: 'Órgão: todos' }, ...organizationEntries],
    [organizationEntries],
  );
  const fiscalOrganizationOptions = useMemo(
    () => [{ value: allValue, label: 'Selecione uma secretaria' }, ...organizationEntries],
    [organizationEntries],
  );

  const unitOptions = useMemo(() => {
    const units = new Map<string, { value: string; label: string }>();
    for (const action of actions) {
      if (organizationCode !== allValue && action.organizationCode !== organizationCode) continue;
      const value = `${action.organizationCode}|${action.unitCode}`;
      if (units.has(value)) continue;
      units.set(value, {
        value,
        label:
          organizationCode === allValue
            ? `${action.organizationCode}/${action.unitCode} — ${action.unitName}`
            : `${action.unitCode} — ${action.unitName}`,
      });
    }
    return [
      { value: allValue, label: 'Unidade: todas' },
      ...[...units.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
    ];
  }, [actions, organizationCode]);

  // Opções a partir de todas as ações do órgão/unidade (não das já recortadas pela
  // fonte), para a lista não encolher quando uma fonte é escolhida.
  const sourceOptions = useMemo(
    () => [
      { value: allValue, label: 'Fonte: todas' },
      ...sourceOptionsOf(
        actions.filter(
          (action) =>
            (organizationCode === allValue || action.organizationCode === organizationCode) &&
            (unitFilter === allValue || `${action.organizationCode}|${action.unitCode}` === unitFilter),
        ),
        loadedYear,
      ),
    ],
    [actions, organizationCode, unitFilter, loadedYear],
  );

  /**
   * Ações recortadas à fonte escolhida: só as linhas daquela fonte, com os totais
   * recalculados (contrato, seção 6.9). Base de Ações, Gráficos, Órgão e do escopo
   * de pessoal; sem fonte, é o próprio `actions`.
   */
  const sourcedActions = useMemo(
    () => restrictToSource(actions, sourceFilter === allValue ? null : sourceFilter),
    [actions, sourceFilter],
  );

  const filteredActions = useMemo(() => {
    const term = normalize(search.trim());
    return sourcedActions.filter((action) => {
      if (organizationCode !== allValue && action.organizationCode !== organizationCode) return false;
      if (
        unitFilter !== allValue &&
        `${action.organizationCode}|${action.unitCode}` !== unitFilter
      ) {
        return false;
      }
      if (!actionMatchesFunctionalFilters(action, functionFilter, subfunctionFilter, allValue)) return false;
      if (!term) return true;
      return (
        normalize(action.application).includes(term) ||
        normalize(action.projectActivity).includes(term) ||
        normalize(action.functionalProgram).includes(term) ||
        normalize(action.organizationName).includes(term)
      );
    });
  }, [
    sourcedActions,
    organizationCode,
    unitFilter,
    functionFilter,
    subfunctionFilter,
    search,
  ]);

  const totals = useMemo(() => totalsOf(filteredActions), [filteredActions]);
  const fiscalActions = useMemo(
    () =>
      sourcedActions.filter((action) => {
        if (organizationCode === allValue || action.organizationCode !== organizationCode) {
          return false;
        }
        if (
          unitFilter !== allValue &&
          `${action.organizationCode}|${action.unitCode}` !== unitFilter
        ) {
          return false;
        }
        return true;
      }),
    [sourcedActions, organizationCode, unitFilter],
  );
  const selectedOrganization = useMemo(
    () => organizations.find((organization) => organization.code === organizationCode),
    [organizations, organizationCode],
  );
  // Nome do recorte na linha de filtros: a unidade quando há uma escolhida, senão o
  // órgão, senão nada (os demais filtros não têm nome curto).
  const headingTitle = useMemo(() => {
    if (unitFilter !== allValue) {
      const unitAction = actions.find(
        (action) => `${action.organizationCode}|${action.unitCode}` === unitFilter,
      );
      if (unitAction) return `${unitAction.unitCode} — ${readableName(unitAction.unitName)}`;
    }
    if (selectedOrganization) {
      return `${selectedOrganization.code} — ${readableName(selectedOrganization.name)}`;
    }
    return null;
  }, [actions, selectedOrganization, unitFilter]);
  const fiscalPayrollHeadcount = useMemo(
    () =>
      payrollHeadcountForQddScope(
        payroll,
        organizationCode,
        unitFilter,
        allValue,
      ),
    [organizationCode, payroll, unitFilter],
  );
  const personnelScope = useMemo(
    () => {
      if (!selectedOrganization) {
        return {
          localActions: [] as BudgetAction[],
          centralActions: [] as BudgetAction[],
          label: '',
          note: '',
        };
      }
      const organizationTarget = {
        organizationCode: selectedOrganization.code,
        name: selectedOrganization.name,
        acronym: organizationAcronym(
          selectedOrganization.code,
          selectedOrganization.name,
        ),
      };
      const unitsByCode = new Map<
        string,
        { organizationCode: string; unitCode: string; name: string }
      >();
      const organizationActions: BudgetAction[] = [];
      for (const action of sourcedActions) {
        if (action.organizationCode !== selectedOrganization.code) continue;
        organizationActions.push(action);
        if (!unitsByCode.has(action.unitCode)) {
          unitsByCode.set(action.unitCode, {
            organizationCode: action.organizationCode,
            unitCode: action.unitCode,
            name: action.unitName,
          });
        }
      }
      const organizationTargets = [organizationTarget, ...unitsByCode.values()];
      const organizationCentralActions = centralPayrollActionsForTargets(
        sourcedActions,
        organizationTargets,
      );

      if (unitFilter === allValue) {
        return {
          localActions: organizationActions,
          centralActions: organizationCentralActions,
          label: 'Secretaria e unidades vinculadas',
          note: 'Consolidação no nível da secretaria.',
        };
      }

      const selectedUnitCode = unitFilter.split('|')[1] ?? '';
      const selectedUnit = unitsByCode.get(selectedUnitCode);
      const unitMatches = selectedUnit
        ? centralPayrollActionsForTargets(sourcedActions, [selectedUnit])
        : [];
      if (unitMatches.length) {
        return {
          localActions: fiscalActions,
          centralActions: unitMatches,
          label: selectedUnit?.name ?? 'Unidade selecionada',
          note: 'A unidade possui ação própria identificada na folha centralizada.',
        };
      }

      return {
        localActions: organizationActions,
        centralActions: organizationCentralActions,
        label: 'Secretaria consolidada',
        note:
          'A unidade não possui ação própria na folha; por isso, a folha é apresentada no nível da secretaria, sem rateio.',
      };
    },
    [sourcedActions, fiscalActions, selectedOrganization, unitFilter],
  );
  // Recorte de emendas: as ações de emenda dentro dos filtros da linha.
  const amendments = useMemo(() => amendmentActions(filteredActions), [filteredActions]);
  const amendmentTotals = useMemo(() => totalsOf(amendments), [amendments]);

  // Recortes da aba Gráficos. Na grade de emendas, todos são calculados sobre as
  // ações de emenda, e não sobre o conjunto todo — é isso que os torna informativos
  // ali em vez de repetição da grade geral.
  const elementRows = useMemo(() => aggregateByElement(filteredActions), [filteredActions]);
  const sourceRows = useMemo(() => aggregateBySource(filteredActions), [filteredActions]);
  const organizationRows = useMemo(() => aggregateByOrganization(filteredActions), [filteredActions]);
  const budgetChangeRows = useMemo(
    () => aggregateBudgetChangesByOrganization(filteredActions),
    [filteredActions],
  );
  const amendmentOrganizationRows = useMemo(() => aggregateByOrganization(amendments), [amendments]);
  const amendmentRows = useMemo(() => aggregateByAction(amendments), [amendments]);
  const amendmentElementRows = useMemo(() => aggregateByElement(amendments), [amendments]);
  const amendmentBudgetChangeRows = useMemo(
    () => aggregateBudgetChangesByOrganization(amendments),
    [amendments],
  );

  // O recorte é dominante na tela: com `Emendas parlamentares` ativo, régua,
  // exportação e a tabela de ações refletem apenas as ações de emenda — os filtros
  // da linha continuam valendo dentro dele.
  const dimensionActions = view === 'amendments' ? amendments : filteredActions;

  const hasFilters =
    organizationCode !== allValue ||
    unitFilter !== allValue ||
    sourceFilter !== allValue ||
    functionFilter !== allValue ||
    subfunctionFilter !== allValue ||
    search.trim() !== '';

  function clearFilters() {
    setOrganizationCode(allValue);
    setUnitFilter(allValue);
    setSourceFilter(allValue);
    setFunctionFilter(allValue);
    setSubfunctionFilter(allValue);
    setSearch('');
  }

  const changeOrganization = useCallback((value: string) => {
    setOrganizationCode(value);
    setUnitFilter(allValue);
    setSourceFilter(allValue);
  }, []);
  const changeUnit = useCallback((value: string) => {
    setUnitFilter(value);
    setSourceFilter(allValue);
  }, []);

  // Exportação cliente-side sobre o recorte (`dimensionActions`): com Emendas
  // parlamentares ativo, o arquivo carrega só as ações de emenda; em Geral, todo o
  // recorte dos filtros. Import dinâmico, como no painel de ações, para não pesar o
  // bundle.
  const handleExport = useCallback(async () => {
    if (dimensionActions.length === 0) {
      toast.error('Não há ações correspondentes aos filtros aplicados para exportar.');
      return;
    }
    const exportYear = loadedYear ?? year;
    if (exportYear == null) {
      toast.error('Aguarde o carregamento dos dados antes de exportar.');
      return;
    }
    try {
      const { buildExecutionRows, exportExecution } = await import('@/lib/execution-export');
      const rows = buildExecutionRows(dimensionActions);
      exportExecution(rows, exportFormat, exportYear);
      setExportOpen(false);
      toast.success(
        `Exportação ${exportFormat.toUpperCase()} concluída (${rows.length} linha(s)).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao exportar.');
    }
  }, [dimensionActions, exportFormat, loadedYear, year]);

  // Relatório dos créditos adicionais (PDF, JSON ou Markdown) sob o recorte, filtros
  // e ordenação ativos. Importações dinâmicas mantêm os geradores fora do bundle inicial.
  const handleExportCreditsReport = useCallback(async () => {
    if (dimensionActions.length === 0) {
      toast.error('Não há ações correspondentes aos filtros aplicados para gerar o relatório.');
      return;
    }
    const exportYear = loadedYear ?? year;
    if (exportYear == null) {
      toast.error('Aguarde o carregamento dos dados antes de gerar o relatório.');
      return;
    }
    const filterDescriptions: string[] = [];
    const activeFilterValues: CreditsActiveFilterValues = {};
    if (organizationCode !== allValue) {
      const label =
        organizationOptions.find((item) => item.value === organizationCode)?.label ?? organizationCode;
      filterDescriptions.push(`Órgão: ${label}`);
      activeFilterValues.organization = label;
    }
    if (unitFilter !== allValue) {
      const label = unitOptions.find((item) => item.value === unitFilter)?.label ?? unitFilter;
      filterDescriptions.push(`Unidade: ${label}`);
      activeFilterValues.unit = label;
    }
    if (sourceFilter !== allValue) {
      const label = sourceOptions.find((item) => item.value === sourceFilter)?.label ?? sourceFilter;
      filterDescriptions.push(`Fonte: ${label}`);
      activeFilterValues.source = label;
    }
    if (functionFilter !== allValue) {
      filterDescriptions.push(`Função: ${functionFilter}`);
      activeFilterValues.functionCode = functionFilter;
    }
    if (subfunctionFilter !== allValue) {
      filterDescriptions.push(`Subfunção: ${subfunctionFilter}`);
      activeFilterValues.subfunctionCode = subfunctionFilter;
    }
    if (search.trim()) {
      filterDescriptions.push(`Busca: "${search.trim()}"`);
      activeFilterValues.search = search.trim();
    }

    const reportInput = {
      actions: dimensionActions,
      year: exportYear,
      isAmendments: view === 'amendments',
      focus: creditFocus,
      vigenteImport: metadata?.vigenteImport ?? null,
      filterDescriptions,
      activeFilterValues,
    };

    setIsExportingCreditsReport(true);
    try {
      if (creditsReportFormat === 'pdf') {
        const { exportCreditsPdf } = await import('@/lib/credits-pdf-export');
        const result = exportCreditsPdf(reportInput);
        setCreditsReportOpen(false);
        toast.success(
          `Relatório PDF gerado (${result.pages} página(s), ${result.movedActionsCount.toLocaleString('pt-BR')} ação(ões) alteradas).`,
        );
      } else {
        const { exportCreditsStructured } = await import('@/lib/credits-structured-export');
        const result = exportCreditsStructured(reportInput, creditsReportFormat);
        setCreditsReportOpen(false);
        const formatName = creditsReportFormat === 'json' ? 'JSON' : 'Markdown';
        toast.success(
          `Relatório ${formatName} gerado (${result.movedActionsCount.toLocaleString('pt-BR')} ação(ões) alteradas).`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao gerar relatório.');
    } finally {
      setIsExportingCreditsReport(false);
    }
  }, [
    creditFocus,
    creditsReportFormat,
    dimensionActions,
    functionFilter,
    loadedYear,
    metadata?.vigenteImport,
    organizationCode,
    organizationOptions,
    search,
    sourceFilter,
    sourceOptions,
    subfunctionFilter,
    unitFilter,
    unitOptions,
    view,
    year,
  ]);

  // Dotação de fonte 100 dos Poderes no QDD carregado, para o duodécimo da aba
  // Receitas: só vale para o ano do QDD (o painel compara com a receita do mesmo ano).
  const branchAppropriations = useMemo(
    () =>
      loadedYear == null || !actions.length
        ? null
        : { year: loadedYear, byOrganization: treasuryAppropriationByOrganization(actions, DUODECIMO_ORGANIZATION_CODES) },
    [actions, loadedYear],
  );

  const openBudgetOrganization = useCallback(
    (nextOrgCode: string, nextUnitCode?: string | null) => {
      setOrganizationCode(nextOrgCode);
      setUnitFilter(
        nextUnitCode && nextUnitCode !== '001' ? `${nextOrgCode}|${nextUnitCode}` : allValue,
      );
      setSourceFilter(allValue);
      setContentView('fiscal');
    },
    [setContentView],
  );

  // Da aba Notas para o perfil do credor: entrada nova no histórico, e o Voltar retorna às notas.
  const openCreditor = useCallback((creditor: { key: string }) => {
    writeUrlParams({ aba: SUPPLIERS_TAB, credor: creditor.key, ano_credor: null }, 'push');
  }, []);

  if (!session) return null;

  const isExecutiveView =
    contentView === 'fiscal' ||
    contentView === 'payroll' ||
    contentView === 'revenue' ||
    contentView === 'notes' ||
    contentView === 'procurement' ||
    contentView === 'suppliers';
  const isAmendmentsDimension = view === 'amendments';
  // Régua segue o recorte: em Emendas parlamentares, os totais das ações de emenda.
  const dimensionTotals = isAmendmentsDimension ? amendmentTotals : totals;

  // Linha de filtros: sob a régua em Gráficos e sobre a tabela em Ações. Uma só por
  // vez é montada (cada aba decide onde), então os controles não se duplicam.
  const filterRow = (
    <div
      className={cn(
        'orcamento-filters flex flex-wrap items-center gap-2.5 border-b border-[#e1e3dd] py-3.5',
        pagePadding,
      )}
    >
      {/* Abaixo de `sm` o recorte sai da faixa e vem para cá. */}
      <div className="flex w-full gap-4 pb-1 sm:hidden">
        {VIEWS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={view === item.id}
            onClick={() => setView(item.id)}
            className={cn(
              'border-b-2 pb-0.5 text-sm',
              view === item.id ? 'border-[#141714] font-semibold' : 'border-transparent text-[#80857f]',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="relative w-60 max-w-full">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar ação, programa…"
          aria-label="Buscar ação ou programa"
          className="pl-8"
        />
      </div>
      <SearchableCombobox
        className="relative w-40 min-w-0"
        value={organizationCode}
        onChange={changeOrganization}
        placeholder="Órgão: todos"
        items={organizationOptions}
      />
      <SearchableCombobox
        className="relative w-40 min-w-0"
        value={unitFilter}
        onChange={changeUnit}
        placeholder="Unidade: todas"
        items={unitOptions}
      />
      <SearchableCombobox
        className="relative w-40 min-w-0"
        value={sourceFilter}
        onChange={setSourceFilter}
        placeholder="Fonte: todas"
        items={sourceOptions}
      />
      <FunctionalClassificationFilters
        actions={actions}
        functionFilter={functionFilter}
        subfunctionFilter={subfunctionFilter}
        onFunctionChange={setFunctionFilter}
        onSubfunctionChange={setSubfunctionFilter}
        allValue={allValue}
        showLabels={false}
        className="contents *:w-40"
      />
      {/* Sempre presente, para a linha não mudar de forma ao filtrar. */}
      <Button variant="ghost" onClick={clearFilters} disabled={!hasFilters} className="text-[13.5px]">
        Limpar
      </Button>
      {/*
        O resumo ocupa só o que sobra entre os filtros e o Exportar e encolhe com
        reticências (texto inteiro no `title`): um nome de órgão longo jogava
        o botão para uma segunda linha.
      */}
      <span
        className="min-w-0 flex-1 basis-0 truncate text-right text-[13px] text-[#80857f]"
        title={hasFilters ? (headingTitle ?? undefined) : undefined}
      >
        {hasFilters ? (headingTitle ?? 'Filtros aplicados') : 'Nenhum filtro aplicado'}
      </span>
      {contentView === 'actions' ? (
        <div className="flex shrink-0 gap-2">
          {/*
            Exporta o recorte ativo: em Geral, as ações do QDD sob os filtros; em
            Emendas parlamentares, só as ações de emenda. A folha de pagamento
            fica de fora por construção: o arquivo nunca contém dado da folha.
          */}
          <Popover open={exportOpen} onOpenChange={setExportOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="border-[#c3c6bf] bg-white text-[#4a504b] shadow-none hover:bg-stone-100">
                <DownloadIcon data-icon="inline-start" />
                Exportar
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-4">
              <div className="space-y-1.5">
                <Label className={filterFieldLabelClass}>Formato</Label>
                <Select
                  value={exportFormat}
                  onValueChange={(value) => setExportFormat(value as 'xlsx' | 'csv' | 'json')}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="xlsx">Excel (.xlsx)</SelectItem>
                    <SelectItem value="csv">CSV (.csv)</SelectItem>
                    <SelectItem value="json">JSON (.json)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                variant="outline"
                className="w-full"
                onClick={() => void handleExport()}
                disabled={dimensionActions.length === 0}
              >
                <DownloadIcon />
                Exportar recorte filtrado
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      ) : contentView === 'credits' ? (
        <div className="flex shrink-0 gap-2">
          <Popover open={creditsReportOpen} onOpenChange={setCreditsReportOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="border-[#c3c6bf] bg-white text-[#4a504b] shadow-none hover:bg-stone-100"
              >
                <FileDownIcon data-icon="inline-start" />
                Gerar relatório
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 space-y-4">
              <div className="space-y-1.5">
                <Label className={filterFieldLabelClass}>Formato do relatório</Label>
                <Select
                  value={creditsReportFormat}
                  onValueChange={(value) => setCreditsReportFormat(value as CreditsReportFormat)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value="pdf">PDF (.pdf)</SelectItem>
                    <SelectItem value="json">JSON estruturado (.json)</SelectItem>
                    <SelectItem value="md">Markdown (.md)</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs leading-relaxed text-[#4a504b]">
                  JSON e Markdown incluem metodologia e tabelas completas para análise por outra IA.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void handleExportCreditsReport()}
                disabled={isExportingCreditsReport || dimensionActions.length === 0}
              >
                <FileDownIcon data-icon="inline-start" />
                {isExportingCreditsReport ? 'Gerando relatório…' : 'Baixar relatório'}
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="orcamento-page-root min-h-svh w-full bg-white text-[#141714]">
      <header className="orcamento-app-header flex h-14 items-center gap-5 bg-marca text-marca-contraste">
        <div className={cn('flex w-full min-w-0 items-center gap-3 sm:gap-5', pagePadding)}>
          <img src="/logo.svg" alt="SEPLAN" className="hidden h-7 w-auto shrink-0 sm:block" />
          <span className="truncate text-base font-semibold">Execução orçamentária</span>
          {/* Rota de fuga do módulo: no cabeçalho, porque ele existe em todas as abas. */}
          {isSeplan ? (
            <button
              type="button"
              onClick={() => router.push('/seplan')}
              className="inline-flex shrink-0 items-center gap-1.5 text-[13.5px] text-marca-contraste/80 hover:text-marca-contraste focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-marca-contraste"
              title="Voltar a Orçamentos Temáticos"
            >
              <ArrowLeftIcon className="size-4" aria-hidden />
              <span className="hidden md:inline">Orçamentos Temáticos</span>
            </button>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <div className="mr-2">
              <ExerciseSelect
                exercises={metadata?.exercises ?? []}
                year={isLoading ? (year ?? loadedYear) : (loadedYear ?? year)}
                onChange={changeYear}
                disabled={isLoading}
              />
            </div>
            <Button
              variant="ghost"
              className="rounded-none text-marca-contraste shadow-none hover:bg-marca-hover hover:text-marca-contraste"
              onClick={() => void load()}
              disabled={isLoading}
            >
              <RefreshCwIcon data-icon="inline-start" className={cn(isLoading && 'animate-spin')} />
              <span className="hidden lg:inline">Atualizar</span>
            </Button>
            {isSeplan ? (
              <Button
                variant="ghost"
                size="icon"
                className="rounded-none text-marca-contraste shadow-none hover:bg-marca-hover hover:text-marca-contraste"
                onClick={requestOpenAssistantSettings}
                title="Configurações"
                aria-label="Configurações"
              >
                <SettingsIcon />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              className="rounded-none text-marca-contraste shadow-none hover:bg-marca-hover hover:text-marca-contraste"
              onClick={signOut}
              disabled={isSigningOut}
            >
              <LogOutIcon data-icon="inline-start" />
              <span className="hidden lg:inline">Sair</span>
            </Button>
          </div>
        </div>
      </header>

      {/*
        Faixa de navegação: fica fora do `<main>` e presa ao topo ao rolar. Nas visões
        executivas (Órgão, Folha) é a única navegação da tela.
      */}
      <nav
        aria-label="Navegação entre visualizações"
        className={cn(
          'orcamento-view-bar sticky top-0 z-30 flex items-end gap-8 border-b border-[#e1e3dd] bg-white',
          pagePadding,
        )}
      >
        {/*
          `overflow-x-auto` força `overflow-y: auto`: o `-mb-px` que põe o sublinhado sobre
          a borda da faixa fica no contêiner (não nos botões), senão o 1px vazado vira
          barra de rolagem vertical. A barra horizontal das telas estreitas fica oculta.
        */}
        <div
          ref={tabStripRef}
          className="-mb-px flex min-w-0 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <div role="tablist" aria-label="Visualizações da execução" className="flex shrink-0 gap-8">
            {contentViews.map((item) => {
              const active = contentView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setContentView(item.id)}
                  className={cn(
                    // 4px de sublinhado + 13px de respiro = a mesma altura de antes (3 + 14).
                    'shrink-0 border-b-4 pb-[13px] pt-[18px] text-[15px] transition-colors',
                    'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-marca',
                    active
                      ? 'border-marca font-bold text-marca-escura'
                      : 'border-transparent font-medium text-[#80857f] hover:border-[#e1e3dd] hover:text-[#141714]',
                  )}
                >
                  {/*
                    A versão em negrito, invisível, reserva a largura: a aba ativa
                    engrossa sem empurrar as vizinhas ao trocar de aba.
                  */}
                  <span className="grid">
                    <span className="col-start-1 row-start-1">{item.label}</span>
                    <span aria-hidden className="invisible col-start-1 row-start-1 font-bold">
                      {item.label}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {/* Sai por inteiro nas visões que não o usam: as abas ficam à esquerda e ganham o espaço. */}
        <div className={cn('ml-auto hidden shrink-0 items-baseline gap-4 pb-[15px]', !isExecutiveView && 'sm:flex')}>
          <span className="text-[11.5px] font-semibold uppercase tracking-[0.09em] text-[#80857f]">Recorte</span>
          {VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={view === item.id}
              onClick={() => setView(item.id)}
              className={cn(
                'border-b-2 pb-0.5 text-sm transition-colors',
                view === item.id
                  ? 'border-[#141714] font-semibold text-[#141714]'
                  : 'border-transparent text-[#80857f] hover:text-[#141714]',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      <main className="orcamento-main min-w-0">
        {/*
          Gráficos: régua horizontal e filtros sob a navegação. Na aba Ações, os dois
          vão para dentro da aba (coluna de indicadores à esquerda, filtros sobre a
          tabela à direita).
        */}
        {!isExecutiveView && contentView !== 'actions' ? (
          <>
            <KpiStrip
              totals={dimensionTotals}
              isLoading={isLoading}
              amendments={isAmendmentsDimension}
              className="orcamento-global-kpis"
            />
            {filterRow}
          </>
        ) : null}

        {isLoading ? (
          <div className={cn('py-8', pagePadding)}>
            <Skeleton className="h-96" />
          </div>
        ) : (
          <Tabs
            value={contentView}
            onValueChange={(value) => setContentView(value as ContentView)}
            role="group"
            aria-label={`Visualização da execução — use as setas do teclado para alternar entre ${CONTENT_VIEWS_LABEL}`}
          >
            <TabsContent value="actions" forceMount>
              {/*
                O recorte recorta a aba Ações do mesmo modo que recorta régua e
                exportação: Geral mostra todas as ações filtradas; Emendas
                parlamentares, apenas as ações de emenda.
              */}
              {/*
                Sem cabeçalho próprio desde 2026-10-15: a linha de filtros (com o
                Exportar) fica logo acima, no lugar dele. Sempre todos os estágios.
              */}
              {/*
                Em teste desde 2026-10-16 (pedido do dono do produto): os indicadores
                numa coluna à esquerda, presa ao rolar, e a tabela subindo para o lado
                deles. Abaixo de `2xl` (1536px) a tabela perderia colunas para a rolagem: volta a
                régua horizontal no topo.
              */}
              <div className="2xl:hidden">
                <KpiStrip
                  totals={dimensionTotals}
                  isLoading={isLoading}
                  amendments={isAmendmentsDimension}
                  className="orcamento-global-kpis"
                />
              </div>
              <div className="2xl:grid 2xl:grid-cols-[15.5rem_minmax(0,1fr)]">
                <aside className="orcamento-global-kpis hidden border-r border-[#e1e3dd] bg-[#f5f6f2] 2xl:block">
                  <div className="sticky top-[58px] px-6 py-6">
                    <KpiStrip
                      totals={dimensionTotals}
                      isLoading={isLoading}
                      amendments={isAmendmentsDimension}
                      orientation="vertical"
                    />
                  </div>
                </aside>
                <div className="min-w-0">
                  {/* Na coluna da direita, o recuo dos filtros acompanha o da tabela. */}
                  <div className="2xl:[&>.orcamento-filters]:px-6">
                    {contentView === 'actions' ? filterRow : null}
                  </div>
                  <section className={cn('pb-10 pt-6 2xl:px-6', pagePadding)}>
                    <OverviewScheduledActionsPanel
                      actions={dimensionActions}
                      organizations={organizations}
                      variant="execution"
                    />
                  </section>
                </div>
              </div>
            </TabsContent>

            {/*
              Gráficos: uma grade por recorte, as duas montadas (`forceMount`) para não
              piscar ao trocar o recorte (contrato, seção 3.5).
            */}
            <TabsContent value="overview" forceMount>
              <Tabs value={view}>
                <TabsContent value="geral" forceMount>
                  <GeneralCharts
                    totals={totals}
                    elementRows={elementRows}
                    sourceRows={sourceRows}
                    organizationRows={organizationRows}
                    changeRows={budgetChangeRows}
                  />
                </TabsContent>
                <TabsContent value="amendments" forceMount>
                  <AmendmentCharts
                    totals={amendmentTotals}
                    organizationRows={amendmentOrganizationRows}
                    actionRows={amendmentRows}
                    elementRows={amendmentElementRows}
                    changeRows={amendmentBudgetChangeRows}
                  />
                </TabsContent>
              </Tabs>
            </TabsContent>

            <TabsContent value="credits" forceMount>
              <BudgetCreditsPanel
                actions={dimensionActions}
                pagePadding={pagePadding}
                isAmendments={isAmendmentsDimension}
                focus={creditFocus}
                onFocusChange={setCreditFocus}
              />
            </TabsContent>

            <TabsContent value="fiscal" forceMount>
              <FiscalSecretariatView
                actions={fiscalActions}
                personnelActions={personnelScope.localActions}
                centralPayrollActions={personnelScope.centralActions}
                personnelScopeLabel={personnelScope.label}
                personnelScopeNote={personnelScope.note}
                organization={selectedOrganization}
                organizationCode={organizationCode}
                organizationOptions={fiscalOrganizationOptions}
                unitFilter={unitFilter}
                unitOptions={unitOptions}
                sourceFilter={sourceFilter}
                sourceOptions={sourceOptions}
                payrollHeadcount={fiscalPayrollHeadcount}
                allValue={allValue}
                onOrganizationChange={changeOrganization}
                onUnitChange={changeUnit}
                onSourceChange={setSourceFilter}
                vigenteImport={metadata?.vigenteImport}
              />
            </TabsContent>

            {/*
              Folha de pagamento: dado externo (Portal da Transparência), coletado por
              job diário e lido do banco — não depende dos filtros do QDD, que são de
              orçamento e não se aplicam a servidores.
            */}
            <TabsContent value="payroll" forceMount>
              <div className={cn('py-8', pagePadding)}>
                {payroll ? <PayrollPanel data={payroll} /> : <Skeleton className="h-96 w-full" />}
              </div>
            </TabsContent>

            {/*
              Receitas: Portal da Transparência, coletado por job semanal e lido do banco
              (`/api/revenue`), todos os anos; a aba tem seletor de ano próprio, que
              começa no exercício do cabeçalho. Como a folha, não usa os filtros do QDD,
              que são de despesa.
            */}
            <TabsContent value="revenue" forceMount>
              <RevenuePanel
                data={revenue}
                error={revenueError}
                pagePadding={pagePadding}
                defaultYear={loadedYear}
                branchAppropriations={branchAppropriations}
              />
            </TabsContent>

            {/*
              Notas de empenho, liquidação e pagamento: Portal da Transparência, coletado por
              `scripts/collect-expense-notes.mjs`. Começa no exercício do cabeçalho e depois
              tem ano próprio; só a SEPLAN, e a primeira consulta sai ao abrir (seção 7.11).
            */}
            {isSeplan ? (
              <TabsContent value="notes" forceMount>
                <ExpenseNotesPanel
                  active={contentView === 'notes'}
                  defaultYear={loadedYear}
                  pagePadding={pagePadding}
                  onOpenCreditor={openCreditor}
                />
              </TabsContent>
            ) : null}

            {/*
              Licitações e contratos: Portal das Licitações do TCE-AC, coletado por job
              (`scripts/collect-procurements.mjs`) e vinculado aos órgãos/unidades do QDD.
            */}
            <TabsContent value="procurement" forceMount>
              <ProcurementPanel
                data={procurements}
                error={procurementsError}
                actions={actions}
                organizations={organizations}
                budgetYear={loadedYear}
                selectedYear={procurementYear}
                onYearChange={setProcurementYear}
                pagePadding={pagePadding}
                onOpenBudgetOrganization={openBudgetOrganization}
              />
            </TabsContent>

            {/*
              Fornecedores: as notas de cada credor (`/api/creditors`) e, na segunda ótica, os
              contratos do TCE-AC (`/api/suppliers`), em todos os anos. Não segue o exercício do
              cabeçalho; só a SEPLAN. A primeira consulta sai quando a aba é aberta (seção 7.12).
            */}
            {isSeplan ? (
              <TabsContent value="suppliers" forceMount>
                <CreditorPanel
                  active={contentView === 'suppliers'}
                  pagePadding={pagePadding}
                />
              </TabsContent>
            ) : null}
          </Tabs>
        )}
      </main>
      {isSeplan ? (
        <BudgetAssistant year={isLoading ? (year ?? loadedYear) : (loadedYear ?? year)} />
      ) : null}
    </div>
  );
}

/**
 * `useExercise` lê `useSearchParams`, que exige um limite de Suspense — sem ele o
 * `next build` falha ao pré-renderizar a rota.
 */
export default function OrcamentoPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen flex-col gap-4 bg-white p-6">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-[calc(100vh-8rem)] w-full" />
        </div>
      }
    >
      <OrcamentoPageContent />
    </Suspense>
  );
}
