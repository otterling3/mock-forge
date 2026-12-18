import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/program.js';
import type { CliDependencies } from '../../src/cli/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';
import { createBufferWriter, createSilentLogger } from '../helpers/io.js';

describe('CLI Program Seam — response set and clear', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrismaClient();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  function createTestDeps() {
    const out = createBufferWriter();
    const err = createBufferWriter();
    const logger = createSilentLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);

    const deps: CliDependencies = {
      service,
      logger,
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
    };

    return { deps, getStdout: out.output, getStderr: err.output };
  }

  it('persists a Response Override with status and JSON body on a GET Endpoint and reflects it in endpoint list', async () => {
    const seed = createTestDeps();
    const addResult = await runCli(
      ['endpoint', 'add', '/users', '--fields', 'id:uuid,name:fullName'],
      seed.deps,
    );
    expect(addResult.exitCode).toBe(0);

    const setDeps = createTestDeps();
    const setResult = await runCli(
      ['response', 'set', '/users', '--status', '404', '--body', '{"error": "Not found"}'],
      setDeps.deps,
    );

    expect(setResult.exitCode).toBe(0);
    expect(setDeps.getStderr()).toBe('');
    expect(setDeps.getStdout()).toContain('GET /users');
    expect(setDeps.getStdout()).toContain('404');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
    });
    expect(persisted?.responseOverrideStatus).toBe(404);
    expect(persisted?.responseOverrideBody).toEqual({ error: 'Not found' });

    const listDeps = createTestDeps();
    const listResult = await runCli(['endpoint', 'list'], listDeps.deps);
    expect(listResult.exitCode).toBe(0);
    expect(listDeps.getStderr()).toBe('');
    expect(listDeps.getStdout()).toContain('GET /users');
    expect(listDeps.getStdout()).toContain('override: 404 {"error":"Not found"}');
  });

  it('targets a specific HTTP method and normalized path without affecting sibling methods, and overwrites existing overrides', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/orders', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/orders', '--method', 'POST', '--fields', 'id:uuid'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);

    const firstSet = createTestDeps();
    const firstResult = await runCli(
      [
        'response',
        'set',
        'orders/',
        '--method',
        'post',
        '--status',
        '202',
        '--body',
        '{"queued":true}',
      ],
      firstSet.deps,
    );
    expect(firstResult.exitCode).toBe(0);
    expect(firstSet.getStderr()).toBe('');
    expect(firstSet.getStdout()).toContain('POST /orders');

    const getEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/orders' } },
    });
    expect(getEndpoint?.responseOverrideStatus).toBeNull();

    const postEndpointAfterFirst = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
    });
    expect(postEndpointAfterFirst?.responseOverrideStatus).toBe(202);
    expect(postEndpointAfterFirst?.responseOverrideBody).toEqual({ queued: true });

    const overwriteSet = createTestDeps();
    const overwriteResult = await runCli(
      ['response', 'set', '/orders', '-m', 'POST', '-s', '429', '-b', '{"retryAfter":30}'],
      overwriteSet.deps,
    );
    expect(overwriteResult.exitCode).toBe(0);
    expect(overwriteSet.getStderr()).toBe('');

    const postEndpointAfterOverwrite = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
    });
    expect(postEndpointAfterOverwrite?.responseOverrideStatus).toBe(429);
    expect(postEndpointAfterOverwrite?.responseOverrideBody).toEqual({ retryAfter: 30 });
  });

  it('supports partial non-interactive overrides (--status defaults body to {}, --body defaults status to 200) and rejects omitting both', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/status-only', '--fields', 'id:uuid'], seed.deps))
        .exitCode,
    ).toBe(0);
    expect(
      (await runCli(['endpoint', 'add', '/body-only', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);
    expect(
      (await runCli(['endpoint', 'add', '/null-body', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const statusOnlyDeps = createTestDeps();
    const statusOnlyResult = await runCli(
      ['response', 'set', '/status-only', '--status', '204'],
      statusOnlyDeps.deps,
    );
    expect(statusOnlyResult.exitCode).toBe(0);
    expect(statusOnlyDeps.getStderr()).toBe('');

    const statusOnlyPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/status-only' } },
    });
    expect(statusOnlyPersisted?.responseOverrideStatus).toBe(204);
    expect(statusOnlyPersisted?.responseOverrideBody).toEqual({});

    const bodyOnlyDeps = createTestDeps();
    const bodyOnlyResult = await runCli(
      ['response', 'set', '/body-only', '--body', '{"ok":true}'],
      bodyOnlyDeps.deps,
    );
    expect(bodyOnlyResult.exitCode).toBe(0);
    expect(bodyOnlyDeps.getStderr()).toBe('');

    const bodyOnlyPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/body-only' } },
    });
    expect(bodyOnlyPersisted?.responseOverrideStatus).toBe(200);
    expect(bodyOnlyPersisted?.responseOverrideBody).toEqual({ ok: true });

    const nullBodyDeps = createTestDeps();
    const nullBodyResult = await runCli(
      ['response', 'set', '/null-body', '--body', 'null'],
      nullBodyDeps.deps,
    );
    expect(nullBodyResult.exitCode).toBe(0);
    expect(nullBodyDeps.getStderr()).toBe('');

    const nullBodyPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/null-body' } },
    });
    expect(nullBodyPersisted?.responseOverrideStatus).toBe(200);
    expect(nullBodyPersisted?.responseOverrideBody).toBeNull();

    const neitherDeps = createTestDeps();
    const neitherResult = await runCli(['response', 'set', '/status-only'], neitherDeps.deps);
    expect(neitherResult.exitCode).toBe(1);
    expect(neitherDeps.getStderr().trim().length).toBeGreaterThan(0);
  });

  it('accepts boundary HTTP status codes 100 and 599', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/bounds', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const lowDeps = createTestDeps();
    expect(
      (await runCli(['response', 'set', '/bounds', '--status', '100'], lowDeps.deps)).exitCode,
    ).toBe(0);
    expect(lowDeps.getStderr()).toBe('');

    const highDeps = createTestDeps();
    expect(
      (await runCli(['response', 'set', '/bounds', '--status', '599'], highDeps.deps)).exitCode,
    ).toBe(0);
    expect(highDeps.getStderr()).toBe('');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/bounds' } },
    });
    expect(persisted?.responseOverrideStatus).toBe(599);
  });

  it.each([
    {
      label: 'missing path',
      args: ['response', 'set', '--status', '200'],
      expectedPattern: /path/i,
    },
    {
      label: 'omitted status and body',
      args: ['response', 'set', '/users'],
      expectedPattern: /status.*body/i,
    },
    {
      label: 'invalid JSON body',
      args: ['response', 'set', '/users', '--body', '{bad json'],
      expectedPattern: /json/i,
    },
    {
      label: 'empty JSON body string',
      args: ['response', 'set', '/users', '--body', ''],
      expectedPattern: /json/i,
    },
    {
      label: 'status below 100',
      args: ['response', 'set', '/users', '--status', '99'],
      expectedPattern: /100 and 599/,
    },
    {
      label: 'status above 599',
      args: ['response', 'set', '/users', '--status', '600'],
      expectedPattern: /100 and 599/,
    },
    {
      label: 'negative status',
      args: ['response', 'set', '/users', '--status=-1'],
      expectedPattern: /100 and 599/,
    },
    {
      label: 'non-integer status',
      args: ['response', 'set', '/users', '--status', '200.5'],
      expectedPattern: /integer/i,
    },
    {
      label: 'non-numeric status',
      args: ['response', 'set', '/users', '--status', 'abc'],
      expectedPattern: /status/i,
    },
    {
      label: 'empty status',
      args: ['response', 'set', '/users', '--status', ''],
      expectedPattern: /status/i,
    },
    {
      label: 'unsupported HTTP method',
      args: ['response', 'set', '/users', '--method', 'OPTIONS', '--status', '200'],
      expectedPattern: /method|GET|POST/i,
    },
    {
      label: 'reserved /_mockforge path',
      args: ['response', 'set', '/_mockforge', '--status', '200'],
      expectedPattern: /reserved/i,
    },
  ])(
    'fails with exit code 1 and clear error for $label on response set',
    async ({ args, expectedPattern }) => {
      const seed = createTestDeps();
      await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps);

      const { deps, getStderr } = createTestDeps();
      const result = await runCli(args, deps);

      expect(result.exitCode).toBe(1);
      expect(getStderr()).toMatch(expectedPattern);

      const persisted = await prisma.endpoint.findUnique({
        where: { method_path: { method: 'GET', path: '/users' } },
      });
      expect(persisted?.responseOverrideStatus).toBeNull();
    },
  );

  it('fails with exit code 1 and clear error when setting a Response Override on a non-existent Endpoint', async () => {
    const seed = createTestDeps();
    await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps);

    const missingPathDeps = createTestDeps();
    const missingPathResult = await runCli(
      ['response', 'set', '/missing', '--status', '404'],
      missingPathDeps.deps,
    );
    expect(missingPathResult.exitCode).toBe(1);
    expect(missingPathDeps.getStderr()).toMatch(/not found/i);

    const wrongMethodDeps = createTestDeps();
    const wrongMethodResult = await runCli(
      ['response', 'set', '/users', '--method', 'POST', '--status', '404'],
      wrongMethodDeps.deps,
    );
    expect(wrongMethodResult.exitCode).toBe(1);
    expect(wrongMethodDeps.getStderr()).toMatch(/not found/i);
  });

  it('clears an active Response Override on a GET Endpoint and reflects override: none in endpoint list', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['response', 'set', '/users', '--status', '503', '--body', '{"error":"Unavailable"}'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);

    const clearDeps = createTestDeps();
    const clearResult = await runCli(['response', 'clear', '/users'], clearDeps.deps);

    expect(clearResult.exitCode).toBe(0);
    expect(clearDeps.getStderr()).toBe('');
    expect(clearDeps.getStdout()).toContain('GET /users');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
    });
    expect(persisted?.responseOverrideStatus).toBeNull();
    expect(persisted?.responseOverrideBody).toBeNull();

    const listDeps = createTestDeps();
    const listResult = await runCli(['endpoint', 'list'], listDeps.deps);
    expect(listResult.exitCode).toBe(0);
    expect(listDeps.getStdout()).toContain('override: none');
  });

  it('clears Response Override only for the specified --method and normalized path', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/orders', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/orders', '--method', 'POST', '--fields', 'id:uuid'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['response', 'set', '/orders', '--status', '400', '--body', '{"bad":"get"}'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          [
            'response',
            'set',
            '/orders',
            '--method',
            'POST',
            '--status',
            '422',
            '--body',
            '{"bad":"post"}',
          ],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);

    const clearDeps = createTestDeps();
    const clearResult = await runCli(
      ['response', 'clear', 'orders/', '--method', 'post'],
      clearDeps.deps,
    );
    expect(clearResult.exitCode).toBe(0);
    expect(clearDeps.getStderr()).toBe('');
    expect(clearDeps.getStdout()).toContain('POST /orders');

    const postPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
    });
    expect(postPersisted?.responseOverrideStatus).toBeNull();
    expect(postPersisted?.responseOverrideBody).toBeNull();

    const getPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/orders' } },
    });
    expect(getPersisted?.responseOverrideStatus).toBe(400);
    expect(getPersisted?.responseOverrideBody).toEqual({ bad: 'get' });
  });

  it('succeeds idempotently when clearing an Endpoint with no active Response Override', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const clearDeps = createTestDeps();
    const clearResult = await runCli(['response', 'clear', '/users'], clearDeps.deps);

    expect(clearResult.exitCode).toBe(0);
    expect(clearDeps.getStderr()).toBe('');
    expect(clearDeps.getStdout()).toContain('Cleared response override on GET /users');
  });

  it('fails with exit code 1 and clear error when clearing a non-existent Endpoint or invalid clear arguments', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const missingDeps = createTestDeps();
    const missingResult = await runCli(['response', 'clear', '/missing'], missingDeps.deps);
    expect(missingResult.exitCode).toBe(1);
    expect(missingDeps.getStderr()).toMatch(/not found/i);

    const wrongMethodDeps = createTestDeps();
    const wrongMethodResult = await runCli(
      ['response', 'clear', '/users', '--method', 'DELETE'],
      wrongMethodDeps.deps,
    );
    expect(wrongMethodResult.exitCode).toBe(1);
    expect(wrongMethodDeps.getStderr()).toMatch(/not found/i);

    const noPathDeps = createTestDeps();
    const noPathResult = await runCli(['response', 'clear'], noPathDeps.deps);
    expect(noPathResult.exitCode).toBe(1);
    expect(noPathDeps.getStderr()).toMatch(/missing required argument 'path'/i);

    const helpDeps = createTestDeps();
    const helpResult = await runCli(['response', 'clear', '--help'], helpDeps.deps);
    expect(helpResult.exitCode).toBe(0);
    expect(helpDeps.getStdout()).toContain('clear [options] <path>');

    const neitherSetDeps = createTestDeps();
    const neitherSetResult = await runCli(['response', 'set', '/users'], neitherSetDeps.deps);
    expect(neitherSetResult.exitCode).toBe(1);
    expect(neitherSetDeps.getStderr()).not.toMatch(/--status|--body/);

    const badMethodDeps = createTestDeps();
    const badMethodResult = await runCli(
      ['response', 'clear', '/users', '--method', 'TRACE'],
      badMethodDeps.deps,
    );
    expect(badMethodResult.exitCode).toBe(1);
    expect(badMethodDeps.getStderr().trim().length).toBeGreaterThan(0);

    const reservedDeps = createTestDeps();
    const reservedResult = await runCli(['response', 'clear', '/_mockforge'], reservedDeps.deps);
    expect(reservedResult.exitCode).toBe(1);
    expect(reservedDeps.getStderr()).toMatch(/reserved/i);
  });

  it('supports JSON array and primitive bodies on response set and renders them in endpoint list', async () => {
    const seed = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/items', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const arrayDeps = createTestDeps();
    const arrayResult = await runCli(
      ['response', 'set', '/items', '--status', '200', '--body', '[{"id":1},{"id":2}]'],
      arrayDeps.deps,
    );
    expect(arrayResult.exitCode).toBe(0);
    expect(arrayDeps.getStderr()).toBe('');

    const listDeps = createTestDeps();
    const listResult = await runCli(['endpoint', 'list'], listDeps.deps);
    expect(listResult.exitCode).toBe(0);
    expect(listDeps.getStdout()).toContain('override: 200 [{"id":1},{"id":2}]');
  });
});
