/** As versões de um documento dentro da conversa (puro). */

import type { AssistantTurn } from './conversation';
import type { Report } from './report-format';

export interface ReportVersion {
  /** A resposta que entregou esta versão. */
  turn: string;
  report: Report;
}

const all = (turns: readonly AssistantTurn[]): ReportVersion[] =>
  // Os primeiros relatórios não têm identificação: vale a da resposta.
  turns.flatMap(({ id, answer }) => (answer?.report ? [{ turn: id, report: answer.report.id ? answer.report : { ...answer.report, id } }] : []));

/** Todas as versões do documento entregue em `turn`, da primeira à mais nova. */
export function versionsOf(turns: readonly AssistantTurn[], turn: string | null): ReportVersion[] {
  const list = all(turns);
  const id = list.find((item) => item.turn === turn)?.report.id;
  return id ? list.filter((item) => item.report.id === id) : [];
}

/** O relatório sobre o qual valem as mudanças pedidas: o que está aberto na tela; sem nenhum, o mais recente. */
export function reportToEdit(history: readonly AssistantTurn[], open: string | null): Report | undefined {
  const list = all(history);
  return (list.find((item) => item.turn === open) ?? list.at(-1))?.report;
}
