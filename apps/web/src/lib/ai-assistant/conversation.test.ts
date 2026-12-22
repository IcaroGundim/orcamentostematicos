import { describe, expect, it } from 'vitest';
import { defaultAssistantConfig, isAssistantEnabledAndReady, withApiKey, withAccounts, withModel } from './client-config';
import { chatHistory, noticeBefore, upcomingModel, type AssistantTurn, type ModelRef } from './conversation';
import { AiProviderError } from './providers';
import { providerErrorResponse } from './provider-response';

const ref = (id: string): ModelRef => ({ provider: 'openrouter', id, label: id.toUpperCase() });
const turn = (requested: string, answered: string | null = requested, extra: Partial<AssistantTurn> = {}): AssistantTurn => ({
  id: Math.random().toString(),
  question: `pergunta a ${requested}`,
  requested: ref(requested),
  ...(answered
    ? {
        answer: {
          content: `resposta de ${answered}`,
          trace: [],
          model: ref(answered),
          ...(answered !== requested
            ? { switched: { from: requested, to: answered, reason: 'retired' as const, free: true } }
            : {}),
        },
      }
    : {}),
  ...extra,
});

describe('conversa do assistente', () => {
  it('manda só o que foi respondido, com as dez últimas perguntas', () => {
    const failed = turn('a', null, { error: 'falhou' });
    expect(chatHistory([turn('a'), failed], 'nova').map((message) => message.content)).toEqual([
      'pergunta a a',
      'resposta de a',
      'nova',
    ]);
    // 10 trocas e a pergunta nova: abaixo do teto de 30 mensagens da rota.
    expect(chatHistory(Array.from({ length: 25 }, () => turn('a')), 'nova')).toHaveLength(21);
  });

  it('do relatório, o histórico leva só a notícia: o texto vai à parte', () => {
    const report = (title: string, body: string) => ({ title, date: '2026-12-22', formats: ['pdf' as const], body });
    const [old, latest] = [turn('a'), turn('a')];
    old.answer!.report = report('Primeiro', 'texto antigo');
    latest.answer!.report = { ...report('Segundo', 'x'.repeat(100_000)), changes: ['“Resumo” reescrita'] };
    const [, first, , second] = chatHistory([old, latest], 'mude o título').map((message) => message.content);
    expect(first).toMatch(/entregue: “Primeiro”\]$/);
    expect(first).not.toContain('texto antigo');
    expect(second).toMatch(/alterado: “Segundo”. “Resumo” reescrita\]$/);
  });

  it('avisa a troca automática uma vez, e não a cada resposta', () => {
    const turns = [turn('a'), turn('a', 'b'), turn('a', 'b'), turn('a', null)];
    expect(turns.map((_, index) => noticeBefore(turns, index)?.kind ?? null)).toEqual([null, 'auto', null, null]);
    expect(upcomingModel(turns.slice(0, 3), ref('a'))).toBeNull();
  });

  it('avisa a troca automática já na primeira pergunta', () => {
    expect(noticeBefore([turn('a', 'b')], 0)).toMatchObject({ kind: 'auto', change: { from: 'a', to: 'b' } });
  });

  it('avisa a troca feita pela pessoa, antes e depois de perguntar', () => {
    expect(upcomingModel([turn('a')], ref('c'))?.id).toBe('c');
    expect(upcomingModel([turn('a')], ref('a'))).toBeNull();
    expect(upcomingModel([], ref('c'))).toBeNull();
    expect(noticeBefore([turn('a'), turn('c', null)], 1)).toEqual({ kind: 'manual', to: 'C' });
  });

  it('refazer com outro modelo não muda o modelo em uso', () => {
    const turns = [turn('a'), turn('opus')];
    expect(noticeBefore(turns, 1)).toEqual({ kind: 'manual', to: 'OPUS' });
    expect(upcomingModel(turns, ref('a'))?.id).toBe('a');
  });
});

describe('chave e modelo', () => {
  const base = { ...defaultAssistantConfig(), enabled: true };

  it('a primeira chave salva passa a responder', () => {
    const next = withApiKey(base, 'openrouter', '  chave  ');
    expect(next).toMatchObject({ activeProvider: 'openrouter', apiKeys: { openrouter: 'chave' } });
    expect(isAssistantEnabledAndReady(next)).toBe(true);
  });

  it('uma segunda chave não toma o lugar de quem já responde', () => {
    const next = withApiKey(withApiKey(base, 'openrouter', 'um'), 'anthropic', 'dois');
    expect(next.activeProvider).toBe('openrouter');
  });

  describe('assinaturas', () => {
    const fresh = defaultAssistantConfig();
    const codex = (patch = {}) => [{ agent: 'codex-cli' as const, connected: true, account: null, login: null, problem: null, ...patch }];

    it('a primeira conexão, ou a primeira chave, liga o assistente e já responde', () => {
      const connected = withAccounts(fresh, codex());
      expect(connected.activeProvider).toBe('codex-cli');
      expect(isAssistantEnabledAndReady(connected)).toBe(true);
      expect(isAssistantEnabledAndReady(withApiKey(fresh, 'openai', 'chave'))).toBe(true);
      expect(withApiKey(connected, 'openai', 'chave').activeProvider).toBe('codex-cli');
    });

    it('quem desligou continua desligado', () => {
      const off = { ...withApiKey(fresh, 'openai', 'chave'), enabled: false };
      expect(withAccounts(off, codex()).enabled).toBe(false);
      expect(withApiKey(off, 'gemini', 'outra').enabled).toBe(false);
    });

    it('sair desconecta sem escolher outra; falha na verificação não desconecta', () => {
      const connected = withAccounts(fresh, codex());
      expect(isAssistantEnabledAndReady(withAccounts(connected, codex({ connected: false })))).toBe(false);
      expect(withAccounts(connected, codex({ connected: false, problem: 'falhou' }))).toBe(connected);
      expect(withAccounts(fresh, codex({ connected: false, problem: 'falhou' }))).toBe(fresh);
    });
  });

  it('remover a chave em uso não passa para outro provedor, que pode ser pago', () => {
    const both = withApiKey(withApiKey(base, 'openrouter', 'um'), 'anthropic', 'dois');
    const next = withApiKey(both, 'openrouter', '');
    expect(next.activeProvider).toBe('openrouter');
    expect(isAssistantEnabledAndReady(next)).toBe(false);
  });

  it('escolher um modelo escolhe também o provedor', () => {
    expect(withModel(base, 'anthropic', 'claude-x')).toMatchObject({
      activeProvider: 'anthropic',
      models: { anthropic: 'claude-x', openrouter: base.models.openrouter },
    });
  });
});

describe('erro do provedor', () => {
  it('chave de IA recusada não responde 401, que encerraria a sessão da pessoa', async () => {
    const response = providerErrorResponse(new AiProviderError('openai', 401, 'Chave inválida'));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ message: 'Chave inválida', statusCode: 422 });
    expect(providerErrorResponse(new AiProviderError('openai', 429, 'x')).status).toBe(429);
  });
});
