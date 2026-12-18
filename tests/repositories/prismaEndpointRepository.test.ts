import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MockForgeError } from '../../src/domain/errors.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';

describe('Persistence Integrity Seam — PrismaEndpointRepository', () => {
  let prisma: PrismaClient;
  let repository: PrismaEndpointRepository;

  beforeAll(() => {
    prisma = createTestPrismaClient();
    repository = new PrismaEndpointRepository(prisma);
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await resetTestDatabase(prisma);
    await prisma.$disconnect();
  });

  describe('normal CRUD and Field / Response Override operations', () => {
    it('creates, lists, finds, updates, manages fields/overrides, and deletes Endpoints', async () => {
      const createdUsers = await repository.create({
        method: 'GET',
        path: '/users',
        count: 10,
        latencyMs: 25,
        errorRate: 0.1,
        fields: [
          { name: 'id', fieldType: 'uuid' },
          { name: 'email', fieldType: 'email' },
        ],
      });

      expect(createdUsers.method).toBe('GET');
      expect(createdUsers.path).toBe('/users');
      expect(createdUsers.count).toBe(10);
      expect(createdUsers.latencyMs).toBe(25);
      expect(createdUsers.errorRate).toBe(0.1);
      expect(createdUsers.responseOverride).toBeNull();
      expect(createdUsers.fields).toHaveLength(2);
      expect(createdUsers.fields.map((field) => [field.name, field.fieldType])).toEqual(
        expect.arrayContaining([
          ['id', 'uuid'],
          ['email', 'email'],
        ]),
      );

      const createdOrders = await repository.create({
        method: 'POST',
        path: '/orders',
        count: 5,
        latencyMs: 0,
        errorRate: 0,
        fields: [{ name: 'total', fieldType: 'price' }],
      });
      expect(createdOrders.method).toBe('POST');

      const all = await repository.findAll();
      expect(all.map((endpoint) => `${endpoint.method} ${endpoint.path}`)).toEqual([
        'POST /orders',
        'GET /users',
      ]);

      const found = await repository.findByMethodAndPath('GET', '/users');
      expect(found?.id).toBe(createdUsers.id);
      expect(found?.fields.map((field) => field.name)).toEqual(
        createdUsers.fields.map((field) => field.name),
      );

      const missing = await repository.findByMethodAndPath('DELETE', '/users');
      expect(missing).toBeNull();

      const updated = await repository.update({
        method: 'GET',
        path: '/users',
        count: 20,
        latencyMs: 50,
        errorRate: 0.25,
      });
      expect(updated.count).toBe(20);
      expect(updated.latencyMs).toBe(50);
      expect(updated.errorRate).toBe(0.25);

      const withOverride = await repository.setResponseOverride({
        method: 'GET',
        path: '/users',
        status: 202,
        body: { queued: true },
      });
      expect(withOverride.responseOverride).toEqual({
        status: 202,
        body: { queued: true },
      });

      const clearedOverride = await repository.clearResponseOverride({
        method: 'GET',
        path: '/users',
      });
      expect(clearedOverride.responseOverride).toBeNull();

      const withAddedField = await repository.addField({
        method: 'GET',
        path: '/users',
        field: { name: 'fullName', fieldType: 'fullName' },
      });
      expect(withAddedField.fields.map((field) => field.name)).toEqual([
        ...createdUsers.fields.map((field) => field.name),
        'fullName',
      ]);

      const afterRemovedField = await repository.removeField({
        method: 'GET',
        path: '/users',
        fieldName: 'email',
      });
      expect(afterRemovedField.fields.map((field) => field.name)).toEqual(['id', 'fullName']);

      await repository.delete('GET', '/users');
      expect(await repository.findByMethodAndPath('GET', '/users')).toBeNull();
    });

    it('throws DUPLICATE_ENDPOINT, DUPLICATE_FIELD, and FIELD_NOT_FOUND domain errors', async () => {
      await repository.create({
        method: 'GET',
        path: '/users',
        count: 1,
        latencyMs: 0,
        errorRate: 0,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });

      await expect(
        repository.create({
          method: 'GET',
          path: '/users',
          count: 1,
          latencyMs: 0,
          errorRate: 0,
          fields: [{ name: 'id', fieldType: 'uuid' }],
        }),
      ).rejects.toMatchObject({
        name: 'MockForgeError',
        code: 'DUPLICATE_ENDPOINT',
        message: 'Endpoint GET /users already exists',
      } satisfies Partial<MockForgeError>);

      await expect(
        repository.addField({
          method: 'GET',
          path: '/users',
          field: { name: 'id', fieldType: 'email' },
        }),
      ).rejects.toMatchObject({
        name: 'MockForgeError',
        code: 'DUPLICATE_FIELD',
        message: 'Field "id" already exists on endpoint GET /users',
      } satisfies Partial<MockForgeError>);

      await expect(
        repository.removeField({
          method: 'GET',
          path: '/users',
          fieldName: 'missingField',
        }),
      ).rejects.toMatchObject({
        name: 'MockForgeError',
        code: 'FIELD_NOT_FOUND',
        message: 'Field "missingField" not found on endpoint GET /users',
      } satisfies Partial<MockForgeError>);
    });
  });

  describe('corrupt persisted row validation', () => {
    it.each(['OPTIONS', 'get'])(
      'throws DATABASE_ERROR on findAll() and findByMethodAndPath() when persisted method is %j',
      async (corruptMethod) => {
        const endpointId = '11111111-1111-4111-8111-111111111111';
        await prisma.$executeRaw`
          INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "updatedAt")
          VALUES (${endpointId}, ${corruptMethod}, '/corrupt-method', 5, 0, 0, NOW())
        `;

        const expectedError = {
          name: 'MockForgeError',
          code: 'DATABASE_ERROR',
          message: `Corrupt persisted Endpoint (${endpointId}): invalid HTTP method "${corruptMethod}"`,
        } satisfies Partial<MockForgeError>;

        await expect(repository.findAll()).rejects.toMatchObject(expectedError);
        await expect(
          // @ts-expect-error intentionally passing corrupt persisted method string across typed seam
          repository.findByMethodAndPath(corruptMethod, '/corrupt-method'),
        ).rejects.toMatchObject(expectedError);
      },
    );

    it('throws DATABASE_ERROR on findAll() and findByMethodAndPath() when persisted fieldType is unsupported', async () => {
      const endpointId = '22222222-2222-4222-8222-222222222222';
      const fieldId = '33333333-3333-4333-8333-333333333333';

      await prisma.$executeRaw`
        INSERT INTO "Endpoint" ("id", "method", "path", "count", "latencyMs", "errorRate", "updatedAt")
        VALUES (${endpointId}, 'GET', '/corrupt-field', 5, 0, 0, NOW())
      `;
      await prisma.$executeRaw`
        INSERT INTO "Field" ("id", "endpointId", "name", "fieldType", "updatedAt")
        VALUES (${fieldId}, ${endpointId}, 'brokenField', 'invalidType', NOW())
      `;

      const expectedError = {
        name: 'MockForgeError',
        code: 'DATABASE_ERROR',
        message: `Corrupt persisted Field "brokenField" on Endpoint (${endpointId}): unsupported Field Type "invalidType"`,
      } satisfies Partial<MockForgeError>;

      await expect(repository.findAll()).rejects.toMatchObject(expectedError);
      await expect(repository.findByMethodAndPath('GET', '/corrupt-field')).rejects.toMatchObject(
        expectedError,
      );
    });
  });

  describe('unified ENDPOINT_NOT_FOUND error phrasing', () => {
    it('throws "Endpoint <METHOD> <path> not found" across update, delete, setResponseOverride, clearResponseOverride, addField, and removeField', async () => {
      const expectedError = {
        name: 'MockForgeError',
        code: 'ENDPOINT_NOT_FOUND',
        message: 'Endpoint POST /missing not found',
      } satisfies Partial<MockForgeError>;

      await expect(
        repository.update({ method: 'POST', path: '/missing', count: 5 }),
      ).rejects.toMatchObject(expectedError);

      await expect(repository.delete('POST', '/missing')).rejects.toMatchObject(expectedError);

      await expect(
        repository.setResponseOverride({
          method: 'POST',
          path: '/missing',
          status: 404,
          body: { error: 'missing' },
        }),
      ).rejects.toMatchObject(expectedError);

      await expect(
        repository.clearResponseOverride({ method: 'POST', path: '/missing' }),
      ).rejects.toMatchObject(expectedError);

      await expect(
        repository.addField({
          method: 'POST',
          path: '/missing',
          field: { name: 'id', fieldType: 'uuid' },
        }),
      ).rejects.toMatchObject(expectedError);

      await expect(
        repository.removeField({
          method: 'POST',
          path: '/missing',
          fieldName: 'id',
        }),
      ).rejects.toMatchObject(expectedError);
    });
  });
});
