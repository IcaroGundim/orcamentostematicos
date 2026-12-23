// Coleta as notas de empenho, liquidação e pagamento do Portal da Transparência do
// Estado (contrato de design, seções 6.12 e 8.2).
//
// Uso (em apps/web):
//   npm run collect:expense-notes                      (ano corrente e anterior)
//   npm run collect:expense-notes -- --desde=2019      (carga inicial: todos os anos)
//   npm run collect:expense-notes -- --ano=2024-2025
//   npm run collect:expense-notes -- --sem-detalhe     (só os empenhos: ~10 s por ano)
//   npm run collect:expense-notes -- --so-detalhe --tempo=120
//   npm run collect:expense-notes -- --pessoas-fisicas (guarda nome, CPF mascarado e histórico)
//   npm run collect:expense-notes -- --dry-run         (confere os totais, sem gravar)
//
// Fase 1, empenhos: um mês por requisição e SEM paginar. A paginação do portal não tem
// ordem estável: em páginas, 2025 veio com 1.090 empenhos repetidos e outros tantos
// faltando. O ano só é gravado se a soma bater com `/despesas/totais`.
//
// Fase 2, liquidações e pagamentos: uma consulta por empenho, só dos pendentes (total
// atual ≠ total de quando o detalhe foi lido). Pode parar a qualquer momento e continuar
// depois; a carga inicial leva horas, a rotina diária só relê o que mudou.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import {
  EXPENSE_NOTES_FIRST_YEAR,
  normalizePortalNote,
  parsePortalDate,
  parsePortalMoney,
  portalNoteId,
  sumNotes,
  totalsMatch,
} from '../src/lib/expense-notes.ts';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.resolve(webDir, '.env.local'), quiet: true });
config({ path: path.resolve(webDir, '.env'), quiet: true });

const BASE_URL = 'https://transparencia.ac.gov.br';
const USER_AGENT =
  'Mozilla/5.0 (compatible; SEPLAN-AC-OrcamentosTematicos/1.0; painel interno de transparencia)';
const MAX_TENTATIVAS = 4;
const TIMEOUT_MS = 90_000;
/** O portal devolve o mês inteiro numa resposta; o maior tem ~15 mil empenhos. */
const MONTH_LIMIT = 100_000;
/** O portal não passa de ~20 consultas por segundo; pedir mais só enfileira. */
const SESSOES = 3;
const TRABALHADORES_POR_SESSAO = 2;
const INTERVALO_MS = 50;
const LOTE_LISTA = 2_000;
const LOTE_DETALHE = 120;
const MAX_FALHAS_SEGUIDAS = 20;
/** Trava consultiva do Postgres: uma coleta por vez. */
const TRAVA = 726_354_01;

const flag = (nome) => process.argv.includes(`--${nome}`);
const arg = (nome) => {
  const achado = process.argv.find((a) => a.startsWith(`--${nome}=`));
  return achado ? achado.split('=').slice(1).join('=') : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const brl = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const falhar = (mensagem) => {
  console.error(mensagem);
  process.exit(1);
};

const DRY_RUN = flag('dry-run');
const INCLUDE_PERSONS = flag('pessoas-fisicas');
const TEMPO_MIN = arg('tempo') == null ? null : Number(arg('tempo'));
if (TEMPO_MIN != null && !(TEMPO_MIN > 0)) falhar('Use --tempo=MINUTOS.');
const prazo = TEMPO_MIN == null ? Infinity : Date.now() + TEMPO_MIN * 60_000;

function hojeRioBranco() {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Rio_Branco' }).format(new Date());
  return { ano: Number(iso.slice(0, 4)), mes: Number(iso.slice(5, 7)) };
}
const hoje = hojeRioBranco();

function anosPedidos() {
  const faixa = (inicio, fim) => {
    if (!Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 1996 || fim < inicio || fim > hoje.ano) {
      falhar(`Use --ano=AAAA, --ano=AAAA-AAAA ou --desde=AAAA (de 1996 a ${hoje.ano}).`);
    }
    return Array.from({ length: fim - inicio + 1 }, (_, i) => fim - i);
  };
  if (arg('ano') != null) {
    const [inicio, fim = inicio] = arg('ano').split('-').map(Number);
    return faixa(inicio, fim);
  }
  if (arg('desde') != null) return faixa(Number(arg('desde')), hoje.ano);
  return faixa(Math.max(EXPENSE_NOTES_FIRST_YEAR, hoje.ano - 1), hoje.ano);
}

// ── Portal ───────────────────────────────────────────────────────────────────

class ErroHttp extends Error {
  constructor(status) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

/** Sessão do portal: cookie e token CSRF, renovados quando ele os recusa (HTTP 419). */
function criarSessao() {
  let credenciais = null;
  const abrir = async () => {
    const res = await fetch(`${BASE_URL}/despesas`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new ErroHttp(res.status);
    const token = /csrf-token" content="([^"]+)"/.exec(await res.text())?.[1];
    if (!token) throw new Error('O portal não devolveu o token CSRF; a página de despesas pode ter mudado.');
    return { token, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  };
  return async function consultar(rota, corpo) {
    for (let tentativa = 1; ; tentativa++) {
      try {
        // A promessa é guardada: dois trabalhadores da mesma sessão abrem uma só.
        credenciais ??= abrir();
        const { token, cookie } = await credenciais;
        const res = await fetch(`${BASE_URL}${rota}`, {
          method: 'POST',
          headers: {
            'User-Agent': USER_AGENT,
            'X-CSRF-TOKEN': token,
            'X-Requested-With': 'XMLHttpRequest',
            Cookie: cookie,
          },
          body: new URLSearchParams(corpo),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) throw new ErroHttp(res.status);
        return await res.json();
      } catch (erro) {
        credenciais = null;
        if (tentativa >= MAX_TENTATIVAS) throw erro;
        await sleep(erro.status === 419 ? 200 : 2_000 * tentativa);
      }
    }
  };
}

/** Espaça o início das consultas de todas as sessões. */
let proximaVaga = 0;
async function vaga() {
  const agora = Date.now();
  proximaVaga = Math.max(agora, proximaVaga + INTERVALO_MS);
  if (proximaVaga > agora) await sleep(proximaVaga - agora);
}

async function baixarEmpenhos(consultar, ano) {
  const ultimoMes = ano === hoje.ano ? hoje.mes : 12;
  const notas = new Map();
  for (let mes = 1; mes <= ultimoMes; mes++) {
    const resposta = await consultar('/despesas/listar', {
      ano: String(ano),
      periodo: '2',
      mes: String(mes).padStart(2, '0'),
      start: '0',
      length: String(MONTH_LIMIT),
      draw: '1',
    });
    if (!Array.isArray(resposta?.data)) throw new Error(`${mes}/${ano}: resposta sem a lista de empenhos.`);
    if (resposta.data.length !== Number(resposta.recordsFiltered)) {
      throw new Error(`${mes}/${ano}: vieram ${resposta.data.length} de ${resposta.recordsFiltered} empenhos.`);
    }
    for (const bruto of resposta.data) {
      const nota = normalizePortalNote(bruto, { includePersons: INCLUDE_PERSONS });
      if (nota.year !== ano) throw new Error(`Empenho ${nota.id} veio na lista de ${ano}.`);
      if (notas.has(nota.id)) throw new Error(`Empenho ${nota.id} repetido na lista de ${ano}.`);
      notas.set(nota.id, nota);
    }
  }
  const totais = await consultar('/despesas/totais', { ano: String(ano), periodo: '0' });
  const portal = {
    committed: parsePortalMoney(totais.empenhado),
    liquidated: parsePortalMoney(totais.liquidado),
    paid: parsePortalMoney(totais.pago),
  };
  return { notas: [...notas.values()], portal };
}

// ── Banco ────────────────────────────────────────────────────────────────────

const COLUNAS = {
  id: 'text',
  year: 'int',
  number: 'text',
  issuedAt: 'text',
  organizationCode: 'text',
  unitCode: 'text',
  unitName: 'text',
  creditorKey: 'text',
  creditorDocument: 'text',
  creditorName: 'text',
  creditorClass: 'text',
  creditorGroup: 'text',
  reason: 'text',
  nature: 'text',
  source: 'text',
  functionCode: 'text',
  subfunctionCode: 'text',
  history: 'text',
  original: 'float8',
  cancelled: 'float8',
  complemented: 'float8',
  committed: 'float8',
  liquidated: 'float8',
  paid: 'float8',
};
const nomes = Object.keys(COLUNAS).map((c) => `"${c}"`);
const mutaveis = nomes.filter((c) => c !== '"id"');
/** Só regrava a linha que mudou: a rotina diária relê ~170 mil e muda poucas. */
const SQL_GRAVAR = `
  INSERT INTO "ExpenseNote" AS atual (${nomes.join(', ')})
  SELECT ${nomes.join(', ')}
  FROM json_to_recordset($1::json) AS nova(${Object.entries(COLUNAS).map(([c, t]) => `"${c}" ${t}`).join(', ')})
  ON CONFLICT (id) DO UPDATE SET ${mutaveis.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}
  WHERE (${mutaveis.map((c) => `atual.${c}`).join(', ')})
    IS DISTINCT FROM (${mutaveis.map((c) => `EXCLUDED.${c}`).join(', ')})`;

async function gravarAno(prisma, ano, notas) {
  const soma = sumNotes(notas);
  const ids = new Set(notas.map((n) => n.id));
  return prisma.$transaction(
    async (tx) => {
      const existentes = await tx.expenseNote.findMany({ where: { year: ano }, select: { id: true } });
      const sairam = existentes.map((n) => n.id).filter((id) => !ids.has(id));
      let mudaram = 0;
      for (let i = 0; i < notas.length; i += LOTE_LISTA) {
        mudaram += await tx.$executeRawUnsafe(SQL_GRAVAR, JSON.stringify(notas.slice(i, i + LOTE_LISTA)));
      }
      for (let i = 0; i < sairam.length; i += LOTE_LISTA) {
        await tx.expenseNote.deleteMany({ where: { id: { in: sairam.slice(i, i + LOTE_LISTA) } } });
      }
      const dados = { noteCount: notas.length, ...soma, collectedAt: new Date() };
      await tx.expenseNoteCollection.upsert({ where: { year: ano }, create: { year: ano, ...dados }, update: dados });
      return { mudaram, sairam: sairam.length };
    },
    { timeout: 300_000, maxWait: 15_000 },
  );
}

const PENDENTE = `(abs(liquidated - coalesce("syncedLiquidated", 0)) > 0.005 OR abs(paid - coalesce("syncedPaid", 0)) > 0.005)`;

/** Próximos pendentes: ano mais recente, fornecedores antes, empenho mais novo antes. */
function proximosPendentes(prisma, anos, ignorar) {
  return prisma.$queryRawUnsafe(
    `SELECT id, year, number, history, liquidated, paid, "syncedLiquidated", "syncedPaid", "creditorKey", "creditorGroup"
     FROM "ExpenseNote"
     WHERE year = ANY($1::int[]) AND ${PENDENTE} AND NOT (id = ANY($2::text[]))
     ORDER BY year DESC, ("creditorGroup" = 'FORNECEDORES') DESC, "issuedAt" DESC, id
     LIMIT ${LOTE_DETALHE}`,
    anos,
    ignorar,
  );
}

const semEspacos = (texto) => String(texto ?? '').replace(/\s+/g, ' ').trim();
const mudou = (total, lido) => Math.abs(total - (lido ?? 0)) > 0.005;

async function lerDetalhe(consultar, nota) {
  const corpo = { id_empenho: portalNoteId(nota) };
  const ler = async (rota, campos) => {
    await vaga();
    const linhas = await consultar(rota, corpo);
    if (!Array.isArray(linhas)) throw new Error('resposta sem lista');
    return linhas.map((linha) => {
      const date = parsePortalDate(linha.dataemissao);
      if (!date) throw new Error(`data ilegível: ${linha.dataemissao}`);
      const number = String(linha[campos.numero]);
      return { id: `${nota.id}|${number}`, noteId: nota.id, number, date, value: parsePortalMoney(linha[campos.valor]), linha };
    });
  };
  const detalhe = { nota, liquidacoes: null, pagamentos: null };
  if (mudou(nota.liquidated, nota.syncedLiquidated)) {
    const linhas = await ler('/despesas/liquidacao', { numero: 'numeroliquidacao', valor: 'valordaliquidacao' });
    detalhe.liquidacoes = linhas.map(({ linha, ...resto }) => {
      const historico = semEspacos(linha.historico);
      // Sem histórico no empenho, ele foi omitido por citar pessoa: o da liquidação também sai.
      return { ...resto, history: nota.history && historico && historico !== nota.history ? historico : null };
    });
  }
  if (mudou(nota.paid, nota.syncedPaid)) {
    const linhas = await ler('/despesas/pagamento', { numero: 'numeropagamento', valor: 'valorpagamento' });
    detalhe.pagamentos = linhas.map(({ linha: _linha, ...resto }) => resto);
  }
  return detalhe;
}

async function gravarDetalhes(prisma, detalhes) {
  const comLiq = detalhes.filter((d) => d.liquidacoes);
  const comPag = detalhes.filter((d) => d.pagamentos);
  const marcar = (coluna, itens, campo) =>
    prisma.$executeRawUnsafe(
      `UPDATE "ExpenseNote" n SET "${coluna}" = x.total
       FROM json_to_recordset($1::json) AS x(id text, total float8) WHERE n.id = x.id`,
      JSON.stringify(itens.map((d) => ({ id: d.nota.id, total: d.nota[campo] }))),
    );
  await prisma.$transaction([
    prisma.expenseLiquidation.deleteMany({ where: { noteId: { in: comLiq.map((d) => d.nota.id) } } }),
    prisma.expenseLiquidation.createMany({ data: comLiq.flatMap((d) => d.liquidacoes) }),
    marcar('syncedLiquidated', comLiq, 'liquidated'),
    prisma.expensePayment.deleteMany({ where: { noteId: { in: comPag.map((d) => d.nota.id) } } }),
    prisma.expensePayment.createMany({ data: comPag.flatMap((d) => d.pagamentos) }),
    marcar('syncedPaid', comPag, 'paid'),
    prisma.expenseNoteCollection.updateMany({
      where: { year: { in: [...new Set(detalhes.map((d) => d.nota.year))] } },
      data: { detailUpdatedAt: new Date() },
    }),
  ]);
}

async function coletarDetalhes(prisma, sessoes, anos) {
  const [{ total }] = await prisma.$queryRawUnsafe(
    `SELECT count(*)::int AS total FROM "ExpenseNote" WHERE year = ANY($1::int[]) AND ${PENDENTE}`,
    anos,
  );
  console.log(`\nLiquidações e pagamentos: ${total.toLocaleString('pt-BR')} empenhos pendentes.`);
  const inicio = Date.now();
  const falhas = [];
  let feitos = 0;
  let divergentes = 0;
  let seguidas = 0;
  let ultimoAviso = inicio;
  while (Date.now() < prazo) {
    const lote = await proximosPendentes(prisma, anos, falhas);
    if (lote.length === 0) break;
    const prontos = [];
    let indice = 0;
    await Promise.all(
      sessoes.flatMap((consultar) =>
        Array.from({ length: TRABALHADORES_POR_SESSAO }, async () => {
          while (indice < lote.length && Date.now() < prazo && seguidas < MAX_FALHAS_SEGUIDAS) {
            const nota = lote[indice++];
            try {
              const detalhe = await lerDetalhe(consultar, nota);
              prontos.push(detalhe);
              seguidas = 0;
              const soma = (linhas) => linhas.reduce((acc, l) => acc + l.value, 0);
              if (
                (detalhe.liquidacoes && mudou(nota.liquidated, soma(detalhe.liquidacoes))) ||
                (detalhe.pagamentos && mudou(nota.paid, soma(detalhe.pagamentos)))
              ) {
                divergentes += 1;
              }
            } catch (erro) {
              falhas.push(nota.id);
              seguidas += 1;
              console.log(`  ⚠ ${nota.id}: ${erro.message}`);
            }
          }
        }),
      ),
    );
    if (prontos.length > 0) await gravarDetalhes(prisma, prontos);
    feitos += prontos.length;
    if (seguidas >= MAX_FALHAS_SEGUIDAS) throw new Error(`${seguidas} falhas seguidas no portal; o que já veio está gravado.`);
    if (Date.now() - ultimoAviso > 30_000) {
      ultimoAviso = Date.now();
      const porMinuto = (feitos / (ultimoAviso - inicio)) * 60_000;
      const restam = (total - feitos) / porMinuto;
      console.log(`  ${feitos.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')} · ~${Math.ceil(restam)} min restantes`);
    }
  }
  console.log(`  Lidos ${feitos.toLocaleString('pt-BR')}; faltam ${(total - feitos).toLocaleString('pt-BR')}.`);
  // O portal pode atualizar entre a lista e o detalhe; a próxima coleta relê a nota.
  if (divergentes > 0) console.log(`  ${divergentes} com soma das notas diferente do total do empenho.`);
  if (falhas.length > 0) {
    console.log(`  ${falhas.length} falharam e ficam pendentes para a próxima coleta.`);
    process.exitCode = 1;
  }
}

// ── Execução ─────────────────────────────────────────────────────────────────

if (flag('sem-detalhe') && flag('so-detalhe')) falhar('Escolha --sem-detalhe ou --so-detalhe.');
if (!DRY_RUN && !process.env.DATABASE_URL) falhar('Defina DATABASE_URL.');
const anos = anosPedidos();
const sessoes = Array.from({ length: SESSOES }, criarSessao);
console.log(`Notas do Portal da Transparência | anos: ${anos.join(', ')}${DRY_RUN ? ' (dry-run)' : ''}`);

// Uma conexão só: a trava consultiva pertence a ela, e as gravações já são em sequência.
const prisma = DRY_RUN
  ? null
  : new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 1, idleTimeoutMillis: 0 }) });
try {
  if (prisma) {
    const [{ livre }] = await prisma.$queryRawUnsafe(`SELECT pg_try_advisory_lock(${TRAVA}) AS livre`);
    if (!livre) throw new Error('Outra coleta de notas está em andamento.');
  }
  if (!flag('so-detalhe')) {
    for (const ano of anos) {
      try {
        let { notas, portal } = await baixarEmpenhos(sessoes[0], ano);
        if (!totalsMatch(sumNotes(notas), portal)) {
          // O portal pode ter atualizado no meio da leitura: uma segunda leitura desempata.
          ({ notas, portal } = await baixarEmpenhos(sessoes[0], ano));
        }
        if (notas.length === 0 && ano === hoje.ano && hoje.mes === 1 && totalsMatch(sumNotes([]), portal)) {
          // Virada do ano: o exercício abre antes do primeiro empenho, e isso não é falha.
          console.log(`  ${ano}: ainda sem empenhos no portal.`);
          continue;
        }
        const soma = sumNotes(notas);
        console.log(
          `  ${ano}: ${notas.length.toLocaleString('pt-BR')} empenhos | empenhado ${brl(soma.committed)} | liquidado ${brl(soma.liquidated)} | pago ${brl(soma.paid)}`,
        );
        if (notas.length === 0) throw new Error('o portal devolveu zero empenhos');
        if (!totalsMatch(soma, portal)) {
          throw new Error(
            `a soma não bate com os totais do portal (${brl(portal.committed)}, ${brl(portal.liquidated)}, ${brl(portal.paid)})`,
          );
        }
        if (prisma) {
          const { mudaram, sairam } = await gravarAno(prisma, ano, notas);
          console.log(`        gravado: ${mudaram.toLocaleString('pt-BR')} novos ou alterados, ${sairam} retirados.`);
        }
      } catch (erro) {
        // O ano que falhou fica como estava; os outros seguem, e o processo sai com erro.
        console.error(`  ✖ ${ano}: ${erro.message}. Nada deste ano foi alterado.`);
        process.exitCode = 1;
      }
    }
  }
  if (prisma && !flag('sem-detalhe')) await coletarDetalhes(prisma, sessoes, anos);
  console.log(process.exitCode ? '\nColeta terminada com avisos.' : '\n✓ Coleta concluída.');
} catch (erro) {
  console.error(`\n✖ ${erro.message}`);
  process.exitCode = 1;
} finally {
  await prisma?.$disconnect();
}
