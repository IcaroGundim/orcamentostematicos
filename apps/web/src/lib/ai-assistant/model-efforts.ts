/**
 * Esforço embutido no nome do modelo (puro). O Antigravity lista cada nível como um modelo:
 * `gemini-helium-low`, `gemini-helium-high`. Aqui eles viram um modelo só, com os níveis à parte.
 */

import type { AiModelOption, AiReasoningEffort } from './types';

export type ModelEffort = Exclude<AiReasoningEffort, 'auto'>;
export const MODEL_EFFORTS: ModelEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const SUFFIX = /-(low|medium|high|xhigh|max)$/;
export const withoutEffort = (id: string) => id.replace(SUFFIX, '');

export function groupByEffort(models: AiModelOption[]): AiModelOption[] {
  const grouped = new Map<string, AiModelOption>();
  for (const model of models) {
    const effort = SUFFIX.exec(model.id)?.[1] as ModelEffort | undefined;
    const label = model.label.replace(/\s*\((low|medium|high|x-?high|max)\)$/i, '');
    // Só quando o nome confirma: "-max" também pode fazer parte do nome de um modelo.
    if (!effort || label === model.label) {
      grouped.set(model.id, model);
      continue;
    }
    const id = withoutEffort(model.id);
    const efforts = [...(grouped.get(id)?.efforts ?? []), effort];
    grouped.set(id, { id, label, efforts: MODEL_EFFORTS.filter((level) => efforts.includes(level)) });
  }
  return [...grouped.values()];
}

/** O nível que vale neste modelo: o pedido ou, se faltar, o mais alto abaixo dele. "Padrão" é o médio. */
export function effortFor(efforts: ModelEffort[], wanted: AiReasoningEffort = 'auto'): ModelEffort {
  const limit = MODEL_EFFORTS.indexOf(wanted === 'auto' ? 'medium' : wanted);
  return efforts.filter((level) => MODEL_EFFORTS.indexOf(level) <= limit).at(-1) ?? efforts[0]!;
}
