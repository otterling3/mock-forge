import { Client as PgClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createPrismaClient } from '../../src/database/prisma.js';
import {
  ensureTestDatabaseExists,
  ensureTestDatabaseReady,
  parseTestDatabaseConfig,
} from './bootstrapDb.js';
import { getTestDatabaseUrl, quotePgIdentifier, TEST_POSTGRES_BASE_URL } from './db.js';

const SCRATCH_DB_NAME = 'mockforge_test_bootstrap_check';

function deriveDatabaseUrl(baseUrl: string, databaseName: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

async function dropDatabaseIfExists(maintenanceUrl: string, databaseName: string): Promise<void> {
  const client = new PgClient({ connectionString: maintenanceUrl, connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${quotePgIdentifier(databaseName)}`);
  } finally {
    await client.end();
  }
}

describe('Test database helper (getTestDatabaseUrl)', () => {
  it('returns the validated TEST_DATABASE_URL from the provided environment map', () => {
    const expectedUrl = `${TEST_POSTGRES_BASE_URL}/mockforge_test`;
    const url = getTestDatabaseUrl({
      TEST_DATABASE_URL: expectedUrl,
    });

    expect(url).toBe(expectedUrl);
  });

  it('throws a descriptive error when TEST_DATABASE_URL is missing, empty, or malformed', () => {
    expect(() => getTestDatabaseUrl({})).toThrow(/TEST_DATABASE_URL/);
    expect(() => getTestDatabaseUrl({ TEST_DATABASE_URL: '' })).toThrow(/TEST_DATABASE_URL/);
    expect(() => getTestDatabaseUrl({ TEST_DATABASE_URL: 'not-a-url' })).toThrow(
      /TEST_DATABASE_URL/,
    );
  });
});

describe('Test database bootstrap helpers', () => {
  it('quotes PostgreSQL identifiers and doubles embedded double quotes', () => {
    expect(quotePgIdentifier('mockforge_test')).toBe('"mockforge_test"');
    expect(quotePgIdentifier('weird"name')).toBe('"weird""name"');
  });

  it('extracts database name, strips schema from maintenance URLs, and detects localhost', () => {
    const localConfig = parseTestDatabaseConfig(
      'postgresql://user:pass@localhost:5432/app_test?schema=public',
    );
    expect(localConfig).toEqual({
      databaseName: 'app_test',
      isLocalHost: true,
      host: 'localhost:5432',
      maintenanceUrls: [
        'postgresql://user:pass@localhost:5432/postgres',
        'postgresql://user:pass@localhost:5432/template1',
      ],
    });
  });

  it('preserves non-schema query parameters and marks remote hosts as non-local', () => {
    const remoteConfig = parseTestDatabaseConfig(
      'postgresql://user:pass@db.example.com:5432/app_test?sslmode=require&schema=public',
    );
    expect(remoteConfig).toEqual({
      databaseName: 'app_test',
      isLocalHost: false,
      host: 'db.example.com:5432',
      maintenanceUrls: [
        'postgresql://user:pass@db.example.com:5432/postgres?sslmode=require',
        'postgresql://user:pass@db.example.com:5432/template1?sslmode=require',
      ],
    });
  });

  it('throws when the connection URL omits a database name', () => {
    expect(() => parseTestDatabaseConfig('postgresql://user:pass@localhost:5432/')).toThrow(
      /database name/,
    );
  });

  it('creates a missing test database, deploys Prisma migrations, and is idempotent on repeat calls', async () => {
    const baseUrl = getTestDatabaseUrl();
    const scratchUrl = deriveDatabaseUrl(baseUrl, SCRATCH_DB_NAME);
    const { maintenanceUrls } = parseTestDatabaseConfig(scratchUrl);
    const maintenanceUrl = maintenanceUrls[0]!;

    await dropDatabaseIfExists(maintenanceUrl, SCRATCH_DB_NAME);
    try {
      const first = await ensureTestDatabaseReady(scratchUrl);
      expect(first).toEqual({ created: true, databaseName: SCRATCH_DB_NAME });

      const scratchPrisma = createPrismaClient(scratchUrl);
      try {
        const endpoints = await scratchPrisma.endpoint.findMany();
        expect(endpoints).toEqual([]);
      } finally {
        await scratchPrisma.$disconnect();
      }

      const second = await ensureTestDatabaseReady(scratchUrl);
      expect(second).toEqual({ created: false, databaseName: SCRATCH_DB_NAME });
    } finally {
      await dropDatabaseIfExists(maintenanceUrl, SCRATCH_DB_NAME);
    }
  }, 30_000);

  it('attempts local PostgreSQL recovery when a local port is unreachable', async () => {
    const startPostgres = vi.fn(() => Promise.resolve());
    await expect(
      ensureTestDatabaseExists('postgresql://postgres:postgres@127.0.0.1:59999/mockforge_test', {
        startPostgres,
        maxConnectAttempts: 1,
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/127\.0\.0\.1:59999/);
    expect(startPostgres).toHaveBeenCalledTimes(1);
  });

  it('does not attempt local PostgreSQL recovery for a non-local host', async () => {
    const startPostgres = vi.fn(() => Promise.resolve());
    await expect(
      ensureTestDatabaseExists(
        'postgresql://postgres:postgres@postgres.invalid:59999/mockforge_test',
        { startPostgres },
      ),
    ).rejects.toThrow();
    expect(startPostgres).not.toHaveBeenCalled();
  });
});
