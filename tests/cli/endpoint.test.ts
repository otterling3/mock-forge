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

describe('CLI Program Seam — endpoint add and list', () => {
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

  it('persists a GET /users Endpoint with its Fields in PostgreSQL and reports success', async () => {
    const { deps, getStdout, getStderr } = createTestDeps();

    const result = await runCli(
      [
        'endpoint',
        'add',
        '/users',
        '--count',
        '10',
        '--fields',
        'id:uuid,name:fullName,email:email',
      ],
      deps,
    );

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(getStdout()).toContain('GET /users');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: { orderBy: { name: 'asc' } } },
    });

    expect(persisted).not.toBeNull();
    expect(persisted?.count).toBe(10);
    expect(persisted?.latencyMs).toBe(0);
    expect(persisted?.errorRate).toBe(0);
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'email', fieldType: 'email' },
      { name: 'id', fieldType: 'uuid' },
      { name: 'name', fieldType: 'fullName' },
    ]);
  });

  it('supports POST, PUT, PATCH, DELETE methods, latency, error-rate, and normalizes paths', async () => {
    const { deps, getStdout, getStderr } = createTestDeps();

    const postResult = await runCli(
      [
        'endpoint',
        'add',
        'orders/',
        '--method',
        'post',
        '--count',
        '5',
        '--latency',
        '120',
        '--error-rate',
        '0.25',
        '--fields',
        'id:uuid,total:price',
      ],
      deps,
    );
    expect(postResult.exitCode).toBe(0);

    const putResult = await runCli(
      ['endpoint', 'add', '/orders/1/', '--method', 'PUT', '--fields', 'status:word'],
      deps,
    );
    expect(putResult.exitCode).toBe(0);

    const patchResult = await runCli(
      ['endpoint', 'add', 'orders/1', '--method', 'PATCH', '--fields', 'note:sentence'],
      deps,
    );
    expect(patchResult.exitCode).toBe(0);

    const deleteResult = await runCli(
      ['endpoint', 'add', '/', '--method', 'DELETE', '--fields', 'ok:boolean'],
      deps,
    );
    expect(deleteResult.exitCode).toBe(0);

    const doubleLeadingSlashResult = await runCli(
      ['endpoint', 'add', '//users/', '--method', 'GET', '--fields', 'id:uuid'],
      deps,
    );
    expect(doubleLeadingSlashResult.exitCode).toBe(0);

    const tripleRootSlashResult = await runCli(
      ['endpoint', 'add', '///', '--method', 'POST', '--fields', 'ok:boolean'],
      deps,
    );
    expect(tripleRootSlashResult.exitCode).toBe(0);
    expect(getStderr()).toBe('');

    const reservedRepeatedSlashResult = await runCli(
      ['endpoint', 'add', '///_mockforge/health', '--fields', 'id:uuid'],
      deps,
    );
    expect(reservedRepeatedSlashResult.exitCode).toBe(1);
    expect(getStderr()).toMatch(/reserved/i);

    expect(getStdout()).toContain('POST /orders');
    expect(getStdout()).toContain('PUT /orders/1');
    expect(getStdout()).toContain('PATCH /orders/1');
    expect(getStdout()).toContain('DELETE /');
    expect(getStdout()).toContain('GET /users');
    expect(getStdout()).toContain('POST /');

    const postEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
      include: { fields: true },
    });
    expect(postEndpoint).not.toBeNull();
    expect(postEndpoint?.count).toBe(5);
    expect(postEndpoint?.latencyMs).toBe(120);
    expect(postEndpoint?.errorRate).toBe(0.25);

    const rootEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'DELETE', path: '/' } },
    });
    expect(rootEndpoint).not.toBeNull();
  });

  it('accepts all 21 curated Field Types', async () => {
    const { deps, getStderr } = createTestDeps();
    const all21Spec = [
      'f1:uuid',
      'f2:fullName',
      'f3:firstName',
      'f4:lastName',
      'f5:email',
      'f6:phone',
      'f7:username',
      'f8:number',
      'f9:integer',
      'f10:float',
      'f11:boolean',
      'f12:date',
      'f13:url',
      'f14:text',
      'f15:sentence',
      'f16:word',
      'f17:avatar',
      'f18:city',
      'f19:country',
      'f20:company',
      'f21:price',
    ].join(',');

    const result = await runCli(['endpoint', 'add', '/all-types', '--fields', all21Spec], deps);

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/all-types' } },
      include: { fields: true },
    });
    expect(persisted?.fields).toHaveLength(21);
  });

  it('rejects duplicate (method, path) Endpoints even when raw path formatting differs, while allowing different methods on same path', async () => {
    const { deps, getStderr } = createTestDeps();

    const first = await runCli(['endpoint', 'add', 'users', '--fields', 'id:uuid'], deps);
    expect(first.exitCode).toBe(0);

    const duplicate = await runCli(
      ['endpoint', 'add', '/users/', '--method', 'GET', '--fields', 'id:uuid'],
      deps,
    );
    expect(duplicate.exitCode).toBe(1);
    expect(getStderr()).toMatch(/already exists/i);

    const differentMethod = await runCli(
      ['endpoint', 'add', '/users', '--method', 'POST', '--fields', 'id:uuid'],
      deps,
    );
    expect(differentMethod.exitCode).toBe(0);

    const count = await prisma.endpoint.count();
    expect(count).toBe(2);
  });

  it.each([
    {
      label: 'missing path',
      args: ['endpoint', 'add', '--fields', 'id:uuid'],
    },
    {
      label: 'omitted fields (zero fields)',
      args: ['endpoint', 'add', '/users'],
    },
    {
      label: 'empty fields string',
      args: ['endpoint', 'add', '/users', '--fields', ''],
    },
    {
      label: 'unknown field type',
      args: ['endpoint', 'add', '/users', '--fields', 'id:unknownType'],
    },
    {
      label: 'malformed field spec without colon',
      args: ['endpoint', 'add', '/users', '--fields', 'id'],
    },
    {
      label: 'malformed field spec with empty name',
      args: ['endpoint', 'add', '/users', '--fields', ':uuid'],
    },
    {
      label: 'malformed field spec with empty type',
      args: ['endpoint', 'add', '/users', '--fields', 'id:'],
    },
    {
      label: 'malformed field spec with extra colon',
      args: ['endpoint', 'add', '/users', '--fields', 'a:b:c'],
    },
    {
      label: 'invalid field name starting with digit',
      args: ['endpoint', 'add', '/users', '--fields', '1bad:uuid'],
    },
    {
      label: 'duplicate field names in spec',
      args: ['endpoint', 'add', '/users', '--fields', 'id:uuid,id:email'],
    },
    {
      label: 'trailing comma in field list',
      args: ['endpoint', 'add', '/users', '--fields', 'id:uuid,'],
    },
    {
      label: 'unsupported HTTP method',
      args: ['endpoint', 'add', '/users', '--method', 'OPTIONS', '--fields', 'id:uuid'],
    },
    {
      label: 'negative count',
      args: ['endpoint', 'add', '/users', '--count', '-1', '--fields', 'id:uuid'],
    },
    {
      label: 'negative count with equals syntax',
      args: ['endpoint', 'add', '/users', '--count=-1', '--fields', 'id:uuid'],
    },
    {
      label: 'non-integer count',
      args: ['endpoint', 'add', '/users', '--count', '1.5', '--fields', 'id:uuid'],
    },
    {
      label: 'empty count',
      args: ['endpoint', 'add', '/users', '--count', '', '--fields', 'id:uuid'],
    },
    {
      label: 'negative latency',
      args: ['endpoint', 'add', '/users', '--latency=-5', '--fields', 'id:uuid'],
    },
    {
      label: 'non-integer latency',
      args: ['endpoint', 'add', '/users', '--latency', '12.5', '--fields', 'id:uuid'],
    },
    {
      label: 'error-rate below 0',
      args: ['endpoint', 'add', '/users', '--error-rate=-0.1', '--fields', 'id:uuid'],
    },
    {
      label: 'error-rate above 1',
      args: ['endpoint', 'add', '/users', '--error-rate', '1.1', '--fields', 'id:uuid'],
    },
    {
      label: 'non-numeric error-rate',
      args: ['endpoint', 'add', '/users', '--error-rate', 'abc', '--fields', 'id:uuid'],
    },
    {
      label: 'reserved /_mockforge root path',
      args: ['endpoint', 'add', '/_mockforge', '--fields', 'id:uuid'],
    },
    {
      label: 'reserved /_mockforge/health path',
      args: ['endpoint', 'add', '_mockforge/health/', '--fields', 'id:uuid'],
    },
    {
      label: 'path with query string',
      args: ['endpoint', 'add', '/users?active=true', '--fields', 'id:uuid'],
    },
    {
      label: 'path with whitespace',
      args: ['endpoint', 'add', '/my users', '--fields', 'id:uuid'],
    },
  ])('fails with exit code 1 and writes error to stderr for $label', async ({ args }) => {
    const { deps, getStderr } = createTestDeps();

    const result = await runCli(args, deps);

    expect(result.exitCode).toBe(1);
    expect(getStderr().trim().length).toBeGreaterThan(0);
    expect(await prisma.endpoint.count()).toBe(0);
  });

  it('displays a clear empty-state message when listing endpoints in an empty database', async () => {
    const { deps, getStdout, getStderr } = createTestDeps();

    const result = await runCli(['endpoint', 'list'], deps);

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(getStdout()).toContain('No endpoints configured');
  });

  it('lists all persisted Endpoints with method, path, count, latency, error rate, Fields, and active Response Override', async () => {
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
            '50',
            '--error-rate',
            '0.1',
            '--fields',
            'id:uuid,name:fullName',
          ],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);

    expect(
      (
        await runCli(
          ['endpoint', 'add', '/orders', '--method', 'POST', '--count', '3', '--fields', 'id:uuid'],
          addDeps.deps,
        )
      ).exitCode,
    ).toBe(0);

    await prisma.endpoint.update({
      where: { method_path: { method: 'POST', path: '/orders' } },
      data: {
        responseOverrideStatus: 422,
        responseOverrideBody: { error: 'Invalid order payload' },
      },
    });

    const listDeps = createTestDeps();
    const result = await runCli(['endpoint', 'list'], listDeps.deps);

    expect(result.exitCode).toBe(0);
    expect(listDeps.getStderr()).toBe('');

    const output = listDeps.getStdout();
    expect(output).toContain('GET /users');
    expect(output).toContain('count: 10');
    expect(output).toContain('latency: 50ms');
    expect(output).toContain('errorRate: 0.1');
    expect(output).toContain('id:uuid, name:fullName');
    expect(output).toContain('override: none');

    expect(output).toContain('POST /orders');
    expect(output).toContain('count: 3');
    expect(output).toContain('422');
    expect(output).toContain('Invalid order payload');
  });

  it('supports --help and returns non-zero exit code for unknown commands without exiting the process', async () => {
    const helpDeps = createTestDeps();
    const helpResult = await runCli(['--help'], helpDeps.deps);
    expect(helpResult.exitCode).toBe(0);
    expect(helpDeps.getStdout()).toContain('mockforge');

    const unknownDeps = createTestDeps();
    const unknownResult = await runCli(['does-not-exist'], unknownDeps.deps);
    expect(unknownResult.exitCode).toBe(1);
    expect(unknownDeps.getStderr().length).toBeGreaterThan(0);
  });

  it('allows non-reserved paths like /_mockforge-custom and resolves default service lazily from DATABASE_URL', async () => {
    const { deps, getStderr } = createTestDeps();
    const addResult = await runCli(
      ['endpoint', 'add', '/_mockforge-custom', '--fields', 'id:uuid'],
      deps,
    );
    expect(addResult.exitCode).toBe(0);
    expect(getStderr()).toBe('');

    const out = createBufferWriter();
    const err = createBufferWriter();
    const originalDbUrl = process.env['DATABASE_URL'];
    process.env['DATABASE_URL'] = process.env['TEST_DATABASE_URL'];
    try {
      const listResult = await runCli(['endpoint', 'list'], {
        logger: createSilentLogger(),
        stdout: out.writer,
        stderr: err.writer,
        isInteractive: false,
      });
      expect(listResult.exitCode).toBe(0);
      expect(err.output()).toBe('');
      expect(out.output()).toContain('GET /_mockforge-custom');
    } finally {
      if (originalDbUrl === undefined) {
        delete process.env['DATABASE_URL'];
      } else {
        process.env['DATABASE_URL'] = originalDbUrl;
      }
    }
  });
});
