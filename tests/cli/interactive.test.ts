import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/program.js';
import { InquirerPromptAdapter } from '../../src/cli/prompts/PromptAdapter.js';
import type {
  ConfirmPromptOptions,
  PromptAdapter,
  SelectPromptOptions,
  TextPromptOptions,
} from '../../src/cli/prompts/PromptAdapter.js';
import type { CliDependencies, CliLogger } from '../../src/cli/types.js';
import { FIELD_TYPES, HTTP_METHODS } from '../../src/domain/types.js';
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

interface RecordedPromptCall {
  kind: 'input' | 'select' | 'confirm';
  message: string;
  choices?: readonly string[];
  defaultValue?: string | boolean;
  validate?: (value: string) => boolean | string | Promise<boolean | string>;
}

interface ScriptedPromptAdapter extends PromptAdapter {
  readonly calls: RecordedPromptCall[];
}

function createScriptedPromptAdapter(script: {
  inputs?: string[];
  selects?: string[];
  confirms?: boolean[];
}): ScriptedPromptAdapter {
  const inputs = [...(script.inputs ?? [])];
  const selects = [...(script.selects ?? [])];
  const confirms = [...(script.confirms ?? [])];
  const calls: RecordedPromptCall[] = [];

  return {
    calls,
    input(options: TextPromptOptions): Promise<string> {
      calls.push({
        kind: 'input',
        message: options.message,
        ...(options.default !== undefined ? { defaultValue: options.default } : {}),
        ...(options.validate !== undefined ? { validate: options.validate } : {}),
      });
      const next = inputs.shift();
      if (next === undefined) {
        return Promise.reject(new Error(`Unexpected input prompt: ${options.message}`));
      }
      return Promise.resolve(next);
    },
    select<T extends string>(options: SelectPromptOptions<T>): Promise<T> {
      calls.push({
        kind: 'select',
        message: options.message,
        choices: options.choices.map((c) => c.value),
        ...(options.default !== undefined ? { defaultValue: options.default } : {}),
      });
      const next = selects.shift();
      if (next === undefined) {
        return Promise.reject(new Error(`Unexpected select prompt: ${options.message}`));
      }
      return Promise.resolve(next as T);
    },
    confirm(options: ConfirmPromptOptions): Promise<boolean> {
      calls.push({
        kind: 'confirm',
        message: options.message,
        ...(options.default !== undefined ? { defaultValue: options.default } : {}),
      });
      const next = confirms.shift();
      if (next === undefined) {
        return Promise.reject(new Error(`Unexpected confirm prompt: ${options.message}`));
      }
      return Promise.resolve(next);
    },
  };
}

describe('CLI Program Seam — Interactive Terminal Prompts', () => {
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

  function createInteractiveDeps(
    promptAdapter: PromptAdapter,
    overrides: Partial<CliDependencies> = {},
  ) {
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
      isInteractive: true,
      promptAdapter,
      ...overrides,
    };

    return { deps, getStdout: out.output, getStderr: err.output };
  }

  it('prompts for omitted path, method, count, and curated Field Types on interactive endpoint add and persists to PostgreSQL', async () => {
    const promptAdapter = createScriptedPromptAdapter({
      inputs: ['/users', '15', 'id', 'email'],
      selects: ['POST', 'uuid', 'email'],
      confirms: [true, false],
    });
    const { deps, getStdout, getStderr } = createInteractiveDeps(promptAdapter);

    const result = await runCli(['endpoint', 'add'], deps);

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(getStdout()).toContain('POST /users');
    expect(getStdout()).toContain('email:email');
    expect(getStdout()).toContain('id:uuid');

    const methodSelect = promptAdapter.calls.find(
      (c) => c.kind === 'select' && /method/i.test(c.message),
    );
    expect(methodSelect?.choices).toEqual([...HTTP_METHODS]);

    const fieldTypeSelects = promptAdapter.calls.filter(
      (c) => c.kind === 'select' && /type/i.test(c.message),
    );
    expect(fieldTypeSelects).toHaveLength(2);
    expect(fieldTypeSelects[0]?.choices).toEqual([...FIELD_TYPES]);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/users' } },
      include: { fields: { orderBy: { name: 'asc' } } },
    });
    expect(persisted).not.toBeNull();
    expect(persisted?.count).toBe(15);
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'email', fieldType: 'email' },
      { name: 'id', fieldType: 'uuid' },
    ]);
  });

  it('prompts only for omitted values on endpoint add when some arguments or flags are already provided', async () => {
    const fieldsOnlyAdapter = createScriptedPromptAdapter({
      inputs: ['total'],
      selects: ['price'],
      confirms: [false],
    });
    const first = createInteractiveDeps(fieldsOnlyAdapter);

    const firstRes = await runCli(
      ['endpoint', 'add', '/orders', '--method', 'PUT', '--count', '4', '--latency', '25'],
      first.deps,
    );
    expect(firstRes.exitCode).toBe(0);
    expect(first.getStderr()).toBe('');
    expect(fieldsOnlyAdapter.calls.map((c) => c.kind)).toEqual(['input', 'select', 'confirm']);

    const ordersPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'PUT', path: '/orders' } },
      include: { fields: true },
    });
    expect(ordersPersisted?.count).toBe(4);
    expect(ordersPersisted?.latencyMs).toBe(25);
    expect(ordersPersisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'total', fieldType: 'price' },
    ]);

    const methodAndCountAdapter = createScriptedPromptAdapter({
      inputs: ['3'],
      selects: ['DELETE'],
    });
    const second = createInteractiveDeps(methodAndCountAdapter);

    const secondRes = await runCli(
      ['endpoint', 'add', '/sessions', '--fields', 'ok:boolean'],
      second.deps,
    );
    expect(secondRes.exitCode).toBe(0);
    expect(second.getStderr()).toBe('');
    expect(methodAndCountAdapter.calls.map((c) => c.kind)).toEqual(['select', 'input']);

    const sessionsPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'DELETE', path: '/sessions' } },
    });
    expect(sessionsPersisted?.count).toBe(3);
  });

  it('fails immediately on endpoint add with --no-interactive or non-TTY without invoking PromptAdapter', async () => {
    const noInteractiveAdapter = createScriptedPromptAdapter({});
    const ttyWithFlag = createInteractiveDeps(noInteractiveAdapter);

    const flagRes = await runCli(['endpoint', 'add', '--no-interactive'], ttyWithFlag.deps);
    expect(flagRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/path/i);
    expect(noInteractiveAdapter.calls).toHaveLength(0);

    const missingFieldsRes = await runCli(
      ['endpoint', 'add', '/users', '--no-interactive'],
      ttyWithFlag.deps,
    );
    expect(missingFieldsRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/field/i);
    expect(noInteractiveAdapter.calls).toHaveLength(0);

    const nonTtyAdapter = createScriptedPromptAdapter({});
    const nonTty = createInteractiveDeps(nonTtyAdapter, { isInteractive: false });
    const nonTtyRes = await runCli(['endpoint', 'add'], nonTty.deps);
    expect(nonTtyRes.exitCode).toBe(1);
    expect(nonTty.getStderr()).toMatch(/path/i);
    expect(nonTtyAdapter.calls).toHaveLength(0);

    expect(await prisma.endpoint.count()).toBe(0);
  });

  it('prompts for omitted path, method, and curated Field Type on interactive field add and persists to PostgreSQL', async () => {
    const seedAdapter = createScriptedPromptAdapter({});
    const seed = createInteractiveDeps(seedAdapter, { isInteractive: false });
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/orders', '--method', 'POST', '--fields', 'id:uuid'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);

    const fullPromptAdapter = createScriptedPromptAdapter({
      inputs: ['/orders', 'total'],
      selects: ['POST', 'price'],
    });
    const full = createInteractiveDeps(fullPromptAdapter);
    const fullRes = await runCli(['field', 'add'], full.deps);

    expect(fullRes.exitCode).toBe(0);
    expect(full.getStderr()).toBe('');
    expect(full.getStdout()).toContain('total:price');
    expect(full.getStdout()).toContain('POST /orders');

    const typeSelect = fullPromptAdapter.calls.find(
      (c) => c.kind === 'select' && /type/i.test(c.message),
    );
    expect(typeSelect?.choices).toEqual([...FIELD_TYPES]);

    const partialPromptAdapter = createScriptedPromptAdapter({
      inputs: ['notes'],
      selects: ['sentence'],
    });
    const partial = createInteractiveDeps(partialPromptAdapter);
    const partialRes = await runCli(['field', 'add', '/orders', '--method', 'POST'], partial.deps);

    expect(partialRes.exitCode).toBe(0);
    expect(partial.getStderr()).toBe('');
    expect(partialPromptAdapter.calls.map((c) => c.kind)).toEqual(['input', 'select']);

    const persisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/orders' } },
      include: { fields: { orderBy: { name: 'asc' } } },
    });
    expect(persisted?.fields.map((f) => ({ name: f.name, fieldType: f.fieldType }))).toEqual([
      { name: 'id', fieldType: 'uuid' },
      { name: 'notes', fieldType: 'sentence' },
      { name: 'total', fieldType: 'price' },
    ]);
  });

  it('fails immediately on field add with --no-interactive or non-TTY without invoking PromptAdapter', async () => {
    const seed = createInteractiveDeps(createScriptedPromptAdapter({}), { isInteractive: false });
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const adapter = createScriptedPromptAdapter({});
    const ttyWithFlag = createInteractiveDeps(adapter);

    const missingPathRes = await runCli(['field', 'add', '--no-interactive'], ttyWithFlag.deps);
    expect(missingPathRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/path/i);
    expect(adapter.calls).toHaveLength(0);

    const missingSpecRes = await runCli(
      ['field', 'add', '/users', '--no-interactive'],
      ttyWithFlag.deps,
    );
    expect(missingSpecRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/field/i);
    expect(adapter.calls).toHaveLength(0);

    const nonTty = createInteractiveDeps(adapter, { isInteractive: false });
    const nonTtyRes = await runCli(['field', 'add'], nonTty.deps);
    expect(nonTtyRes.exitCode).toBe(1);
    expect(nonTty.getStderr()).toMatch(/path/i);
    expect(adapter.calls).toHaveLength(0);
  });

  it('prompts for omitted path, method, status, and JSON body on interactive response set and persists to PostgreSQL', async () => {
    const seed = createInteractiveDeps(createScriptedPromptAdapter({}), { isInteractive: false });
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);
    expect(
      (
        await runCli(
          ['endpoint', 'add', '/users', '--method', 'POST', '--fields', 'id:uuid'],
          seed.deps,
        )
      ).exitCode,
    ).toBe(0);

    const fullAdapter = createScriptedPromptAdapter({
      inputs: ['/users', '422', '{"error":"Invalid payload"}'],
      selects: ['POST'],
    });
    const full = createInteractiveDeps(fullAdapter);
    const fullRes = await runCli(['response', 'set'], full.deps);

    expect(fullRes.exitCode).toBe(0);
    expect(full.getStderr()).toBe('');
    expect(full.getStdout()).toContain('POST /users');
    expect(full.getStdout()).toContain('422');

    const postPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'POST', path: '/users' } },
    });
    expect(postPersisted?.responseOverrideStatus).toBe(422);
    expect(postPersisted?.responseOverrideBody).toEqual({ error: 'Invalid payload' });

    const bodyOnlyAdapter = createScriptedPromptAdapter({
      inputs: ['{"queued":true}'],
    });
    const bodyOnly = createInteractiveDeps(bodyOnlyAdapter);
    const bodyOnlyRes = await runCli(
      ['response', 'set', '/users', '--method', 'GET', '--status', '202'],
      bodyOnly.deps,
    );
    expect(bodyOnlyRes.exitCode).toBe(0);
    expect(bodyOnly.getStderr()).toBe('');
    expect(bodyOnlyAdapter.calls.map((c) => c.kind)).toEqual(['input']);
    expect(bodyOnlyAdapter.calls[0]?.message).toMatch(/body|json/i);

    const statusOnlyAdapter = createScriptedPromptAdapter({
      inputs: ['201'],
    });
    const statusOnly = createInteractiveDeps(statusOnlyAdapter);
    const statusOnlyRes = await runCli(
      ['response', 'set', '/users', '--method', 'GET', '--body', '{"created":true}'],
      statusOnly.deps,
    );
    expect(statusOnlyRes.exitCode).toBe(0);
    expect(statusOnly.getStderr()).toBe('');
    expect(statusOnlyAdapter.calls.map((c) => c.kind)).toEqual(['input']);
    expect(statusOnlyAdapter.calls[0]?.message).toMatch(/status/i);

    const getPersisted = await prisma.endpoint.findUnique({
      where: { method_path: { method: 'GET', path: '/users' } },
    });
    expect(getPersisted?.responseOverrideStatus).toBe(201);
    expect(getPersisted?.responseOverrideBody).toEqual({ created: true });
  });

  it('fails immediately on response set with --no-interactive or non-TTY without invoking PromptAdapter', async () => {
    const seed = createInteractiveDeps(createScriptedPromptAdapter({}), { isInteractive: false });
    expect(
      (await runCli(['endpoint', 'add', '/users', '--fields', 'id:uuid'], seed.deps)).exitCode,
    ).toBe(0);

    const adapter = createScriptedPromptAdapter({});
    const ttyWithFlag = createInteractiveDeps(adapter);

    const missingPathRes = await runCli(['response', 'set', '--no-interactive'], ttyWithFlag.deps);
    expect(missingPathRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/path/i);
    expect(adapter.calls).toHaveLength(0);

    const missingBothRes = await runCli(
      ['response', 'set', '/users', '--no-interactive'],
      ttyWithFlag.deps,
    );
    expect(missingBothRes.exitCode).toBe(1);
    expect(ttyWithFlag.getStderr()).toMatch(/status.*body/i);
    expect(adapter.calls).toHaveLength(0);

    const nonTty = createInteractiveDeps(adapter, { isInteractive: false });
    const nonTtyRes = await runCli(['response', 'set'], nonTty.deps);
    expect(nonTtyRes.exitCode).toBe(1);
    expect(nonTty.getStderr()).toMatch(/path/i);
    expect(adapter.calls).toHaveLength(0);
  });

  it('wires inline prompt validators and enforces Zod validation if invalid interactive input is returned', async () => {
    const validLoopAdapter = createScriptedPromptAdapter({
      inputs: ['/items', '5', 'id', 'sku'],
      selects: ['GET', 'uuid', 'word'],
      confirms: [true, false],
    });
    const validRun = createInteractiveDeps(validLoopAdapter);
    const validRes = await runCli(['endpoint', 'add'], validRun.deps);
    expect(validRes.exitCode).toBe(0);

    const pathCall = validLoopAdapter.calls.find(
      (c) => c.kind === 'input' && /path/i.test(c.message),
    );
    expect(pathCall?.validate?.('/_mockforge')).not.toBe(true);
    expect(pathCall?.validate?.('')).not.toBe(true);
    expect(pathCall?.validate?.('/valid')).toBe(true);

    const countCall = validLoopAdapter.calls.find(
      (c) => c.kind === 'input' && /records/i.test(c.message),
    );
    expect(countCall?.validate?.('-1')).not.toBe(true);
    expect(countCall?.validate?.('5')).toBe(true);

    const secondFieldNameCall = validLoopAdapter.calls.filter(
      (c) => c.kind === 'input' && /field name/i.test(c.message),
    )[1];
    expect(secondFieldNameCall?.validate?.('1bad')).not.toBe(true);
    expect(secondFieldNameCall?.validate?.('id')).toMatch(/already been added/i);
    expect(secondFieldNameCall?.validate?.('sku')).toBe(true);

    const badEndpointAdapter = createScriptedPromptAdapter({
      inputs: ['/_mockforge', '10', 'id'],
      selects: ['GET', 'uuid'],
      confirms: [false],
    });
    const badEndpoint = createInteractiveDeps(badEndpointAdapter);
    const badEndpointRes = await runCli(['endpoint', 'add'], badEndpoint.deps);
    expect(badEndpointRes.exitCode).toBe(1);
    expect(badEndpoint.getStderr()).toMatch(/reserved/i);

    const badResponseAdapter = createScriptedPromptAdapter({
      inputs: ['/items', '999', '{bad json'],
      selects: ['GET'],
    });
    const badResponse = createInteractiveDeps(badResponseAdapter);
    const badResponseRes = await runCli(['response', 'set'], badResponse.deps);
    expect(badResponseRes.exitCode).toBe(1);
    expect(badResponse.getStderr()).toMatch(/json/i);

    expect(new InquirerPromptAdapter()).toBeInstanceOf(InquirerPromptAdapter);
  });
});
