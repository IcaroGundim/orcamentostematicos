import type { Metadata } from '@/types/domain';

/** Eixos e classificações de cada orçamento temático, com os rótulos das telas. */
export const THEME_AXES: Metadata['axes'] = {
  OCAD: [
    { value: 'EDUCACAO', label: 'Educação' },
    { value: 'SAUDE', label: 'Saúde' },
    { value: 'ASSISTENCIA_SOCIAL', label: 'Assistência Social' },
  ],
  OSG: [
    { value: 'ASSISTENCIA_SOCIAL_DIREITOS_HUMANOS', label: 'Assistência Social e Direitos Humanos' },
    { value: 'EDUCACAO', label: 'Educação' },
    { value: 'SAUDE', label: 'Saúde' },
    { value: 'SEGURANCA', label: 'Segurança' },
    { value: 'ECONOMICO', label: 'Econômico' },
    { value: 'GOVERNANCA', label: 'Governança' },
  ],
  CLIMATICO: [
    { value: 'DESENVOLVIMENTO_SUSTENTAVEL_BIOECONOMIA', label: 'Desenvolvimento sustentável e bioeconomia' },
    { value: 'MITIGACAO', label: 'Mitigação das mudanças climáticas' },
    { value: 'ADAPTACAO', label: 'Adaptação climática' },
    { value: 'JUSTICA_CLIMATICA_INCLUSAO_SOCIAL', label: 'Justiça climática e inclusão social' },
    { value: 'GOVERNANCA_AMBIENTAL_TRANSPARENCIA', label: 'Governança ambiental e transparência' },
    { value: 'EDUCACAO_AMBIENTAL_INOVACAO', label: 'Educação ambiental e inovação' },
    { value: 'GESTAO_RISCOS_PROTECAO_CIVIL', label: 'Gestão de riscos e proteção civil' },
  ],
};

export const THEME_CLASSIFICATIONS: Metadata['classifications'] = {
  OCAD: [
    { value: 'EXCLUSIVO', label: 'Exclusivo' },
    { value: 'NAO_EXCLUSIVO', label: 'Não exclusivo' },
  ],
  OSG: [
    { value: 'CATEGORIA_1', label: 'Categoria 1 - Exclusivo para mulheres' },
    { value: 'CATEGORIA_2', label: 'Categoria 2 - Não exclusivo (Previsto no PPA)' },
    { value: 'CATEGORIA_3', label: 'Categoria 3 - Não exclusivo (Não previsto no PPA)' },
  ],
  CLIMATICO: [
    { value: 'EXCLUSIVA', label: 'Exclusiva' },
    { value: 'INDIRETA', label: 'Não Exclusivo' },
  ],
};
