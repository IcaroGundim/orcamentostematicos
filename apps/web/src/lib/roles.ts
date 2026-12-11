import type { UserRole } from '@/types/domain';

/**
 * Predicados e listas de autorização por papel.
 *
 * Módulo puro de propósito: `store.ts` é `server-only` e carrega o Prisma, então
 * regra de papel que morasse lá não poderia ser testada isoladamente. Aqui elas
 * ficam sem I/O, cobertas por `roles.test.ts`.
 */

/**
 * Papéis do fluxo de curadoria e validação.
 *
 * As rotas desse fluxo listam os papéis explicitamente em vez de aceitar
 * "qualquer autenticado". Com a entrada do ORCAMENTO_VISUALIZADOR — que só deve
 * enxergar /orcamento — o padrão aberto passaria a entregar curadoria, ciclos e
 * validações a quem não participa delas.
 */
export const CURATION_ROLES = ['SEPLAN_ADMIN', 'SECRETARIA_REPRESENTANTE'] as const;

/**
 * Papéis que a SEPLAN pode atribuir a um usuário. Mora aqui, e não em cada rota,
 * porque criação e edição de usuário validavam a mesma lista em arquivos
 * separados — duas cópias que já nasceram prontas para divergir.
 */
export const ASSIGNABLE_ROLES: UserRole[] = [
  'SEPLAN_ADMIN',
  'SECRETARIA_REPRESENTANTE',
  'ORCAMENTO_VISUALIZADOR',
];

/**
 * Papéis que leem a execução orçamentária do estado inteiro, sem recorte por
 * executor.
 *
 * Deliberadamente SEPARADO de `getAllowedUnits` (`store.ts`): fosse o
 * visualizador tratado como irrestrito lá dentro, `listValidations` e
 * `getSummary` — que compartilham aquele escopo — abririam junto, e ele veria a
 * curadoria de todas as secretarias. O escopo global vale só para a execução,
 * que é o que `/orcamento` mostra.
 */
export function hasGlobalExecutionScope(user: { role: string }): boolean {
  return user.role === 'SEPLAN_ADMIN' || user.role === 'ORCAMENTO_VISUALIZADOR';
}

/**
 * Tela inicial de cada papel.
 *
 * Centralizado porque o redirecionamento aparece em quatro pontos — o login e as
 * guardas de `/seplan`, `/secretaria` e `/orcamento`. Com dois papéis, cada um
 * podia mandar "o resto" para a outra tela; com três, uma cópia esquecida manda o
 * usuário para uma tela cuja guarda o devolve, e ele fica em pingue-pongue entre
 * rotas sem nunca ver conteúdo.
 */
export function homeRouteForRole(role: UserRole | string): string {
  if (role === 'SEPLAN_ADMIN') return '/seplan';
  if (role === 'ORCAMENTO_VISUALIZADOR') return '/orcamento';
  return '/secretaria';
}
