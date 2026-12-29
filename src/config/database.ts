import { PrismaClient } from '@prisma/client';
import { env } from './env';

// Single shared Prisma client (connection pool). Tune pool size via
// DATABASE_URL params, e.g. ?connection_limit=20 — use PgBouncer in production.
export const prisma = new PrismaClient({
  log: env.isProd ? ['error'] : ['warn', 'error'],
});
