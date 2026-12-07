import { jsPDF } from 'jspdf';
import autoTable, { type RowInput } from 'jspdf-autotable';
import { formatMoney } from '@/lib/api';
import { downloadBlob, todayStamp } from '@/lib/export-utils';
import type { BudgetChangeRow } from '@/lib/execution-monitor';
import { formatPercent, signedMoney } from '@/lib/number-format';
import { readableName } from '@/lib/readable-name';
import {
  buildCreditsReportSnapshot,
  CREDIT_CENT_TOLERANCE,
  formatCreditActionLabel,
  formatCreditOrgTableLabel,
  formatPeriodReference,
  type CreditFocus,
  type CreditsRankEntry,
  type CreditsReportSnapshot,
} from '@/lib/credits-report';
import type { BudgetAction, BudgetImport } from '@/types/domain';

export interface CreditsPdfExportInput {
  actions: BudgetAction[];
  year: number;
  isAmendments?: boolean;
  focus?: CreditFocus;
  vigenteImport?: BudgetImport | null;
  filterDescriptions?: string[];
  generatedAt?: Date;
}

export interface CreditsPdfExportResult {
  filename: string;
  pages: number;
  movedActionsCount: number;
  movedOrgsCount: number;
}

type Rgb = [number, number, number];
type JsPdfWithAutoTable = jsPDF & { lastAutoTable?: { finalY?: number } };

const PAGE_WIDTH = 297;
const PAGE_HEIGHT = 210;
const MARGIN_X = 12;
const MARGIN_TOP = 16;
const MARGIN_BOTTOM = 14;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const SAFE_BOTTOM = PAGE_HEIGHT - MARGIN_BOTTOM;

const COLOR_BRAND: Rgb = [46, 111, 64];
const COLOR_BRAND_LIGHT: Rgb = [215, 231, 220];
const COLOR_INK: Rgb = [20, 23, 20];
const COLOR_INK_MUTED: Rgb = [74, 80, 75];
const COLOR_INK_SUBTLE: Rgb = [128, 133, 127];
const COLOR_BORDER: Rgb = [225, 227, 221];
const COLOR_SURFACE_MUTED: Rgb = [250, 250, 248];
const COLOR_TRACK: Rgb = [239, 241, 237];
const COLOR_FOOT: Rgb = [243, 244, 241];
const COLOR_INCREASE_BAR: Rgb = [42, 120, 214];
const COLOR_INCREASE_TEXT: Rgb = [29, 90, 166];
const COLOR_REDUCTION_BAR: Rgb = [227, 73, 72];
const COLOR_REDUCTION_TEXT: Rgb = [179, 48, 47];

/**
 * Converte caracteres fora do conjunto WinAnsi (como `−` U+2212 e `→` U+2192)
 * para equivalentes seguros nas fontes padrão do PDF, preservando acentuação pt-BR.
 */
export function pdfSafeText(value: string): string {
  return value
    .replace(/\u2212/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/[\u00a0\u2009\u202f]/g, ' ');
}

export function defaultCreditsPdfFilename(year: number, isAmendments: boolean): string {
  const scopeSlug = isAmendments ? 'emendas-' : '';
  return `creditos-adicionais-${scopeSlug}${year}-${todayStamp()}.pdf`;
}

function formatGeneratedTimestamp(date: Date): string {
  return pdfSafeText(
    date.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
}

function fitText(doc: jsPDF, rawText: string, maxWidth: number): string {
  const text = pdfSafeText(rawText);
  if (doc.getTextWidth(text) <= maxWidth) return text;
  const ellipsis = '...';
  let end = text.length;
  while (end > 0 && doc.getTextWidth(text.slice(0, end) + ellipsis) > maxWidth) {
    end -= 1;
  }
  return end > 0 ? `${text.slice(0, end).trimEnd()}${ellipsis}` : ellipsis;
}

function valueTone(value: number, positiveColor: Rgb, negativeColor: Rgb, fallback: Rgb): Rgb {
  if (value > CREDIT_CENT_TOLERANCE) return positiveColor;
  if (value < -CREDIT_CENT_TOLERANCE) return negativeColor;
  return fallback;
}

function focusTitles(focus: CreditFocus): {
  noun: string;
  orgsTitle: string;
  actionsTitle: string;
  sourcesTitle: string;
} {
  if (focus === 'reductions') {
    return {
      noun: 'reduções',
      orgsTitle: 'Órgãos com maiores reduções',
      actionsTitle: 'Ações com maiores reduções de dotação',
      sourcesTitle: 'Fontes de recurso com maiores reduções',
    };
  }
  if (focus === 'net') {
    return {
      noun: 'saldo líquido',
      orgsTitle: 'Órgãos com maior variação líquida',
      actionsTitle: 'Ações com maior saldo de dotação',
      sourcesTitle: 'Fontes de recurso com maior variação líquida',
    };
  }
  return {
    noun: 'acréscimos',
    orgsTitle: 'Órgãos que mais receberam acréscimos',
    actionsTitle: 'Ações com mais acréscimo de dotação',
    sourcesTitle: 'Fontes de recurso que mais receberam acréscimos',
  };
}

function drawHeaderAndContext(
  doc: jsPDF,
  params: {
    year: number;
    isAmendments: boolean;
    periodText: string;
    focusLabel: string;
    filtersText: string;
    generatedAtText: string;
  },
): number {
  const headerY = 10;
  const headerH = 18;
  doc.setFillColor(...COLOR_BRAND);
  doc.rect(MARGIN_X, headerY, CONTENT_WIDTH, headerH, 'F');

  doc.setTextColor(...COLOR_BRAND_LIGHT);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('GOVERNO DO ESTADO DO ACRE · SEPLAN · ORÇAMENTOS TEMÁTICOS', MARGIN_X + 5, headerY + 5.5);

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13.5);
  doc.text('Relatório de Créditos Adicionais', MARGIN_X + 5, headerY + 13);

  doc.setTextColor(...COLOR_BRAND_LIGHT);
  doc.setFontSize(7.5);
  doc.text(
    pdfSafeText(`EXERCÍCIO ${params.year} · RECORTE: ${params.isAmendments ? 'EMENDAS PARLAMENTARES' : 'GERAL'}`),
    MARGIN_X + CONTENT_WIDTH - 5,
    headerY + 5.5,
    { align: 'right' },
  );

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(pdfSafeText(params.periodText), MARGIN_X + CONTENT_WIDTH - 5, headerY + 13, {
    align: 'right',
  });

  const metaY = headerY + headerH + 2;
  const metaH = 13.5;
  doc.setFillColor(...COLOR_SURFACE_MUTED);
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.25);
  doc.rect(MARGIN_X, metaY, CONTENT_WIDTH, metaH, 'FD');

  doc.setTextColor(...COLOR_INK_MUTED);
  doc.setFontSize(8);
  const line1 = fitText(
    doc,
    `Ordenação: ${params.focusLabel}   ·   Filtros aplicados: ${params.filtersText}   ·   Emitido em: ${params.generatedAtText}`,
    CONTENT_WIDTH - 10,
  );
  doc.text(line1, MARGIN_X + 5, metaY + 5.2);

  doc.setTextColor(...COLOR_INK_SUBTLE);
  doc.setFontSize(7.2);
  doc.text(
    'Nota metodológica: A coluna Suplementado do QDD vem líquida por linha; acréscimos e reduções representam limites inferiores da movimentação bruta, e o saldo líquido é exato.',
    MARGIN_X + 5,
    metaY + 10.4,
  );

  return metaY + metaH;
}

function drawSummaryStrip(
  doc: jsPDF,
  snapshot: CreditsReportSnapshot,
  actionsCount: number,
  isAmendments: boolean,
  startY: number,
): number {
  const { summary, totals, orgRows, movedActions } = snapshot;
  const gap = 4;
  const cardW = (CONTENT_WIDTH - gap * 3) / 4;
  const cardH = 20;

  const netPctText =
    totals.initialBudget > CREDIT_CENT_TOLERANCE
      ? `${summary.netChange >= 0 ? '+' : '-'}${formatPercent(
          Math.abs((summary.netChange / totals.initialBudget) * 100),
        )} sobre a lei inicial`
      : 'sem dotação inicial na lei';

  const cards: {
    label: string;
    value: string;
    detail: string;
    accent: Rgb;
    valueColor: Rgb;
  }[] = [
    {
      label: 'ACRÉSCIMOS (LINHAS +)',
      value: signedMoney(summary.totalIncreases),
      detail:
        summary.actionsCreatedAfterLoa > 0
          ? `${summary.actionsWithIncrease.toLocaleString('pt-BR')} ações (${summary.actionsCreatedAfterLoa.toLocaleString('pt-BR')} sem dotação na lei)`
          : `em ${summary.actionsWithIncrease.toLocaleString('pt-BR')} ações no recorte`,
      accent: COLOR_INCREASE_BAR,
      valueColor: summary.totalIncreases > CREDIT_CENT_TOLERANCE ? COLOR_INCREASE_TEXT : COLOR_INK,
    },
    {
      label: 'REDUÇÕES (LINHAS -)',
      value: signedMoney(summary.totalReductions),
      detail: `em ${summary.actionsWithReduction.toLocaleString('pt-BR')} ações com redução`,
      accent: COLOR_REDUCTION_BAR,
      valueColor: summary.totalReductions < -CREDIT_CENT_TOLERANCE ? COLOR_REDUCTION_TEXT : COLOR_INK,
    },
    {
      label: 'SALDO LÍQUIDO NA DOTAÇÃO',
      value: signedMoney(summary.netChange),
      detail: netPctText,
      accent: valueTone(summary.netChange, COLOR_INCREASE_BAR, COLOR_REDUCTION_BAR, COLOR_BRAND),
      valueColor: valueTone(summary.netChange, COLOR_INCREASE_TEXT, COLOR_REDUCTION_TEXT, COLOR_INK),
    },
    {
      label: isAmendments ? 'ÓRGÃOS COM EMENDA ACRESCIDA' : 'ÓRGÃOS QUE RECEBERAM ACRÉSCIMO',
      value: `${summary.orgsWithIncrease.toLocaleString('pt-BR')} de ${orgRows.length.toLocaleString('pt-BR')}`,
      detail: `${movedActions.length.toLocaleString('pt-BR')} de ${actionsCount.toLocaleString('pt-BR')} ações com alteração`,
      accent: COLOR_BRAND,
      valueColor: COLOR_INK,
    },
  ];

  cards.forEach((card, index) => {
    const x = MARGIN_X + index * (cardW + gap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.25);
    doc.rect(x, startY, cardW, cardH, 'FD');

    doc.setFillColor(...card.accent);
    doc.rect(x, startY, cardW, 0.9, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLOR_INK_SUBTLE);
    doc.text(fitText(doc, card.label, cardW - 6), x + 3, startY + 5.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...card.valueColor);
    doc.text(fitText(doc, card.value, cardW - 6), x + 3, startY + 11.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...COLOR_INK_MUTED);
    doc.text(fitText(doc, card.detail, cardW - 6), x + 3, startY + 17);
  });

  return startY + cardH;
}

function drawHorizontalBarBlock(
  doc: jsPDF,
  params: {
    title: string;
    subtitle: string;
    rows: CreditsRankEntry[];
    emptyText: string;
    x: number;
    y: number;
    width: number;
  },
): number {
  doc.setFillColor(...COLOR_BRAND);
  doc.rect(params.x, params.y, params.width, 6.8, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text(fitText(doc, params.title, params.width - 6), params.x + 3, params.y + 4.7);

  let cursorY = params.y + 10.8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(...COLOR_INK_MUTED);
  doc.text(fitText(doc, params.subtitle, params.width), params.x, cursorY);
  cursorY += 4.2;

  if (params.rows.length === 0) {
    doc.setTextColor(...COLOR_INK_SUBTLE);
    doc.setFontSize(8);
    doc.text(pdfSafeText(params.emptyText), params.x, cursorY + 4);
    return cursorY + 10;
  }

  const max = Math.max(0, ...params.rows.map((row) => row.value));
  const valueSpace = 24;
  const barMaxWidth = Math.max(20, params.width - valueSpace - 3);
  const rowStep = 9.2;

  for (const row of params.rows) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(...COLOR_INK);
    doc.text(fitText(doc, row.label, params.width), params.x, cursorY + 2.8);

    const barY = cursorY + 4;
    const fillRatio = max > 0 ? Math.max(0.02, row.value / max) : 0.02;
    const fillColor = row.isReduction ? COLOR_REDUCTION_BAR : COLOR_INCREASE_BAR;

    doc.setFillColor(...COLOR_TRACK);
    doc.rect(params.x, barY, barMaxWidth, 2.7, 'F');

    doc.setFillColor(...fillColor);
    doc.rect(params.x, barY, Math.max(1.2, fillRatio * barMaxWidth), 2.7, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOR_INK_MUTED);
    doc.text(pdfSafeText(row.displayValue), params.x + params.width, barY + 2.3, {
      align: 'right',
    });

    cursorY += rowStep;
  }

  return cursorY;
}

function drawSectionHeading(doc: jsPDF, title: string, subtitle: string, startY: number): number {
  let y = startY;
  if (y + 34 > SAFE_BOTTOM) {
    doc.addPage();
    y = MARGIN_TOP;
  }
  doc.setFillColor(...COLOR_BRAND);
  doc.rect(MARGIN_X, y, 2, 9.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...COLOR_INK);
  doc.text(pdfSafeText(title), MARGIN_X + 4.5, y + 4.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(...COLOR_INK_MUTED);
  doc.text(fitText(doc, subtitle, CONTENT_WIDTH - 5), MARGIN_X + 4.5, y + 8.8);

  return y + 12.5;
}

function renderBudgetChangeTable(
  doc: JsPdfWithAutoTable,
  params: {
    title: string;
    subtitle: string;
    entityHeader: string;
    rows: BudgetChangeRow[];
    formatEntity: (row: BudgetChangeRow) => string;
    emptyText: string;
    startY: number;
  },
): number {
  const afterHeadingY = drawSectionHeading(doc, params.title, params.subtitle, params.startY);

  if (params.rows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLOR_INK_SUBTLE);
    doc.text(pdfSafeText(params.emptyText), MARGIN_X + 4.5, afterHeadingY + 3);
    return afterHeadingY + 10;
  }

  let totalLines = 0;
  let totalInitial = 0;
  let totalIncreases = 0;
  let totalReductions = 0;
  let totalNet = 0;
  let totalUpdated = 0;

  const body: RowInput[] = params.rows.map((row) => {
    totalLines += row.count;
    totalInitial += row.initialBudget;
    totalIncreases += row.increases;
    totalReductions += row.reductions;
    totalNet += row.netChange;
    totalUpdated += row.updatedBudget;
    return [
      pdfSafeText(params.formatEntity(row)),
      row.count.toLocaleString('pt-BR'),
      pdfSafeText(formatMoney(row.initialBudget)),
      pdfSafeText(signedMoney(row.increases)),
      pdfSafeText(signedMoney(row.reductions)),
      pdfSafeText(signedMoney(row.netChange)),
      pdfSafeText(formatMoney(row.updatedBudget)),
    ];
  });

  const foot: RowInput[] = [
    [
      'Total no recorte',
      totalLines.toLocaleString('pt-BR'),
      pdfSafeText(formatMoney(totalInitial)),
      pdfSafeText(signedMoney(totalIncreases)),
      pdfSafeText(signedMoney(totalReductions)),
      pdfSafeText(signedMoney(totalNet)),
      pdfSafeText(formatMoney(totalUpdated)),
    ],
  ];

  autoTable(doc, {
    startY: afterHeadingY,
    margin: { top: MARGIN_TOP, right: MARGIN_X, bottom: MARGIN_BOTTOM, left: MARGIN_X },
    tableWidth: CONTENT_WIDTH,
    showHead: 'everyPage',
    showFoot: 'lastPage',
    head: [
      [
        pdfSafeText(params.entityHeader),
        'Lin.',
        'Dotação inicial',
        'Acréscimos (+)',
        'Reduções (-)',
        'Saldo líquido',
        'Atualizada',
      ],
    ],
    body,
    foot,
    styles: {
      font: 'helvetica',
      fontSize: 7.4,
      cellPadding: { top: 2, right: 2.2, bottom: 2, left: 2.2 },
      textColor: COLOR_INK,
      lineColor: COLOR_BORDER,
      lineWidth: 0.15,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: COLOR_BRAND,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    footStyles: {
      fillColor: COLOR_FOOT,
      textColor: COLOR_INK,
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: [252, 252, 250],
    },
    columnStyles: {
      0: { cellWidth: 108, halign: 'left' },
      1: { cellWidth: 11, halign: 'right' },
      2: { cellWidth: 31, halign: 'right' },
      3: { cellWidth: 31, halign: 'right' },
      4: { cellWidth: 31, halign: 'right' },
      5: { cellWidth: 31, halign: 'right' },
      6: { cellWidth: 30, halign: 'right' },
    },
    didParseCell: (data) => {
      const col = data.column.index;
      if (data.section === 'head' && col >= 1) {
        data.cell.styles.halign = 'right';
      }
      if (data.section !== 'body' && data.section !== 'foot') return;
      const sourceRow = data.section === 'body' ? params.rows[data.row.index] : undefined;
      const numeric =
        col === 3
          ? (sourceRow?.increases ?? totalIncreases)
          : col === 4
            ? (sourceRow?.reductions ?? totalReductions)
            : col === 5
              ? (sourceRow?.netChange ?? totalNet)
              : null;
      if (numeric == null) return;
      data.cell.styles.textColor = valueTone(numeric, COLOR_INCREASE_TEXT, COLOR_REDUCTION_TEXT, COLOR_INK);
    },
  });

  return doc.lastAutoTable?.finalY ?? afterHeadingY + 20;
}

function decorateRunningHeadersAndFooters(
  doc: jsPDF,
  params: { year: number; isAmendments: boolean; generatedAtText: string },
): void {
  const totalPages = doc.getNumberOfPages();
  const headerText = pdfSafeText(
    `Orçamentos Temáticos · SEPLAN/AC — Créditos Adicionais (${params.year} · ${
      params.isAmendments ? 'Emendas parlamentares' : 'Geral'
    })`,
  );

  for (let page = 1; page <= totalPages; page += 1) {
    doc.setPage(page);
    if (page > 1) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...COLOR_INK_SUBTLE);
      doc.text(headerText, MARGIN_X, 9.5);
      doc.setDrawColor(...COLOR_BORDER);
      doc.setLineWidth(0.2);
      doc.line(MARGIN_X, 11.5, PAGE_WIDTH - MARGIN_X, 11.5);
    }

    const footerLineY = PAGE_HEIGHT - 9.5;
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, footerLineY - 3, PAGE_WIDTH - MARGIN_X, footerLineY - 3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLOR_INK_SUBTLE);
    doc.text(pdfSafeText(`SEPLAN/AC · Gerado em ${params.generatedAtText}`), MARGIN_X, footerLineY);
    doc.text(`Página ${page} de ${totalPages}`, PAGE_WIDTH - MARGIN_X, footerLineY, {
      align: 'right',
    });
  }
}

/**
 * Monta o documento PDF de Créditos adicionais em A4 paisagem com resumo,
 * gráficos vetoriais horizontais e tabelas completas paginadas.
 */
export function buildCreditsPdfDocument(input: CreditsPdfExportInput): jsPDF {
  const focus = input.focus ?? 'increases';
  const isAmendments = input.isAmendments ?? false;
  const snapshot = buildCreditsReportSnapshot(input.actions, focus);
  const titles = focusTitles(focus);
  const periodText = formatPeriodReference(input.vigenteImport, input.year);
  const filtersText =
    input.filterDescriptions && input.filterDescriptions.length > 0
      ? input.filterDescriptions.join(' · ')
      : 'Nenhum filtro aplicado';
  const generatedAtText = formatGeneratedTimestamp(input.generatedAt ?? new Date());

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  }) as JsPdfWithAutoTable;

  doc.setProperties({
    title: pdfSafeText(`Relatório de Créditos Adicionais — Exercício ${input.year}`),
    subject: pdfSafeText(
      `Refinamento da movimentação da dotação (${isAmendments ? 'Emendas parlamentares' : 'Geral'})`,
    ),
    creator: 'Orçamentos Temáticos SEPLAN/AC',
  });

  const afterHeaderY = drawHeaderAndContext(doc, {
    year: input.year,
    isAmendments,
    periodText,
    focusLabel: snapshot.focusOption.label,
    filtersText,
    generatedAtText,
  });

  const afterSummaryY = drawSummaryStrip(
    doc,
    snapshot,
    input.actions.length,
    isAmendments,
    afterHeaderY + 3.5,
  );

  // Página 1: gráficos vetoriais lado a lado (10 principais órgãos e 10 principais ações).
  const colGap = 8;
  const colW = (CONTENT_WIDTH - colGap) / 2;
  const chartsY = afterSummaryY + 6;
  drawHorizontalBarBlock(doc, {
    title: titles.orgsTitle,
    subtitle: snapshot.topOrgs[0]
      ? `${snapshot.topOrgs[0].label} lidera em ${titles.noun} (${snapshot.topOrgs[0].displayValue}).`
      : 'Sem movimentação por órgão no recorte.',
    rows: snapshot.topOrgs,
    emptyText: `Nenhum órgão com ${titles.noun} no recorte aplicado.`,
    x: MARGIN_X,
    y: chartsY,
    width: colW,
  });

  drawHorizontalBarBlock(doc, {
    title: titles.actionsTitle,
    subtitle: snapshot.topActions[0]
      ? `Principal ação: ${snapshot.topActions[0].displayValue} entre as ${snapshot.topActions.length} maiores.`
      : 'Sem movimentação por ação no recorte.',
    rows: snapshot.topActions,
    emptyText: `Nenhuma ação com ${titles.noun} no recorte aplicado.`,
    x: MARGIN_X + colW + colGap,
    y: chartsY,
    width: colW,
  });

  // Página 2+: fontes de recurso em largura total e as três tabelas detalhadas.
  doc.addPage();
  const sourcesEnd = drawHorizontalBarBlock(doc, {
    title: titles.sourcesTitle,
    subtitle: snapshot.topSources.length
      ? `As ${snapshot.topSources.length} principais fontes concentram o detalhamento de ${titles.noun} por origem do recurso.`
      : 'Sem movimentação por fonte no recorte.',
    rows: snapshot.topSources,
    emptyText: `Nenhuma fonte de recurso com ${titles.noun} no recorte aplicado.`,
    x: MARGIN_X,
    y: MARGIN_TOP,
    width: CONTENT_WIDTH,
  });

  let cursorY = sourcesEnd + 8;

  cursorY = renderBudgetChangeTable(doc, {
    title: '1. Créditos e reduções por grupo de despesa',
    subtitle:
      'Distribuição da variação da dotação entre pessoal, despesas correntes, investimentos e demais grupos.',
    entityHeader: 'Grupo de despesa',
    rows: snapshot.movedGroups,
    formatEntity: (row) => readableName(row.label),
    emptyText: 'Nenhuma alteração de dotação por grupo de despesa no recorte.',
    startY: cursorY,
  });

  cursorY = renderBudgetChangeTable(doc, {
    title: '2. Detalhamento por órgão',
    subtitle: `${snapshot.movedOrgs.length.toLocaleString('pt-BR')} órgão(s) com variação entre dotação inicial da lei e atualizada.`,
    entityHeader: 'Órgão',
    rows: snapshot.movedOrgs,
    formatEntity: formatCreditOrgTableLabel,
    emptyText: 'Nenhum órgão teve alteração de dotação no recorte aplicado.',
    startY: cursorY + 8,
  });

  renderBudgetChangeTable(doc, {
    title: '3. Detalhamento por ação orçamentária',
    subtitle: `${snapshot.movedActions.length.toLocaleString('pt-BR')} ação(ões) com variação desde a lei no recorte ativo (${snapshot.focusOption.label.toLowerCase()}).`,
    entityHeader: 'Ação orçamentária',
    rows: snapshot.movedActions,
    formatEntity: (row) => {
      const actionRow = row as BudgetChangeRow & {
        projectActivity?: string;
        organizationAcronym?: string;
        application?: string;
        unitName?: string;
      };
      if (actionRow.projectActivity && actionRow.application) {
        return `${formatCreditActionLabel({
          projectActivity: actionRow.projectActivity,
          organizationAcronym: actionRow.organizationAcronym ?? '',
          application: actionRow.application,
        })}${actionRow.unitName ? ` · ${readableName(actionRow.unitName)}` : ''}`;
      }
      return readableName(row.label);
    },
    emptyText: 'Nenhuma ação teve alteração de dotação no recorte aplicado.',
    startY: cursorY + 8,
  });

  decorateRunningHeadersAndFooters(doc, {
    year: input.year,
    isAmendments,
    generatedAtText,
  });

  return doc;
}

/** Gera e baixa o relatório em PDF da aba Créditos adicionais. */
export function exportCreditsPdf(input: CreditsPdfExportInput): CreditsPdfExportResult {
  const isAmendments = input.isAmendments ?? false;
  const snapshot = buildCreditsReportSnapshot(input.actions, input.focus ?? 'increases');
  const doc = buildCreditsPdfDocument(input);
  const filename = defaultCreditsPdfFilename(input.year, isAmendments);
  const blob = doc.output('blob');
  downloadBlob(blob, filename);
  return {
    filename,
    pages: doc.getNumberOfPages(),
    movedActionsCount: snapshot.movedActions.length,
    movedOrgsCount: snapshot.movedOrgs.length,
  };
}
