import dotenv from 'dotenv';
import { z } from 'zod';
import { createPrismaClient } from '../../src/database/prisma.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';

const testDbEnvSchema = z.object({
  TEST_DATABASE_URL: z.url({
    error: 'TEST_DATABASE_URL must be set to a valid PostgreSQL connection URL for tests',
  }),
});

/**
 * Resolves and validates `TEST_DATABASE_URL`, lazily loading `.env` when reading `process.env`.
 */
export function getTestDatabaseUrl(rawEnv?: Record<string, string | undefined>): string {
  if (rawEnv === undefined) {
    dotenv.config({ quiet: true });
  }

  const source = rawEnv ?? process.env;
  const rawValue = source['TEST_DATABASE_URL'];
  const normalized = rawValue === '' ? undefined : rawValue;

  const result = testDbEnvSchema.safeParse({ TEST_DATABASE_URL: normalized });
  if (!result.success) {
    const details = result.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`Invalid TEST_DATABASE_URL: ${details}`);
  }

  return result.data.TEST_DATABASE_URL;
}

/**
 * Creates a PrismaClient connected to `TEST_DATABASE_URL`.
 */
export function createTestPrismaClient(): PrismaClient {
  return createPrismaClient(getTestDatabaseUrl());
}

/**
 * Truncates all tables in the `public` schema except `_prisma_migrations`.
 */
export async function resetTestDatabase(prisma: PrismaClient): Promise<void> {
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
  `;

  if (tables.length === 0) {
    return;
  }

  const tableList = tables
    .map(({ tablename }) => `"public"."${tablename.replaceAll('"', '""')}"`)
    .join(', ');

  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE;`);
}
