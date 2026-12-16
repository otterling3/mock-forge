import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/program.js';
import type { CliDependencies, CliLogger } from '../../src/cli/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';

function createBufferWriter() {
  const chunks: string[] = [];
  return {
    writer: {
      write(chunk: string) {
        chunks.push(chunk);
      },
    },
    output: () => chunks.join(''),
  };
}

function createCapturingLogger() {
  const warnings: Array<{ message: string; meta?: unknown }> = [];
  const logger: CliLogger = {
    debug() {},
    info() {},
    warn(message: string, meta?: unknown) {
      warnings.push({ message, meta });
    },
    error() {},
  };
  return { logger, warnings };
}

describe('CLI Program Seam — generate', () => {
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
    await prisma.$disconnect();
  });

  async function createTempCwd(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-generate-'));
    tempDirs.push(dir);
    return dir;
  }

  function createTestDeps(cwd: string) {
    const out = createBufferWriter();
    const err = createBufferWriter();
    const { logger, warnings } = createCapturingLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);

    const deps: CliDependencies = {
      service,
      logger,
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
      cwd,
    };

    return { deps, getStdout: out.output, getStderr: err.output, warnings };
  }

  it('defaults --out to data.json in cwd and exports formatted JSON keyed by "<METHOD> <path>"', async () => {
    const cwd = await createTempCwd();
    const addDeps = createTestDeps(cwd);

    const addUsers = await runCli(
      [
        'endpoint',
        'add',
        '/users',
        '--count',
        '3',
        '--fields',
        'id:uuid,name:fullName,active:boolean',
      ],
      addDeps.deps,
    );
    expect(addUsers.exitCode).toBe(0);

    const addOrders = await runCli(
      ['endpoint', 'add', '/orders', '--method', 'POST', '--count', '2', '--fields', 'id:uuid'],
      addDeps.deps,
    );
    expect(addOrders.exitCode).toBe(0);

    const genDeps = createTestDeps(cwd);
    const result = await runCli(['generate'], genDeps.deps);

    expect(result.exitCode).toBe(0);
    expect(genDeps.getStderr()).toBe('');
    expect(genDeps.getStdout()).toContain('data.json');

    const rawFile = await fs.readFile(path.join(cwd, 'data.json'), 'utf8');
    expect(rawFile).toContain('\n  "GET /users": [');

    const parsed = JSON.parse(rawFile) as Record<string, Array<Record<string, unknown>>>;
    expect(Object.keys(parsed).sort()).toEqual(['GET /users', 'POST /orders']);

    const users = parsed['GET /users'];
    expect(users).toHaveLength(3);
    for (const record of users ?? []) {
      expect(Object.keys(record).sort()).toEqual(['active', 'id', 'name']);
      expect(typeof record['id']).toBe('string');
      expect(typeof record['name']).toBe('string');
      expect(typeof record['active']).toBe('boolean');
    }

    const orders = parsed['POST /orders'];
    expect(orders).toHaveLength(2);
    for (const record of orders ?? []) {
      expect(Object.keys(record)).toEqual(['id']);
      expect(typeof record['id']).toBe('string');
    }
  });

  it('writes formatted JSON to custom nested --out path and fails cleanly on empty --out', async () => {
    const cwd = await createTempCwd();
    const { deps } = createTestDeps(cwd);

    await runCli(['endpoint', 'add', '/items', '--count', '1', '--fields', 'id:uuid'], deps);

    const customDeps = createTestDeps(cwd);
    const result = await runCli(
      ['generate', '--out', 'exports/nested/items.json'],
      customDeps.deps,
    );

    expect(result.exitCode).toBe(0);
    expect(customDeps.getStderr()).toBe('');

    const content = await fs.readFile(path.join(cwd, 'exports', 'nested', 'items.json'), 'utf8');
    const parsed = JSON.parse(content) as Record<string, unknown[]>;
    expect(parsed['GET /items']).toHaveLength(1);

    const badOutDeps = createTestDeps(cwd);
    const badResult = await runCli(['generate', '--out', '   '], badOutDeps.deps);
    expect(badResult.exitCode).toBe(1);
    expect(badOutDeps.getStderr()).toMatch(/output path/i);
  });

  it('generates valid, type-appropriate values for all 21 curated Field Types across fresh Records', async () => {
    const cwd = await createTempCwd();
    const { deps } = createTestDeps(cwd);

    const all21Spec = [
      'uuidField:uuid',
      'fullNameField:fullName',
      'firstNameField:firstName',
      'lastNameField:lastName',
      'emailField:email',
      'phoneField:phone',
      'usernameField:username',
      'numberField:number',
      'integerField:integer',
      'floatField:float',
      'booleanField:boolean',
      'dateField:date',
      'urlField:url',
      'textField:text',
      'sentenceField:sentence',
      'wordField:word',
      'avatarField:avatar',
      'cityField:city',
      'countryField:country',
      'companyField:company',
      'priceField:price',
    ].join(',');

    const addResult = await runCli(
      ['endpoint', 'add', '/all-types', '--count', '5', '--fields', all21Spec],
      deps,
    );
    expect(addResult.exitCode).toBe(0);

    const genDeps = createTestDeps(cwd);
    const genResult = await runCli(['generate'], genDeps.deps);
    expect(genResult.exitCode).toBe(0);
    expect(genDeps.getStderr()).toBe('');

    const raw = await fs.readFile(path.join(cwd, 'data.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, Array<Record<string, unknown>>>;
    const records = parsed['GET /all-types'] ?? [];
    expect(records).toHaveLength(5);

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    for (const rec of records) {
      expect(typeof rec['uuidField']).toBe('string');
      expect(rec['uuidField']).toMatch(uuidRegex);

      for (const strKey of [
        'fullNameField',
        'firstNameField',
        'lastNameField',
        'phoneField',
        'usernameField',
        'textField',
        'sentenceField',
        'wordField',
        'cityField',
        'countryField',
        'companyField',
      ]) {
        expect(typeof rec[strKey]).toBe('string');
        expect((rec[strKey] as string).trim().length).toBeGreaterThan(0);
      }

      expect(typeof rec['emailField']).toBe('string');
      expect(rec['emailField']).toMatch(emailRegex);

      expect(typeof rec['numberField']).toBe('number');
      expect(Number.isFinite(rec['numberField'])).toBe(true);

      expect(typeof rec['integerField']).toBe('number');
      expect(Number.isInteger(rec['integerField'])).toBe(true);

      expect(typeof rec['floatField']).toBe('number');
      expect(Number.isFinite(rec['floatField'])).toBe(true);

      expect(typeof rec['booleanField']).toBe('boolean');

      expect(typeof rec['dateField']).toBe('string');
      expect(Number.isNaN(Date.parse(rec['dateField'] as string))).toBe(false);

      expect(typeof rec['urlField']).toBe('string');
      expect(() => new URL(rec['urlField'] as string)).not.toThrow();

      expect(typeof rec['avatarField']).toBe('string');
      expect(() => new URL(rec['avatarField'] as string)).not.toThrow();

      expect(typeof rec['priceField']).toBe('string');
      expect(Number.isFinite(Number(rec['priceField']))).toBe(true);
    }

    const uuids = new Set(records.map((r) => r['uuidField']));
    expect(uuids.size).toBe(5);
  });

  it('filters by --endpoint (normalizing path) and optional --method, and fails cleanly when not found or invalid', async () => {
    const cwd = await createTempCwd();
    const { deps } = createTestDeps(cwd);

    await runCli(
      ['endpoint', 'add', '/users', '--method', 'GET', '--count', '2', '--fields', 'id:uuid'],
      deps,
    );
    await runCli(
      ['endpoint', 'add', '/users', '--method', 'POST', '--count', '1', '--fields', 'email:email'],
      deps,
    );
    await runCli(
      ['endpoint', 'add', '/orders', '--method', 'POST', '--count', '4', '--fields', 'total:price'],
      deps,
    );

    const endpointOnlyDeps = createTestDeps(cwd);
    const endpointOnlyResult = await runCli(
      ['generate', '--endpoint', 'orders/', '--out', 'orders.json'],
      endpointOnlyDeps.deps,
    );
    expect(endpointOnlyResult.exitCode).toBe(0);
    expect(endpointOnlyDeps.getStderr()).toBe('');
    const ordersJson = JSON.parse(
      await fs.readFile(path.join(cwd, 'orders.json'), 'utf8'),
    ) as Record<string, unknown[]>;
    expect(Object.keys(ordersJson)).toEqual(['POST /orders']);
    expect(ordersJson['POST /orders']).toHaveLength(4);

    const methodAndEndpointDeps = createTestDeps(cwd);
    const methodAndEndpointResult = await runCli(
      ['generate', '--endpoint', '/users/', '--method', 'post', '--out', 'post-users.json'],
      methodAndEndpointDeps.deps,
    );
    expect(methodAndEndpointResult.exitCode).toBe(0);
    expect(methodAndEndpointDeps.getStderr()).toBe('');
    const postUsersJson = JSON.parse(
      await fs.readFile(path.join(cwd, 'post-users.json'), 'utf8'),
    ) as Record<string, Array<Record<string, unknown>>>;
    expect(Object.keys(postUsersJson)).toEqual(['POST /users']);
    expect(postUsersJson['POST /users']).toHaveLength(1);
    expect(Object.keys(postUsersJson['POST /users']?.[0] ?? {})).toEqual(['email']);

    const methodOnlyDeps = createTestDeps(cwd);
    const methodOnlyResult = await runCli(
      ['generate', '--method', 'POST', '--out', 'all-post.json'],
      methodOnlyDeps.deps,
    );
    expect(methodOnlyResult.exitCode).toBe(0);
    const allPostJson = JSON.parse(
      await fs.readFile(path.join(cwd, 'all-post.json'), 'utf8'),
    ) as Record<string, unknown[]>;
    expect(Object.keys(allPostJson).sort()).toEqual(['POST /orders', 'POST /users']);

    const missingPathDeps = createTestDeps(cwd);
    const missingPathResult = await runCli(
      ['generate', '--endpoint', '/missing'],
      missingPathDeps.deps,
    );
    expect(missingPathResult.exitCode).toBe(1);
    expect(missingPathDeps.getStderr()).toMatch(/not found/i);

    const missingMethodMatchDeps = createTestDeps(cwd);
    const missingMethodMatchResult = await runCli(
      ['generate', '--endpoint', '/users', '--method', 'DELETE'],
      missingMethodMatchDeps.deps,
    );
    expect(missingMethodMatchResult.exitCode).toBe(1);
    expect(missingMethodMatchDeps.getStderr()).toMatch(/not found/i);

    const missingMethodOnlyDeps = createTestDeps(cwd);
    const missingMethodOnlyResult = await runCli(
      ['generate', '--method', 'DELETE'],
      missingMethodOnlyDeps.deps,
    );
    expect(missingMethodOnlyResult.exitCode).toBe(1);
    expect(missingMethodOnlyDeps.getStderr()).toMatch(/not found/i);

    const invalidMethodDeps = createTestDeps(cwd);
    const invalidMethodResult = await runCli(
      ['generate', '--endpoint', '/users', '--method', 'OPTIONS'],
      invalidMethodDeps.deps,
    );
    expect(invalidMethodResult.exitCode).toBe(1);
    expect(invalidMethodDeps.getStderr().trim().length).toBeGreaterThan(0);

    const reservedPathDeps = createTestDeps(cwd);
    const reservedPathResult = await runCli(
      ['generate', '--endpoint', '/_mockforge/health'],
      reservedPathDeps.deps,
    );
    expect(reservedPathResult.exitCode).toBe(1);
    expect(reservedPathDeps.getStderr().trim().length).toBeGreaterThan(0);
  });

  it('ignores Response Overrides, Fault Injection errorRate, and latencyMs when generating Records', async () => {
    const cwd = await createTempCwd();
    const { deps } = createTestDeps(cwd);

    await runCli(
      [
        'endpoint',
        'add',
        '/payments',
        '--count',
        '3',
        '--latency',
        '5000',
        '--error-rate',
        '1',
        '--fields',
        'id:uuid,amount:price',
      ],
      deps,
    );

    await prisma.endpoint.update({
      where: { method_path: { method: 'GET', path: '/payments' } },
      data: {
        responseOverrideStatus: 503,
        responseOverrideBody: { error: 'Service unavailable override' },
      },
    });

    const genDeps = createTestDeps(cwd);
    const startedAt = Date.now();
    const result = await runCli(['generate'], genDeps.deps);
    const elapsedMs = Date.now() - startedAt;

    expect(result.exitCode).toBe(0);
    expect(genDeps.getStderr()).toBe('');
    expect(elapsedMs).toBeLessThan(2000);

    const parsed = JSON.parse(await fs.readFile(path.join(cwd, 'data.json'), 'utf8')) as Record<
      string,
      Array<Record<string, unknown>>
    >;
    const payments = parsed['GET /payments'];
    expect(payments).toHaveLength(3);
    for (const record of payments ?? []) {
      expect(Object.keys(record).sort()).toEqual(['amount', 'id']);
      expect(record).not.toHaveProperty('error');
    }
  });

  it('produces {} per Record and logs a warning when an Endpoint has zero Fields', async () => {
    const cwd = await createTempCwd();
    await prisma.endpoint.create({
      data: {
        method: 'GET',
        path: '/empty-fields',
        count: 3,
        latencyMs: 0,
        errorRate: 0,
      },
    });

    const genDeps = createTestDeps(cwd);
    const result = await runCli(['generate'], genDeps.deps);

    expect(result.exitCode).toBe(0);
    expect(genDeps.getStderr()).toBe('');
    expect(genDeps.warnings.length).toBeGreaterThanOrEqual(1);
    expect(genDeps.warnings.some((w) => /no fields/i.test(w.message))).toBe(true);

    const parsed = JSON.parse(await fs.readFile(path.join(cwd, 'data.json'), 'utf8')) as Record<
      string,
      unknown[]
    >;
    expect(parsed['GET /empty-fields']).toEqual([{}, {}, {}]);
  });

  it('exports {} for an empty database, [] for count 0, and resolves default service lazily from DATABASE_URL', async () => {
    const cwd = await createTempCwd();
    const emptyDeps = createTestDeps(cwd);
    const emptyResult = await runCli(['generate'], emptyDeps.deps);

    expect(emptyResult.exitCode).toBe(0);
    expect(emptyDeps.getStderr()).toBe('');
    expect(JSON.parse(await fs.readFile(path.join(cwd, 'data.json'), 'utf8'))).toEqual({});

    await runCli(
      ['endpoint', 'add', '/zero-count', '--count', '0', '--fields', 'id:uuid'],
      emptyDeps.deps,
    );

    const out = createBufferWriter();
    const err = createBufferWriter();
    const { logger } = createCapturingLogger();
    const originalDbUrl = process.env['DATABASE_URL'];
    process.env['DATABASE_URL'] = process.env['TEST_DATABASE_URL'];
    try {
      const lazyResult = await runCli(['generate', '--out', 'lazy.json'], {
        logger,
        stdout: out.writer,
        stderr: err.writer,
        isInteractive: false,
        cwd,
      });
      expect(lazyResult.exitCode).toBe(0);
      expect(err.output()).toBe('');
      expect(JSON.parse(await fs.readFile(path.join(cwd, 'lazy.json'), 'utf8'))).toEqual({
        'GET /zero-count': [],
      });
    } finally {
      if (originalDbUrl === undefined) {
        delete process.env['DATABASE_URL'];
      } else {
        process.env['DATABASE_URL'] = originalDbUrl;
      }
    }
  });
});
