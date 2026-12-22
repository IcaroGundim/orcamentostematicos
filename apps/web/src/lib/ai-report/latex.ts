/** O relatório em LaTeX (puro). Todo texto vem de modelo ou de base: sempre escapado, e as fórmulas passam por `math-safety`. */

import { keepTogether, parseInline } from '@/lib/ai-assistant/answer-markdown';
import { latexMath, mathProblem } from '@/lib/ai-assistant/math-safety';
import type { Report } from '@/lib/ai-assistant/report-format';
import { COLORS, hasContents, ISSUER, longDate, ORIGIN, typographic, type ReportPart, type TableLayout } from './content';

export interface LatexOptions {
  /** Tira o que a fonte não desenha. */
  drawable: (text: string) => string;
  fonts: Record<'sans' | 'sansBold' | 'serif' | 'serifItalic' | 'serifBold' | 'serifBoldItalic', string>;
  /** Fórmulas como texto: a segunda tentativa, quando o LaTeX recusou a primeira. */
  plainMath?: boolean;
}

const SPECIAL: Record<string, string> = {
  '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  // Depois de uma quebra de linha de tabela, estes dois seriam lidos como opção dela.
  '[': '{[}', '*': '{*}',
  '\u00a0': '~',
};

/** Cada parte do relatório, nomes de arquivo dos gráficos incluídos, no corpo do documento. */
export function latexWriter({ drawable, plainMath }: LatexOptions) {
  const text = (value: string) =>
    drawable(typographic(value))
      .replace(/[\\~^&%$#_{}[*\u00a0]/g, (char) => SPECIAL[char] ?? `\\${char}`)
      .replace(/\s*\n\s*/g, ' ');

  const math = (tex: string) => (plainMath || mathProblem(tex) ? null : latexMath(tex));
  const inline = (value: string): string =>
    parseInline(value)
      .map((part) => {
        if (part.type === 'strong') return `\\textbf{${inline(part.text)}}`;
        if (part.type === 'em') return `\\emph{${inline(part.text)}}`;
        if (part.type === 'code') return `{\\sffamily ${text(part.text)}}`;
        if (part.type === 'math') {
          const ready = math(part.text);
          return ready === null ? text(part.text) : `\\(${ready}\\)`;
        }
        return text(keepTogether(part.text));
      })
      .join('');

  const table = ({ head, rows, numeric, totals, shares, size, padding }: TableLayout) => {
    const columns = shares.map((share, i) => `>{\\${numeric[i] ? 'raggedleft' : 'raggedright'}\\arraybackslash}p{\\dimexpr ${share.toFixed(5)}\\linewidth-${padding * 2}pt\\relax}`).join('');
    const header = [
      '\\rowcolor{claro}',
      `${head.map((cell) => `\\textcolor{suave}{\\textbf{${inline(cell)}}}`).join(' & ')} \\\\[2pt]`,
    ].join('');
    const line = (row: string[], i: number) =>
      `${totals[i] ? '\\arrayrulecolor{verde}\\hline\\arrayrulecolor{linha}' : ''}${row.map((cell) => (totals[i] ? `\\textbf{${inline(cell)}}` : inline(cell))).join(' & ')} \\\\${i < rows.length - 1 ? '\\hline' : ''}`;
    return [
      `{\\sffamily\\fontsize{${size}}{${(size * 1.32).toFixed(1)}}\\selectfont\\setlength{\\tabcolsep}{${padding}pt}\\renewcommand{\\arraystretch}{1.45}\\arrayrulecolor{linha}`,
      `\\begin{longtable}{${columns}}`,
      `${header}\\endhead`,
      ...rows.map(line),
      '\\end{longtable}}',
    ].join('\n');
  };

  let charts = 0;
  const part = (item: ReportPart): string => {
    switch (item.type) {
      case 'heading':
        return `\\${['section', 'subsection', 'subsubsection'][item.level - 1]}{\\texorpdfstring{${text(item.text)}}{${text(item.text)}}}`;
      case 'paragraph':
        return `${inline(item.text)}\\par`;
      case 'bullets':
        return `\\begin{itemize}\n${item.items.map((entry) => `\\item ${inline(entry)}`).join('\n')}\n\\end{itemize}`;
      case 'numbers':
        return `\\begin{enumerate}\n\\setcounter{enumi}{${item.start - 1}}\n${item.items.map((entry) => `\\item ${inline(entry)}`).join('\n')}\n\\end{enumerate}`;
      case 'math': {
        const ready = math(item.text);
        return ready === null ? `\\begin{center}${text(item.text)}\\end{center}` : `\\formula{${ready.replace(/\s*\n\s*/g, ' ')}}`;
      }
      case 'code':
        return `{\\sffamily\\small\\noindent ${item.text.split('\n').map((row) => text(row).replace(/^ +/, (gap) => '~'.repeat(gap.length)) || '~').join('\\\\{}')}\\par}`;
      case 'table':
        return table(item.table);
      case 'quote':
        return `\\destaque{${item.parts.map((inner) => (inner.type === 'table' || inner.type === 'chart' ? '' : part(inner))).join('\n')}}`;
      case 'chart':
        charts += 1;
        return `\\grafico{grafico-${charts}.png}`;
    }
  };

  return { text, body: (parts: ReportPart[]) => parts.map(part).join('\n\n') };
}

const define = (name: string, hex: string) => `\\definecolor{${name}}{HTML}{${hex.slice(1).toUpperCase()}}`;

/** Título longo em letra menor, para caber na faixa da capa. */
const titleSize = (title: string) => (title.length > 110 ? 22 : title.length > 70 ? 26 : 31);

export function latexDocument(report: Report, parts: ReportPart[], options: LatexOptions): string {
  const { text, body } = latexWriter(options);
  const { fonts } = options;
  const title = text(report.title);
  const size = titleSize(report.title);
  const short = text(report.title.length > 80 ? `${report.title.slice(0, 78).replace(/\s+\S*$/, '')}…` : report.title);
  return String.raw`\documentclass[10pt,a4paper]{article}
\usepackage[a4paper,left=2.5cm,right=2.5cm,top=2.8cm,bottom=2.6cm,headheight=14pt]{geometry}
\usepackage[table]{xcolor}
\usepackage{amsmath,amssymb}
\usepackage{fontspec}
\usepackage[brazilian]{babel}
\usepackage{graphicx,array,longtable,fancyhdr,tikz}
\usepackage[hidelinks,unicode]{hyperref}
\hypersetup{pdftitle={${title}},pdfauthor={${text(ISSUER[1])}},pdflang={pt-BR}}
${[define('verde', COLORS.green), define('fundo', COLORS.deep), define('menta', COLORS.mint), define('claro', COLORS.pale), define('linha', COLORS.line), define('tinta', COLORS.ink), define('suave', COLORS.soft)].join('\n')}
\setmainfont{${fonts.serif}}[Path=./,Ligatures=TeXOff,ItalicFont=${fonts.serifItalic},BoldFont=${fonts.serifBold},BoldItalicFont=${fonts.serifBoldItalic}]
\setsansfont{${fonts.sans}}[Path=./,Ligatures=TeXOff,Kerning=Off,BoldFont=${fonts.sansBold},ItalicFont=${fonts.sans},BoldItalicFont=${fonts.sansBold}]
\color{tinta}
\AtBeginDocument{\color{tinta}\fontsize{10.5}{15.6}\selectfont}
\setlength{\parindent}{0pt}\setlength{\parskip}{7pt plus 1pt}
\setlength{\emergencystretch}{3em}\frenchspacing\widowpenalty=9000\clubpenalty=9000\raggedbottom
\setlength{\LTpre}{6pt}\setlength{\LTpost}{10pt}\setlength{\LTleft}{0pt}
\setcounter{secnumdepth}{3}\setcounter{tocdepth}{2}
\makeatletter
\renewcommand{\@seccntformat}[1]{\csname the#1\endcsname\hspace{0.7em}}
\newcommand{\titulo}{\sffamily\bfseries\raggedright}
\renewcommand{\section}{\@startsection{section}{1}{0pt}{-26pt plus -6pt}{7pt}{\titulo\fontsize{16}{20}\selectfont\color{verde}}}
\renewcommand{\subsection}{\@startsection{subsection}{2}{0pt}{-18pt plus -4pt}{4pt}{\titulo\fontsize{12.5}{16}\selectfont\color{tinta}}}
\renewcommand{\subsubsection}{\@startsection{subsubsection}{3}{0pt}{-14pt plus -3pt}{3pt}{\titulo\fontsize{10.5}{14}\selectfont\color{suave}}}
\renewcommand{\l@section}[2]{\vskip 7pt{\sffamily\bfseries\@dottedtocline{1}{0pt}{1.8em}{#1}{#2}}}
\renewcommand{\l@subsection}[2]{{\sffamily\@dottedtocline{2}{1.8em}{2.4em}{#1}{#2}}}
\def\@listi{\leftmargin 1.5em\labelsep 0.6em\topsep 2pt\parsep 0pt\itemsep 4pt}\let\@listI\@listi\@listi
\makeatother
\renewcommand{\labelitemi}{\color{verde}\raisebox{0.12ex}{\textbullet}}
\renewcommand{\labelenumi}{\sffamily\bfseries\color{verde}\arabic{enumi}.}
\newsavebox{\caixa}
\newcommand{\formula}[1]{\par\begin{lrbox}{\caixa}\(\displaystyle #1\)\end{lrbox}\begin{center}\ifdim\wd\caixa>\linewidth\resizebox{\linewidth}{!}{\usebox{\caixa}}\else\usebox{\caixa}\fi\end{center}}
\newcommand{\grafico}[1]{\par\vspace{6pt}\noindent\includegraphics[width=\linewidth,height=0.86\textheight,keepaspectratio]{#1}\par\vspace{8pt}}
\newcommand{\destaque}[1]{\par\vspace{4pt}\noindent\begin{tikzpicture}\node[fill=claro,rounded corners=9pt,inner sep=12pt,text width=\dimexpr\linewidth-24pt\relax]{\setlength{\parskip}{5pt}#1};\end{tikzpicture}\par\vspace{4pt}}
\pagestyle{fancy}\fancyhf{}\renewcommand{\headrulewidth}{0pt}
\fancyhead[L]{\sffamily\fontsize{8}{10}\selectfont\color{suave}${short}}
\fancyfoot[L]{\sffamily\fontsize{8}{10}\selectfont\color{suave}SEPLAN/AC, ${text(longDate(report.date))}}
\fancyfoot[R]{\sffamily\bfseries\fontsize{9}{11}\selectfont\color{verde}\thepage}
\begin{document}
\begin{titlepage}
\begin{tikzpicture}[remember picture,overlay]
\begin{scope}[shift={(current page.north west)}]
\fill[verde] (0,0) -- (21,0) -- (21,-15.2) {[rounded corners=2.6cm] -- (21,-18.4) -- (0,-18.4)} -- (0,0) -- cycle;
\node[anchor=north west,inner sep=0pt] at (2.5,-2.3) {\includegraphics[height=2.5cm]{brasao.png}};
\node[anchor=west,inner sep=0pt,text=white,align=left] at (5.6,-3.55) {\sffamily\fontsize{11}{16}\selectfont\textbf{${text(ISSUER[0])}}\\\color{menta}${text(ISSUER[1])}};
\node[anchor=south west,inner sep=0pt,text=white,text width=15.6cm,align=left] at (2.5,-16.6) {\bfseries\fontsize{${size}}{${Math.round(size * 1.18)}}\selectfont\hyphenpenalty=10000 ${title}};
${report.subtitle ? `\\node[anchor=north west,inner sep=0pt,text=tinta,text width=15.6cm,align=left] at (2.5,-19.7) {\\fontsize{13.5}{19}\\selectfont ${text(report.subtitle)}};` : ''}
\node[anchor=south west,inner sep=0pt,text=suave,text width=15.6cm,align=left] at (2.5,-27.4) {\sffamily\fontsize{9}{13}\selectfont \textbf{\color{tinta}Rio Branco, ${text(longDate(report.date))}}\\${text(ORIGIN)}};
\end{scope}
\end{tikzpicture}
\end{titlepage}
${hasContents(parts) ? '\\tableofcontents\\clearpage' : ''}
${body(parts)}
\end{document}
`;
}

