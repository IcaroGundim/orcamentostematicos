import { describe, expect, it } from 'vitest';
import {
  ASSIGNABLE_ROLES,
  CURATION_ROLES,
  hasGlobalExecutionScope,
  homeRouteForRole,
} from './roles';

describe('escopo de execução', () => {
  it('dá escopo global à SEPLAN e ao visualizador de orçamento', () => {
    expect(hasGlobalExecutionScope({ role: 'SEPLAN_ADMIN' })).toBe(true);
    expect(hasGlobalExecutionScope({ role: 'ORCAMENTO_VISUALIZADOR' })).toBe(true);
  });

  it('nega escopo global ao representante de secretaria', () => {
    expect(hasGlobalExecutionScope({ role: 'SECRETARIA_REPRESENTANTE' })).toBe(false);
  });

  it('nega escopo global a papel desconhecido', () => {
    expect(hasGlobalExecutionScope({ role: 'PAPEL_NOVO' })).toBe(false);
  });
});

describe('papéis da curadoria', () => {
  it('não inclui o visualizador de orçamento', () => {
    // O visualizador só abre /orcamento: entrar aqui abriria curadoria, ciclos e
    // validações de todas as secretarias para ele.
    expect(CURATION_ROLES).not.toContain('ORCAMENTO_VISUALIZADOR');
  });

  it('cobre os dois papéis que participam do fluxo', () => {
    expect(CURATION_ROLES).toEqual(['SEPLAN_ADMIN', 'SECRETARIA_REPRESENTANTE']);
  });
});

describe('papéis atribuíveis', () => {
  it('permite à SEPLAN criar os três papéis', () => {
    expect(ASSIGNABLE_ROLES).toEqual([
      'SEPLAN_ADMIN',
      'SECRETARIA_REPRESENTANTE',
      'ORCAMENTO_VISUALIZADOR',
    ]);
  });
});

describe('tela inicial por papel', () => {
  it('leva cada papel à sua própria tela', () => {
    expect(homeRouteForRole('SEPLAN_ADMIN')).toBe('/seplan');
    expect(homeRouteForRole('SECRETARIA_REPRESENTANTE')).toBe('/secretaria');
    expect(homeRouteForRole('ORCAMENTO_VISUALIZADOR')).toBe('/orcamento');
  });

  it('manda a tela inicial de cada papel para uma rota que ele pode abrir', () => {
    // Guarda contra pingue-pongue: se a tela inicial de um papel fosse uma rota
    // que sua própria guarda recusa, o usuário nunca veria conteúdo.
    const guardas: Record<string, (role: string) => boolean> = {
      '/seplan': (role) => role === 'SEPLAN_ADMIN',
      '/secretaria': (role) => role === 'SECRETARIA_REPRESENTANTE',
      '/orcamento': hasGlobalExecutionScopeByRole,
    };
    for (const role of ASSIGNABLE_ROLES) {
      const destino = homeRouteForRole(role);
      expect(guardas[destino]?.(role), `${role} → ${destino}`).toBe(true);
    }
  });
});

function hasGlobalExecutionScopeByRole(role: string) {
  return hasGlobalExecutionScope({ role });
}
