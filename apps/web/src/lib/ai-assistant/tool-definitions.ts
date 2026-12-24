/**
 * Consultas que o modelo pode pedir (puro: só nomes, descrições e parâmetros).
 *
 * Todas as definições vão em toda chamada ao provedor, então são poucas consultas com
 * bons filtros, e não uma por pergunta. A execução está em `budget-tools.ts`.
 */

import { CREDITOR_GROUPS, CREDITOR_SITUATIONS, CREDITOR_SORTS, NOTE_STAGES } from '@/lib/expense-notes';
import { PROCUREMENT_SITUATIONS, PROCUREMENT_TYPES } from '@/lib/procurement';
import { SUPPLIER_SORTS } from '@/lib/procurement-suppliers';
import { REVENUE_CATEGORIES } from '@/lib/revenue';
import { CHART_TOOL } from './chart-book';
import { PALETTE_IDS } from './chart-colors';
import { CHART_KINDS, VALUE_FORMATS } from './chart-spec';
import {
  CONTRACT_TYPES,
  MOVEMENT_GROUPS,
  PAYROLL_GROUPS,
  PAYROLL_SORTS,
  PAYROLL_TYPES,
  PENSION_SEGMENTS,
  POWERS_GROUPS,
  POWER_CODES,
  SITUATIONS,
} from './payroll-options';
import { EDIT_ACTIONS } from './report-edit';
import { REPORT_EDIT_TOOL, REPORT_FORMATS, REPORT_READ_TOOL, REPORT_TOOL } from './report-format';
import { EXECUTION_DIMENSIONS, EXECUTION_SORTS } from './execution-query';
import type { AssistantToolDefinition, JsonSchemaProperty } from './types';

const text = (description: string): JsonSchemaProperty => ({ type: 'string', description });
const integer = (description: string): JsonSchemaProperty => ({ type: 'integer', description });
const flag = (description: string): JsonSchemaProperty => ({ type: 'boolean', description });
const choice = (values: readonly string[], description: string): JsonSchemaProperty => ({
  type: 'string',
  description,
  enum: [...values],
});

const THEMES = ['OCAD', 'OSG', 'CLIMATICO'] as const;
const YEAR = integer('Exercício. Omitido: o exercício aberto na tela.');
const ORGANIZATION = text('Órgão por código, sigla ou nome (ex.: "721", "SESACRE", "educação").');
const ORDER = choice(['desc', 'asc'], 'Maior primeiro (desc, padrão) ou menor primeiro (asc).');
const PAGE = integer('Página da lista (padrão 1).');
const SEARCH_HINT =
  'Todos os termos precisam aparecer; ignora acento e plural. Separe sinônimos com "|" (ex.: "merenda | alimentação escolar").';

const CREDITOR = text('Credor pelo CNPJ (inteiro ou os 8 primeiros dígitos) ou pelo nome. Quem recebeu diária se acha pelo nome ou pelo código "PF-…"; "PF" são as outras pessoas físicas, juntas.');
const CREDITOR_GROUP = choice(CREDITOR_GROUPS, 'Tipo de credor. FORNECEDORES = empresas e prestadores; PESSOAL = folha e encargos; TRANSFERENCIAS = municípios e convênios.');
/** Iguais a `NOTE_DIMENSIONS` e `NOTE_BALANCES`, que moram no servidor (conferido em teste). */
export const NOTE_GROUPS = ['organization', 'unit', 'creditor', 'creditorGroup', 'creditorClass', 'element', 'source', 'function', 'subfunction', 'reason', 'commitmentYear', 'year', 'month'] as const;
export const BALANCES = ['a-liquidar', 'a-pagar'] as const;

const EXECUTION_FILTERS: Record<string, JsonSchemaProperty> = {
  year: YEAR,
  organization: ORGANIZATION,
  unit: text('Unidade por nome ou "órgão/unidade" (ex.: "721/607").'),
  source: text('Fonte de recurso por código ou nome. "100" é o Tesouro (15000100); "FUNDEB" cobre todas as fontes do fundo.'),
  element: text('Elemento de despesa por código ou nome (ex.: "14", "diárias", "obras").'),
  expenseGroup: text('Grupo de despesa por código ou nome (ex.: "1" ou "pessoal"; "4" ou "investimentos").'),
  functionName: text('Função de governo por código ou nome (ex.: "12", "saúde").'),
  subfunction: text('Subfunção por código ou nome (ex.: "365", "educação infantil").'),
  theme: choice(THEMES, 'Só ações marcadas neste orçamento temático (valor inteiro, sem ponderador).'),
  amendmentsOnly: flag('Só emendas parlamentares.'),
};

export const BUDGET_ASSISTANT_TOOLS: AssistantToolDefinition[] = [
  {
    name: 'get_data_coverage',
    label: 'Dados disponíveis',
    description:
      'Diz quais bases existem, quais anos cada uma cobre e a data da última atualização: QDD (execução), receitas, folha, licitações e contratos, notas de empenho, liquidação e pagamento, entregas temáticas e ciclos. Use quando não souber se um ano ou tema existe, ou se o usuário perguntar o que você consegue consultar. Com history, traz as atualizações do QDD de um exercício e as ações marcadas que saíram dele.',
    parameters: {
      type: 'object',
      properties: { history: flag('Histórico de importação do QDD do exercício.'), year: YEAR },
    },
  },
  {
    name: 'search_all_data',
    label: 'Busca em todas as bases',
    description:
      'Procura um assunto, nome ou número em todas as bases de uma vez: órgãos e unidades, ações do QDD, fontes, elementos e funções, licitações e contratos, fornecedores, credores, notas de empenho, entregas das secretarias, receitas e folha (inclusive pessoas). Devolve quantos resultados há em cada base e os principais. É o melhor começo quando a pergunta não diz em que base está a resposta ("o que temos sobre creches?"). Depois aprofunde com a consulta da base certa; não some valores de bases diferentes.',
    parameters: {
      type: 'object',
      properties: { query: text(`Assunto, nome ou número. ${SEARCH_HINT}`), year: YEAR },
      required: ['query'],
    },
  },
  {
    name: 'query_execution',
    label: 'Execução orçamentária',
    description:
      'Soma a execução do QDD (dotação inicial, alteração, atualizada, empenhado, liquidado, pago, disponível) com qualquer combinação de filtros e agrupa por uma dimensão. Serve para totais, rankings, composição da despesa e comparação entre exercícios (compareYear). Os totais são sempre do recorte inteiro, mesmo quando a lista vem limitada. Com um órgão escolhido, traz à parte a folha dele, inclusive a paga pela SEAD.',
    parameters: {
      type: 'object',
      properties: {
        ...EXECUTION_FILTERS,
        text: text(`Texto no nome da ação, código, unidade, órgão ou função. ${SEARCH_HINT}`),
        groupBy: choice(
          EXECUTION_DIMENSIONS,
          'Agrupamento (padrão: organization). category = corrente/capital; expenseGroup = pessoal, custeio, investimentos; element = tipo de gasto; amendmentType só com emendas.',
        ),
        compareYear: integer('Outro exercício para comparar linha a linha.'),
        sortBy: choice(EXECUTION_SORTS, 'Ordenação (padrão: updatedBudget). executionPct = liquidado ÷ dotação atualizada.'),
        order: ORDER,
        minBudget: { type: 'number', description: 'Ignora linhas com dotação atualizada menor que este valor em reais (útil em rankings de percentual).' },
        limit: integer('Linhas devolvidas (padrão 15, máximo 60).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'search_budget_actions',
    label: 'Busca de ações do QDD',
    description:
      'Lista ações orçamentárias (programas, projetos, obras, emendas) com nome, órgão, unidade, função, valores e marcações temáticas. Procura no nome da ação, no código, na unidade, no órgão e na função. Use para achar "a ação de X" e obter o id para get_action_details.',
    parameters: {
      type: 'object',
      properties: {
        query: text(`O que procurar. ${SEARCH_HINT}`),
        ...EXECUTION_FILTERS,
        sortBy: choice(EXECUTION_SORTS, 'Ordenação (padrão: updatedBudget).'),
        order: ORDER,
        limit: integer('Ações devolvidas (padrão 12, máximo 40).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_action_details',
    label: 'Detalhe da ação',
    description:
      'Abre uma ação: linhas de despesa por natureza e fonte, marcações temáticas com justificativa e o que a secretaria informou nas entregas. Informe actionId (de search_budget_actions) ou o código da ação, com o órgão se o código se repetir.',
    parameters: {
      type: 'object',
      properties: {
        actionId: text('Id devolvido por search_budget_actions.'),
        actionCode: text('Código do projeto/atividade (ex.: "20490000").'),
        organization: ORGANIZATION,
        year: YEAR,
      },
    },
  },
  {
    name: 'get_budget_credits',
    label: 'Créditos adicionais',
    description:
      'Mostra como a dotação mudou desde a lei orçamentária: acréscimos, reduções e saldo por órgão, ação, fonte ou grupo de despesa, linha a linha do QDD. Acréscimos e reduções são limites inferiores (remanejamento dentro da mesma linha não aparece); só o saldo é exato.',
    parameters: {
      type: 'object',
      properties: {
        ...EXECUTION_FILTERS,
        text: text(`Texto no nome da ação. ${SEARCH_HINT}`),
        groupBy: choice(['organization', 'action', 'source', 'expenseGroup'], 'Agrupamento (padrão: organization).'),
        focus: choice(['increases', 'reductions', 'net'], 'O que ordenar: acréscimos (padrão), reduções ou saldo.'),
        limit: integer('Linhas devolvidas (padrão 12, máximo 40).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_thematic_summary',
    label: 'Orçamentos temáticos',
    description:
      'Resumo dos orçamentos temáticos com o ponderador aplicado: planejado e liquidado por tema, eixo, classificação e órgão, e a situação das entregas. OCAD = criança e adolescente; OSG = sensível ao gênero; CLIMATICO = climático. Um mesmo gasto pode estar em mais de um tema: não some os temas.',
    parameters: {
      type: 'object',
      properties: {
        year: YEAR,
        theme: choice(THEMES, 'Um tema só. Omitido: os três.'),
        organization: ORGANIZATION,
      },
    },
  },
  {
    name: 'query_deliveries',
    label: 'Entregas das secretarias',
    description:
      'Consulta o que as secretarias informaram sobre as ações temáticas: situação do preenchimento (rascunho, enviado, devolvido, aprovado), descrição do realizado, entregas por município, público atendido e comentários da SEPLAN. Só existe no exercício em que as secretarias preenchem.',
    parameters: {
      type: 'object',
      properties: {
        year: YEAR,
        query: text(`Texto na ação, na descrição ou nas entregas. ${SEARCH_HINT}`),
        theme: choice(THEMES, 'Tema.'),
        status: choice(['RASCUNHO', 'ENVIADO', 'DEVOLVIDO', 'APROVADO'], 'Situação.'),
        organization: ORGANIZATION,
        municipality: text('Município do Acre onde houve entrega.'),
        limit: integer('Registros devolvidos (padrão 10, máximo 30).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_revenue',
    label: 'Receitas do Estado',
    description:
      'Arrecadação do Estado: bruto, deduções, líquido, previsão e percentual realizado, por categoria e por mês, com a comparação contra o mesmo período do ano anterior. Com history=true devolve a série anual desde 2016. A receita não é separada por fonte nem por órgão.',
    parameters: {
      type: 'object',
      properties: {
        year: integer('Ano. Omitido: o exercício da tela, se houver receita coletada; senão o mais recente.'),
        category: choice(
          REVENUE_CATEGORIES.map((category) => category.key),
          'Uma categoria só, com a série mensal. OUTRAS_TRANSF = outras transferências correntes; INTRA = intraorçamentárias.',
        ),
        history: flag('Série anual de todos os anos, em vez de um ano.'),
      },
    },
  },
  {
    name: 'get_powers_transfer',
    label: 'Duodécimo dos Poderes',
    description:
      'Duodécimo da Assembleia, Tribunal de Justiça, Tribunal de Contas, Ministério Público e Defensoria pela regra da LDO: receita líquida de base, percentual legal, valor devido, dotação e percentual efetivo. Existe para os exercícios com regra cadastrada.',
    parameters: { type: 'object', properties: { year: YEAR } },
  },
  {
    name: 'get_payroll',
    label: 'Folha de pagamento',
    description:
      'Folha do Poder Executivo no Portal da Transparência, mês a mês, por pessoa ou somada: pessoas, vínculos, bruto, descontos, líquido, média e mediana. Filtra e agrupa por mês, órgão, lotação, situação, contrato, carreira, cargo, tipo de folha, verba (vencimento, gratificação, plantão, auxílio, desconto) e pessoa. Para o contracheque de alguém, use person com groupBy payItem; para a lista de quem recebe mais, groupBy person. Sem período, usa o mês mais recente. Para o gasto de folha no orçamento, use query_execution com o órgão.',
    parameters: {
      type: 'object',
      properties: {
        groupBy: choice(PAYROLL_GROUPS, 'Recorte. "month" dá a série mensal; "payItem" é cada verba e "payItemGroup" o tipo dela.'),
        thenBy: choice(PAYROLL_GROUPS, 'Segundo recorte, dentro do primeiro (ex.: month e organization).'),
        year: integer('Ano. Sem month: o mês mais recente dele, ou todos com groupBy month ou sumMonths.'),
        month: integer('Mês (1 a 12).'),
        sumMonths: flag('Soma todos os meses do ano (ou da base) em vez de usar só o mais recente.'),
        person: text('Pessoa pelo nome, inteiro ou em parte, ou pela matrícula. Homônimos vêm juntos: separe com groupBy person.'),
        organization: text('Órgão por sigla ou nome (ex.: "SEE", "saúde"). O código do orçamento não vale aqui.'),
        workplace: text(`Lotação: escola, hospital, setor. ${SEARCH_HINT}`),
        career: text('Carreira (ex.: "magistério", "enfermagem", "militares").'),
        position: text(`Cargo (ex.: "professor", "médico"). ${SEARCH_HINT}`),
        situation: choice(SITUATIONS, 'Ativo, aposentado (INATIVO), pensionista ou desligado no mês.'),
        contractType: choice(CONTRACT_TYPES, 'Tipo de contrato.'),
        payrollType: choice(PAYROLL_TYPES, 'Tipo de folha: NORMAL é a mensal; ADIANTAMENTO e DECIMO são do 13º.'),
        payItem: text('Verba ou desconto pelo nome (ex.: "plantão", "imposto de renda", "auxilio-saude").'),
        sortBy: choice(PAYROLL_SORTS, 'Ordem dos grupos (padrão gross).'),
        order: ORDER,
        limit: integer('Grupos devolvidos (padrão 20, máximo 120).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_payroll_movement',
    label: 'Entradas e saídas da folha',
    description:
      'Vínculos que entraram e saíram da folha do Executivo de um mês para o outro, com o saldo: contratações, desligamentos e mudanças de órgão, situação ou contrato.',
    parameters: {
      type: 'object',
      properties: {
        groupBy: choice(MOVEMENT_GROUPS, 'Recorte (padrão month).'),
        year: integer('Ano. Omitido: todos os meses.'),
        month: integer('Mês (1 a 12).'),
        organization: text('Órgão por sigla ou nome.'),
        situation: choice(SITUATIONS, 'Situação.'),
        contractType: choice(CONTRACT_TYPES, 'Tipo de contrato.'),
        limit: integer('Grupos devolvidos (padrão 60, máximo 120).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_pensions',
    label: 'Previdência na folha',
    description:
      'Previdência dos servidores do Executivo na folha normal: aposentados, pensionistas, efetivos ativos de cada fundo, benefícios pagos, contribuição descontada, abono de permanência e novas aposentadorias do mês.',
    parameters: {
      type: 'object',
      properties: {
        year: integer('Ano.'),
        month: integer('Mês (1 a 12).'),
        history: flag('Todos os meses do ano (ou da base) em vez do mais recente.'),
        segment: choice(PENSION_SEGMENTS, 'Só um grupo de segurados.'),
        groupBy: choice(['segment', 'career'], 'Por grupo de segurados (padrão) ou por carreira.'),
      },
    },
  },
  {
    name: 'get_powers_payroll',
    label: 'Folha dos outros Poderes',
    description:
      'Folha paga pela Assembleia (ALEAC), Ministério Público (MPAC), Tribunal de Contas (TCE-AC) e Tribunal de Justiça (TJAC), por pessoa ou somada: pessoas, bruto, descontos, líquido, média e mediana, por quadro, cargo, lotação, verba ou pessoa. O repasse do duodécimo está em get_powers_transfer.',
    parameters: {
      type: 'object',
      properties: {
        branch: choice(POWER_CODES, 'Órgão. Omitido: os quatro.'),
        groupBy: choice(POWERS_GROUPS, 'Recorte. "staff" separa membros, servidores e inativos.'),
        thenBy: choice(POWERS_GROUPS, 'Segundo recorte, dentro do primeiro.'),
        year: integer('Ano.'),
        month: integer('Mês (1 a 12). Omitido: o mais recente de cada órgão.'),
        sumMonths: flag('Soma todos os meses do ano (ou da base).'),
        person: text('Pessoa pelo nome, inteiro ou em parte, ou pela matrícula. Homônimos vêm juntos: separe com groupBy person.'),
        staff: text('Quadro: membros, servidores ou inativos.'),
        position: text('Cargo.'),
        workplace: text('Lotação.'),
        payItem: text('Verba pelo nome.'),
        sortBy: choice(PAYROLL_SORTS, 'Ordem dos grupos (padrão gross).'),
        limit: integer('Grupos devolvidos (padrão 20, máximo 120).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'search_procurements',
    label: 'Licitações e contratos',
    description:
      'Procura licitações, contratos, dispensas, inexigibilidades, adesões, credenciamentos e fiscais publicados no TCE-AC desde 2021, com objeto, número, valor, vigência e fornecedor, e calcula os indicadores do recorte (taxa de êxito, economia, contratação direta, vigentes, a vencer). Sem ano, procura em todos. O contrato nasce da licitação: nunca some tipos diferentes. O valor é o do contrato, não o pago.',
    parameters: {
      type: 'object',
      properties: {
        query: text(`Objeto, número, processo, órgão ou fornecedor. ${SEARCH_HINT}`),
        type: choice(PROCUREMENT_TYPES, 'Tipo de registro. Omitido: todos, menos fiscais.'),
        year: integer('Ano do processo no portal. Omitido: todos os anos.'),
        organization: ORGANIZATION,
        situation: choice(PROCUREMENT_SITUATIONS, 'Situação. VIGENTE e ENCERRADO valem para contratos e adesões; as demais, para licitações.'),
        expiringInDays: integer('Só contratos vigentes que vencem nos próximos N dias.'),
        minValue: { type: 'number', description: 'Valor mínimo em reais.' },
        maxValue: { type: 'number', description: 'Valor máximo em reais.' },
        groupBy: choice(['type', 'year', 'organization', 'modality', 'situation'], 'Quebra dos indicadores, além da lista.'),
        sortBy: choice(['value', 'start', 'end', 'relevance'], 'Ordenação (padrão: value; com expiringInDays, end).'),
        order: ORDER,
        limit: integer('Registros devolvidos (padrão 10, máximo 40).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'query_suppliers',
    label: 'Fornecedores com contrato',
    description:
      'Ranking e busca de fornecedores pelos contratos e contratações do TCE-AC, em todos os anos coletados (o que foi pago está em query_creditors): contratos, contratos vigentes, outras contratações, principal órgão e concentração nos dez maiores. O portal não publica CNPJ: grafias diferentes da mesma empresa ficam separadas.',
    parameters: {
      type: 'object',
      properties: {
        search: text(`Nome do fornecedor. ${SEARCH_HINT}`),
        organization: ORGANIZATION,
        year: integer('Ano do registro. Omitido: todos.'),
        onlyActive: flag('Só quem tem contrato vigente.'),
        sortBy: choice(SUPPLIER_SORTS, 'Ordenação (padrão: contractValue).'),
        limit: integer('Fornecedores devolvidos (padrão 10, máximo 40).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_supplier_profile',
    label: 'Perfil do fornecedor',
    description:
      'Tudo sobre um fornecedor: contratos e contratações por órgão e por ano, média por contrato e os registros mais recentes. Se o nome corresponder a mais de um, devolve os candidatos.',
    parameters: {
      type: 'object',
      properties: {
        name: text('Nome do fornecedor, de preferência como em query_suppliers.'),
        limit: integer('Registros devolvidos (padrão 12, máximo 40).'),
        page: PAGE,
      },
      required: ['name'],
    },
  },
  {
    name: 'query_creditors',
    label: 'Credores',
    description:
      'Ranking e busca de quem recebeu do Estado, pelas notas de empenho do Portal da Transparência desde 2019: empenhado, liquidado, pago, a pagar, CNPJ, principal órgão e tipo de gasto, e a comparação com o ano anterior. É a base certa para "quem mais recebeu", "quanto falta pagar" e "quanto a empresa X recebeu".',
    parameters: {
      type: 'object',
      properties: {
        search: text(`Nome ou CNPJ. ${SEARCH_HINT}`),
        year: integer('Ano do empenho. Omitido: todos.'),
        organization: ORGANIZATION,
        creditorGroup: CREDITOR_GROUP,
        element: EXECUTION_FILTERS.element!,
        situation: choice(CREDITOR_SITUATIONS, 'novos = primeiro empenho no ano; parados = sem empenho nos dois últimos anos; sem-pagamento = empenhado e nunca pago.'),
        hidePublicBodies: flag('Tira órgãos e entidades públicas.'),
        sortBy: choice(CREDITOR_SORTS, 'Ordenação (padrão: paid). payable = a pagar do ano; growth e drop = maior alta e maior queda do empenhado.'),
        limit: integer('Credores devolvidos (padrão 10, máximo 40).'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_creditor_profile',
    label: 'Perfil do credor',
    description:
      'Tudo o que o Estado empenhou, liquidou e pagou a um credor: por ano, órgão, tipo de gasto e classe, os CNPJs, as grafias do nome e os contratos do TCE-AC com o mesmo nome.',
    parameters: {
      type: 'object',
      properties: { creditor: CREDITOR, year: integer('Ano do empenho. Omitido: todos.') },
      required: ['creditor'],
    },
  },
  {
    name: 'query_expense_notes',
    label: 'Notas de empenho, liquidação e pagamento',
    description:
      'Lista ou soma as notas de despesa do Portal da Transparência desde 2019. stage escolhe o tipo: empenho (padrão; traz também o liquidado e o pago dele), liquidacao ou pagamento (cada nota com data e valor). Com groupBy, soma por mês, órgão, credor, elemento, fonte etc. Use para "o que foi pago em março", "empenhos de combustível da SESACRE", "maiores pagamentos do ano". Para abrir uma nota, passe o id a get_expense_note.',
    parameters: {
      type: 'object',
      properties: {
        stage: choice(NOTE_STAGES, 'Tipo de nota (padrão: empenho).'),
        query: text('Trecho do histórico, número da nota, credor ou CNPJ. Todos os termos precisam aparecer; ignora acento, não ignora plural: prefira o singular. Separe sinônimos com "|".'),
        year: integer('Ano da nota. Omitido: o da tela, ou todos quando houver credor, datas ou commitmentYear.'),
        allYears: flag('Procura em todos os anos (mais demorado).'),
        month: integer('Mês da nota (1 a 12).'),
        dateFrom: text('Data inicial da nota (aaaa-mm-dd).'),
        dateTo: text('Data final da nota (aaaa-mm-dd).'),
        commitmentYear: integer('Ano do empenho: com liquidacao ou pagamento, separa restos a pagar.'),
        creditor: CREDITOR,
        creditorGroup: CREDITOR_GROUP,
        organization: ORGANIZATION,
        unit: EXECUTION_FILTERS.unit!,
        element: EXECUTION_FILTERS.element!,
        source: EXECUTION_FILTERS.source!,
        functionName: EXECUTION_FILTERS.functionName!,
        subfunction: EXECUTION_FILTERS.subfunction!,
        balance: choice(BALANCES, 'Só empenhos com saldo a liquidar ou com valor liquidado a pagar.'),
        minValue: { type: 'number', description: 'Valor mínimo da nota em reais.' },
        maxValue: { type: 'number', description: 'Valor máximo da nota em reais.' },
        groupBy: choice(NOTE_GROUPS, 'Soma por esta dimensão, com as 5 maiores notas à parte. reason = motivo do empenho.'),
        sortBy: choice(['valor', 'data'], 'Ordem das notas (padrão: valor).'),
        order: ORDER,
        limit: integer('Notas (padrão 15, máximo 40) ou grupos (padrão 20, máximo 60) por página.'),
        page: PAGE,
      },
    },
  },
  {
    name: 'get_expense_note',
    label: 'Nota individual',
    description:
      'Abre uma nota pelo número e mostra o caminho inteiro: o empenho (credor, histórico completo, classificação, fonte, valor original, reforço, anulação), cada liquidação e cada pagamento com data e valor. Aceita número de empenho, de liquidação ou de pagamento.',
    parameters: {
      type: 'object',
      properties: {
        number: text('Número da nota, "número/ano" ou o id de query_expense_notes ("2026-7216070184"). O número se repete entre os anos e entre os três tipos; o id abre sempre o empenho certo.'),
        stage: choice(NOTE_STAGES, 'Tipo da nota, quando o número é de um tipo conhecido.'),
        year: integer('Ano da nota, se souber.'),
        limit: integer('Liquidações e pagamentos por página (padrão 50, máximo 80).'),
        page: PAGE,
      },
      required: ['number'],
    },
  },
  {
    name: 'get_government_structure',
    label: 'Estrutura de governo',
    description:
      'Órgãos e unidades orçamentárias de um exercício, com o tipo do órgão, as unidades remanejadas e quem executa cada unidade.',
    parameters: {
      type: 'object',
      properties: {
        year: YEAR,
        organization: ORGANIZATION,
        query: text(`Nome ou código da unidade. ${SEARCH_HINT}`),
        limit: integer('Unidades devolvidas (padrão 60, máximo 100).'),
        page: PAGE,
      },
    },
  },
  {
    name: CHART_TOOL,
    label: 'Gráfico',
    description:
      'Monta um gráfico na resposta com números que você já consultou. Devolve um marcador para pôr no texto. Não consulta dados: chame depois das consultas, e peça todos os gráficos da resposta na mesma rodada.',
    parameters: {
      type: 'object',
      properties: {
        chart: choice(
          CHART_KINDS,
          'bar = colunas: poucas categorias e toda evolução de até 6 períodos (meses, trimestres ou anos); line = evolução com mais de 6 períodos; area = evolução de um total com mais de 6 períodos; horizontal = ranking ou nomes longos; stacked = composição de vários totais; pie = partes de um todo, até 6 fatias; scatter = relação entre duas medidas; curve = curva de x e y numéricos (função matemática, projeção).',
        ),
        title: text('Título com o assunto, o recorte e o período.'),
        subtitle: text('Complemento curto do título (opcional).'),
        valueFormat: choice(VALUE_FORMATS, 'Unidade dos valores. Percentual em pontos: 45.2 para 45,2%.'),
        labels: {
          type: 'array',
          description: 'Categorias ou períodos, na ordem de leitura. Em scatter, o nome de cada ponto (opcional, só com uma série).',
          items: text('Nome da categoria.'),
        },
        series: {
          type: 'array',
          description: 'Até 12 séries. Todas na mesma unidade: medidas de escalas diferentes vão em gráficos separados.',
          items: {
            type: 'object',
            description: 'Uma série.',
            properties: {
              name: text('Nome da série, como na legenda.'),
              values: {
                type: 'array',
                description: 'Um número por item de labels, inteiro, sem arredondar e sem texto (1234567.89). null onde não há dado.',
                items: { type: 'number', description: 'Valor.' },
              },
              x: {
                type: 'array',
                description: 'Só em scatter e curve: a posição horizontal de cada valor.',
                items: { type: 'number', description: 'Posição.' },
              },
            },
            required: ['name', 'values'],
          },
        },
        xLabel: text('O que está no eixo horizontal (opcional).'),
        yLabel: text('O que está no eixo vertical (opcional).'),
        footnote: text('Fonte e data de referência dos números (ex.: "QDD 2026, acumulado até novembro").'),
        palette: choice(
          PALETTE_IDS,
          'Paleta pronta de 12 tons; completa as cores que faltarem em colors. Azuis e águas: oceano, rio, igarape, noite. Verdes: floresta, seringueira, vitoria_regia, jardim. Quentes: terra, buriti, castanha, barro, guarana, pupunha, cupuacu. Roxos e rosas: ipe, acai, orquidea, jambo, entardecer. Contrastantes: variada, vibrante, arara, tucano.',
        ),
        colors: {
          type: 'array',
          description:
            'As cores que você escolher, qualquer #rrggbb: uma por série (na pizza, por item de labels), na mesma ordem. Combine com o assunto, separe bem as vizinhas e evite tons quase brancos; o sistema ajusta a que não se distinguir.',
          items: text('Cor em #rrggbb.'),
        },
      },
      required: ['chart', 'title', 'valueFormat', 'series'],
    },
  },
  {
    name: REPORT_TOOL,
    label: 'Relatório',
    description:
      'Monta um relatório para baixar em Word e PDF. Use SOMENTE quando a pessoa pedir expressamente um relatório, documento, Word, PDF ou algo em LaTeX (o sistema compila e entrega o PDF); qualquer outra pergunta é respondida na conversa. Chame por último, depois das consultas e dos gráficos, com o texto completo. Para mudar um relatório que já existe, use edit_report.',
    parameters: {
      type: 'object',
      properties: {
        title: text('Título da capa, com o assunto e o recorte.'),
        subtitle: text('Linha de apoio da capa: exercício e data de referência dos dados (opcional).'),
        formats: {
          type: 'array',
          description: 'Só o formato pedido. Sem preferência, os dois.',
          items: choice(REPORT_FORMATS, 'Formato.'),
        },
        body: text(
          'O relatório inteiro em Markdown: "## " nas seções e "### " nas subseções, sem numerar (o sistema numera e faz a capa e o sumário), sem repetir o título. Parágrafos, listas, tabelas de até 9 colunas, fórmulas em \\( \\) ou $$ $$, e o marcador de cada gráfico, como [[grafico:1]], sozinho numa linha.',
        ),
      },
      required: ['title', 'body'],
    },
  },
  {
    name: REPORT_READ_TOOL,
    label: 'Leitura do relatório',
    description:
      'O texto atual do relatório aberto na conversa, em Markdown, com um marcador [[grafico:N]] no lugar de cada gráfico. Use antes de edit_report, para copiar os trechos como estão.',
    parameters: {
      type: 'object',
      properties: {
        section: text('Só uma seção, pelo título ou número (ex.: "2.1"). Omitido: o relatório inteiro.'),
        part: integer('Parte do texto, quando ele vier dividido.'),
      },
    },
  },
  {
    name: REPORT_EDIT_TOOL,
    label: 'Edição do relatório',
    description:
      'Muda trechos do relatório aberto na conversa e entrega a versão nova em PDF e Word. O que não for citado fica idêntico: nunca reenvie o texto inteiro. Mande todas as mudanças numa chamada só; elas valem na ordem, e se uma falhar nenhuma é feita.',
    parameters: {
      type: 'object',
      properties: {
        edits: {
          type: 'array',
          description: 'As mudanças, na ordem.',
          items: {
            type: 'object',
            description: 'Uma mudança.',
            properties: {
              action: choice(
                EDIT_ACTIONS,
                'replace_text = troca o trecho find por text (vazio apaga); replace_section = reescreve o conteúdo de section, subseções inclusive; insert_section = acrescenta uma seção depois de section, ou no fim; delete_section = tira a seção. Para uma palavra, número, frase ou gráfico, prefira replace_text.',
              ),
              section: text('Seção, pelo título ou número. Em insert_section, a que vem antes da nova.'),
              find: text('Só em replace_text: o trecho atual, copiado de read_report, longo o bastante para ser único.'),
              all: flag('Só em replace_text: troca todas as ocorrências.'),
              text: text('O texto novo, em Markdown. Em insert_section, começa pelo título ("## " ou "### ").'),
            },
            required: ['action'],
          },
        },
        title: text('Novo título da capa, se for mudar.'),
        subtitle: text('Nova linha de apoio da capa, se for mudar.'),
        formats: { type: 'array', description: 'Formato a acrescentar, se pedirem.', items: choice(REPORT_FORMATS, 'Formato.') },
      },
    },
  },
];
