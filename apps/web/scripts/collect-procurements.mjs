// Coleta todos os 8 tipos de processos de licitação e contratação do Portal das
// Licitações do TCE-AC (espelhado em transparencia.ac.gov.br/licitacoes) e vincula
// cada registro aos órgãos e unidades (`ExerciseOrganization` / `ExerciseUnit`)
// cadastrados no Sistema de Orçamentos Temáticos.
//
// Uso (em apps/web):
//   npm run collect:procurements -- --dry-run
//   npm run collect:procurements
//   npm run collect:procurements -- --ano=2025-2026
//   npm run collect:procurements -- --ano=2026 --tipo=LICITACAO
//   npm run collect:procurements -- --desde=2023          (de 2023 até o ano corrente)
//   npm run collect:procurements -- --inspect-keys   (imprime as chaves cruas de cada aba)
//
// Sem `--ano`, coleta de PROCUREMENT_FIRST_YEAR (2021) até o ano corrente, haja ou
// não QDD do ano: licitações e contratos não dependem do exercício financeiro.
// O vínculo com órgãos/unidades usa o catálogo do próprio ano ou, sem ele, o do ano
// mais próximo que tenha (`nearestCatalogYear`) — aproximação para 2021–2023.
// É idempotente: recoletar um (ano, tipo) substitui as linhas daquele recorte.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import {
  PROCUREMENT_FIRST_YEAR,
  PROCUREMENT_TYPES,
  PROCUREMENT_TYPE_META,
  buildEntityMatcher,
  extractEmbeddedDataArray,
  nearestCatalogYear,
  normalizeRawTceRow,
  tceListUrl,
} from '../src/lib/procurement.ts';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
config({ path: path.resolve(webDir, '.env.local'), quiet: true });
config({ path: path.resolve(webDir, '.env'), quiet: true });

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('Defina DATABASE_URL.');
  process.exit(1);
}

const USER_AGENT =
  'Mozilla/5.0 (compatible; SEPLAN-AC-OrcamentosTematicos/1.0; painel interno de transparencia)';
const REQUEST_DELAY_MS = 450;
const MAX_TENTATIVAS = 4;
const TIMEOUT_MS = 90_000;
const BATCH_SIZE = 500;

const arg = (nome) => {
  const achado = process.argv.find((a) => a.startsWith(`--${nome}=`));
  return achado ? achado.split('=').slice(1).join('=') : null;
};

const DRY_RUN = process.argv.includes('--dry-run');
const INSPECT_KEYS = process.argv.includes('--inspect-keys');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function anosPedidos() {
  const valor = arg('ano');
  const desde = arg('desde');
  if (valor == null) {
    const anoCorrente = new Date().getFullYear();
    const inicio = desde == null ? PROCUREMENT_FIRST_YEAR : Number(desde);
    if (!Number.isInteger(inicio) || inicio < 2012 || inicio > anoCorrente) {
      console.error(`Use --desde=AAAA (entre 2012 e ${anoCorrente}).`);
      process.exit(1);
    }
    return Array.from({ length: anoCorrente - inicio + 1 }, (_, i) => inicio + i);
  }
  const [inicio, fim = inicio] = valor.split('-').map(Number);
  if (!Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 2012 || fim < inicio || fim > 2100) {
    console.error('Use --ano=AAAA ou --ano=AAAA-AAAA.');
    process.exit(1);
  }
  return Array.from({ length: fim - inicio + 1 }, (_, i) => inicio + i);
}

function tiposPedidos() {
  const valor = arg('tipo');
  if (!valor) return [...PROCUREMENT_TYPES];
  const requested = valor
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  for (const t of requested) {
    if (!PROCUREMENT_TYPES.includes(t)) {
      console.error(`Tipo inválido: ${t}. Válidos: ${PROCUREMENT_TYPES.join(', ')}`);
      process.exit(1);
    }
  }
  return requested;
}

async function fetchComRetry(url, descricao) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status >= 500 && tentativa < MAX_TENTATIVAS) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (erro) {
      if (tentativa >= MAX_TENTATIVAS) throw erro;
      const espera = 2_000 * tentativa;
      console.log(`  ⚠ ${descricao}: ${erro.message} — nova tentativa em ${espera / 1000}s`);
      await sleep(espera);
    }
  }
}

const brl = (n) =>
  n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });

try {
  const anos = anosPedidos();
  const anosComCatalogo = (
    await prisma.exerciseOrganization.findMany({ distinct: ['year'], select: { year: true } })
  ).map((r) => r.year);

  const tipos = tiposPedidos();
  console.log(
    `Coleta de licitações TCE-AC | anos: ${anos.join(', ')} | tipos: ${tipos.length}${DRY_RUN ? ' (dry-run)' : ''}`,
  );

  for (const ano of anos) {
    console.log(`\n══ Ano ${ano} ════════════════════════════════════════════`);

    const anoCatalogo = nearestCatalogYear(ano, anosComCatalogo);
    const [orgs, units] =
      anoCatalogo == null
        ? [[], []]
        : await Promise.all([
            prisma.exerciseOrganization.findMany({
              where: { year: anoCatalogo, active: true },
              select: { code: true, name: true },
            }),
            prisma.exerciseUnit.findMany({
              where: { year: anoCatalogo, active: true },
              select: { organizationCode: true, code: true, name: true, relocated: true },
            }),
          ]);

    const matchEntity = buildEntityMatcher(orgs, units);
    const origem =
      anoCatalogo === ano ? `do próprio ano` : anoCatalogo == null ? 'inexistente' : `de ${anoCatalogo} (ano sem QDD; aproximação)`;
    console.log(`  Catálogo ${origem}: ${orgs.length} órgãos, ${units.length} unidades.`);

    const unmatchedByEntity = new Map();
    let totalYearRows = 0;
    let totalYearMatched = 0;

    for (const tipo of tipos) {
      const meta = PROCUREMENT_TYPE_META[tipo];
      const url = tceListUrl(tipo, ano);
      const res = await fetchComRetry(url, `${meta.shortLabel}/${ano}`);
      if (!res.ok) {
        throw new Error(`${meta.shortLabel}/${ano}: TCE-AC respondeu HTTP ${res.status}`);
      }
      const html = await res.text();
      const rawRows = extractEmbeddedDataArray(html);

      if (INSPECT_KEYS && rawRows.length > 0) {
        console.log(`  [${tipo}] chaves cruas:`, Object.keys(rawRows[0]));
        console.log(`  [${tipo}] amostra[0]:`, JSON.stringify(rawRows[0]).slice(0, 350));
      }

      const parsed = rawRows.map((raw) => {
        const row = normalizeRawTceRow(tipo, ano, raw);
        const match = matchEntity(row.entityName);
        if (!match.organizationCode) {
          unmatchedByEntity.set(row.entityName, (unmatchedByEntity.get(row.entityName) ?? 0) + 1);
        }
        return {
          ...row,
          organizationCode: match.organizationCode,
          unitCode: match.unitCode,
        };
      });

      const matched = parsed.filter((r) => r.organizationCode !== null).length;
      const sumEstimated = parsed.reduce((acc, r) => acc + r.estimatedValue, 0);
      totalYearRows += parsed.length;
      totalYearMatched += matched;

      console.log(
        `  • ${meta.label.padEnd(24)} ${String(parsed.length).padStart(5)} reg. | vinculados: ${String(matched).padStart(5)} | valor: ${brl(sumEstimated)}`,
      );

      // Portal fora do ar ou página mudada devolve zero linhas: não apagar o que já
      // existe por causa disso. Um recorte que de fato zerou fica como estava.
      const existentes =
        parsed.length === 0 ? await prisma.procurementRecord.count({ where: { year: ano, type: tipo } }) : 0;
      if (existentes > 0) {
        console.log(`    ⚠ portal devolveu 0 registros; mantidos os ${existentes} já gravados.`);
      } else if (!DRY_RUN) {
        await prisma.$transaction(async (tx) => {
          await tx.procurementRecord.deleteMany({ where: { year: ano, type: tipo } });
          for (let i = 0; i < parsed.length; i += BATCH_SIZE) {
            const batch = parsed.slice(i, i + BATCH_SIZE);
            await tx.procurementRecord.createMany({ data: batch });
          }
          // ~3,6 mil contratos por ano levam mais que os 5 s padrão do Prisma; estourar
          // o prazo desfaz a transação inteira (o recorte antigo fica como estava).
        }, { timeout: 120_000, maxWait: 15_000 });
      }

      await sleep(REQUEST_DELAY_MS);
    }

    const pct = totalYearRows > 0 ? ((totalYearMatched / totalYearRows) * 100).toFixed(1) : '100.0';
    console.log(`  Total ${ano}: ${totalYearRows} registros (${totalYearMatched} vinculados — ${pct}%).`);
    if (unmatchedByEntity.size > 0) {
      console.log(`  Entidades sem vínculo no catálogo ${anoCatalogo ?? '—'}:`);
      for (const [ent, count] of [...unmatchedByEntity.entries()].sort((a, b) => b[1] - a[1])) {
        console.log(`    - [${count}] ${ent}`);
      }
    }
  }

  console.log('\n✓ Coleta concluída.');
} finally {
  await prisma.$disconnect();
}
