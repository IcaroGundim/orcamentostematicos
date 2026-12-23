/**
 * Correção de valores que o TCE-AC publica multiplicados por mil (contrato, seção 6.10).
 *
 * O caso que motivou a regra: a piscina do 5º Batalhão dos Bombeiros (Licitação 016/2025 e
 * Contrato 033/2025) sai no portal por R$ 731.744.210,00 e foi empenhada por R$ 731.744,21.
 * Nada é fixo no código: se o portal corrigir o valor, a correção deixa de valer sozinha.
 */
import { matchContractSuppliers } from '@/lib/expense-notes';
import { ADJUDICATION_OUTLIER_FACTOR, type ProcurementRecordDto } from '@/lib/procurement';
import { supplierKey } from '@/lib/procurement-suppliers';

/** Vírgula deslocada três casas: o único erro de escala tratado. */
export const SCALE_ERROR_FACTOR = 1000;

/** Licitação, contrato e empenho do mesmo órgão, como a consulta os encontra. */
export interface ScaleErrorEvidence {
  biddingYear: number;
  biddingId: string;
  biddingEstimated: number;
  biddingAdjudicated: number;
  contractYear: number;
  contractId: string;
  contractValue: number;
  contractSupplier: string | null;
  noteYear: number;
  noteNumber: string;
  noteCommitted: number;
  noteCreditor: string | null;
}

export interface ValueCorrection {
  /** Valor como está no portal. */
  published: number;
  /** Empenho que comprova o valor usado. */
  noteYear: number;
  noteNumber: string;
}

/** Chave tipo|ano|id do portal → valor certo e a prova. */
export type ProcurementCorrections = ReadonlyMap<string, ValueCorrection & { value: number }>;

const correctionKey = (type: string, year: number, externalId: string) => `${type}|${year}|${externalId}`;
const sameCents = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * Só corrige com as quatro provas juntas. O empenho sozinho não basta: um empenho parcial pode
 * ser, por acaso, o milésimo do contrato (três casos em 2024–2025, água e drones).
 * 1. a licitação publica adjudicado acima de `ADJUDICATION_OUTLIER_FACTOR` × o estimado;
 * 2. o contrato do mesmo órgão repete esse valor;
 * 3. há empenho do órgão para o mesmo fornecedor com o valor exato ÷ 1.000;
 * 4. o valor corrigido volta para perto do estimado.
 */
export function findScaleCorrections(evidence: readonly ScaleErrorEvidence[]): ProcurementCorrections {
  const out = new Map<string, ValueCorrection & { value: number }>();
  for (const item of evidence) {
    const value = Math.round((item.contractValue / SCALE_ERROR_FACTOR) * 100) / 100;
    const outOfScale = item.biddingEstimated > 0 && item.biddingAdjudicated > item.biddingEstimated * ADJUDICATION_OUTLIER_FACTOR;
    const plausible =
      value <= item.biddingEstimated * ADJUDICATION_OUTLIER_FACTOR && value * ADJUDICATION_OUTLIER_FACTOR >= item.biddingEstimated;
    if (!outOfScale || !plausible) continue;
    if (!sameCents(item.contractValue, item.biddingAdjudicated) || !sameCents(item.noteCommitted, value)) continue;
    if (!item.contractSupplier || !item.noteCreditor) continue;
    const supplier = [{ key: supplierKey(item.contractSupplier) }];
    if (matchContractSuppliers([item.noteCreditor], supplier, supplierKey).length === 0) continue;
    const correction = { value, published: item.contractValue, noteYear: item.noteYear, noteNumber: item.noteNumber };
    out.set(correctionKey('LICITACAO', item.biddingYear, item.biddingId), correction);
    out.set(correctionKey('CONTRATO', item.contractYear, item.contractId), correction);
  }
  return out;
}

/** Troca o valor nos registros comprovados e guarda o publicado em `correction`. */
export function applyCorrections(records: ProcurementRecordDto[], corrections: ProcurementCorrections): ProcurementRecordDto[] {
  if (corrections.size === 0) return records;
  return records.map((rec) => {
    const found = rec.externalId ? corrections.get(correctionKey(rec.type, rec.year, rec.externalId)) : undefined;
    if (!found) return rec;
    const { value, ...correction } = found;
    return rec.type === 'LICITACAO' ? { ...rec, adjudicatedValue: value, correction } : { ...rec, estimatedValue: value, correction };
  });
}

/** Assinatura das correções, para os caches que dependem delas. */
export function correctionsStamp(corrections: ProcurementCorrections): string {
  return [...corrections].map(([key, { value }]) => `${key}=${value}`).sort().join(',');
}
