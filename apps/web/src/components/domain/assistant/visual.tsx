'use client';

import { DownloadIcon, Table2Icon } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { numericColumns } from '@/lib/ai-assistant/answer-markdown';
import { PALETTE_IDS, PALETTES } from '@/lib/ai-assistant/chart-colors';
import { CHART_KIND_LABELS, chartTable, fullValue, hasYears, isPlot, xValue, type ChartKind, type ChartSpec } from '@/lib/ai-assistant/chart-spec';
import { canHide, canSort, forExport, initialView, otherKinds, viewChart, type ChartView } from '@/lib/ai-assistant/chart-view';
import { tableOrder, type TableSort } from '@/lib/ai-assistant/table-view';
import { fileName, type PageChart, toCsv, toHtml, toLatex, toMarkdown, type TextTable } from '@/lib/ai-assistant/visual-export';
import { copyText, downloadBlob } from '@/lib/export-utils';
import styles from './assistant.module.css';
import { drawChart, EXPORT_FONT, INK, INK2, textWidth, wrapText } from './chart-svg';

const EXPORT_WIDTH = 880;
const MARGIN = 28;

interface Picture {
  width: number;
  height: number;
  nodes: ReactNode;
}

/** O desenho num arquivo SVG completo, com fundo branco e margem. */
function svgText({ width, height, nodes }: Picture): string {
  const holder = document.createElement('div');
  const root = createRoot(holder);
  const [w, h] = [width + MARGIN * 2, height + MARGIN * 2];
  flushSync(() =>
    root.render(
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fontFamily={EXPORT_FONT}>
        <rect width={w} height={h} fill="#ffffff" />
        <g transform={`translate(${MARGIN} ${MARGIN})`}>{nodes}</g>
      </svg>,
    ),
  );
  const text = new XMLSerializer().serializeToString(holder.firstElementChild!);
  root.unmount();
  return text;
}

/** O dobro do tamanho, para ficar nítido em relatório; menos se a imagem for grande demais para o navegador. */
async function pngBlob(svg: string): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(2, 8000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sem imagem'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

const CELL = 13;
const LINE = 18;

/** A tabela como imagem: colunas do tamanho do texto, com quebra nas longas. */
export function drawTable(table: TextTable): Picture {
  const { head, rows } = table;
  const numeric = numericColumns(rows, head.length);
  const limit = Math.max(140, Math.min(360, 1100 / head.length));
  const widths = head.map((name, i) =>
    Math.min(
      limit,
      Math.max(textWidth(name, 12, EXPORT_FONT, 600), ...rows.map((row) => textWidth(row[i]!, CELL, EXPORT_FONT))) + 1,
    ),
  );
  const width = Math.max(320, widths.reduce((sum, size) => sum + size + 24, 0));
  const nodes: ReactNode[] = [];
  let y = 0;
  wrapText(table.title, width, 15.5, EXPORT_FONT, 3, 600).forEach((line, i) => {
    y += 20;
    nodes.push(<text key={`t${i}`} x={0} y={y - 5} fontSize={15.5} fontWeight={600} fill={INK}>{line}</text>);
  });
  y += 8;
  [head, ...rows].forEach((row, r) => {
    const [size, weight] = r === 0 ? [12, 600] : [CELL, 400];
    const cells = row.map((cell, i) => wrapText(cell, widths[i]!, size, EXPORT_FONT, 4, weight));
    const height = Math.max(1, ...cells.map((lines) => lines.length)) * LINE + 12;
    if (r === 0) nodes.push(<rect key="h" x={0} y={y} width={width} height={height} rx={8} fill="#ebf4ed" />);
    let x = 12;
    cells.forEach((lines, i) => {
      lines.forEach((line, n) =>
        nodes.push(
          <text
            key={`${r}-${i}-${n}`}
            x={numeric[i] ? x + widths[i]! : x}
            y={y + 19 + n * LINE}
            fontSize={size}
            fontWeight={weight}
            fill={r === 0 ? INK2 : INK}
            textAnchor={numeric[i] ? 'end' : 'start'}
          >
            {line}
          </text>,
        ),
      );
      x += widths[i]! + 24;
    });
    y += height;
    if (r > 0 && r < rows.length) nodes.push(<line key={`l${r}`} x1={0} x2={width} y1={y} y2={y} stroke="#d8e5db" />);
  });
  if (table.note) {
    y += 8;
    wrapText(table.note, width, 11.5, EXPORT_FONT, 3).forEach((line, i) => {
      y += 15;
      nodes.push(<text key={`o${i}`} x={0} y={y - 4} fontSize={11.5} fill={INK2}>{line}</text>);
    });
  }
  return { width, height: y, nodes };
}

interface ExportSource {
  title: string;
  picture: () => Picture;
  csv: () => string;
  table: () => TextTable;
  /** Só no gráfico: os dados que o desenham e as leituras da página HTML. */
  json?: () => string;
  page?: () => Omit<PageChart, 'svg' | 'margin'>;
}

/** Os botões do canto da figura; as opções abrem logo abaixo deles, por cima do conteúdo. */
function ExportBar({ source, children }: { source: ExportSource; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (!bar.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const name = fileName(source.title);
  const page = () => 
    toHtml(source.table(), source.page && { svg: svgText(source.picture()), margin: MARGIN, ...source.page() });
  const save = (content: Blob | string, extension: string, type = 'text/plain') => {
    downloadBlob(typeof content === 'string' ? new Blob([content], { type: `${type};charset=utf-8` }) : content, `${name}.${extension}`);
    setNote(`${extension.toUpperCase()} baixado`);
  };
  const files: Array<[string, () => void]> = [
    [
      'PNG',
      () => {
        setNote('Preparando a imagem');
        pngBlob(svgText(source.picture())).then(
          (blob) => save(blob, 'png'),
          () => setNote('Este navegador não gerou a imagem. Baixe em SVG.'),
        );
      },
    ],
    ['SVG', () => save(svgText(source.picture()), 'svg', 'image/svg+xml')],
    ['HTML', () => save(page(), 'html', 'text/html')],
    ['CSV', () => save(source.csv(), 'csv', 'text/csv')],
  ];
  const codes: Array<[string, () => string]> = source.json
    ? [
        ['HTML', page],
        ['SVG', () => svgText(source.picture())],
        ['JSON', source.json],
      ]
    : [
        ['HTML', page],
        ['LaTeX', () => toLatex(source.table())],
        ['Markdown', () => toMarkdown(source.table())],
      ];
  return (
    <div
      ref={bar}
      className={styles.toolbar}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      {children}
      <button type="button" className={styles.toolMain} aria-expanded={open} onClick={() => { setOpen(!open); setNote(''); }}>
        <DownloadIcon aria-hidden />
        Exportar
      </button>
      {open && (
        <div className={styles.exports}>
          <p>Baixar</p>
          <div>
            {files.map(([text, run]) => (
              <button key={text} type="button" aria-label={`Baixar em ${text}`} onClick={run}>
                {text}
              </button>
            ))}
          </div>
          <p>Copiar código</p>
          <div>
            {codes.map(([text, build]) => (
              <button
                key={text}
                type="button"
                aria-label={`Copiar código ${text}`}
                onClick={async () => setNote((await copyText(build())) ? `${text} copiado` : 'Não deu para copiar. Baixe o arquivo.')}
              >
                {text}
              </button>
            ))}
          </div>
          <p role="status">{note}</p>
        </div>
      )}
    </div>
  );
}

const MANY_ROWS = 8;

/** Tabela que se ordena pelo cabeçalho e, quando é longa, se filtra. `cell` desenha as marcas do texto. */
function LiveTable({ table, raw, cell, onOrder, tools }: { tools?: ReactNode; table: TextTable; raw?: { head: string[]; rows: string[][] }; cell?: (text: string) => ReactNode; onOrder?: (order: number[], filter: string) => void }) {
  const [sort, setSort] = useState<TableSort | null>(null);
  const [filter, setFilter] = useState('');
  const order = useMemo(() => tableOrder(table.rows, sort, filter), [table, sort, filter]);
  const numeric = numericColumns(table.rows, table.head.length);
  const write = cell ?? ((text: string) => text);
  const { head, rows } = raw ?? table;

  const apply = (nextSort: TableSort | null, nextFilter: string) => {
    setSort(nextSort);
    setFilter(nextFilter);
    onOrder?.(tableOrder(table.rows, nextSort, nextFilter), nextFilter.trim());
  };
  // Primeiro clique: maior primeiro nos números, A a Z no texto. O terceiro volta à ordem da resposta.
  const press = (column: number) => {
    const first = numeric[column]!;
    apply(sort?.column !== column ? { column, descending: first } : sort.descending === first ? { column, descending: !first } : null, filter);
  };

  return (
    <>
      <div className={styles.tableTop}>
      {table.rows.length > MANY_ROWS && (
        <label className={styles.filter}>
          <span className={styles.srOnly}>Filtrar linhas</span>
          <input type="search" placeholder="Filtrar linhas" value={filter} onChange={(event) => apply(sort, event.target.value)}
            onKeyDown={(event) => {
              // Esc limpa o filtro antes de fechar o assistente.
              if (event.key !== 'Escape' || !filter) return;
              event.preventDefault();
              event.stopPropagation();
              apply(sort, '');
            }}
          />
          <span role="status">{filter && `${order.length} de ${table.rows.length}`}</span>
        </label>
      )}
      {tools}
      </div>
      <div className={styles.table} tabIndex={0} role="region" aria-label="Tabela da resposta">
        <table>
          <thead>
            <tr>
              {table.head.map((text, i) => {
                const direction = sort?.column === i ? (sort.descending ? 'descending' : 'ascending') : undefined;
                return (
                  <th key={i} scope="col" className={numeric[i] ? styles.number : undefined} aria-sort={direction}>
                    <button type="button" title="Ordenar por esta coluna" disabled={table.rows.length < 2} onClick={() => press(i)}>
                      {write(head[i] ?? text)}
                      <span aria-hidden>{direction && (direction === 'descending' ? ' ↓' : ' ↑')}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {order.map((i) => (
              <tr key={i}>
                {rows[i]!.map((text, j) => (
                  <td key={j} className={numeric[j] ? styles.number : undefined}>
                    {write(text)}
                  </td>
                ))}
              </tr>
            ))}
            {order.length === 0 && (
              <tr>
                <td colSpan={table.head.length}>Nenhuma linha com esse texto.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Exporta o que está na tela: na ordem e com o filtro escolhidos. */
export function TableFigure({ table, raw, cell }: { table: TextTable; raw: { head: string[]; rows: string[][] }; cell: (text: string) => ReactNode }) {
  const [shape, setShape] = useState<{ order: number[]; filter: string } | null>(null);
  const shown = (): TextTable => {
    if (!shape) return table;
    const { order, filter } = shape;
    const note = filter && `Filtro “${filter}”: ${order.length} de ${table.rows.length} linhas.`;
    return { ...table, rows: order.map((i) => table.rows[i]!), ...(note ? { note } : {}) };
  };
  return (
    <div className={styles.visual}>
      <LiveTable
        table={table}
        raw={raw}
        cell={cell}
        onOrder={(order, filter) => setShape({ order, filter })}
        tools={
          <ExportBar source={{ title: table.title, picture: () => drawTable(shown()), csv: () => toCsv(table.head, shown().rows), table: shown }} />
        }
      />
    </div>
  );
}

/** Bloco com um botão de copiar embaixo: fórmula e código. */
export function CopyFigure({ text, label, children }: { text: string; label: string; children: ReactNode }) {
  const [note, setNote] = useState('');
  return (
    <div className={styles.copyFigure}>
      {children}
      <div className={styles.visualBar}>
        <div>
          <button type="button" className={styles.link} onClick={async () => setNote((await copyText(text)) ? 'Copiado' : 'Não deu para copiar')}>
            {label}
          </button>
          <span role="status">{note}</span>
        </div>
      </div>
    </div>
  );
}

/** Os números do gráfico como texto. */
function writtenTable(spec: ChartSpec): TextTable {
  const { title, head, rows } = chartTable(spec);
  const years = hasYears(spec);
  return {
    title,
    head,
    rows: rows.map((row) =>
      row.map((cell, i) => {
        if (cell === null) return '–';
        if (typeof cell === 'string') return cell;
        return isPlot(spec.chart) && i === 1 ? xValue(cell, years) : fullValue(cell, spec.valueFormat);
      }),
    ),
  };
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A dica some depois do primeiro uso, neste navegador. */
const HINT_KEY = 'otac-ai-chart-hint';
const hintSeen = () => {
  try {
    return localStorage.getItem(HINT_KEY) === 'seen';
  } catch {
    return true;
  }
};

/** Largura dos dois botões do canto, que o título do gráfico respeita. */
const CORNER = 240;

/** Menor arrasto, em pixels, que conta como escolha de um trecho e não como clique. */
const DRAG = 8;

export function ChartFigure({ spec, onAsk }: { spec: ChartSpec; onAsk?: (question: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; font: string } | null>(null);
  const [view, setView] = useState<ChartView>(() => initialView(spec));
  const [active, setActive] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  /** Trecho em escolha, em posições das leituras. */
  const [span, setSpan] = useState<[number, number] | null>(null);
  const press = useRef<{ x: number; hit: number; dragged: boolean } | null>(null);
  /** O navegador ainda manda um clique depois do arrasto. */
  const dropped = useRef(false);
  const [showData, setShowData] = useState(false);
  const [showColors, setShowColors] = useState(false);
  const [hint, setHint] = useState(() => !hintSeen());

  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => {
      const width = Math.max(240, element.clientWidth);
      const font = getComputedStyle(element).fontFamily;
      setSize((current) => (current?.width === width && current.font === font ? current : { width, font }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const used = () => {
    if (!hint) return;
    setHint(false);
    try {
      localStorage.setItem(HINT_KEY, 'seen');
    } catch {
      // Sem armazenamento, a dica só volta na próxima visita.
    }
  };
  const release = () => {
    setActive(null);
    setPinned(false);
    setSpan(null);
  };
  const change = (next: Partial<ChartView>) => {
    release();
    setFocus(null);
    used();
    setView({ ...view, ...next });
  };

  const viewed = viewChart(spec, view);
  const toggle = (index: number) => {
    if (view.hidden.includes(index)) change({ hidden: view.hidden.filter((item) => item !== index) });
    else if (canHide(viewed)) change({ hidden: [...view.hidden, index] });
  };
  // Com espaço, os botões ficam ao lado do título; na janela estreita, numa linha acima dele.
  const wide = size !== null && size.width >= 520;
  const drawing = size && drawChart(viewed, size.width, size.font, { focus, onFocus: setFocus, onToggle: toggle, corner: wide ? CORNER : 0 });
  const hits = drawing?.hits ?? [];
  const hit = active !== null ? hits[active] : undefined;
  const written = writtenTable(viewed.spec);
  const exported = forExport(viewed, view);
  const zooms = drawing !== null && (drawing.seek === 'x' || drawing.seek === 'xy') && !view.sorted && hits.length > 3;
  const changed = view.kind !== initialView(spec).kind || view.hidden.length > 0 || view.sorted || view.range !== null || view.palette !== undefined;
  // Com cor pedida pela pessoa, nenhuma paleta está em uso.
  const palette = view.palette ?? (spec.colors ? null : (spec.palette ?? 'variada'));

  // O que não coube em pé já aparece deitado: oferecer os dois seria um botão sem efeito.
  const kinds = otherKinds(spec).filter((kind) => !(kind === 'bar' && view.kind === 'bar' && drawing?.shape === 'horizontal'));
  const pickKind = (kind: ChartKind) => {
    // As fatias da pizza e as séries dos outros tipos não são a mesma lista.
    const relisted = (kind === 'pie') !== (view.kind === 'pie');
    change({ kind, hidden: relisted ? [] : view.hidden, sorted: view.sorted && ['bar', 'horizontal', 'stacked'].includes(kind) });
  };

  const choose = ([a, b]: [number, number]) => {
    const [from, to] = [a, b].map((i) => hits[i]!.at).sort((x, y) => x - y) as [number, number];
    const inside = hits.filter((item) => item.at >= from && item.at <= to);
    if (new Set(inside.map((item) => item.at)).size < 2) return setSpan(null);
    change({ range: [from, to] });
  };

  /** Posição no desenho. Proporção, e não pixel: a conversa pode estar ampliada. */
  const locate = (event: { clientX: number; clientY: number; currentTarget: SVGSVGElement }) => {
    const place = event.currentTarget.getBoundingClientRect();
    return [
      ((event.clientX - place.left) / place.width) * drawing!.width,
      ((event.clientY - place.top) / place.height) * drawing!.height,
    ] as const;
  };
  const under = (event: { clientX: number; clientY: number; currentTarget: SVGSVGElement }) => {
    const [x, y] = locate(event);
    if (y < drawing!.area[0] || y > drawing!.area[1]) return -1;
    return drawing!.nearest(x, y);
  };
  const down = (event: PointerEvent<SVGSVGElement>) => {
    dropped.current = false;
    if (event.button !== 0) return;
    press.current = { x: event.clientX, hit: under(event), dragged: false };
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const start = press.current;
    if (start && zooms && start.hit >= 0 && (start.dragged || Math.abs(event.clientX - start.x) > DRAG)) {
      if (!start.dragged) event.currentTarget.setPointerCapture(event.pointerId);
      start.dragged = true;
      const [x] = locate(event);
      let near = 0;
      hits.forEach((item, i) => {
        if (Math.abs(item.x - x) < Math.abs(hits[near]!.x - x)) near = i;
      });
      setPinned(false);
      setActive(null);
      return setSpan([start.hit, near]);
    }
    if (pinned) return;
    const index = under(event);
    setActive(index < 0 ? null : index);
  };
  const up = () => {
    dropped.current = press.current?.dragged ?? false;
    press.current = null;
    if (dropped.current && span) choose(span);
  };
  const click = (event: MouseEvent<SVGSVGElement>) => {
    if (dropped.current) return;
    const index = under(event);
    if (index < 0 || (pinned && index === active)) return release();
    setActive(index);
    setPinned(true);
    used();
  };

  const walk = (event: KeyboardEvent<SVGSVGElement>) => {
    // A legenda, dentro do mesmo desenho, tem as próprias teclas.
    if (!drawing) return;
    if (event.key === 'Escape' && (active !== null || span)) {
      event.stopPropagation();
      return release();
    }
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (span) return choose(span);
      if (active !== null) setPinned(!pinned);
      return;
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const count = hits.length;
    const next = active === null ? (step > 0 ? 0 : count - 1) : (active + step + count) % count;
    setSpan(event.shiftKey && zooms ? [span?.[0] ?? active ?? next, next] : null);
    setPinned(false);
    setActive(next);
  };

  const band = span && [hits[span[0]]!.x, hits[span[1]]!.x].sort((a, b) => a - b);
  const tips = [
    'Clique num valor para fixar',
    ...(viewed.legend.length > 1 ? ['na legenda para ocultar'] : []),
    ...(zooms ? ['arraste para aproximar um trecho'] : []),
  ].join(', ');

  return (
    <figure className={styles.visual} data-wide={wide}>
      <ExportBar
        source={{
          title: spec.title,
          picture: () => drawChart(exported, EXPORT_WIDTH, EXPORT_FONT),
          csv: () => {
            const { head, rows } = chartTable(viewed.spec);
            return toCsv(head, rows);
          },
          table: () => written,
          json: () => JSON.stringify(exported.spec, null, 2),
          page: () => {
            const { area, seek, hits: read } = drawChart(exported, EXPORT_WIDTH, EXPORT_FONT);
            return { area, seek, hits: read.map(({ x, y, title, rows }) => ({ x, y, title, rows })) };
          },
        }}
      >
        <button type="button" className={styles.tool} aria-expanded={showData} onClick={() => setShowData(!showData)}>
          <Table2Icon aria-hidden />
          Ver dados
        </button>
      </ExportBar>
      <div ref={box} className={styles.chart}>
        {drawing && (
          <svg
            viewBox={`0 0 ${drawing.width} ${drawing.height}`}
            role="group"
            aria-label={`Gráfico de ${CHART_KIND_LABELS[drawing.shape]}: ${spec.title}. Setas leem os valores e Enter fixa.${zooms ? ' Shift com setas escolhe um trecho.' : ''}`}
            tabIndex={0}
            data-zooms={zooms}
            style={{ fontFamily: size!.font }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => {
              press.current = null;
              setSpan(null);
            }}
            onPointerLeave={() => {
              if (!pinned && !press.current?.dragged) setActive(null);
              if (!press.current?.dragged) press.current = null;
            }}
            onClick={click}
            onKeyDown={walk}
          >
            {drawing.nodes}
            {hit && <g pointerEvents="none">{hit.mark}</g>}
            {band && (
              <rect x={band[0]} width={Math.max(1, band[1]! - band[0]!)} y={drawing.area[0]} height={drawing.area[1] - drawing.area[0]} fill="#286540" fillOpacity={0.14} pointerEvents="none" />
            )}
          </svg>
        )}
        {hit && drawing && !span && (
          <div
            className={styles.tip}
            data-pinned={pinned}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              release();
            }}
            ref={(tip) => {
              if (!tip) return;
              // Ao lado do ponto, do lado que tem mais espaço, sem sair da figura.
              const room = box.current!.clientWidth;
              const at = (hit.x / drawing.width) * room;
              const left = at > room / 2 ? at - tip.offsetWidth - 10 : at + 10;
              tip.style.left = `${Math.max(0, Math.min(left, room - tip.offsetWidth))}px`;
            }}
            style={{ top: `${(hit.y / drawing.height) * 100}%` }}
          >
            <b>{hit.title}</b>
            {hit.rows.map((row, i) => (
              <p key={i}>
                <i style={{ background: row.color }} />
                <strong>{row.value}</strong> <span>{row.name}</span>
              </p>
            ))}
            {pinned && (
              <div className={styles.tipActions}>
                {onAsk && (
                  <button
                    type="button"
                    onClick={() => {
                      onAsk(`Detalhe ${hit.title} no gráfico “${spec.title}”.`);
                      release();
                    }}
                  >
                    Perguntar sobre isto
                  </button>
                )}
                <button type="button" onClick={release}>
                  Fechar
                </button>
              </div>
            )}
          </div>
        )}
        <p className={styles.srOnly} aria-live="polite">
          {hit && `${hit.title}: ${hit.rows.map((row) => `${row.name} ${row.value}`).join(', ')}`}
        </p>
      </div>
      <div className={styles.views} role="group" aria-label="Mudar o gráfico">
        {kinds.length > 1 &&
          kinds.map((kind) => (
            <button key={kind} type="button" aria-pressed={kind === (drawing?.shape ?? view.kind)} onClick={() => pickKind(kind)}>
              {sentence(CHART_KIND_LABELS[kind])}
            </button>
          ))}
        {canSort(viewed, view.sorted) && (
          <button type="button" aria-pressed={view.sorted} onClick={() => change({ sorted: !view.sorted })}>
            Maior primeiro
          </button>
        )}
        <button type="button" aria-expanded={showColors} onClick={() => setShowColors(!showColors)}>
          Cores
        </button>
        {changed && (
          <button type="button" onClick={() => change(initialView(spec))}>
            Voltar ao original
          </button>
        )}
      </div>
      {showColors && (
        <div className={styles.palettes} role="group" aria-label="Cores do gráfico">
          {PALETTE_IDS.map((id) => (
            <button key={id} type="button" aria-pressed={id === palette} onClick={() => change({ palette: id })}>
              <span aria-hidden>
                {PALETTES[id].colors.slice(0, 6).map((color) => (
                  <i key={color} style={{ background: color }} />
                ))}
              </span>
              {PALETTES[id].label}
            </button>
          ))}
        </div>
      )}
      {hint && <p className={styles.hint}>{tips}.</p>}
      {showData && <LiveTable table={written} />}
    </figure>
  );
}
