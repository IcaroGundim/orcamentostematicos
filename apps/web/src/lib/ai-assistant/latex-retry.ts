import type { RunHarnessResult } from './harness';
import { DELIVER_NOTE, NOT_DELIVERED, wantsSource, withoutLatex } from './latex-guard';
import type { Report } from './report-format';
import type { ReportBook } from './report-spec';
import type { AssistantProgressEvent, ChatTurnMessage } from './types';

type Progress = (event: AssistantProgressEvent) => void;

const MAX_ANSWER_CHARS = 60_000;

/** Responde uma vez; se o modelo escreveu o documento em código, manda-o entregar o arquivo. Vale para chave e assinatura. */
export async function answerWithoutLatex({ messages, reports, run, onProgress, signal }: {
  messages: ChatTurnMessage[];
  reports: Pick<ReportBook, 'finish'>;
  run: (messages: ChatTurnMessage[], onProgress: Progress) => Promise<RunHarnessResult>;
  onProgress: Progress;
  signal?: AbortSignal;
}): Promise<RunHarnessResult & { report?: Report }> {
  const first = await run(messages, onProgress);
  const answer = reports.finish(first.reply);
  if (wantsSource(messages.at(-1)!.content)) return { ...first, ...answer };
  const clean = withoutLatex(answer.reply);
  if (!clean.removed || answer.report) return { ...first, ...answer, reply: clean.text || 'O relatório está pronto para baixar.' };

  let again: RunHarnessResult;
  try {
    again = await run(
      [...messages, { role: 'assistant', content: first.reply.slice(0, MAX_ANSWER_CHARS) }, { role: 'user', content: DELIVER_NOTE }],
      // As etapas da segunda vez não podem tomar o lugar das primeiras.
      (event) => onProgress('id' in event ? { ...event, id: `r-${event.id}` } : event),
    );
  } catch (error) {
    signal?.throwIfAborted();
    console.error('[assistant] o documento em LaTeX não foi refeito:', error instanceof Error ? error.message : 'erro');
    // Pode ter caído depois de entregar o documento, só faltando a frase final.
    const { report } = reports.finish('');
    return { ...first, report, reply: report ? 'O relatório está pronto para baixar.' : `${clean.text}\n\n${NOT_DELIVERED}`.trim() };
  }
  const second = reports.finish(again.reply);
  const text = withoutLatex(second.reply).text;
  return {
    ...again,
    switchedBecause: again.switchedBecause ?? first.switchedBecause,
    toolTrace: [...first.toolTrace, ...again.toolTrace],
    usage: { inputTokens: first.usage.inputTokens + again.usage.inputTokens, outputTokens: first.usage.outputTokens + again.usage.outputTokens },
    report: second.report,
    reply: second.report ? text || 'O relatório está pronto para baixar.' : `${text}\n\n${NOT_DELIVERED}`.trim(),
  };
}
