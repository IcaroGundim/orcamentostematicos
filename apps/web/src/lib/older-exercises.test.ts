import { describe, expect, it } from 'vitest';
import type { BudgetAction } from '@/types/domain';
import { centralPayrollActionsForTargets } from './execution-monitor';
import { actionIsAmendment } from './functional-classification';
import { organizationAcronym } from './organization-acronym';

const payroll = (year: number, projectActivity: string, application: string) =>
  ({ year, organizationCode: '714', unitCode: '002', projectActivity, application }) as BudgetAction;

describe('exercícios de 2019 a 2023', () => {
  it('liga a folha centralizada ao órgão pelo código, mesmo com o nome quebrado', () => {
    const iapen = payroll(2022, '43660000', 'GESTÃO DA FOLHA DE PAGAMENTO DO INSTITUTO DE ADMINISTRAÇÃO PENITEN CIÁRIA (IAPEN)');
    expect(centralPayrollActionsForTargets([iapen], [{ organizationCode: '719', name: 'JUSTIÇA' }])).toEqual([iapen]);
    expect(centralPayrollActionsForTargets([iapen], [{ organizationCode: '721', name: 'SAÚDE' }])).toEqual([]);
  });

  it('segue a mudança de órgão da FUNTAC em 2022', () => {
    const linked = (year: number, organizationCode: string) =>
      centralPayrollActionsForTargets(
        [payroll(year, '43760000', 'GESTÃO DA FOLHA DE PAGAMENTO DA FUNTAC')],
        [{ organizationCode, name: 'ÓRGÃO QUALQUER' }],
      ).length;
    expect([linked(2021, '744'), linked(2021, '761'), linked(2022, '744'), linked(2022, '761')]).toEqual([1, 0, 0, 1]);
  });

  it('reconhece emenda pelo nome antes de 2024 e pelo código depois', () => {
    const amendment = (projectActivity: string, application: string) => actionIsAmendment({ projectActivity, application });
    expect(amendment('34415807', 'EMENDA Nº21/2022-APOIO AO SINDICATO')).toBe(true);
    expect(amendment('80280001', 'APOIO À SAÚDE')).toBe(true);
    expect(amendment('80010000', 'EMENDA Nº 1')).toBe(false);
    expect(amendment('20000000', 'APOIO A EMENDAS')).toBe(false);
  });

  it('tira a sigla dos nomes antigos', () => {
    const names: [string, string, string][] = [
      ['759', 'SECRETARIA DE ESTADO DE EMPREENDE - DORISMO E TURISMO- SEET', 'SEET'],
      ['719', 'SECRETARIA DE ESTADO DA JUSTIÇA E SEGURANÇA PÚBLICA - SEJUSP.', 'SEJUSP'],
      ['754', 'SECRETARIA DE ESTADO DE INFRAESTRU TURA E DO DESENVOL. URBANO SEINFRA', 'SEINFRA'],
      ['714', 'SECRETARIA DE ESTADO DA ADMINISTRAÇÃO', 'SEAD'],
      ['751', 'SECRETARIA DE ESTADO DE TURISMO E LAZER', '751'],
    ];
    for (const [code, name, acronym] of names) expect(organizationAcronym(code, name)).toBe(acronym);
  });
});
