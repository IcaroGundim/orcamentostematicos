import { describe, expect, it } from 'vitest';
import { hasReliableAdjudication, type ProcurementRecordDto } from './procurement';
import { applyCorrections, correctionsStamp, findScaleCorrections, type ScaleErrorEvidence } from './procurement-corrections';

const pool: ScaleErrorEvidence = {
  biddingYear: 2025, biddingId: '30529', biddingEstimated: 975658.95, biddingAdjudicated: 731744210,
  contractYear: 2025, contractId: '107165', contractValue: 731744210,
  contractSupplier: 'DELTA AC ARQUITETURA E CONSTRUCOES LTDA',
  noteYear: 2025, noteNumber: '6090010189', noteCommitted: 731744.21, noteCreditor: 'DELTA AC ARQUITETURA E CONSTRUCOES LTDA',
};
const record = (type: 'LICITACAO' | 'CONTRATO', externalId: string, estimatedValue: number, adjudicatedValue = 0) =>
  ({ type, year: 2025, externalId, estimatedValue, adjudicatedValue }) as ProcurementRecordDto;

describe('valor publicado mil vezes maior', () => {
  it('corrige a licitação e o contrato, e guarda o publicado e o empenho', () => {
    const corrections = findScaleCorrections([pool]);
    const correction = { published: 731744210, noteYear: 2025, noteNumber: '6090010189' };
    const [bidding, contract, other] = applyCorrections(
      [record('LICITACAO', '30529', 975658.95, 731744210), record('CONTRATO', '107165', 731744210), record('CONTRATO', '30529', 10)],
      corrections,
    );
    expect(bidding).toMatchObject({ estimatedValue: 975658.95, adjudicatedValue: 731744.21, correction });
    expect(hasReliableAdjudication(bidding!)).toBe(true);
    expect(contract).toMatchObject({ estimatedValue: 731744.21, correction });
    expect(other).toEqual(record('CONTRATO', '30529', 10));
    expect(correctionsStamp(corrections)).not.toBe(correctionsStamp(findScaleCorrections([])));
  });

  it.each<[string, Partial<ScaleErrorEvidence>]>([
    ['licitação dentro da escala: o empenho parcial é coincidência', { biddingEstimated: 700000000 }],
    ['contrato diferente do adjudicado', { biddingAdjudicated: 731744211 }],
    ['empenho que não é o milésimo exato', { noteCommitted: 731744.22 }],
    ['empenho de outro fornecedor', { noteCreditor: 'OUTRA CONSTRUTORA LTDA' }],
    ['sem fornecedor no contrato', { contractSupplier: null }],
    ['corrigido longe do estimado', { biddingEstimated: 100000 }],
    ['corrigido muito abaixo do estimado', { biddingEstimated: 5000000 }],
  ])('não corrige: %s', (_, change) => {
    expect(findScaleCorrections([{ ...pool, ...change }]).size).toBe(0);
  });
});
