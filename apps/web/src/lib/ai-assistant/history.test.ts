import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantTurn } from './conversation';
import { conversationBody, periodOf, reopenTurns, saveMark, searchConversations } from './history';

type Row = { id: string; userId: string; questions: string[]; turns: unknown; updatedAt: Date };
const { rows, session } = vi.hoisted(() => ({ rows: [] as Row[], session: { user: null as null | { id: string; role: string } } }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth-server', async () => {
  const { NextResponse } = await import('next/server');
  const reply = (status: number) => (message: string) => NextResponse.json({ message }, { status });
  return {
    getAuthUser: async () => session.user,
    requireRoles: (user: { role: string } | null, role: string) => (!user ? reply(401)('') : user.role === role ? null : reply(403)('')),
    ok: (data: unknown) => NextResponse.json(data),
    badRequest: reply(400),
    notFound: reply(404),
    conflict: reply(409),
  };
});
vi.mock('@/lib/prisma', () => {
  const match = (where: Partial<Row>) => rows.filter((row) => Object.entries(where).every(([key, value]) => row[key as keyof Row] === value));
  return {
    prisma: {
      assistantConversation: {
        findMany: async ({ where }: { where: Partial<Row> }) => match(where),
        findFirst: async ({ where }: { where: Partial<Row> }) => match(where)[0] ?? null,
        updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
          const found = match(where);
          found.forEach((row) => Object.assign(row, data));
          return { count: found.length };
        },
        createMany: async ({ data }: { data: Row[] }) => {
          const added = data.filter((item) => !rows.some((row) => row.id === item.id));
          rows.push(...added);
          return { count: added.length };
        },
        deleteMany: async ({ where }: { where: Partial<Row> }) => {
          for (const row of match(where)) rows.splice(rows.indexOf(row), 1);
        },
      },
    },
  };
});

import { DELETE, GET, PUT } from '@/app/api/assistant/history/[id]/route';
import { GET as LIST } from '@/app/api/assistant/history/route';

const model = { provider: 'openai' as const, id: 'm', label: 'M' };
const turn = (id: string, question: string, extra: Partial<AssistantTurn> = {}): AssistantTurn => ({ id, question, requested: model, ...extra });
const answered = (id: string, question: string) => turn(id, question, { answer: { content: 'R$ 10', trace: [], model } });
const ID = 'conversa-0001';
const call = async (method: typeof GET, body?: unknown, id = ID) => {
  const init = body === undefined ? {} : { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) };
  const response = await method(new NextRequest('http://x/api', init), { params: Promise.resolve({ id }) });
  return { status: response.status, data: await response.json() };
};
const as = (id: string, role = 'SEPLAN_ADMIN') => (session.user = { id, role });

describe('histórico: rotas', () => {
  beforeEach(() => {
    rows.length = 0;
    as('ana');
  });

  it('grava, atualiza a mesma conversa, lista e reabre inteira', async () => {
    expect((await call(PUT, { turns: [turn('1', 'Quanto foi gasto?')] })).status).toBe(200);
    const turns = [answered('1', 'Quanto foi gasto?'), answered('2', 'E em 2025?')];
    await call(PUT, { turns });
    expect(rows).toHaveLength(1);
    expect(await (await LIST(new NextRequest('http://x/api'))).json()).toMatchObject([{ id: ID, questions: ['Quanto foi gasto?', 'E em 2025?'] }]);
    expect((await call(GET)).data.turns).toEqual(turns);
  });

  it('ninguém lê, altera nem apaga a conversa de outra pessoa', async () => {
    await call(PUT, { turns: [answered('1', 'da Ana')] });
    as('bia');
    expect((await call(GET)).status).toBe(404);
    expect((await call(PUT, { turns: [answered('1', 'da Bia')] })).status).toBe(409);
    await call(DELETE);
    expect(await (await LIST(new NextRequest('http://x/api'))).json()).toEqual([]);
    expect(rows).toMatchObject([{ userId: 'ana', questions: ['da Ana'] }]);
    as('ana');
    await call(DELETE);
    expect(rows).toEqual([]);
  });

  it('exige sessão da SEPLAN e recusa corpo inválido', async () => {
    as('rui', 'SECRETARIA_REPRESENTANTE');
    expect((await call(GET)).status).toBe(403);
    session.user = null;
    expect((await call(PUT, { turns: [turn('1', 'x')] })).status).toBe(401);
    as('ana');
    expect((await call(PUT, '{')).status).toBe(400);
    expect((await call(PUT, { turns: [] })).status).toBe(400);
    expect((await call(PUT, { turns: [turn('1', 'x')] }, '../x')).status).toBe(400);
    await call(PUT, { turns: [answered('1', 'a\0b')] });
    expect(rows[0]!.questions).toEqual(['ab']);
  });
});

describe('histórico: regras', () => {
  it('guarda o que a tela precisa e não aceita resposta malformada', () => {
    const full = answered('1', 'x');
    full.answer!.trace = [{ name: 'a', label: 'A', args: { b: 1 } } as never];
    expect(conversationBody.parse({ turns: [full] }).turns[0]).toEqual(full);
    expect(conversationBody.safeParse({ turns: [{ ...full, answer: { content: 3 } }] }).success).toBe(false);
  });

  it('só grava de novo quando muda; pergunta sem resposta reabre com o motivo', () => {
    const asked = turn('1', 'x');
    expect(saveMark([asked])).not.toBe(saveMark([answered('1', 'x')]));
    expect(saveMark([asked])).toBe(saveMark([{ ...asked, work: { startedAt: 1, steps: [] } }]));
    expect(reopenTurns([answered('1', 'x'), asked]).map((item) => item.error)).toEqual([undefined, expect.stringContaining('fechada')]);
  });

  it('busca sem acento em qualquer pergunta e agrupa por dia', () => {
    const items = [{ id: 'a', questions: ['Folha', 'Evolução do ICMS'], updatedAt: '' }, { id: 'b', questions: ['Diárias'], updatedAt: '' }];
    expect(searchConversations(items, 'icms evolucao')).toEqual([{ item: items[0], shown: 'Evolução do ICMS' }]);
    expect(searchConversations(items, ' ').map((found) => found.shown)).toEqual(['Folha', 'Diárias']);
    const now = new Date(2026, 11, 22, 0, 30);
    const at = (...date: [number, number, number, number]) => periodOf(new Date(...date).toISOString(), now);
    expect([at(2026, 11, 22, 0), at(2026, 11, 21, 23), at(2026, 11, 17, 8), at(2026, 10, 3, 8)]).toEqual(['Hoje', 'Ontem', 'Últimos 7 dias', 'Novembro de 2026']);
  });
});
