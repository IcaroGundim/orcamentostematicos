/**
 * Sigla do órgão para exibição compacta (ex: na coluna "Órgão" da Visão Geral).
 *
 * A maioria dos órgãos já traz a sigla no fim do nome cadastrado, após " - "
 * (ex: "SECRETARIA DE ESTADO DE PLANEJAMENTO - SEPLAN" → "SEPLAN"), então a
 * sigla é extraída de lá. Os órgãos abaixo não têm a sigla extraível do nome
 * (poderes/órgãos de controle sem sigla na base, ou cadastro sem o separador)
 * e por isso têm a sigla definida explicitamente.
 */
const ACRONYM_OVERRIDES: Record<string, string> = {
  '101': 'ALEAC',
  '102': 'TCE',
  '203': 'TJAC',
  '304': 'MPAC',
  '305': 'DPE',
  '444': 'REPAC',
  '446': 'SECC',
  '447': 'CASMIL',
  '448': 'CGE',
  // Código da representação em Brasília até 2023; depois passou a 444.
  '449': 'REPAC',
  '450': 'GABVICE',
  '452': 'CEPDEC',
  // Cadastrado sem o separador " - ", mas a sigla aparece no fim do nome.
  '720': 'SEMA',
  // Só em 2019, ano da reforma administrativa.
  '758': 'PCAC',
  '854': 'SEINFRA',
  '859': 'SEET',
  '860': 'SEASDHM',
};

/**
 * Retorna a sigla do órgão. Usa o override quando definido; caso contrário,
 * extrai o trecho após o último " - " do nome (em CAIXA ALTA e curto). Se não
 * for possível derivar, retorna o próprio código como identificador.
 */
export function organizationAcronym(code: string, name: string): string {
  const override = ACRONYM_OVERRIDES[code];
  if (override) return override;

  const parts = name.split(' - ');
  if (parts.length > 1) {
    const last = parts[parts.length - 1].trim().replace(/\.$/, '');
    if (last && last.length <= 12 && last === last.toUpperCase()) return last;
  }

  // Nomes de 2019 a 2022: "…TURISMO- SEET", "…SOCIAL-SEDS", "… - SEPLAG.", "…URBANO SEINFRA".
  const glued = name.trim().match(/(?:-\s*([A-Z]{3,12})|\s(SEINFRA))\.?$/);
  return glued?.[1] ?? glued?.[2] ?? (code === '714' ? 'SEAD' : code);
}
