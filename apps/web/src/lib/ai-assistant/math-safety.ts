/**
 * Fórmulas que podem ir para o LaTeX do relatório (puro). O LaTeX lê arquivos e redefine
 * comandos: só passa o que está na lista, e só se o KaTeX, que não faz nada disso, entender.
 */

import katex from 'katex';
import { readyTex } from './answer-markdown';

const words = (text: string) => text.trim().split(/\s+/);
const ALLOWED = new Set(
  words(`
  alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega
  Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
  frac dfrac tfrac cfrac sqrt binom sum prod int oint lim max min sup inf log ln exp sin cos tan sec csc cot arcsin arccos arctan sinh cosh tanh det gcd arg dim ker Pr
  limits nolimits displaystyle textstyle scriptstyle
  times div cdot cdots ldots dots vdots ddots pm mp ast star circ bullet le leq ge geq ne neq approx equiv sim simeq cong propto ll gg
  in notin ni subset subseteq supset supseteq cup cap setminus emptyset varnothing forall exists neg land lor wedge vee infty partial nabla prime
  to gets rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow longrightarrow mapsto implies iff uparrow downarrow therefore because
  left right big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr lvert rvert lVert rVert vert Vert mid parallel lfloor rfloor lceil rceil langle rangle lbrace rbrace
  bar overline underline hat widehat tilde widetilde vec dot ddot overbrace underbrace overset underset stackrel boxed substack
  text textbf textit textrm mathrm mathbf mathit mathsf mathbb mathcal operatorname quad qquad begin end`),
);
const ENVIRONMENTS = new Set(words('aligned gathered cases matrix pmatrix bmatrix vmatrix array split'));

/** Símbolos soltos que as fontes de matemática do LaTeX não têm. */
const SYMBOLS: Record<string, string> = {
  '×': '\\times ', '÷': '\\div ', '·': '\\cdot ', '−': '-', '–': '-', '±': '\\pm ', '≤': '\\le ', '≥': '\\ge ', '≠': '\\ne ', '≈': '\\approx ',
  '→': '\\to ', '⇒': '\\Rightarrow ', '∑': '\\sum ', '∞': '\\infty ', '√': '\\surd ', 'Δ': '\\Delta ', 'Σ': '\\Sigma ', 'α': '\\alpha ', 'β': '\\beta ',
  'μ': '\\mu ', 'σ': '\\sigma ', 'π': '\\pi ', '²': '^{2}', '³': '^{3}', '\u00a0': ' ', '…': '\\ldots ', '’': "'",
};
const TEXT = /(\\(?:text|textbf|textit|textrm|operatorname)\s*\{(?:[^{}\\]|\\.)*\})/;

/** A fórmula como o LaTeX aceita: palavra com acento vira texto, símbolo solto vira comando. */
export const latexMath = (tex: string): string =>
  readyTex(tex)
    .split(TEXT)
    .map((part, i) =>
      i % 2
        ? part.replace(/\u00a0/g, ' ')
        : part
            .replace(/[^\x00-\x7f]/g, (char) => SYMBOLS[char] ?? char)
            .replace(/(?<![\\\p{L}])\p{L}*[\u00c0-\u00ff]\p{L}*/gu, (word) => `\\text{${word}}`),
    )
    .join('');

/** Por que a fórmula não pode ser usada, em palavras para o modelo; `null` se pode. */
export function mathProblem(tex: string): string | null {
  const refuse = (why: string) => `A fórmula “${tex.slice(0, 80)}” ${why}`;
  if (tex.length > 1200) return refuse('é longa demais. Divida em partes.');
  const ready = latexMath(tex);
  if (/\^\^|\n\s*\n/.test(ready)) return refuse('tem uma sequência que não é aceita.');
  for (const [, name] of ready.matchAll(/\\([a-zA-Z@]+)/g)) {
    if (!ALLOWED.has(name!)) return refuse(`usa \\${name}, que não é aceito no relatório. Reescreva com comandos comuns de matemática.`);
  }
  for (const [, , name] of ready.matchAll(/\\(begin|end)\s*\{([^}]*)\}/g)) {
    if (!ENVIRONMENTS.has(name!)) return refuse(`usa o ambiente ${name}, que não é aceito. Use aligned, cases ou uma matriz.`);
  }
  if (/\\(begin|end)(?!\s*\{)/.test(ready)) return refuse('tem um ambiente incompleto.');
  if (/[^\x00-\x7f]/.test(ready.split(TEXT).filter((_, i) => i % 2 === 0).join('').replace(/\\text\{[^}]*\}/g, ''))) return refuse('tem um símbolo que não é aceito. Escreva com o comando LaTeX dele.');
  try {
    katex.renderToString(readyTex(tex), { throwOnError: true, trust: false, strict: false, maxExpand: 500, displayMode: true });
    return null;
  } catch {
    return refuse('tem erro de escrita em LaTeX. Corrija e chame de novo.');
  }
}
