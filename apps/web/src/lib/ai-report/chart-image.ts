import 'server-only';

import { Resvg } from '@resvg/resvg-js';
import { Fragment, isValidElement, type ReactNode } from 'react';
import { drawChart, measureTextWith } from '@/components/domain/assistant/chart-svg';
import type { ChartSpec } from '@/lib/ai-assistant/chart-spec';
import { forExport, initialView, viewChart } from '@/lib/ai-assistant/chart-view';
import { drawable, fontPath, sansWidth } from './fonts';

/** Nesta largura, na página, a letra do gráfico fica do tamanho da letra das tabelas. */
const WIDTH = 660;
const SCALE = 3;

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!);
const attribute = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** O desenho do gráfico é só marcação SVG, sem componentes nem estado: dá para escrevê-lo sem o React da tela. */
function markup(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(markup).join('');
  if (typeof node === 'string' || typeof node === 'number') return escape(drawable(String(node)));
  if (!isValidElement<Record<string, unknown>>(node)) return '';
  const { children, ...props } = node.props;
  const inner = markup(children as ReactNode);
  if (node.type === Fragment) return inner;
  if (typeof node.type !== 'string') throw new Error('O gráfico tem um componente que o relatório não desenha.');
  const attributes = Object.entries(props)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .map(([name, value]) => ` ${attribute(name)}="${escape(String(value))}"`)
    .join('');
  return `<${node.type}${attributes}>${inner}</${node.type}>`;
}

export interface ChartImage {
  png: Buffer;
  width: number;
  height: number;
}

/** O gráfico como aparece na conversa, em imagem nítida para impressão. */
export function chartImage(spec: ChartSpec): ChartImage {
  measureTextWith((text, size, weight) => sansWidth(text, size, weight));
  const view = initialView(spec);
  const { width, height, nodes } = drawChart(forExport(viewChart(spec, view), view), WIDTH, 'Geist');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Geist" style="font-kerning:none"><rect width="${width}" height="${height}" fill="#ffffff"/>${markup(nodes)}</svg>`;
  const image = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: SCALE },
    font: { loadSystemFonts: false, fontFiles: [fontPath('sans'), fontPath('sansBold')], defaultFontFamily: 'Geist' },
  }).render();
  return { png: Buffer.from(image.asPng()), width, height };
}
