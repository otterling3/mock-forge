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

describe('CLI Program Seam — field add and remove', () => {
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

  it('adds a new Field to an existing GET Endpoint and persists it in PostgreSQL', async () => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], setup.deps)).exitCode,
    ).toBe(0);

    const { deps, getStdout, getStderr } = createTestDeps();
    const result = await runCli(['field', 'add', '/users', 'age:number'], deps);

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(getStdout()).toContain('age:number');
    expect(getStdout()).toContain('GET /users');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: { orderBy: { createdAt: 'asc' } } },
    });

    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'id', fieldType: 'uuid' },
      { name: 'age', fieldType: 'number' },
    ]);
  });

  it('rejects duplicate Field names on the same Endpoint with exit code 1 and leaves existing Field unchanged', async () => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], setup.deps)).exitCode,
    ).toBe(0);

    const { deps, getStderr } = createTestDeps();
    const result = await runCli(['field', 'add', '/users', 'id:email'], deps);

    expect(result.exitCode).toBe(1);
    expect(getStderr()).toMatch(/already exists/i);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: true },
    });
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'id', fieldType: 'uuid' },
    ]);
  });

  it('fails with exit code 1 when adding a Field to a non-existent Endpoint', async () => {
    const { deps, getStderr } = createTestDeps();
    const result = await runCli(['field', 'add', '/missing', 'age:number'], deps);

    expect(result.exitCode).toBe(1);
    expect(getStderr()).toContain('Endpoint GET /missing not found');
  });

  it('supports --method (case-insensitive) and normalizes paths when adding Fields', async () => {
    const setup = createTestDeps();
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/orders', '--method', 'POST', '--fields', 'id:uuid'],
          setup.deps,
        )
      ).exitCode,
    ).toBe(0);

    const { deps, getStdout, getStderr } = createTestDeps();
    const result = await runCli(
      ['field', 'add', 'orders/', 'total_amount-1:price', '--method', 'post'],
      deps,
    );

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(getStdout()).toContain('total_amount-1:price');
    expect(getStdout()).toContain('POST /orders');

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
      include: { fields: { orderBy: { createdAt: 'asc' } } },
    });
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'id', fieldType: 'uuid' },
      { name: 'total_amount-1', fieldType: 'price' },
    ]);
  });

  it('allows adding any of the 21 curated Field Types via field add', async () => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/catalog', '--fields', '_seed:word'], setup.deps))
        .exitCode,
    ).toBe(0);

    const curatedTypes = [
      'uuid',
      'fullName',
      'firstName',
      'lastName',
      'email',
      'phone',
      'username',
      'number',
      'integer',
      'float',
      'boolean',
      'date',
      'url',
      'text',
      'sentence',
      'word',
      'avatar',
      'city',
      'country',
      'company',
      'price',
    ];

    for (const [index, fieldType] of curatedTypes.entries()) {
      const { deps, getStderr } = createTestDeps();
      const result = await runCli(['field', 'add', '/catalog', `f_${index}:${fieldType}`], deps);
      expect(result.exitCode).toBe(0);
      expect(getStderr()).toBe('');
    }

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/catalog' } },
      include: { fields: true },
    });
    expect(persisted?.fields).toHaveLength(22);
  });

  it.each([
    {
      label: 'unknown field type',
      args: ['field', 'add', '/users', 'age:unknownType'],
    },
    {
      label: 'malformed spec without colon',
      args: ['field', 'add', '/users', 'age'],
    },
    {
      label: 'malformed spec with empty name',
      args: ['field', 'add', '/users', ':number'],
    },
    {
      label: 'malformed spec with empty type',
      args: ['field', 'add', '/users', 'age:'],
    },
    {
      label: 'malformed spec with extra colon',
      args: ['field', 'add', '/users', 'a:b:c'],
    },
    {
      label: 'empty field spec',
      args: ['field', 'add', '/users', ''],
    },
    {
      label: 'invalid field name starting with digit',
      args: ['field', 'add', '/users', '1bad:number'],
    },
    {
      label: 'invalid field name with space',
      args: ['field', 'add', '/users', 'bad name:number'],
    },
    {
      label: 'unsupported HTTP method',
      args: ['field', 'add', '/users', 'age:number', '--method', 'OPTIONS'],
    },
    {
      label: 'reserved /_mockforge path',
      args: ['field', 'add', '/_mockforge/health', 'age:number'],
    },
    {
      label: 'missing fieldSpec argument',
      args: ['field', 'add', '/users'],
    },
  ])('fails with exit code 1 for field add when $label', async ({ args }) => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], setup.deps)).exitCode,
    ).toBe(0);

    const { deps, getStderr } = createTestDeps();
    const result = await runCli(args, deps);

    expect(result.exitCode).toBe(1);
    expect(getStderr().trim().length).toBeGreaterThan(0);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: true },
    });
    expect(persisted?.fields).toHaveLength(1);
  });

  it('removes an existing Field from an Endpoint (including down to 0 Fields) and supports --method and path normalization', async () => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid,age:number'], setup.deps))
        .exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/users', '--method', 'POST', '--fields', 'email:email'],
          setup.deps,
        )
      ).exitCode,
    ).toBe(0);

    const removeAge = createTestDeps();
    const res1 = await runCli(['field', 'remove', 'users/', 'age'], removeAge.deps);
    expect(res1.exitCode).toBe(0);
    expect(removeAge.getStderr()).toBe('');
    expect(removeAge.getStdout()).toContain('age');
    expect(removeAge.getStdout()).toContain('GET /users');

    const removeId = createTestDeps();
    const res2 = await runCli(['field', 'remove', '/users', 'id'], removeId.deps);
    expect(res2.exitCode).toBe(0);
    expect(removeId.getStderr()).toBe('');

    const getEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: true },
    });
    expect(getEndpoint?.fields).toEqual([]);

    const removePostEmail = createTestDeps();
    const res3 = await runCli(
      ['field', 'remove', '/users', 'email', '--method', 'post'],
      removePostEmail.deps,
    );
    expect(res3.exitCode).toBe(0);
    expect(removePostEmail.getStderr()).toBe('');
    expect(removePostEmail.getStdout()).toContain('POST /users');

    const postEndpoint = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/users' } },
      include: { fields: true },
    });
    expect(postEndpoint?.fields).toEqual([]);

    const listDeps = createTestDeps();
    const listResult = await runCli(['endpoint', 'list'], listDeps.deps);
    expect(listResult.exitCode).toBe(0);
    expect(listDeps.getStdout()).toContain('fields: [(none)]');
  });

  it('allows removing a Field and re-adding the same Field name with a different Field Type', async () => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'code:word'], setup.deps)).exitCode,
    ).toBe(0);

    const removeRes = await runCli(['field', 'remove', '/users', 'code'], createTestDeps().deps);
    expect(removeRes.exitCode).toBe(0);

    const readdRes = await runCli(
      ['field', 'add', '/users', 'code:integer'],
      createTestDeps().deps,
    );
    expect(readdRes.exitCode).toBe(0);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: true },
    });
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'code', fieldType: 'integer' },
    ]);
  });

  it.each([
    {
      label: 'non-existent Endpoint',
      args: ['field', 'remove', '/missing', 'id'],
      expectedStderr: 'Endpoint GET /missing not found',
    },
    {
      label: 'existing path with non-existent HTTP method',
      args: ['field', 'remove', '/users', 'id', '--method', 'POST'],
      expectedStderr: 'Endpoint POST /users not found',
    },
    {
      label: 'non-existent Field on existing Endpoint',
      args: ['field', 'remove', '/users', 'age'],
      expectedStderr: 'Field "age" not found on endpoint GET /users',
    },
    {
      label: 'invalid field name',
      args: ['field', 'remove', '/users', '1bad'],
      expectedStderr: 'Error:',
    },
    {
      label: 'empty field name',
      args: ['field', 'remove', '/users', ''],
      expectedStderr: 'Error:',
    },
    {
      label: 'unsupported HTTP method',
      args: ['field', 'remove', '/users', 'id', '--method', 'OPTIONS'],
      expectedStderr: 'Error:',
    },
    {
      label: 'reserved /_mockforge path',
      args: ['field', 'remove', '/_mockforge/health', 'id'],
      expectedStderr: 'Error:',
    },
    {
      label: 'missing fieldName argument',
      args: ['field', 'remove', '/users'],
      expectedStderr: 'missing required argument',
    },
  ])('fails with exit code 1 for field remove when $label', async ({ args, expectedStderr }) => {
    const setup = createTestDeps();
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], setup.deps)).exitCode,
    ).toBe(0);

    const { deps, getStderr } = createTestDeps();
    const result = await runCli(args, deps);

    expect(result.exitCode).toBe(1);
    expect(getStderr()).toContain(expectedStderr);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
      include: { fields: true },
    });
    expect(persisted?.fields.map((f) => f.name)).toEqual(['id']);
  });
});
