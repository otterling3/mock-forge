import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

function createSilentLogger(): CliLogger {
  return {
    debug() {},
    info() {},
    warn() {},
    error() {},
  };
}

describe('CLI Program Seam — endpoint update and remove', () => {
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

  it('updates only specified latency and error-rate on GET /users while preserving count, Fields, and Response Override', async () => {
    const addDeps = createTestDeps();
    const addResult = await runCli(
      [
        'endpoint',
        'add',
        '/users',
        '--count',
        '15',
        '--latency',
        '50',
        '--error-rate',
        '0.05',
        '--fields',
        'id:uuid,email:email',
      ],
      addDeps.deps,
    );
    expect(addResult.exitCode).toBe(0);

    await prisma.endpoint.update({
      where: { method_path: { method: 'GET', path: '/users' } },
      data: {
        responseOverrideStatus: 202,
        responseOverrideBody: { queued: true },
      },
    });

    const updateDeps = createTestDeps();
    const result = await runCli(
      ['endpoint', 'update', '/users', '--latency', '300', '--error-rate', '0.1'],
      updateDeps.deps,
    );

    expect(result.exitCode).toBe(0);
    expect(updateDeps.getStderr()).toBe('');
    expect(updateDeps.getStdout()).toContain('GET /users');
    expect(updateDeps.getStdout()).toContain('300ms');
    expect(updateDeps.getStdout()).toContain('0.1');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: { orderBy: { name: 'asc' } } },
    });

    expect(persisted).not.toBeNull();
    expect(persisted?.count).toBe(15);
    expect(persisted?.latencyMs).toBe(300);
    expect(persisted?.errorRate).toBe(0.1);
    expect(persisted?.responseOverrideStatus).toBe(202);
    expect(persisted?.responseOverrideBody).toEqual({ queued: true });
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'email', fieldType: 'email' },
      { name: 'id', fieldType: 'uuid' },
    ]);
  });

  it('supports --method, --count, path normalization, and boundary values without affecting other methods on the same path', async () => {
    const addDeps = createTestDeps();
    expect(
      (
        await runCli(
          [
            'endpoint',
            'add',
            '/orders',
            '--method',
            'GET',
            '--count',
            '10',
            '--latency',
            '20',
            '--error-rate',
            '0.2',
            '--fields',
            'id:uuid',
          ],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCli(
          [
            'endpoint',
            'add',
            '/orders',
            '--method',
            'POST',
            '--count',
            '5',
            '--latency',
            '100',
            '--error-rate',
            '0.5',
            '--fields',
            'id:uuid,total:price',
          ],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);

    const updateDeps = createTestDeps();
    const updateResult = await runCli(
      ['endpoint', 'update', 'orders/', '--method', 'post', '--count', '25'],
      updateDeps.deps,
    );

    expect(updateResult.exitCode).toBe(0);
    expect(updateDeps.getStderr()).toBe('');
    expect(updateDeps.getStdout()).toContain('POST /orders');
    expect(updateDeps.getStdout()).toContain('count: 25');

    const postEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
      include: { fields: true },
    });
    expect(postEndpoint?.count).toBe(25);
    expect(postEndpoint?.latencyMs).toBe(100);
    expect(postEndpoint?.errorRate).toBe(0.5);
    expect(postEndpoint?.fields).toHaveLength(2);

    const getEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/orders' } },
    });
    expect(getEndpoint?.count).toBe(10);
    expect(getEndpoint?.latencyMs).toBe(20);
    expect(getEndpoint?.errorRate).toBe(0.2);

    const boundaryDeps = createTestDeps();
    const boundaryResult = await runCli(
      ['endpoint', 'update', '/orders', '--count', '0', '--latency', '0', '--error-rate', '1'],
      boundaryDeps.deps,
    );
    expect(boundaryResult.exitCode).toBe(0);

    const updatedGet = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/orders' } },
    });
    expect(updatedGet?.count).toBe(0);
    expect(updatedGet?.latencyMs).toBe(0);
    expect(updatedGet?.errorRate).toBe(1);
  });

  it('rejects updating a non-existent Endpoint with exit code 1', async () => {
    const addDeps = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], addDeps.deps)).exitCode,
    ).toBe(0);

    const missingPathDeps = createTestDeps();
    const missingPathResult = await runCli(
      ['endpoint', 'update', '/missing', '--count', '5'],
      missingPathDeps.deps,
    );
    expect(missingPathResult.exitCode).toBe(1);
    expect(missingPathDeps.getStderr()).toMatch(/not found/i);

    const wrongMethodDeps = createTestDeps();
    const wrongMethodResult = await runCli(
      ['endpoint', 'update', '/users', '--method', 'POST', '--count', '5'],
      wrongMethodDeps.deps,
    );
    expect(wrongMethodResult.exitCode).toBe(1);
    expect(wrongMethodDeps.getStderr()).toMatch(/not found/i);
  });

  it.each([
    {
      label: 'missing path argument',
      args: ['endpoint', 'update'],
    },
    {
      label: 'no update settings provided',
      args: ['endpoint', 'update', '/users'],
    },
    {
      label: 'negative count',
      args: ['endpoint', 'update', '/users', '--count', '-1'],
    },
    {
      label: 'negative count with equals syntax',
      args: ['endpoint', 'update', '/users', '--count=-1'],
    },
    {
      label: 'non-integer count',
      args: ['endpoint', 'update', '/users', '--count', '2.5'],
    },
    {
      label: 'empty count',
      args: ['endpoint', 'update', '/users', '--count', ''],
    },
    {
      label: 'negative latency',
      args: ['endpoint', 'update', '/users', '--latency=-5'],
    },
    {
      label: 'non-integer latency',
      args: ['endpoint', 'update', '/users', '--latency', '10.5'],
    },
    {
      label: 'error-rate below 0',
      args: ['endpoint', 'update', '/users', '--error-rate=-0.1'],
    },
    {
      label: 'error-rate above 1',
      args: ['endpoint', 'update', '/users', '--error-rate', '1.1'],
    },
    {
      label: 'non-numeric error-rate',
      args: ['endpoint', 'update', '/users', '--error-rate', 'abc'],
    },
    {
      label: 'unsupported HTTP method',
      args: ['endpoint', 'update', '/users', '--method', 'OPTIONS', '--count', '5'],
    },
    {
      label: 'reserved /_mockforge path',
      args: ['endpoint', 'update', '/_mockforge/health', '--count', '5'],
    },
    {
      label: 'path with query string',
      args: ['endpoint', 'update', '/users?x=1', '--count', '5'],
    },
    {
      label: 'path with whitespace',
      args: ['endpoint', 'update', '/my users', '--count', '5'],
    },
  ])(
    'fails with exit code 1 and preserves existing Endpoint on invalid update ($label)',
    async ({ args }) => {
      const addDeps = createTestDeps();
      expect(
        (
          await runCli(
            [
              'endpoint',
              'add',
              '/users',
              '--count',
              '10',
              '--latency',
              '25',
              '--error-rate',
              '0.2',
              '--fields',
              'id:uuid',
            ],
            addDeps.deps,
          )
        ).exitCode,
      ).toBe(0);

      const updateDeps = createTestDeps();
      const result = await runCli(args, updateDeps.deps);

      expect(result.exitCode).toBe(1);
      expect(updateDeps.getStderr().trim().length).toBeGreaterThan(0);

      const persisted = await prisma.endpoint.findUnique({
        where: { method_path: { method: 'GET', path: '/users' } },
      });
      expect(persisted?.count).toBe(10);
      expect(persisted?.latencyMs).toBe(25);
      expect(persisted?.errorRate).toBe(0.2);
    },
  );

  it('removes an Endpoint with default GET or explicit --method and cascades deletion of its Fields', async () => {
    const addDeps = createTestDeps();
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/users', '--fields', 'id:uuid,name:fullName'],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/users', '--method', 'POST', '--fields', 'id:uuid'],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);

    const removeGetDeps = createTestDeps();
    const removeGetResult = await runCli(['endpoint', 'remove', 'users/'], removeGetDeps.deps);

    expect(removeGetResult.exitCode).toBe(0);
    expect(removeGetDeps.getStderr()).toBe('');
    expect(removeGetDeps.getStdout()).toContain('GET /users');

    expect(
      await prisma.endpoint.findUnique({
        where: { method_path: { method: 'GET', path: '/users' } },
      }),
    ).toBeNull();

    const remainingEndpoints = await prisma.endpoint.findMany({ include: { fields: true } });
    expect(remainingEndpoints).toHaveLength(1);
    expect(remainingEndpoints[0]?.method).toBe('POST');
    expect(remainingEndpoints[0]?.path).toBe('/users');

    expect(await prisma.field.count()).toBe(1);

    const removePostDeps = createTestDeps();
    const removePostResult = await runCli(
      ['endpoint', 'remove', '/users', '--method', 'post'],
      removePostDeps.deps,
    );

    expect(removePostResult.exitCode).toBe(0);
    expect(removePostDeps.getStderr()).toBe('');
    expect(removePostDeps.getStdout()).toContain('POST /users');
    expect(await prisma.endpoint.count()).toBe(0);
    expect(await prisma.field.count()).toBe(0);
  });

  it('rejects removing a non-existent Endpoint with exit code 1 while keeping existing Endpoints intact', async () => {
    const addDeps = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], addDeps.deps)).exitCode,
    ).toBe(0);

    const missingPathDeps = createTestDeps();
    const missingPathResult = await runCli(
      ['endpoint', 'remove', '/missing'],
      missingPathDeps.deps,
    );
    expect(missingPathResult.exitCode).toBe(1);
    expect(missingPathDeps.getStderr()).toMatch(/not found/i);

    const wrongMethodDeps = createTestDeps();
    const wrongMethodResult = await runCli(
      ['endpoint', 'remove', '/users', '--method', 'DELETE'],
      wrongMethodDeps.deps,
    );
    expect(wrongMethodResult.exitCode).toBe(1);
    expect(wrongMethodDeps.getStderr()).toMatch(/not found/i);

    expect(await prisma.endpoint.count()).toBe(1);
    expect(await prisma.field.count()).toBe(1);
  });

  it.each([
    {
      label: 'missing path argument',
      args: ['endpoint', 'remove'],
    },
    {
      label: 'unsupported HTTP method',
      args: ['endpoint', 'remove', '/users', '--method', 'OPTIONS'],
    },
    {
      label: 'reserved /_mockforge path',
      args: ['endpoint', 'remove', '/_mockforge'],
    },
    {
      label: 'path with query string',
      args: ['endpoint', 'remove', '/users?active=true'],
    },
    {
      label: 'path with whitespace',
      args: ['endpoint', 'remove', '/my users'],
    },
  ])(
    'fails with exit code 1 and preserves existing Endpoints on invalid remove ($label)',
    async ({ args }) => {
      const addDeps = createTestDeps();
      expect(
        (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], addDeps.deps)).exitCode,
      ).toBe(0);

      const removeDeps = createTestDeps();
      const result = await runCli(args, removeDeps.deps);

      expect(result.exitCode).toBe(1);
      expect(removeDeps.getStderr().trim().length).toBeGreaterThan(0);
      expect(await prisma.endpoint.count()).toBe(1);
      expect(await prisma.field.count()).toBe(1);
    },
  );
});
