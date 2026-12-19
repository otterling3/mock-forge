import fsSync from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import { createPrismaClient } from '../../src/database/prisma.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const DEFAULT_TEST_POSTGRES_BASE_URL = 'postgresql://postgres:postgres@localhost:5432';

const testDbEnvSchema = z.object({
  TEST_DATABASE_URL: z.url({
    error: 'TEST_DATABASE_URL must be set to a valid PostgreSQL connection URL for tests',
  }),
});

function resolveTestPostgresBaseUrl(): string {
  let rawUrl = process.env['TEST_DATABASE_URL'];
  if (!rawUrl) {
    const envPath = path.join(DEFAULT_REPO_ROOT, '.env');
    if (fsSync.existsSync(envPath)) {
      rawUrl = dotenv.parse(fsSync.readFileSync(envPath, 'utf8'))['TEST_DATABASE_URL'];
    }
  }

  if (!rawUrl) {
    return DEFAULT_TEST_POSTGRES_BASE_URL;
  }

  try {
    const parsed = new URL(rawUrl);
    const hasAuth = parsed.username.length > 0 || parsed.password.length > 0;
    const auth = hasAuth
      ? `${parsed.username}${parsed.password.length > 0 ? `:${parsed.password}` : ''}@`
      : '';
    return `${parsed.protocol}//${auth}${parsed.host}`;
  } catch {
    return DEFAULT_TEST_POSTGRES_BASE_URL;
  }
}

export const TEST_POSTGRES_BASE_URL = resolveTestPostgresBaseUrl();

/**
 * Quotes a PostgreSQL identifier safely, escaping embedded double quotes.
 */
export function quotePgIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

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
    .map(({ tablename }) => `"public".${quotePgIdentifier(tablename)}`)
    .join(', ');

  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} RESTART IDENTITY CASCADE;`);
}
