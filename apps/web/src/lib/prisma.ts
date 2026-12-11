import 'server-only';

import { PrismaClient } from './prisma-client';
import { PrismaNeon } from '@prisma/adapter-neon';
import { PrismaPg } from '@prisma/adapter-pg';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

/**
 * Seleciona automaticamente o adaptador conforme o destino de DATABASE_URL:
 * - PostgreSQL padrão (local/VPS): `@prisma/adapter-pg` (TCP direto via `pg`)
 * - Neon (`*.neon.tech`): `@prisma/adapter-neon` (WebSocket serverless)
 *
 * Para builds Cloudflare Workers (`cf:build`), `scripts/cf-build.mjs` substitui
 * este arquivo por `prisma.workerd.ts`, que usa apenas `@prisma/adapter-neon`.
 */
function createPrisma() {
  const connectionString = process.env['DATABASE_URL']!;
  const isNeon = /\.neon\.tech(?:[:/]|$)/i.test(connectionString);
  const adapter = isNeon
    ? new PrismaNeon({ connectionString })
    : new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

export const prisma: PrismaClient = globalThis.__prisma ?? createPrisma();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__prisma = prisma;
}
