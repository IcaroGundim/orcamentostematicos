/** Tabelas e gráficos da resposta em outros formatos (puro). Todo texto vem de modelo ou de base: sempre escapado. */

import { escapeCsvCell } from '@/lib/export-utils';
import { isNumeric, numericColumns, plainText } from './answer-markdown';
import { cellDate, cellNumber, isTotal } from './table-view';

export interface TextTable {
  title: string;
  head: string[];
  rows: string[][];
  /** O que falta nela, quando foi filtrada. */
  note?: string;
}

const html = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

/** Planilha em português: BOM, ponto e vírgula e vírgula decimal. */
export function toCsv(head: string[], rows: Array<Array<string | number | null>>): string {
  const cell = (value: string | number | null) => {
    if (typeof value === 'number') return String(value).replace('.', ',');
    // "-3,2%" é número escrito, não fórmula.
    return value !== null && isNumeric(value) ? value.replace(/\u2212/g, '-') : escapeCsvCell(value);
  };
  return `\ufeff${[head, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}`;
}

function tableMarkup({ head, rows, note }: TextTable, caption?: string): string {
  const numeric = numericColumns(rows, head.length);
  const kind = (i: number) => (numeric[i] ? ' class="n"' : '');
  const dated = head.map((_, i) => rows.every((row) => !row[i] || cellDate(row[i]) !== null));
  const sortKey = (cell: string, i: number) =>
    numeric[i] ? String(cellNumber(cell) ?? '') : dated[i] ? String(cellDate(cell) ?? '') : cell;
  const headRow = head.map((cell, i) => `<th scope="col"${kind(i)}><button type="button">${html(cell)}</button></th>`).join('');
  const bodyRow = (cells: string[]) =>
    `      <tr${isTotal(cells) ? ' data-total="1"' : ''}>${cells
      .map((cell, i) => `<td${kind(i)} data-v="${html(sortKey(cell, i))}">${html(cell)}</td>`)
      .join('')}</tr>`;
  return [
    '  <table>',
    ...(caption ? [`    <caption>${html(caption)}</caption>`] : []),
    '    <thead>',
    `      <tr>${headRow}</tr>`,
    '    </thead>',
    '    <tbody>',
    ...rows.map(bodyRow),
    '    </tbody>',
    '  </table>',
    ...(note ? [`  <p>${html(note)}</p>`] : []),
  ].join('\n');
}

/** O gráfico dentro da página HTML, com as leituras que aparecem ao passar o mouse. */
export interface PageChart {
  svg: string;
  /** Margem entre a borda do SVG e o desenho. */
  margin: number;
  area: [number, number];
  seek: 'x' | 'y' | 'xy' | 'slice';
  hits: Array<{ x: number; y: number; title: string; rows: Array<{ color: string; name: string; value: string }> }>;
}

/**
 * O que a página exportada faz sozinha, sem depender do sistema: valor ao passar o mouse,
 * destaque pela legenda e tabela que se ordena pelo cabeçalho. Texto entra por `textContent`.
 */
const PAGE_SCRIPT = `
(function () {
  var data = document.getElementById('dados');
  var svg = document.querySelector('.chart svg');
  if (data && svg) {
    var chart = JSON.parse(data.textContent), tip = document.querySelector('.tip'), box = document.querySelector('.chart');
    var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('stroke', '#536058'); line.setAttribute('pointer-events', 'none'); line.style.display = 'none'; svg.appendChild(line);
    var hide = function () { tip.hidden = true; line.style.display = 'none'; };
    var find = function (x, y, target) {
      if (chart.seek === 'slice') {
        var mark = target.closest('path[data-s]');
        return mark ? Array.prototype.indexOf.call(svg.querySelectorAll('path[data-s]'), mark) : -1;
      }
      if (y < chart.area[0] || y > chart.area[1]) return -1;
      var best = -1, least = Infinity;
      chart.hits.forEach(function (hit, i) {
        var far = chart.seek === 'x' ? Math.abs(hit.x - x) : chart.seek === 'y' ? (y <= hit.y ? hit.y - y : Infinity) : Math.hypot(hit.x - x, hit.y - y);
        if (far < least) { least = far; best = i; }
      });
      return best;
    };
    var show = function (event) {
      var place = svg.getBoundingClientRect(), size = svg.viewBox.baseVal, scale = place.width / size.width;
      var x = (event.clientX - place.left) / scale - chart.margin, y = (event.clientY - place.top) / scale - chart.margin;
      var hit = chart.hits[find(x, y, event.target)];
      if (!hit) return hide();
      tip.replaceChildren();
      var title = document.createElement('b'); title.textContent = hit.title; tip.appendChild(title);
      hit.rows.forEach(function (row) {
        var item = document.createElement('p'), key = document.createElement('i'), value = document.createElement('strong');
        key.style.background = row.color; value.textContent = row.value;
        item.append(key, value, ' ' + row.name); tip.appendChild(item);
      });
      tip.hidden = false;
      var at = (hit.x + chart.margin) * scale, room = box.clientWidth;
      var left = at > room / 2 ? at - tip.offsetWidth - 10 : at + 10;
      tip.style.left = Math.max(0, Math.min(left, room - tip.offsetWidth)) + 'px';
      tip.style.top = (hit.y + chart.margin) * scale + 'px';
      if (chart.seek === 'x') {
        line.style.display = ''; line.setAttribute('x1', hit.x + chart.margin); line.setAttribute('x2', hit.x + chart.margin);
        line.setAttribute('y1', chart.area[0] + chart.margin + 10); line.setAttribute('y2', chart.area[1] + chart.margin - 24);
      }
    };
    svg.addEventListener('pointermove', show); svg.addEventListener('pointerdown', show); svg.addEventListener('pointerleave', hide);
    var chosen = null;
    svg.querySelectorAll('[data-legend]').forEach(function (item) {
      var name = item.getAttribute('data-legend');
      item.setAttribute('role', 'button'); item.setAttribute('tabindex', '0'); item.setAttribute('aria-pressed', 'false'); item.style.cursor = 'pointer';
      var toggle = function () {
        chosen = chosen === name ? null : name;
        svg.querySelectorAll('[data-s]').forEach(function (mark) { mark.style.opacity = chosen === null || mark.getAttribute('data-s') === chosen ? '' : '0.15'; });
        svg.querySelectorAll('[data-legend]').forEach(function (other) { other.setAttribute('aria-pressed', String(other.getAttribute('data-legend') === chosen)); });
      };
      item.addEventListener('click', toggle);
      item.addEventListener('keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } });
    });
  }
  document.querySelectorAll('th button').forEach(function (button, column) {
    button.addEventListener('click', function () {
      var head = button.parentNode, up = head.getAttribute('aria-sort') === 'descending';
      document.querySelectorAll('th').forEach(function (other) { other.removeAttribute('aria-sort'); });
      head.setAttribute('aria-sort', up ? 'ascending' : 'descending');
      var body = document.querySelector('tbody');
      Array.from(body.rows).sort(function (a, b) {
        var one = a.cells[column].dataset.v, two = b.cells[column].dataset.v;
        var last = (a.dataset.total ? 1 : 0) - (b.dataset.total ? 1 : 0); if (last) return last;
        var blank = (one === '' ? 1 : 0) - (two === '' ? 1 : 0); if (blank) return blank;
        var order = head.classList.contains('n') ? one - two : one.localeCompare(two, 'pt-BR', { numeric: true });
        return up ? order : -order;
      }).forEach(function (row) { body.appendChild(row); });
    });
  });
})();
`;

/** Página completa, sem nada externo: abre em qualquer navegador e cola em outro sistema. */
export function toHtml(table: TextTable, chart?: PageChart): string {
  const figure = chart
    ? `  <div class="chart">${chart.svg}<div class="tip" hidden></div></div>
  <script type="application/json" id="dados">${JSON.stringify({ margin: chart.margin, area: chart.area, seek: chart.seek, hits: chart.hits }).replace(/</g, '\\u003c')}</script>
`
    : '';
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(table.title)}</title>
  <style>
    body { margin: 32px auto; padding: 0 20px; max-width: 960px; font: 15px/1.5 "Segoe UI", system-ui, Roboto, Arial, sans-serif; color: #17201a; background: #fff; }
    .chart { position: relative; margin-bottom: 28px; }
    .chart svg { display: block; width: 100%; height: auto; touch-action: pan-y; }
    .chart [data-s] { transition: opacity 0.15s; }
    .tip { position: absolute; left: 0; max-width: 260px; padding: 8px 12px; border-radius: 12px; background: #17201a; color: #fff; font-size: 13px; line-height: 1.4; pointer-events: none; }
    .tip b { display: block; font-weight: 500; color: #cfe4d5; }
    .tip p { position: relative; margin: 2px 0 0; padding-left: 16px; }
    .tip i { position: absolute; left: 0; top: 0.6em; width: 10px; height: 3px; border-radius: 2px; }
    th button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
    th button:hover { text-decoration: underline; }
    th[aria-sort=ascending] button::after { content: " ↑"; }
    th[aria-sort=descending] button::after { content: " ↓"; }
    table { border-collapse: collapse; width: 100%; }
    caption { text-align: left; font-weight: 600; font-size: 17px; padding-bottom: 10px; }
    th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #d8e5db; vertical-align: top; }
    th { color: #536058; font-size: 13px; font-weight: 500; }
    .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  </style>
</head>
<body>
${figure}${tableMarkup(table, chart ? undefined : table.title)}
<script>${PAGE_SCRIPT}</script>
</body>
</html>
`;
}

export function toMarkdown({ head, rows, note }: TextTable): string {
  const numeric = numericColumns(rows, head.length);
  const line = (cells: string[]) => `| ${cells.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`;
  return [line(head), `|${head.map((_, i) => (numeric[i] ? ' ---: ' : ' --- ')).join('|')}|`, ...rows.map(line), ...(note ? ['', note] : [])].join('\n');
}

const TEX: Record<string, string> = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
const latex = (text: string) => text.replace(/[\\~^&%$#_{}]/g, (char) => TEX[char] ?? `\\${char}`);

export function toLatex({ title, head, rows, note }: TextTable): string {
  const numeric = numericColumns(rows, head.length);
  const line = (cells: string[]) => `    ${cells.map(latex).join(' & ')} \\\\`;
  return [
    '\\begin{table}[ht]',
    '  \\centering',
    `  \\caption{${latex(note ? `${title}. ${note}` : title)}}`,
    `  \\begin{tabular}{${head.map((_, i) => (numeric[i] ? 'r' : 'l')).join('')}}`,
    '    \\hline',
    line(head),
    '    \\hline',
    ...rows.map(line),
    '    \\hline',
    '  \\end{tabular}',
    '\\end{table}',
  ].join('\n');
}

/** As linhas de uma tabela da resposta, sem as marcas e com o mesmo número de colunas. */
export const textTable = (title: string, head: string[], rows: string[][]): TextTable => ({
  title: title.replace(/\s+/g, ' ').trim().replace(/^(.{139}).{2,}$/, '$1…'),
  head: head.map(plainText),
  rows: rows.map((row) => head.map((_, i) => plainText(row[i] ?? ''))),
});

export function fileName(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-$/, '');
  return slug || 'orcamento';
}
