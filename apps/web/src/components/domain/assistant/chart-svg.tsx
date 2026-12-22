import type { KeyboardEvent, ReactNode } from 'react';
import {
  fullValue,
  hasYears,
  isPlot,
  shortValue,
  shortWriter,
  xValue,
  type ChartKind,
  type ChartSeries,
  type ChartSpec,
} from '@/lib/ai-assistant/chart-spec';
import { isTimeline, type LegendItem, type ViewedChart } from '@/lib/ai-assistant/chart-view';

/**
 * O gráfico inteiro em SVG: título, legenda, eixos e fonte ficam dentro dele, com
 * atributos em vez de classes. Assim a imagem exportada é a mesma da tela.
 */

export const INK = '#17201a';
export const INK2 = '#536058';
const GRID = '#e6ebe7';
const AXIS = '#aeb9b1';
const SURFACE = '#ffffff';
const BAR = 24;
/** Coluna que alarga para o número caber deitado em cima dela. */
const WIDE_BAR = 32;
const GAP = 2;

/** Fonte da imagem exportada: ela não consegue carregar a fonte do site. */
export const EXPORT_FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';

/** O que se lê ao passar o mouse ou com as setas do teclado. */
export interface ChartHit {
  x: number;
  y: number;
  /** Posição em `labels` do gráfico original ou, nos plots, o valor horizontal: serve para escolher um trecho. */
  at: number;
  title: string;
  rows: Array<{ color: string; name: string; value: string }>;
  mark: ReactNode;
}

export interface Drawing {
  width: number;
  height: number;
  nodes: ReactNode;
  hits: ChartHit[];
  /** Qual leitura corresponde a um ponto do desenho. */
  nearest: (x: number, y: number) => number;
  /** O tipo que coube: colunas com nomes longos viram barras. */
  shape: ChartKind;
  /** Faixa vertical dos dados, sem título, legenda nem fonte. */
  area: [number, number];
  /** Como achar a leitura mais próxima no arquivo HTML: pela coluna, pela linha, pela distância ou pela fatia. */
  seek: 'x' | 'y' | 'xy' | 'slice';
}

/** Ligações com a tela. Sem elas (exportação), o oculto não aparece na legenda. */
export interface ChartTouch {
  focus: number | null;
  onFocus: (index: number | null) => void;
  onToggle: (index: number) => void;
  /** Largura que os botões ocupam no canto superior direito. */
  corner?: number;
}

let canvas: CanvasRenderingContext2D | null | undefined;
type Measure = (text: string, size: number, weight: number) => number;
let serverMeasure: Measure | null = null;
/** No servidor não há canvas: quem monta o relatório mede pelo arquivo da fonte. */
export const measureTextWith = (measure: Measure) => {
  serverMeasure = measure;
};
export function textWidth(text: string, size: number, font: string, weight = 400): number {
  if (canvas === undefined) canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!canvas) return serverMeasure?.(text, size, weight) ?? text.length * size * 0.55;
  canvas.font = `${weight} ${size}px ${font}`;
  return canvas.measureText(text).width;
}

/** Quebra em até `max` linhas; o que não couber termina em reticências. */
export function wrapText(text: string, width: number, size: number, font: string, max: number, weight = 400): string[] {
  const fits = (value: string) => textWidth(value, size, font, weight) <= width;
  const cut = (value: string) => {
    let end = value.length;
    while (end > 1 && !fits(`${value.slice(0, end)}…`)) end -= 1;
    return `${value.slice(0, end).trimEnd()}…`;
  };
  const lines: string[] = [];
  let line = '';
  const words = text.split(' ');
  for (let i = 0; i < words.length; i += 1) {
    const next = line ? `${line} ${words[i]}` : words[i]!;
    if (fits(next)) line = next;
    else if (!line) line = cut(next);
    else if (lines.length === max - 1) return [...lines, cut(`${line} ${words.slice(i).join(' ')}`)];
    else {
      lines.push(line);
      line = fits(words[i]!) ? words[i]! : cut(words[i]!);
    }
  }
  return line ? [...lines, line] : lines;
}

/** Marcas redondas que cobrem o intervalo inteiro. */
export function niceTicks(low: number, high: number, count: number): number[] {
  if (low === high) {
    if (low === 0) high = 1;
    else [low, high] = [Math.min(0, low), Math.max(0, high)];
  }
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((unit) => unit * power).find((unit) => unit >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

const onColor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r ** 2.2 + 0.7152 * g ** 2.2 + 0.0722 * b ** 2.2 > 0.21 ? INK : '#ffffff';
};

const round = (value: number) => Math.round(value * 100) / 100;

/** Retângulo com cantos redondos só na ponta do dado; a base fica reta. */
function barPath(from: number, to: number, across: number, size: number, upright: boolean, rounded = true): string {
  const length = Math.abs(to - from);
  const r = rounded ? Math.min(4, length, size / 2) : 0;
  const way = Math.sign(to - from) || 1;
  const at = (along: number, side: number) => (upright ? `${round(side)} ${round(along)}` : `${round(along)} ${round(side)}`);
  return [
    `M${at(from, across)}`,
    `L${at(to - way * r, across)}`,
    `Q${at(to, across)} ${at(to, across + r)}`,
    `L${at(to, across + size - r)}`,
    `Q${at(to, across + size)} ${at(to - way * r, across + size)}`,
    `L${at(from, across + size)}Z`,
  ].join('');
}

interface Label {
  size?: number;
  weight?: number;
  fill?: string;
  anchor?: 'start' | 'middle' | 'end';
}
const label = (key: string, x: number, y: number, value: string, { size = 12, weight = 400, fill = INK2, anchor = 'start' }: Label = {}) => (
  <text key={key} x={round(x)} y={round(y)} fontSize={size} fontWeight={weight} fill={fill} textAnchor={anchor}>
    {value}
  </text>
);
/** Número junto do dado. O contorno branco o mantém legível sobre a linha. */
const cap = (key: string, x: number, y: number, value: string, { size = 12, anchor = 'middle', upright = false, own }: CapLook = {}) => (
  <text
    key={key}
    data-cap=""
    {...own}
    x={round(x)}
    y={round(y)}
    fontSize={size}
    fontWeight={600}
    fill={INK}
    textAnchor={anchor}
    stroke={SURFACE}
    strokeWidth={3}
    strokeLinejoin="round"
    paintOrder="stroke"
    transform={upright ? `rotate(-90 ${round(x)} ${round(y)})` : undefined}
  >
    {value}
  </text>
);
const rule = (key: string, x1: number, y1: number, x2: number, y2: number, stroke = GRID) => (
  <line key={key} x1={round(x1)} y1={round(y1)} x2={round(x2)} y2={round(y2)} stroke={stroke} strokeWidth={1} shapeRendering="crispEdges" />
);
const dot = (key: string, x: number, y: number, fill: string, r = 4, own?: Own) => (
  <circle key={key} {...own} cx={round(x)} cy={round(y)} r={r} fill={fill} stroke={SURFACE} strokeWidth={2} />
);

interface CapLook {
  size?: number;
  anchor?: 'start' | 'middle' | 'end';
  upright?: boolean;
  own?: Own;
}
interface Own {
  'data-s': number;
  opacity?: number;
}
const ownOf = (index: number, touch?: ChartTouch): Own => ({
  'data-s': index,
  opacity: touch && touch.focus !== null && touch.focus !== index ? 0.2 : undefined,
});

/** O que torna um item da legenda um botão de mostrar e ocultar. */
const legendProps = (item: LegendItem, index: number, touch?: ChartTouch) =>
  touch
    ? {
        role: 'button',
        tabIndex: 0,
        'aria-pressed': !item.hidden,
        'aria-label': `${item.name}: ${item.hidden ? 'mostrar' : 'ocultar'}`,
        style: { cursor: 'pointer' },
        opacity: item.hidden ? 0.45 : undefined,
        textDecoration: item.hidden ? 'line-through' : undefined,
        onClick: (event: { stopPropagation: () => void }) => {
          event.stopPropagation();
          touch.onToggle(index);
        },
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          event.stopPropagation();
          touch.onToggle(index);
        },
        onPointerEnter: () => touch.onFocus(item.hidden ? null : index),
        onPointerLeave: () => touch.onFocus(null),
      }
    : { 'data-legend': index };

interface Body {
  nodes: ReactNode[];
  bottom: number;
  hits: ChartHit[];
  nearest: Drawing['nearest'];
  seek: Drawing['seek'];
}
interface Frame {
  spec: ChartSpec;
  /** Cor e marca de cada série visível, para realçar uma e apagar as outras. */
  paint: Array<{ color: string; own: Own }>;
  legend: LegendItem[];
  offset: number;
  touch?: ChartTouch;
  width: number;
  top: number;
  font: string;
}

const closest = (hits: ChartHit[], distance: (hit: ChartHit) => number) => {
  let best = 0;
  hits.forEach((hit, i) => {
    if (distance(hit) < distance(hits[best]!)) best = i;
  });
  return best;
};

/** Menor e maior valor do eixo; nas empilhadas, os da pilha. */
function extent(spec: ChartSpec): [number, number] {
  const totals =
    spec.chart === 'stacked'
      ? spec.labels.flatMap((_, i) => {
          const values = spec.series.map((item) => item.values[i] ?? 0);
          return [values.reduce((sum, v) => sum + Math.max(0, v), 0), values.reduce((sum, v) => sum + Math.min(0, v), 0)];
        })
      : spec.series.flatMap((item) => item.values.filter((value) => value !== null));
  // Num trecho aproximado pode só ter sobrado mês sem dado.
  if (totals.length === 0) return [0, 1];
  const [low, high] = [Math.min(...totals), Math.max(...totals)];
  // Barra e área medem desde o zero. Linha e pontos podem começar perto do menor valor.
  const free = (spec.chart === 'line' || isPlot(spec.chart)) && low > 0 && low > high * 0.6;
  return free ? [low, high] : [Math.min(0, low), Math.max(0, high)];
}

const readings = ({ spec, paint }: Frame, i: number) =>
  spec.series.map((item, s) => ({
    color: paint[s]!.color,
    name: item.name,
    value: item.values[i] === null ? 'sem dado' : fullValue(item.values[i]!, spec.valueFormat),
  }));

/** Trechos entre dois pesos de `stacked`, já com o vão branco entre eles. */
function stackSegments(spec: ChartSpec, i: number, at: (value: number) => number) {
  let [up, down] = [0, 0];
  const segments = spec.series.flatMap((item, s) => {
    const value = item.values[i];
    if (!value) return [];
    const start = value > 0 ? up : down;
    if (value > 0) up += value;
    else down += value;
    const [from, to] = [at(start), at(start + value)];
    const inset = start !== 0 && Math.abs(to - from) > GAP + 1 ? GAP * Math.sign(to - from) : 0;
    return [{ s, from: from + inset, to, positive: value > 0 }];
  });
  const outer = (positive: boolean) => segments.findLast((item) => item.positive === positive);
  return { up, down, segments: segments.map((item) => ({ ...item, rounded: item === outer(item.positive) })) };
}

type Box = [left: number, top: number, right: number, bottom: number];
const touches = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Se o traço entre dois pontos passa por dentro da caixa (amostrado: basta para escolher o lado). */
const crosses = (box: Box, from: [number, number], to: [number, number]) =>
  Array.from({ length: 25 }, (_, i) => i / 24).some((t) => {
    const [px, py] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    return px > box[0] && px < box[2] && py > box[1] && py < box[3];
  });

/** Acima disto, número em todo ponto vira borrão: a linha leva só o da ponta. */
const MAX_LABELLED_POINTS = 24;

function drawUpright(frame: Frame): Body | null {
  const { spec, width, top, font, paint, offset } = frame;
  const { series, labels, valueFormat } = spec;
  const bars = spec.chart === 'bar' || spec.chart === 'stacked';
  const stacked = spec.chart === 'stacked';
  const [low, high] = extent(spec);
  const ticks = niceTicks(low, high, 4);
  const write = shortWriter(valueFormat, Math.max(Math.abs(ticks[0]!), Math.abs(ticks.at(-1)!)), ticks[1]! - ticks[0]!);
  const left = Math.max(...ticks.map((tick) => textWidth(write(tick), 12, font))) + 10;

  // Valor na ponta de cada linha, quando as pontas não se atropelam.
  const last = labels.length - 1;
  const plotHeight = Math.round(Math.min(280, Math.max(190, width * 0.44)));
  let plotTop = top + (bars ? 10 : 16);
  const span = ticks.at(-1)! - ticks[0]!;
  const y = (value: number) => plotTop + plotHeight - ((value - ticks[0]!) / span) * plotHeight;
  const ends = bars ? [] : series.flatMap((item) => (item.values[last] === null ? [] : [item.values[last]!]));
  const heights = ends.map(y).sort((a, b) => a - b);
  const endLabels = ends.length > 0 && ends.length <= 4 && heights.every((value, i) => i === 0 || value - heights[i - 1]! >= 15);
  const right = endLabels ? Math.max(...ends.map((value) => textWidth(shortValue(value, valueFormat), 12, font, 600))) + 8 : 4;

  // Sem espaço, o número perde o "R$", que continua no eixo.
  const full = (value: number) => shortValue(value, valueFormat);
  const brief = (value: number) => full(value).replace(/R\$\s?/, '');
  const capValues = stacked
    ? labels.map((_, i) => series.reduce((sum, item) => sum + Math.max(0, item.values[i] ?? 0), 0))
    : series.flatMap((item) => item.values.filter((value) => value !== null));
  const capRoom = (text: (value: number) => string, size = 12) => Math.max(0, ...capValues.map((value) => textWidth(text(value), size, font, 600)));
  const labelled = !bars && labels.length <= MAX_LABELLED_POINTS;
  // O número do primeiro ponto não pode cair em cima do eixo.
  const inset = labelled ? Math.max(0, capRoom(brief) / 2 - 4) : 0;

  const plotWidth = width - left - right;
  // As linhas vão de ponta a ponta; as colunas precisam do espaço de cada categoria.
  const band = bars ? plotWidth / labels.length : (plotWidth - inset - (endLabels ? 0 : inset)) / Math.max(1, last);
  const x = (i: number) => left + (bars ? (i + 0.5) * band : inset + i * band);

  const groups = stacked ? 1 : series.length;
  const thickness = (share: number) => Math.min(BAR, (band * share - (groups - 1) * GAP) / groups);
  let bar = thickness(0.76);
  let gap = GAP;
  // Toda coluna leva o seu número: deitado quando cabe, com as irmãs mais afastadas; senão, de pé.
  let look: { text: (value: number) => string; size: number; upright: boolean } | null = null;
  if (bars) {
    const flat = [
      { text: full, size: 12 },
      { text: brief, size: 12 },
      { text: brief, size: 11 },
    ].find(({ text, size }) => (groups === 1 ? capRoom(text, size) <= band - 6 : groups * (capRoom(text, size) + 3) <= band * 0.9));
    if (flat) {
      look = { ...flat, upright: false };
      if (groups > 1) {
        const pitch = Math.max(bar + GAP, capRoom(flat.text, flat.size) + 3);
        bar = Math.max(bar, Math.min(WIDE_BAR, pitch - GAP * 2));
        gap = pitch - bar;
      }
    } else {
      if (bar + gap < 12) bar = thickness(0.92);
      if (bar + gap >= 9.5) look = { text: full, size: bar + gap >= 12 ? 11 : 10, upright: true };
    }
  }
  // De pé, o número pode passar do topo ou da base: o gráfico abre espaço.
  let foot = 0;
  if (look?.upright) {
    const { text, size } = look;
    const reach = (value: number) => textWidth(text(value), size, font, 600) + 6;
    plotTop += Math.max(0, ...capValues.filter((value) => value >= 0).map((value) => top + 4 - (y(value) - reach(value))));
    foot = Math.max(0, ...capValues.filter((value) => value < 0).map((value) => y(value) + reach(value) - (plotTop + plotHeight)));
  }
  const widest = Math.max(...labels.map((item) => textWidth(item, 12, font)));
  const wrapped = labels.map((item) => wrapText(item, band - 6, 12, font, 2));
  const fits = labels.every((item, i) => wrapped[i]!.join(' ') === item);
  if (bars && (bar < 5 || (!fits && !isTimeline(labels)))) return null;
  const every = fits ? 1 : Math.ceil((Math.min(widest, 120) + 12) / band);

  const nodes: ReactNode[] = ticks.flatMap((tick, i) => [
    rule(`g${i}`, left, y(tick), left + plotWidth, y(tick), tick === 0 ? AXIS : GRID),
    label(`t${i}`, left - 8, y(tick) + 4, write(tick), { anchor: 'end' }),
  ]);

  const base = y(Math.min(Math.max(0, ticks[0]!), ticks.at(-1)!));
  if (bars) {
    const write = (key: string, across: number, value: number, own?: Own) => {
      if (!look) return;
      const { text, size, upright } = look;
      const below = value < 0;
      if (upright) nodes.push(cap(key, across + size * 0.36, y(value) + (below ? 6 : -6), text(value), { size, upright, anchor: below ? 'end' : 'start', own }));
      else nodes.push(cap(key, across, y(value) + (below ? 15 : -6), text(value), { size, own }));
    };
    labels.forEach((_, i) => {
      if (stacked) {
        const { up, down, segments } = stackSegments(spec, i, y);
        segments.forEach((item) =>
          nodes.push(
            <path key={`b${i}-${item.s}`} d={barPath(item.from, item.to, x(i) - bar / 2, bar, true, item.rounded)} fill={paint[item.s]!.color} {...paint[item.s]!.own} />,
          ),
        );
        if (up && !down) write(`v${i}`, x(i), up);
        return;
      }
      const start = x(i) - (groups * bar + (groups - 1) * gap) / 2;
      series.forEach((item, s) => {
        const value = item.values[i];
        if (value === null || value === undefined) return;
        const across = start + s * (bar + gap);
        if (value) nodes.push(<path key={`b${i}-${s}`} d={barPath(base, y(value), across, bar, true)} fill={paint[s]!.color} {...paint[s]!.own} />);
        write(`v${i}-${s}`, across + bar / 2, value, paint[s]!.own);
      });
    });
  } else {
    const placed: Box[] = [];
    series.forEach((item, s) => {
      const { color, own } = paint[s]!;
      // Mês sem dado interrompe a linha: ligar os vizinhos inventaria um valor.
      const runs: number[][] = [];
      item.values.forEach((value, i) => {
        if (value === null) return;
        if (i > 0 && item.values[i - 1] !== null) runs.at(-1)!.push(i);
        else runs.push([i]);
      });
      runs.forEach((run, r) => {
        const path = run.map((i, n) => `${n ? 'L' : 'M'}${round(x(i))} ${round(y(item.values[i]!))}`).join('');
        if (spec.chart === 'area' && run.length > 1) {
          nodes.push(<path key={`a${s}-${r}`} d={`${path}L${round(x(run.at(-1)!))} ${round(base)}L${round(x(run[0]!))} ${round(base)}Z`} fill={color} fillOpacity={0.12} {...own} />);
        }
        if (run.length === 1) nodes.push(dot(`d${s}-${r}`, x(run[0]!), y(item.values[run[0]!]!), color, 4, own));
        else nodes.push(<path key={`l${s}-${r}`} d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" {...own} />);
      });
      const end = item.values[last];
      if (end !== null && end !== undefined) {
        nodes.push(dot(`e${s}`, x(last), y(end), color, 4, own));
        if (endLabels) {
          nodes.push(cap(`v${s}`, x(last) + 8, y(end) + 4, full(end), { anchor: 'start', own }));
          placed.push([x(last) + 4, y(end) - 7, width, y(end) + 7]);
        }
      }
    });
    if (labelled) {
      const text = capRoom(full) + 4 <= band ? full : brief;
      const strokes = series.flatMap((item) =>
        item.values.flatMap((value, i) =>
          i === 0 || value === null || item.values[i - 1] === null
            ? []
            : [[[x(i - 1), y(item.values[i - 1]!)], [x(i), y(value)]] as [[number, number], [number, number]]],
        ),
      );
      const points = series.flatMap((item, s) => {
        const known = item.values.filter((value) => value !== null);
        const [least, most] = [Math.min(...known), Math.max(...known)];
        return item.values.flatMap((value, i) =>
          value === null || (endLabels && i === last) ? [] : [{ s, i, value, key: value === most || value === least }],
        );
      });
      // Se não couberem todos, ficam primeiro o maior e o menor de cada série.
      points.sort((a, b) => Number(b.key) - Number(a.key) || a.i - b.i);
      const roomy = capRoom(text) <= band;
      // Entre duas linhas próximas, o número pareceria ser da outra.
      const between = (s: number, i: number, value: number, at: number) =>
        series.some((item, other) => {
          const near = item.values[i];
          if (other === s || near === null || near === undefined) return false;
          const away = y(near) - y(value);
          return at < y(value) ? away < 0 && away > -26 : away > 0 && away < 26;
        });
      for (const { s, i, value } of points) {
        const half = textWidth(text(value), 12, font, 600) / 2 + 1;
        const options = [y(value) - 8, y(value) + 18]
          .map((at) => ({ at, box: [x(i) - half, at - 10, x(i) + half, at + 2] as Box }))
          .filter(({ at, box }) => at <= plotTop + plotHeight && !between(s, i, value, at) && !placed.some((other) => touches(box, other)));
        const best = options.find(({ box }) => !strokes.some(([from, to]) => crosses(box, from, to))) ?? (roomy ? options[0] : undefined);
        if (!best) continue;
        placed.push(best.box);
        nodes.push(dot(`m${s}-${i}`, x(i), y(value), paint[s]!.color, 3.5, paint[s]!.own));
        nodes.push(cap(`n${s}-${i}`, x(i), best.at, text(value), { own: paint[s]!.own }));
      }
    }
  }

  let lines = 1;
  labels.forEach((item, i) => {
    if (i % every) return;
    const rows = fits ? wrapped[i]! : wrapText(item, 120, 12, font, 1);
    lines = Math.max(lines, rows.length);
    rows.forEach((row, r) => {
      const half = textWidth(row, 12, font) / 2;
      nodes.push(label(`x${i}-${r}`, Math.min(width - half, Math.max(half, x(i))), plotTop + plotHeight + foot + 18 + r * 15, row, { anchor: 'middle' }));
    });
  });
  let bottom = plotTop + plotHeight + foot + 18 + (lines - 1) * 15 + 6;
  if (spec.xLabel) {
    bottom += 16;
    nodes.push(label('xl', left + plotWidth / 2, bottom - 4, spec.xLabel, { anchor: 'middle' }));
  }

  const hits = labels.map((item, i): ChartHit => {
    const points = series.flatMap((serie, s) => (serie.values[i] === null ? [] : [{ s, at: y(serie.values[i]!) }]));
    return {
      x: x(i),
      y: plotTop + 8,
      at: i + offset,
      title: item,
      rows: readings(frame, i),
      mark: bars ? (
        <rect x={round(x(i) - band / 2)} y={plotTop} width={round(band)} height={plotHeight} fill={INK} fillOpacity={0.05} />
      ) : (
        <>
          {rule('c', x(i), plotTop, x(i), plotTop + plotHeight, INK2)}
          {points.map((point) => dot(`p${point.s}`, x(i), point.at, paint[point.s]!.color, 5))}
        </>
      ),
    };
  });
  return { nodes, bottom, hits, nearest: (px) => closest(hits, (hit) => Math.abs(hit.x - px)), seek: 'x' };
}

function drawSideways(frame: Frame): Body {
  const { spec, width, top, font, paint, offset } = frame;
  const { series, labels, valueFormat } = spec;
  const stacked = spec.chart === 'stacked';
  const [low, high] = extent(spec);
  const groups = stacked ? 1 : series.length;
  const names = labels.map((item) => wrapText(item, Math.max(90, width * 0.36), 12.5, font, 3));
  const left = Math.max(...names.flat().map((item) => textWidth(item, 12.5, font))) + 10;
  const totals = labels.map((_, i) => series.reduce((sum, item) => sum + (item.values[i] ?? 0), 0));
  const shown = stacked ? totals : series.flatMap((item) => item.values.filter((value) => value !== null));
  const room = Math.max(0, ...shown.map((value) => textWidth(shortValue(value, valueFormat), 12, font, 600))) + 8;
  const from = left + (low < 0 ? room : 0);
  const span = Math.max(40, width - from - room);
  const x = (value: number) => from + ((value - low) / (high - low || 1)) * span;

  const bar = groups > 3 ? 12 : groups > 1 ? 15 : 18;
  const nodes: ReactNode[] = [];
  const rows: Array<{ top: number; height: number }> = [];
  let y = top + 4;
  labels.forEach((_, i) => {
    const inner = Math.max(groups * bar + (groups - 1) * GAP, names[i]!.length * 15);
    const row = { top: y, height: inner + (groups > 1 ? 14 : 10) };
    rows.push(row);
    const middle = row.top + row.height / 2;
    names[i]!.forEach((line, n) =>
      nodes.push(label(`n${i}-${n}`, left - 10, middle + 4.5 + (n - (names[i]!.length - 1) / 2) * 15, line, { size: 12.5, fill: INK, anchor: 'end' })),
    );
    if (stacked) {
      const { up, down, segments } = stackSegments(spec, i, x);
      segments.forEach((item) =>
        nodes.push(<path key={`b${i}-${item.s}`} d={barPath(item.from, item.to, middle - bar / 2, bar, false, item.rounded)} fill={paint[item.s]!.color} {...paint[item.s]!.own} />),
      );
      nodes.push(label(`v${i}`, x(up) + 6, middle + 4, shortValue(up + down, valueFormat), { weight: 600, fill: INK }));
    } else {
      const start = middle - (groups * bar + (groups - 1) * GAP) / 2;
      series.forEach((item, s) => {
        const value = item.values[i];
        if (value === null || value === undefined) return;
        const across = start + s * (bar + GAP);
        if (value) nodes.push(<path key={`b${i}-${s}`} d={barPath(x(0), x(value), across, bar, false)} fill={paint[s]!.color} {...paint[s]!.own} />);
        nodes.push(
          label(`v${i}-${s}`, x(value) + (value < 0 ? -6 : 6), across + bar / 2 + 4, shortValue(value, valueFormat), {
            weight: 600,
            fill: INK,
            anchor: value < 0 ? 'end' : 'start',
          }),
        );
      });
    }
    y += row.height;
  });
  // Toda barra tem o valor escrito: basta a linha do zero, sem grade.
  nodes.unshift(rule('z', x(0), top + 4, x(0), y, AXIS));
  const hits = labels.map((item, i): ChartHit => ({
    x: Math.min(width - 60, x(0) + span * 0.35),
    y: rows[i]!.top + rows[i]!.height,
    at: i + offset,
    title: item,
    rows: readings(frame, i),
    mark: <rect x={0} y={round(rows[i]!.top)} width={width} height={round(rows[i]!.height)} rx={6} fill={INK} fillOpacity={0.05} />,
  }));
  return {
    nodes,
    bottom: y + 6,
    hits,
    seek: 'y',
    nearest: (_, py) => Math.max(0, rows.findIndex((row, i) => py < row.top + row.height || i === rows.length - 1)),
  };
}

function drawPie({ spec, width, top, font, legend, touch }: Frame): Body {
  const rated = spec.valueFormat === 'percentual';
  const listed = legend.map((item, index) => ({ ...item, index, fill: item.color })).filter((item) => touch || !item.hidden);
  const total = legend.reduce((sum, item) => sum + (item.hidden ? 0 : item.value), 0);

  const wide = width >= 500;
  const r = wide ? 104 : Math.min(100, width / 2 - 10);
  const [cx, cy] = [wide ? r + 8 : width / 2, top + r + 10];
  const listLeft = wide ? 2 * r + 48 : 0;
  const percent = (value: number) => `${value.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  // Quando os valores já são percentuais, ocultar uma fatia não os recalcula.
  const share = (value: number) => percent(rated ? value : (value / total) * 100);
  const amount = (value: number) => (rated ? '' : shortValue(value, spec.valueFormat));
  const amountRoom = Math.max(...listed.map((item) => textWidth(amount(item.value), 12.5, font)), textWidth(amount(total), 12.5, font, 600));
  const shareRoom = 52;
  const names = listed.map((item) => wrapText(item.name, width - listLeft - 20 - amountRoom - shareRoom - 12, 12.5, font, 2));
  const listHeight = names.reduce((sum, lines) => sum + lines.length * 15 + 10, 0);

  const nodes: ReactNode[] = [];
  const hits: ChartHit[] = [];
  const turns: Array<{ from: number; to: number }> = [];
  const rows: Array<{ bottom: number; hit: number }> = [];
  let angle = 0;
  let y = wide ? Math.max(top + 6, cy - listHeight / 2) : cy + r + 18;
  const at = (turn: number, radius: number) => [cx + Math.sin(turn * 2 * Math.PI) * radius, cy - Math.cos(turn * 2 * Math.PI) * radius] as const;
  listed.forEach((item, i) => {
    const height = names[i]!.length * 15 + 10;
    const own = ownOf(item.index, touch);
    if (!item.hidden) {
      const part = item.value / total;
      const [x1, y1] = at(angle, r);
      const [x2, y2] = at(angle + part, r);
      const path = `M${round(cx)} ${round(cy)}L${round(x1)} ${round(y1)}A${r} ${r} 0 ${part > 0.5 ? 1 : 0} 1 ${round(x2)} ${round(y2)}Z`;
      nodes.push(<path key={`s${i}`} d={path} fill={item.fill} stroke={SURFACE} strokeWidth={GAP} strokeLinejoin="round" {...own} />);
      const [lx, ly] = at(angle + part / 2, r * 0.68);
      if (part >= 0.08) nodes.push(label(`p${i}`, lx, ly + 4, share(item.value), { weight: 600, fill: onColor(item.fill), anchor: 'middle' }));
      turns.push({ from: angle, to: angle + part });
      hits.push({
        x: lx,
        y: ly,
        at: item.index,
        title: item.name,
        rows: [
          rated
            ? { color: item.fill, name: '', value: fullValue(item.value, spec.valueFormat) }
            : { color: item.fill, name: `${share(item.value)} do ${legend.some((other) => other.hidden) ? 'que está visível' : 'total'}`, value: fullValue(item.value, spec.valueFormat) },
        ],
        mark: <path d={path} fill={INK} fillOpacity={0.12} />,
      });
      angle += part;
    }
    nodes.push(
      <g key={`k${i}`} {...legendProps(item, item.index, touch)}>
        <rect x={listLeft} y={round(y)} width={round(width - listLeft)} height={height} fill="#ffffff" fillOpacity={0} />
        <rect x={listLeft} y={round(y + 6.5)} width={11} height={11} rx={3} fill={item.fill} />
        {names[i]!.map((line, n) => label(`n${n}`, listLeft + 20, y + 16.5 + n * 15, line, { size: 12.5, fill: INK }))}
        {label('a', width - shareRoom, y + 16.5, amount(item.value), { size: 12.5, anchor: 'end' })}
        {!item.hidden && label('r', width, y + 16.5, share(item.value), { size: 12.5, weight: 600, fill: INK, anchor: 'end' })}
      </g>,
    );
    y += height;
    rows.push({ bottom: y, hit: item.hidden ? -1 : hits.length - 1 });
  });
  if (!rated) {
    nodes.push(rule('tt', listLeft, y + 2, width, y + 2));
    nodes.push(label('tn', listLeft + 20, y + 20, legend.some((item) => item.hidden) ? 'Total visível' : 'Total', { size: 12.5 }));
    nodes.push(label('tv', width - shareRoom, y + 20, amount(total), { size: 12.5, weight: 600, fill: INK, anchor: 'end' }));
    y += 26;
  }
  return {
    nodes,
    bottom: Math.max(cy + r + 8, y + 4),
    hits,
    seek: 'slice',
    nearest: (px, py) => {
      if (Math.hypot(px - cx, py - cy) <= r + 8) {
        const turn = (Math.atan2(px - cx, cy - py) / (2 * Math.PI) + 1) % 1;
        return turns.findIndex((item) => turn >= item.from && turn < item.to);
      }
      if (wide ? px < listLeft : py < cy + r + 18) return -1;
      return rows.find((row) => py < row.bottom)?.hit ?? -1;
    },
  };
}

function drawPlot({ spec, width, top, font, paint }: Frame): Body {
  const { series, valueFormat } = spec;
  const curve = spec.chart === 'curve';
  const yTicks = niceTicks(...extent(spec), 4);
  const placed = series.flatMap((item) => item.x!);
  const every = placed.length > 0 ? placed : [0, 1];
  const [first, end] = [Math.min(...every), Math.max(...every)];
  const years = hasYears(spec);
  const wideTicks = niceTicks(first, end, width < 480 ? 4 : 6);
  // A curva vai de ponta a ponta; os pontos soltos ganham folga até a marca seguinte.
  const xRange = curve && end > first ? [first, end] : wideTicks;
  const xTicks = wideTicks.filter((tick) => tick >= xRange[0]! && tick <= xRange.at(-1)! && (!years || Number.isInteger(tick)));
  const largest = Math.max(Math.abs(first), Math.abs(end));
  const writeX =
    largest >= 1e5 ? shortWriter('numero', largest, wideTicks[1]! - wideTicks[0]!) : (value: number) => xValue(value, years);
  const write = shortWriter(valueFormat, Math.max(Math.abs(yTicks[0]!), Math.abs(yTicks.at(-1)!)), yTicks[1]! - yTicks[0]!);
  const left = Math.max(...yTicks.map((tick) => textWidth(write(tick), 12, font))) + 10;
  const right = textWidth(writeX(xTicks.at(-1) ?? end), 12, font) / 2 + 4;
  const plotTop = top + 10;
  const plotHeight = Math.round(Math.min(320, Math.max(210, width * 0.5)));
  const plotWidth = width - left - right;
  const scale = (ticks: number[], value: number) => (value - ticks[0]!) / (ticks.at(-1)! - ticks[0]!);
  const x = (value: number) => left + scale(xRange, value) * plotWidth;
  const y = (value: number) => plotTop + plotHeight - scale(yTicks, value) * plotHeight;

  const nodes: ReactNode[] = [
    ...yTicks.flatMap((tick, i) => [
      rule(`g${i}`, left, y(tick), left + plotWidth, y(tick), tick === 0 ? AXIS : GRID),
      label(`t${i}`, left - 8, y(tick) + 4, write(tick), { anchor: 'end' }),
    ]),
    ...xTicks.flatMap((tick, i) => [
      rule(`h${i}`, x(tick), plotTop, x(tick), plotTop + plotHeight, tick === 0 ? AXIS : GRID),
      label(`x${i}`, x(tick), plotTop + plotHeight + 18, writeX(tick), { anchor: 'middle' }),
    ]),
  ];

  const hits: ChartHit[] = [];
  const points = (item: ChartSeries) => item.values.map((value, i) => ({ i, value: value!, x: item.x![i]! }));
  series.forEach((item, s) => {
    const { color, own } = paint[s]!;
    const list = curve ? points(item).sort((a, b) => a.x - b.x) : points(item);
    if (curve) {
      const path = list.map((point, n) => `${n ? 'L' : 'M'}${round(x(point.x))} ${round(y(point.value))}`).join('');
      nodes.push(<path key={`l${s}`} d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" {...own} />);
    }
    list.forEach((point) => {
      const [px, py] = [x(point.x), y(point.value)];
      if (!curve) nodes.push(dot(`d${s}-${point.i}`, px, py, color, 5, own));
      hits.push({
        x: px,
        y: py,
        at: point.x,
        title: spec.labels[point.i] ?? item.name,
        rows: [
          { color, name: spec.yLabel ?? (spec.labels.length > 0 ? item.name : 'y'), value: fullValue(point.value, valueFormat) },
          { color: 'transparent', name: spec.xLabel ?? 'x', value: xValue(point.x, years) },
        ],
        mark: dot('p', px, py, color, 7),
      });
    });
  });

  // Nome ao lado do ponto só onde cabe sem encostar em outro; o resto está em "Ver dados".
  if (spec.labels.length > 0 && spec.labels.length <= 20) {
    const taken = hits.map((hit) => ({ x1: hit.x - 6, x2: hit.x + 6, y1: hit.y - 6, y2: hit.y + 6 }));
    hits.forEach((hit, i) => {
      const [name] = wrapText(hit.title, 130, 12, font, 1);
      const size = textWidth(name!, 12, font);
      for (const side of [1, -1]) {
        const x1 = side > 0 ? hit.x + 9 : hit.x - 9 - size;
        const box = { x1, x2: x1 + size, y1: hit.y - 7, y2: hit.y + 7 };
        if (box.x1 < left || box.x2 > width) continue;
        if (taken.some((other, j) => j !== i && box.x1 < other.x2 && box.x2 > other.x1 && box.y1 < other.y2 && box.y2 > other.y1)) continue;
        taken.push(box);
        nodes.push(label(`n${i}`, x1, hit.y + 4, name!, { fill: INK }));
        break;
      }
    });
  }
  let bottom = plotTop + plotHeight + 24;
  if (spec.xLabel) {
    bottom += 16;
    nodes.push(label('xl', left + plotWidth / 2, bottom - 4, spec.xLabel, { anchor: 'middle' }));
  }
  return { nodes, bottom, hits, nearest: (px, py) => closest(hits, (hit) => Math.hypot(hit.x - px, hit.y - py)), seek: 'xy' };
}

export function drawChart({ spec, legend, offset }: ViewedChart, width: number, font: string, touch?: ChartTouch): Drawing {
  const nodes: ReactNode[] = [];
  let y = 0;
  const write = (key: string, value: string | undefined, size: number, line: number, max: number, style: Label) => {
    if (!value) return;
    const room = width - (key === 'title' || key === 'sub' ? (touch?.corner ?? 0) : 0);
    wrapText(value, room, size, font, max, style.weight).forEach((row, i) => {
      y += line;
      nodes.push(label(`${key}${i}`, 0, y - line * 0.25, row, { size, ...style }));
    });
  };
  write('title', spec.title, 15.5, 20, 3, { weight: 600, fill: INK });
  write('sub', spec.subtitle, 12.5, 17, 3, {});
  y += 8;

  const listed = legend.map((item, index) => ({ ...item, index })).filter((item) => touch || !item.hidden);
  if (spec.chart !== 'pie' && listed.length > 1) {
    const lined = spec.chart === 'line' || spec.chart === 'area' || spec.chart === 'curve';
    let x = 0;
    y += 16;
    listed.forEach((item) => {
      const [name] = wrapText(item.name, width - 24, 12.5, font, 1);
      const size = 18 + textWidth(name!, 12.5, font) + 16;
      if (x > 0 && x + size - 16 > width) {
        x = 0;
        y += 22;
      }
      nodes.push(
        <g key={`k${item.index}`} {...legendProps(item, item.index, touch)}>
          <rect x={round(x - 4)} y={y - 15} width={round(size - 6)} height={21} fill="#ffffff" fillOpacity={0} />
          {lined ? (
            <rect x={round(x)} y={y - 5.5} width={13} height={3} rx={1.5} fill={item.color} />
          ) : (
            <rect x={round(x)} y={y - 10} width={11} height={11} rx={3} fill={item.color} />
          )}
          {label('n', x + 18, y, name!, { size: 12.5 })}
        </g>,
      );
      x += size;
    });
    y += 8;
  }
  const sideways = spec.chart === 'horizontal';
  if (spec.yLabel && spec.chart !== 'pie' && !sideways) write('yl', spec.yLabel, 12, 16, 1, {});

  const top = y;
  const shown = legend.flatMap((item, index) => (item.hidden ? [] : [{ color: item.color, own: ownOf(index, touch) }]));
  const frame: Frame = { spec, width, top, font, paint: shown, legend, offset, touch };
  const upright = spec.chart === 'pie' || sideways || isPlot(spec.chart) ? null : drawUpright(frame);
  const body = spec.chart === 'pie' ? drawPie(frame) : isPlot(spec.chart) ? drawPlot(frame) : (upright ?? drawSideways(frame));
  nodes.push(...body.nodes);
  y = body.bottom;
  const area: [number, number] = [top, y];
  if (spec.footnote) {
    y += 6;
    write('fn', spec.footnote, 11.5, 15, 4, {});
  }
  return { width, height: Math.ceil(y + 4), nodes, hits: body.hits, nearest: body.nearest, seek: body.seek, area, shape: spec.chart === 'bar' && !upright ? 'horizontal' : spec.chart };
}
