/**
 * Mudar um relatório por trechos (puro): o modelo diz o que troca, e o resto do texto fica
 * exatamente como estava, letra por letra.
 */

import { plainText } from './answer-markdown';

export interface Section {
  /** Como sai no documento: "2.1". */
  number: string;
  title: string;
  level: number;
  /** Posições no texto: o título, o conteúdo e o fim, já com as subseções. */
  start: number;
  content: number;
  end: number;
}

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^\s*(#{1,6})\s+(.+?)\s*$/;
/** "2. Folha" e "2.1 Folha"; "2024 em números" não é numeração. */
const NUMBERED = /^(\d{1,2}(?:\.\d{1,2})*)(?:[.)]\s+|(?<=\.\d{1,2})\s+|\s+(?!\d))/;

export function sections(body: string): Section[] {
  const found: Array<Omit<Section, 'number' | 'end'>> = [];
  let fence: string | null = null;
  let at = 0;
  for (const line of body.split('\n')) {
    const mark = line.match(FENCE)?.[1];
    if (fence) {
      if (line.trim().startsWith(fence)) fence = null;
    } else if (mark) fence = mark;
    else {
      const heading = line.match(HEADING);
      if (heading) found.push({ level: heading[1]!.length, title: plainText(heading[2]!), start: at, content: at + line.length });
    }
    at += line.length + 1;
  }
  const levels = [...new Set(found.map((item) => item.level))].sort();
  const count = [0, 0, 0];
  return found.map((item, i) => {
    const depth = Math.min(2, levels.indexOf(item.level));
    count[depth]! += 1;
    count.fill(0, depth + 1);
    const next = found.slice(i + 1).find((other) => other.level <= item.level);
    return { ...item, title: item.title.replace(/^\d{1,2}(?:\.\d{1,2})*(?:[.)]\s+|(?<=\.\d{1,2})\s+)/, ''), number: count.slice(0, depth + 1).join('.'), end: next?.start ?? body.length };
  });
}

/** "1 Resumo", "2.1 Últimos seis anos"…, para o modelo saber o que existe sem ler o texto. */
export const outline = (body: string): string[] => sections(body).map((item) => `${item.number} ${item.title}`);

class EditProblem extends Error {}

const plain = (text: string) => plainText(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();

function findSection(body: string, asked: string): Section {
  const all = sections(body);
  const wanted = plain(asked);
  const number = wanted.match(/^(\d{1,2}(?:\.\d{1,2})*)\.?$/)?.[1] ?? wanted.match(NUMBERED)?.[1];
  const name = wanted.replace(NUMBERED, '');
  const listed = `Seções: ${all.map((item) => `${item.number} ${item.title}`).join('; ') || 'nenhuma'}.`;
  const sameName = all.filter((item) => plain(item.title) === wanted || plain(item.title) === name);
  const [first, ...others] = sameName.length > 1 ? sameName.filter((item) => item.number === number) : sameName;
  if (first && others.length === 0) return first;
  if (sameName.length > 1) throw new EditProblem(`Há mais de uma seção “${asked}”. Diga o número dela. ${listed}`);
  // Só o número. Com nome que não confere, o número pode ser de antes de outra mudança.
  const byNumber = wanted === number ? all.find((item) => item.number === number) : undefined;
  if (byNumber) return byNumber;
  throw new EditProblem(`Não existe a seção “${asked}”. ${listed}`);
}

export function readSection(body: string, asked: string): { text: string } | { problem: string } {
  try {
    const { start, end } = findSection(body, asked);
    return { text: body.slice(start, end).trim() };
  } catch (error) {
    if (error instanceof EditProblem) return { problem: error.message };
    throw error;
  }
}

export const EDIT_ACTIONS = ['replace_text', 'replace_section', 'insert_section', 'delete_section'] as const;
type EditAction = (typeof EDIT_ACTIONS)[number];

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Onde o trecho está. O modelo costuma errar só nos espaços e nas quebras de linha. */
function places(body: string, passage: string): Array<[from: number, to: number]> {
  const exact: Array<[number, number]> = [];
  for (let at = body.indexOf(passage); at >= 0; at = body.indexOf(passage, at + passage.length)) exact.push([at, at + passage.length]);
  if (exact.length > 0) return exact;
  const loose = new RegExp(passage.trim().split(/\s+/).map(escaped).join('\\s+'), 'g');
  return [...body.matchAll(loose)].map((match) => [match.index, match.index + match[0].length]);
}

/** Junta os pedaços com uma linha em branco entre eles, sem mexer em nenhum. */
const joined = (before: string, middle: string, after: string) => {
  const gap = (left: string, right: string) => (!left || !right ? '' : '\n'.repeat(Math.max(0, 2 - left.match(/\n*$/)![0].length - right.match(/^\n*/)![0].length)));
  const start = before + gap(before, middle) + middle;
  return start + gap(start, after) + after;
};

const short = (text: string) => (text.length > 60 ? `${text.slice(0, 57).trimEnd()}…` : text);

function apply(body: string, raw: Record<string, unknown>): { body: string; change: string } {
  const read = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string).replace(/\r\n?/g, '\n') : '');
  const action = raw.action as EditAction;
  const text = read('text').trim();
  const asked = read('section').trim();
  switch (action) {
    case 'replace_text': {
      const passage = read('find');
      if (!passage.trim()) throw new EditProblem('Falta `find`: o trecho atual, copiado de read_report.');
      const found = places(body, passage);
      if (found.length === 0) throw new EditProblem(`O trecho “${short(passage.trim())}” não está no relatório. Leia a seção com read_report e copie igual.`);
      if (found.length > 1 && raw.all !== true) {
        throw new EditProblem(`O trecho “${short(passage.trim())}” aparece ${found.length} vezes. Copie um pedaço maior, ou mande all: true para trocar todos.`);
      }
      const next = read('text');
      const names = sections(body);
      const home = names.findLast((item) => item.start <= found[0]![0]);
      return {
        body: found.reduceRight((all, [from, to]) => all.slice(0, from) + next + all.slice(to), body),
        change: found.length > 1 ? `“${short(passage.trim())}” trocado em ${found.length} pontos` : `Trecho ${next.trim() ? 'alterado' : 'retirado'}${home ? ` em “${home.title}”` : ''}`,
      };
    }
    case 'replace_section': {
      const section = findSection(body, asked);
      if (!text) throw new EditProblem('Falta `text`: o novo conteúdo da seção. Para tirá-la, use delete_section.');
      // Sem o título no texto, fica o que já estava.
      const own = text.match(HEADING) && new RegExp(`^#{1,${section.level}}\\s`).test(text);
      const heading = own ? '' : `${body.slice(section.start, section.content)}\n\n`;
      return { body: joined(body.slice(0, section.start), heading + text, body.slice(section.end)), change: `“${section.title}” reescrita` };
    }
    case 'insert_section': {
      if (!HEADING.test(text.split('\n')[0]!)) throw new EditProblem('Em insert_section, `text` começa pelo título da seção nova, com "## " ou "### ".');
      const title = plainText(text.split('\n')[0]!.replace(/^\s*#+\s+/, ''));
      const at = asked ? findSection(body, asked).end : body.length;
      return { body: joined(body.slice(0, at), text, body.slice(at)), change: `“${title}” acrescentada` };
    }
    case 'delete_section': {
      const section = findSection(body, asked);
      return { body: joined(body.slice(0, section.start), '', body.slice(section.end)).trimEnd(), change: `“${section.title}” retirada` };
    }
    default:
      throw new EditProblem(`Ação desconhecida. Use ${EDIT_ACTIONS.join(', ')}.`);
  }
}

/** Todas as mudanças ou nenhuma: meia edição deixaria o documento incoerente. */
export function applyEdits(body: string, edits: unknown): { body: string; changes: string[] } | { problem: string } {
  const list = (Array.isArray(edits) ? edits : [edits]).filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
  let current = body;
  const changes: string[] = [];
  for (const [i, edit] of list.entries()) {
    try {
      const done = apply(current, edit);
      current = done.body;
      if (!changes.includes(done.change)) changes.push(done.change);
    } catch (error) {
      if (error instanceof EditProblem) return { problem: `${list.length > 1 ? `Mudança ${i + 1} de ${list.length}: ` : ''}${error.message} Nada foi alterado.` };
      throw error;
    }
  }
  return { body: current, changes };
}
