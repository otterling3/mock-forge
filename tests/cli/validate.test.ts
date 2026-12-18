import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/program.js';
import type { CliDependencies } from '../../src/cli/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, getTestDatabaseUrl, resetTestDatabase } from '../helpers/db.js';
import { createBufferWriter, createCapturingLogger } from '../helpers/io.js';

describe('CLI Program Seam — validate', () => {
  let prisma: PrismaClient;
  const tempDirs: string[] = [];

  beforeAll(() => {
    prisma = createTestPrismaClient();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  afterAll(async () => {
    await resetTestDatabase(prisma);
    await prisma.$disconnect();
  });

  async function createTempCwd(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-validate-'));
    tempDirs.push(dir);
    return dir;
  }

  function createTestDeps(overrides: Partial<CliDependencies> = {}) {
    const out = createBufferWriter();
    const err = createBufferWriter();
    const { logger, warnings, errors } = createCapturingLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);

    const deps: CliDependencies = {
      service,
      logger,
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
      envSource: {
        DATABASE_URL: getTestDatabaseUrl(),
        NODE_ENV: 'test',
      },
      ...overrides,
    };

    return {
      deps,
      getStdout: out.output,
      getStderr: err.output,
      warnings,
      errors,
    };
  }

  it('exits 0 with a clear pass summary when env, PostgreSQL, migrations, and persisted Endpoints are valid', async () => {
    const cwd = await createTempCwd();
    const seed = createTestDeps({ cwd });

    const addRes = await runCli(
      [
        'endpoint',
        'add',
        '/users',
        '--method',
        'POST',
        '--count',
        '5',
        '--latency',
        '120',
        '--error-rate',
        '0.25',
        '--fields',
        'id:uuid,email:email',
      ],
      seed.deps,
    );
    expect(addRes.exitCode).toBe(0);

    const overrideRes = await runCli(
      [
        'response',
        'set',
        '/users',
        '--method',
        'POST',
        '--status',
        '201',
        '--body',
        '{"created":true}',
      ],
      seed.deps,
    );
    expect(overrideRes.exitCode).toBe(0);

    const validateCtx = createTestDeps({ cwd });
    const result = await runCli(['validate'], validateCtx.deps);

    expect(result.exitCode).toBe(0);
    expect(validateCtx.getStderr()).toBe('');
    expect(validateCtx.warnings).toHaveLength(0);
    expect(validateCtx.getStdout()).toMatch(/valid/i);
    expect(validateCtx.getStdout()).toContain('1 endpoint');
  });

  it('emits a non-fatal warning and exits 0 when a persisted Endpoint has zero Fields', async () => {
    const cwd = await createTempCwd();
    await prisma.endpoint.create({
      data: {
        method: 'GET',
        path: '/empty',
        count: 5,
        latencyMs: 0,
        errorRate: 0,
      },
    });

    const validateCtx = createTestDeps({ cwd });
    const result = await runCli(['validate'], validateCtx.deps);

    expect(result.exitCode).toBe(0);
    expect(validateCtx.getStderr()).toBe('');
    expect(validateCtx.warnings).toHaveLength(1);
    expect(validateCtx.warnings[0]?.message).toMatch(/0 fields|no fields/i);
    expect(validateCtx.getStdout()).toMatch(/warning/i);
    expect(validateCtx.getStdout()).toContain('GET /empty');
  });

  it('exits 1 and reports errors when env config is invalid or PostgreSQL is unreachable', async () => {
    const cwd = await createTempCwd();

    const invalidEnvCtx = createTestDeps({
      cwd,
      envSource: {
        DATABASE_URL: 'invalid-url',
        NODE_ENV: 'staging',
        PORT: '0',
      },
    });
    const invalidEnvResult = await runCli(['validate'], invalidEnvCtx.deps);

    expect(invalidEnvResult.exitCode).toBe(1);
    expect(invalidEnvCtx.getStderr()).toContain('DATABASE_URL');
    expect(invalidEnvCtx.getStderr()).toContain('NODE_ENV');
    expect(invalidEnvCtx.getStderr()).toContain('PORT');

    const unreachableCtx = createTestDeps({
      cwd,
      envSource: {
        DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:59999/mockforge?schema=public',
        NODE_ENV: 'test',
      },
    });
    const unreachableResult = await runCli(['validate'], unreachableCtx.deps);

    expect(unreachableResult.exitCode).toBe(1);
    expect(unreachableCtx.getStderr()).toMatch(/unreachable|connect|reach database/i);
    expect(unreachableCtx.getStderr()).toContain('docker compose up -d');
  });

  it('exits 1 and reports errors when database is unmigrated, has failed migrations, or has pending local migrations', async () => {
    const cwd = await createTempCwd();
    const baseUrl = getTestDatabaseUrl();
    const parsed = new URL(baseUrl);
    const unmigratedDbName = 'mockforge_test_t10_unmigrated';
    const pgClient = new PgClient({ connectionString: baseUrl });
    await pgClient.connect();

    try {
      await pgClient.query(`DROP DATABASE IF EXISTS "${unmigratedDbName}"`);
      await pgClient.query(`CREATE DATABASE "${unmigratedDbName}"`);

      const unmigratedUrl = new URL(parsed.toString());
      unmigratedUrl.pathname = `/${unmigratedDbName}`;

      const unmigratedCtx = createTestDeps({
        cwd,
        envSource: {
          DATABASE_URL: unmigratedUrl.toString(),
          NODE_ENV: 'test',
        },
      });
      const unmigratedResult = await runCli(['validate'], unmigratedCtx.deps);

      expect(unmigratedResult.exitCode).toBe(1);
      expect(unmigratedCtx.getStderr()).toMatch(/migration|_prisma_migrations/i);
    } finally {
      await pgClient.query(`DROP DATABASE IF EXISTS "${unmigratedDbName}"`);
      await pgClient.end();
    }

    // Pending local migration directory in cwd/prisma/migrations
    const pendingMigrationDir = path.join(cwd, 'prisma', 'migrations', '20261216999999_pending');
    await fs.mkdir(pendingMigrationDir, { recursive: true });
    await fs.writeFile(path.join(pendingMigrationDir, 'migration.sql'), '-- pending\n', 'utf8');

    const pendingCtx = createTestDeps({ cwd });
    const pendingResult = await runCli(['validate'], pendingCtx.deps);
    expect(pendingResult.exitCode).toBe(1);
    expect(pendingCtx.getStderr()).toContain('20261216999999_pending');

    // Failed migration row in _prisma_migrations
    const cleanCwd = await createTempCwd();
    const failedMigrationId = '00000000-0000-0000-0000-000000000099';
    await prisma.$executeRawUnsafe(
      `INSERT INTO "_prisma_migrations" ("id", "checksum", "migration_name", "applied_steps_count") VALUES ($1, 'deadbeef', '20261216888888_failed', 0)`,
      failedMigrationId,
    );
    try {
      const failedCtx = createTestDeps({ cwd: cleanCwd });
      const failedResult = await runCli(['validate'], failedCtx.deps);
      expect(failedResult.exitCode).toBe(1);
      expect(failedCtx.getStderr()).toContain('20261216888888_failed');
    } finally {
      await prisma.$executeRawUnsafe(
        `DELETE FROM "_prisma_migrations" WHERE "id" = $1`,
        failedMigrationId,
      );
    }
  });

  it('falls back to the MockForge package root migrations directory when validate runs from an external directory', async () => {
    const emptyCwd = await createTempCwd();
    const baseUrl = getTestDatabaseUrl();
    const parsed = new URL(baseUrl);
    const customDbName = 'mockforge_test_t21_fallback';
    const pgClient = new PgClient({ connectionString: baseUrl });
    await pgClient.connect();

    try {
      await pgClient.query(`DROP DATABASE IF EXISTS "${customDbName}"`);
      await pgClient.query(`CREATE DATABASE "${customDbName}"`);

      const customUrl = new URL(parsed.toString());
      customUrl.pathname = `/${customDbName}`;

      const customPg = new PgClient({ connectionString: customUrl.toString() });
      await customPg.connect();
      try {
        await customPg.query(`
          CREATE TABLE "_prisma_migrations" (
            "id" VARCHAR(36) PRIMARY KEY,
            "checksum" VARCHAR(64) NOT NULL,
            "finished_at" TIMESTAMPTZ,
            "migration_name" VARCHAR(255) NOT NULL,
            "logs" TEXT,
            "rolled_back_at" TIMESTAMPTZ,
            "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
            "applied_steps_count" INTEGER NOT NULL DEFAULT 0
          );
          INSERT INTO "_prisma_migrations" ("id", "checksum", "finished_at", "migration_name", "applied_steps_count")
          VALUES ('00000000-0000-0000-0000-000000000777', 'abcd', NOW(), '20260101000000_custom', 1);
        `);
      } finally {
        await customPg.end();
      }

      const fallbackCtx = createTestDeps({
        cwd: emptyCwd,
        envSource: {
          DATABASE_URL: customUrl.toString(),
          NODE_ENV: 'test',
        },
      });

      const result = await runCli(['validate'], fallbackCtx.deps);
      expect(result.exitCode).toBe(1);
      expect(fallbackCtx.getStderr()).toContain('20261216050132_init');
    } finally {
      await pgClient.query(`DROP DATABASE IF EXISTS "${customDbName}"`);
      await pgClient.end();
    }
  });

  it('exits 1 and reports all detected invariant violations across corrupted persisted Endpoint and Field rows', async () => {
    const cwd = await createTempCwd();

    const ep1Id = '00000000-0000-0000-0000-000000000101';
    const ep2Id = '00000000-0000-0000-0000-000000000102';
    const ep3Id = '00000000-0000-0000-0000-000000000103';

    // Endpoint 1: unnormalized path, lowercase/invalid method, negative count/latency, invalid errorRate, invalid override status
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "responseOverrideStatus", "responseOverrideBody", "createdAt", "updatedAt")
       VALUES ($1, 'options', 'users/', -5, -10, 1.5, 999, '{"ok":true}'::jsonb, NOW(), NOW())`,
      ep1Id,
    );

    // Endpoint 1 fields: invalid field name and invalid fieldType
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Field" ("id", "endpointId", "name", "fieldType", "createdAt", "updatedAt")
       VALUES
         ('00000000-0000-0000-0000-000000000201', $1, '1bad-name', 'email', NOW(), NOW()),
         ('00000000-0000-0000-0000-000000000202', $1, 'validName', 'notACuratedType', NOW(), NOW())`,
      ep1Id,
    );

    // Endpoint 2: reserved namespace path and orphaned responseOverrideBody without status
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "responseOverrideStatus", "responseOverrideBody", "createdAt", "updatedAt")
       VALUES ($1, 'GET', '/_mockforge/health', 1, 0, 0, NULL, '{"orphan":true}'::jsonb, NOW(), NOW())`,
      ep2Id,
    );

    // Endpoint 3: valid endpoint metadata but override status set with SQL NULL body, plus valid field
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "responseOverrideStatus", "responseOverrideBody", "createdAt", "updatedAt")
       VALUES ($1, 'POST', '/valid-path', 2, 0, 0, 200, NULL, NOW(), NOW())`,
      ep3Id,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Field" ("id", "endpointId", "name", "fieldType", "createdAt", "updatedAt")
       VALUES ('00000000-0000-0000-0000-000000000203', $1, 'id', 'uuid', NOW(), NOW())`,
      ep3Id,
    );

    const validateCtx = createTestDeps({ cwd });
    const result = await runCli(['validate'], validateCtx.deps);

    expect(result.exitCode).toBe(1);
    const stderr = validateCtx.getStderr();

    expect(stderr).toMatch(/method/i);
    expect(stderr).toContain('users/');
    expect(stderr).toMatch(/count/i);
    expect(stderr).toMatch(/latency/i);
    expect(stderr).toMatch(/errorRate|error rate/i);
    expect(stderr).toMatch(/999|status/i);
    expect(stderr).toContain('1bad-name');
    expect(stderr).toContain('notACuratedType');
    expect(stderr).toContain('/_mockforge/health');
    expect(stderr).toMatch(/override/i);
    expect(stderr).toContain('/valid-path');
  });

  it('exits 1 when responseOverrideBody is JSON null while responseOverrideStatus is SQL NULL', async () => {
    const cwd = await createTempCwd();
    const epId = '00000000-0000-0000-0000-000000000104';

    await prisma.$executeRawUnsafe(
      `INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "responseOverrideStatus", "responseOverrideBody", "createdAt", "updatedAt")
       VALUES ($1, 'GET', '/null-jsonb-orphan', 1, 0, 0, NULL, 'null'::jsonb, NOW(), NOW())`,
      epId,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Field" ("id", "endpointId", "name", "fieldType", "createdAt", "updatedAt")
       VALUES ('00000000-0000-0000-0000-000000000204', $1, 'id', 'uuid', NOW(), NOW())`,
      epId,
    );

    const validateCtx = createTestDeps({ cwd });
    const result = await runCli(['validate'], validateCtx.deps);

    expect(result.exitCode).toBe(1);
    expect(validateCtx.getStderr()).toContain('/null-jsonb-orphan');
    expect(validateCtx.getStderr()).toMatch(/response override body/i);
  });
});
