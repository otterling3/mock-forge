import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { formatZodIssues, parseFieldSpec, parseFieldSpecs } from '../../src/domain/schemas.js';
import {
  MockForgeService,
  PrismaEndpointRepository,
  formatZodError,
  type AddEndpointCommandInput,
  type AddFieldCommandInput,
  type ClearResponseOverrideCommandInput,
  type CreateFieldInput,
  type EndpointSettingsCommandInput,
  type EndpointTargetCommandInput,
  type GenerateDatasetFilter,
  type GeneratedDataset,
  type HttpMethod,
  type JsonArray,
  type JsonObject,
  type JsonPrimitive,
  type JsonValue,
  type RemoveEndpointCommandInput,
  type RemoveFieldCommandInput,
  type SetResponseOverrideCommandInput,
  type UpdateEndpointCommandInput,
} from '../../src/index.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';
import { createSilentLogger } from '../helpers/io.js';

type AssertEqual<T, U> = [T] extends [U] ? ([U] extends [T] ? true : false) : false;

const _assertAddMethod: AssertEqual<AddEndpointCommandInput['method'], HttpMethod | undefined> =
  true;
const _assertTargetPath: AssertEqual<EndpointTargetCommandInput['path'], string> = true;
const _assertSettingsCount: AssertEqual<EndpointSettingsCommandInput['count'], number | undefined> =
  true;
const _assertAddFields: AssertEqual<
  AddEndpointCommandInput['fields'],
  readonly CreateFieldInput[]
> = true;
const _assertOverrideBody: AssertEqual<
  SetResponseOverrideCommandInput['body'],
  JsonValue | undefined
> = true;
const _assertJsonPrimitive: AssertEqual<JsonPrimitive, string | number | boolean | null> = true;
const _assertJsonObject: AssertEqual<JsonObject, { [key: string]: JsonValue }> = true;
const _assertJsonArray: AssertEqual<JsonArray, JsonValue[]> = true;
const _assertFilterEndpoint: AssertEqual<GenerateDatasetFilter['endpoint'], string | undefined> =
  true;
const _assertFilterMethod: AssertEqual<GenerateDatasetFilter['method'], HttpMethod | undefined> =
  true;

void [
  _assertAddMethod,
  _assertTargetPath,
  _assertSettingsCount,
  _assertAddFields,
  _assertOverrideBody,
  _assertJsonPrimitive,
  _assertJsonObject,
  _assertJsonArray,
  _assertFilterEndpoint,
  _assertFilterMethod,
];

describe('Library API Seam — Strictly Typed MockForgeService and Public Exports', () => {
  let prisma: PrismaClient;
  let service: MockForgeService;

  beforeAll(() => {
    prisma = createTestPrismaClient();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
    service = new MockForgeService(new PrismaEndpointRepository(prisma), createSilentLogger());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('re-exports formatZodError from package root and exposes domain helpers from schemas module', () => {
    expect(typeof formatZodError).toBe('function');
    expect(typeof formatZodIssues).toBe('function');
    expect(typeof parseFieldSpec).toBe('function');
    expect(typeof parseFieldSpecs).toBe('function');
  });

  it('executes full lifecycle with strictly typed command inputs', async () => {
    const readonlyFields: readonly CreateFieldInput[] = parseFieldSpecs('id:uuid,email:email');
    const addInput: AddEndpointCommandInput = {
      method: 'POST',
      path: 'users/',
      count: 2,
      latencyMs: 10,
      errorRate: 0.1,
      fields: readonlyFields,
    };
    const created = await service.addEndpoint(addInput);
    expect(created.method).toBe('POST');
    expect(created.path).toBe('/users');

    const updateInput: UpdateEndpointCommandInput = {
      method: 'POST',
      path: '/users',
      count: 3,
    };
    const updated = await service.updateEndpoint(updateInput);
    expect(updated.count).toBe(3);

    const addFieldInput: AddFieldCommandInput = {
      method: 'POST',
      path: '/users',
      field: parseFieldSpec('name:fullName'),
    };
    const withField = await service.addField(addFieldInput);
    expect(withField.fields).toHaveLength(3);

    const removeFieldInput: RemoveFieldCommandInput = {
      method: 'POST',
      path: '/users',
      fieldName: 'name',
    };
    const withoutField = await service.removeField(removeFieldInput);
    expect(withoutField.fields).toHaveLength(2);

    const overrideInput: SetResponseOverrideCommandInput = {
      method: 'POST',
      path: '/users',
      status: 201,
      body: { ok: true, items: [1, 'two', null] },
    };
    const withOverride = await service.setResponseOverride(overrideInput);
    expect(withOverride.responseOverride).toEqual({
      status: 201,
      body: { ok: true, items: [1, 'two', null] },
    });

    const clearInput: ClearResponseOverrideCommandInput = {
      method: 'POST',
      path: '/users',
    };
    const cleared = await service.clearResponseOverride(clearInput);
    expect(cleared.responseOverride).toBeNull();

    const filter: GenerateDatasetFilter = {
      endpoint: '/users',
      method: 'POST',
    };
    const dataset: GeneratedDataset = await service.generateDataset(filter);
    expect(dataset['POST /users']).toHaveLength(3);

    const removeInput: RemoveEndpointCommandInput = {
      method: 'POST',
      path: '/users',
    };
    const removed = await service.removeEndpoint(removeInput);
    expect(removed).toEqual({ method: 'POST', path: '/users' });
  });

  it('rejects invalid input types at compile time and enforces Zod invariants at runtime', async () => {
    if (false as boolean) {
      // @ts-expect-error method must be HttpMethod, not arbitrary string
      await service.addEndpoint({ method: 'OPTIONS', path: '/users', fields: [] });
      // @ts-expect-error count must be number, not string
      await service.updateEndpoint({ path: '/users', count: '10' });
      // @ts-expect-error status must be number, not string
      await service.setResponseOverride({ path: '/users', status: '200' });
    }

    await expect(service.addEndpoint({ path: '/_mockforge', fields: [] })).rejects.toBeInstanceOf(
      ZodError,
    );

    await expect(
      service.setResponseOverride({ path: '/users', status: 99 }),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(service.updateEndpoint({ path: '/users' })).rejects.toBeInstanceOf(ZodError);

    await expect(service.clearResponseOverride({ path: '/users?bad=1' })).rejects.toBeInstanceOf(
      ZodError,
    );

    await expect(service.removeEndpoint({ path: '' })).rejects.toBeInstanceOf(ZodError);

    await expect(
      service.addField({ path: '/users', field: { name: '1bad', fieldType: 'uuid' } }),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(service.removeField({ path: '/users', fieldName: '1bad' })).rejects.toBeInstanceOf(
      ZodError,
    );

    await expect(
      // @ts-expect-error runtime Zod guard rejects invalid method from untyped JS callers
      service.generateDataset({ method: 'TRACE' }),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
