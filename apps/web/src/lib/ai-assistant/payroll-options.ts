/** Recortes e filtros da folha que o modelo pode pedir (puro). */

export const PAYROLL_GROUPS = [
  'month', 'organization', 'workplace', 'situation', 'contractType', 'career', 'position', 'payrollType', 'payItem', 'payItemGroup', 'person',
] as const;
export const POWERS_GROUPS = ['branch', 'month', 'staff', 'position', 'workplace', 'payItem', 'payItemGroup', 'person'] as const;
export const PAYROLL_SORTS = ['gross', 'deductions', 'people', 'average'] as const;
export const SITUATIONS = ['ATIVO', 'INATIVO', 'PENSIONISTA', 'EXONERADO/RESCISO'] as const;
export const CONTRACT_TYPES = [
  'EFETIVO', 'TEMPORÁRIO', 'COMISSÃO', 'EFETIVO/COMISSÃO', 'CONTRATO CLT', 'ELETIVO', 'ESTAGIÁRIO', 'PENSIONISTA',
] as const;
export const PAYROLL_TYPES = ['NORMAL', 'ADIANTAMENTO', 'DECIMO', 'COMPLEMENTAR', 'RESCISAO', 'OUTRA'] as const;
export const MOVEMENT_GROUPS = ['month', 'organization', 'situation', 'contractType'] as const;
export const POWER_CODES = ['ALEAC', 'MPAC', 'TCE-AC', 'TJAC'] as const;


export const SEGMENTS: Record<string, string> = {
  aposentado: 'Aposentados (ACREPREVID)',
  pensao: 'Pensionistas (ACREPREVID)',
  tesouro: 'Pensões e proventos especiais pagos pelo Tesouro',
  reparticao: 'Efetivos ativos no Fundo em Repartição',
  capitalizacao: 'Efetivos ativos no Fundo em Capitalização',
  sem_data: 'Efetivos ativos sem data de admissão',
};
export const PENSION_SEGMENTS = Object.keys(SEGMENTS);
