import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaProjectDiagnosticsRepository } from '../../src/repositories/PrismaProjectDiagnosticsRepository.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';

describe('Library API Seam — PrismaProjectDiagnosticsRepository', () => {
  let prisma: PrismaClient;
  let diagnostics: PrismaProjectDiagnosticsRepository;

  beforeAll(() => {
    prisma = createTestPrismaClient();
    diagnostics = new PrismaProjectDiagnosticsRepository(prisma);
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await resetTestDatabase(prisma);
    await diagnostics.disconnect();
  });

  it('inspects connectivity, table existence, and Prisma migrations', async () => {
    await expect(diagnostics.checkConnectivity()).resolves.toBeUndefined();

    const tables = await diagnostics.getTableStatus();
    expect(tables).toEqual({
      migrationsTableExists: true,
      endpointTableExists: true,
      fieldTableExists: true,
    });

    const migrations = await diagnostics.listMigrations();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations.some((m) => m.migrationName === '20261216050132_init')).toBe(true);
    expect(migrations[0]?.finishedAt).toBeInstanceOf(Date);
  });

  it('reads raw Endpoint rows without failing fast on corrupt enums and detects Response Override null-integrity issues', async () => {
    const missingBodyId = '00000000-0000-0000-0000-000000000301';
    const orphanedJsonNullId = '00000000-0000-0000-0000-000000000302';

    await prisma.$executeRawUnsafe(
      `INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "responseOverrideStatus", "responseOverrideBody", "createdAt", "updatedAt")
       VALUES
         ($1, 'options', '/bad-enum', 1, 0, 0, 200, NULL, NOW(), NOW()),
         ($2, 'GET', '/null-orphan', 1, 0, 0, NULL, 'null'::jsonb, NOW(), NOW())`,
      missingBodyId,
      orphanedJsonNullId,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Field" ("id", "endpointId", "name", "fieldType", "createdAt", "updatedAt")
       VALUES ('00000000-0000-0000-0000-000000000401', $1, 'weird', 'notACuratedType', NOW(), NOW())`,
      missingBodyId,
    );

    const [rawEndpoints, integrity] = await Promise.all([
      diagnostics.findRawEndpoints(),
      diagnostics.getResponseOverrideIntegrity(),
    ]);

    expect(rawEndpoints).toHaveLength(2);
    expect(rawEndpoints[0]).toMatchObject({
      id: missingBodyId,
      method: 'options',
      path: '/bad-enum',
      fields: [{ name: 'weird', fieldType: 'notACuratedType' }],
    });
    expect(rawEndpoints[1]).toMatchObject({
      id: orphanedJsonNullId,
      method: 'GET',
      path: '/null-orphan',
    });

    expect(integrity.missingOverrideBodyIds.has(missingBodyId)).toBe(true);
    expect(integrity.missingOverrideBodyIds.has(orphanedJsonNullId)).toBe(false);
    expect(integrity.orphanedOverrideBodyIds.has(orphanedJsonNullId)).toBe(true);
    expect(integrity.orphanedOverrideBodyIds.has(missingBodyId)).toBe(false);
  });
});
