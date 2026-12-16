import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { Logger } from '../../src/logging/Logger.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { createMockServer, type ServerLogger } from '../../src/server/createMockServer.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, resetTestDatabase } from '../helpers/db.js';

interface LoggedEntry {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  meta?: unknown;
}

function createCapturingLogger() {
  const entries: LoggedEntry[] = [];
  const logger: ServerLogger = {
    debug(message, meta) {
      entries.push({ level: 'debug', message, meta });
    },
    info(message, meta) {
      entries.push({ level: 'info', message, meta });
    },
    warn(message, meta) {
      entries.push({ level: 'warn', message, meta });
    },
    error(message, meta) {
      entries.push({ level: 'error', message, meta });
    },
  };
  return { logger, entries };
}

describe('Mock HTTP Server Seam (createMockServer)', () => {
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

  function createTestServer(overrides?: {
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  }) {
    const { logger, entries } = createCapturingLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);
    const server = createMockServer({
      service,
      logger,
      ...(overrides?.sleep !== undefined ? { sleep: overrides.sleep } : {}),
      ...(overrides?.random !== undefined ? { random: overrides.random } : {}),
    });

    return { server, service, logger, entries };
  }

  it('serves GET /_mockforge/health with 200 and { status: "ok" } and logs the request', async () => {
    const { server, entries } = createTestServer();

    try {
      const response = await server.inject({
        method: 'GET',
        url: '/_mockforge/health',
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
      expect(entries.some((entry) => entry.level === 'info')).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('returns 404 { error: "Mock endpoint not found" } for unmatched paths, wrong methods, unsupported methods, reserved paths, and invalid paths', async () => {
    const { server, service } = createTestServer();

    try {
      await service.addEndpoint({
        method: 'GET',
        path: '/users',
        count: 1,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });

      const missingPath = await server.inject({ method: 'GET', url: '/nonexistent' });
      expect(missingPath.statusCode).toBe(404);
      expect(missingPath.json()).toEqual({ error: 'Mock endpoint not found' });

      const wrongMethod = await server.inject({ method: 'POST', url: '/users' });
      expect(wrongMethod.statusCode).toBe(404);
      expect(wrongMethod.json()).toEqual({ error: 'Mock endpoint not found' });

      const unsupportedMethod = await server.inject({ method: 'OPTIONS', url: '/users' });
      expect(unsupportedMethod.statusCode).toBe(404);
      expect(unsupportedMethod.json()).toEqual({ error: 'Mock endpoint not found' });

      const reservedHealthPost = await server.inject({
        method: 'POST',
        url: '/_mockforge/health',
      });
      expect(reservedHealthPost.statusCode).toBe(404);
      expect(reservedHealthPost.json()).toEqual({ error: 'Mock endpoint not found' });

      const reservedOther = await server.inject({
        method: 'GET',
        url: '/_mockforge/status',
      });
      expect(reservedOther.statusCode).toBe(404);
      expect(reservedOther.json()).toEqual({ error: 'Mock endpoint not found' });

      const invalidPath = await server.inject({
        method: 'GET',
        url: '/users with space',
      });
      expect(invalidPath.statusCode).toBe(404);
      expect(invalidPath.json()).toEqual({ error: 'Mock endpoint not found' });
    } finally {
      await server.close();
    }
  });

  it('generates a JSON array of count fresh Records with 201 for POST, 200 for other methods, query/slash normalization, and {} for zero-field endpoints', async () => {
    const { server, service, entries } = createTestServer();

    try {
      await service.addEndpoint({
        method: 'GET',
        path: '/users',
        count: 1,
        fields: [
          { name: 'id', fieldType: 'uuid' },
          { name: 'email', fieldType: 'email' },
        ],
      });
      await service.addEndpoint({
        method: 'POST',
        path: '/users',
        count: 2,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.addEndpoint({
        method: 'PUT',
        path: '/users',
        count: 1,
        fields: [{ name: 'name', fieldType: 'fullName' }],
      });
      await service.addEndpoint({
        method: 'PATCH',
        path: '/users',
        count: 1,
        fields: [{ name: 'active', fieldType: 'boolean' }],
      });
      await service.addEndpoint({
        method: 'DELETE',
        path: '/users',
        count: 0,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.addEndpoint({
        method: 'GET',
        path: '/',
        count: 1,
        fields: [{ name: 'ok', fieldType: 'boolean' }],
      });
      await prisma.endpoint.create({
        data: {
          method: 'GET',
          path: '/empty',
          count: 3,
          latencyMs: 0,
          errorRate: 0,
        },
      });

      const getRes1 = await server.inject({ method: 'GET', url: '/users/?page=2&limit=10' });
      expect(getRes1.statusCode).toBe(200);
      const getBody1 = getRes1.json<Array<Record<string, unknown>>>();
      expect(Array.isArray(getBody1)).toBe(true);
      expect(getBody1).toHaveLength(1);
      expect(Object.keys(getBody1[0] ?? {}).sort()).toEqual(['email', 'id']);
      expect(typeof getBody1[0]?.['id']).toBe('string');

      const getRes2 = await server.inject({ method: 'GET', url: '/users' });
      expect(getRes2.statusCode).toBe(200);
      const getBody2 = getRes2.json<Array<Record<string, unknown>>>();
      expect(getBody2[0]?.['id']).not.toBe(getBody1[0]?.['id']);

      const postRes = await server.inject({ method: 'POST', url: '/users?source=web' });
      expect(postRes.statusCode).toBe(201);
      const postBody = postRes.json<Array<Record<string, unknown>>>();
      expect(postBody).toHaveLength(2);
      expect(postBody[0]?.['id']).not.toBe(postBody[1]?.['id']);

      const putRes = await server.inject({ method: 'PUT', url: '/users' });
      expect(putRes.statusCode).toBe(200);
      expect(putRes.json()).toHaveLength(1);

      const patchRes = await server.inject({ method: 'PATCH', url: '/users' });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json()).toHaveLength(1);

      const deleteRes = await server.inject({ method: 'DELETE', url: '/users' });
      expect(deleteRes.statusCode).toBe(200);
      expect(deleteRes.json()).toEqual([]);

      const rootRes = await server.inject({ method: 'GET', url: '/?ping=1' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.json()).toHaveLength(1);

      const emptyRes = await server.inject({ method: 'GET', url: '/empty' });
      expect(emptyRes.statusCode).toBe(200);
      expect(emptyRes.json()).toEqual([{}, {}, {}]);

      expect(entries.some((entry) => entry.level === 'info')).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('delays by latencyMs when > 0 using injectable sleep hook and skips sleep when latencyMs is 0', async () => {
    const sleepCalls: number[] = [];
    const { server, service } = createTestServer({
      sleep: (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      },
    });

    try {
      await service.addEndpoint({
        method: 'GET',
        path: '/slow',
        count: 1,
        latencyMs: 350,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.addEndpoint({
        method: 'GET',
        path: '/fast',
        count: 1,
        latencyMs: 0,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });

      const slowRes = await server.inject({ method: 'GET', url: '/slow' });
      expect(slowRes.statusCode).toBe(200);
      expect(sleepCalls).toEqual([350]);

      const fastRes = await server.inject({ method: 'GET', url: '/fast' });
      expect(fastRes.statusCode).toBe(200);
      expect(sleepCalls).toEqual([350]);
    } finally {
      await server.close();
    }
  });

  it('returns Response Override after latencyMs and takes deterministic precedence over Fault Injection and Record generation', async () => {
    const events: string[] = [];
    const { server, service } = createTestServer({
      sleep: (ms) => {
        events.push(`sleep:${ms}`);
        return Promise.resolve();
      },
      random: () => {
        events.push('random');
        return 0;
      },
    });

    try {
      await service.addEndpoint({
        method: 'POST',
        path: '/checkout',
        count: 2,
        latencyMs: 120,
        errorRate: 1,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.setResponseOverride({
        method: 'POST',
        path: '/checkout',
        status: 422,
        body: { error: 'Cart expired', code: 'CART_EXPIRED' },
      });

      const res = await server.inject({ method: 'POST', url: '/checkout' });
      expect(res.statusCode).toBe(422);
      expect(res.json()).toEqual({ error: 'Cart expired', code: 'CART_EXPIRED' });
      expect(events).toEqual(['sleep:120']);

      await service.addEndpoint({
        method: 'GET',
        path: '/primitive',
        count: 1,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.setResponseOverride({
        method: 'GET',
        path: '/primitive',
        status: 200,
        body: 'pong',
      });

      const primitiveRes = await server.inject({ method: 'GET', url: '/primitive' });
      expect(primitiveRes.statusCode).toBe(200);
      expect(primitiveRes.headers['content-type']).toContain('application/json');
      expect(primitiveRes.json()).toBe('pong');
    } finally {
      await server.close();
    }
  });

  it('triggers Fault Injection (500) when errorRate > 0 and random() < errorRate after latencyMs, and skips when random() >= errorRate or errorRate === 0', async () => {
    const rolls = [0.24, 0.25];
    let randomCalls = 0;
    const sleepCalls: number[] = [];

    const { server, service, entries } = createTestServer({
      sleep: (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      },
      random: () => {
        randomCalls += 1;
        return rolls.shift() ?? 0.99;
      },
    });

    try {
      await service.addEndpoint({
        method: 'GET',
        path: '/flaky',
        count: 1,
        latencyMs: 50,
        errorRate: 0.25,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      await service.addEndpoint({
        method: 'GET',
        path: '/stable',
        count: 1,
        errorRate: 0,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });

      const faultRes = await server.inject({ method: 'GET', url: '/flaky' });
      expect(faultRes.statusCode).toBe(500);
      expect(faultRes.json()).toEqual({ error: 'Simulated mock server error' });
      expect(sleepCalls).toEqual([50]);
      expect(randomCalls).toBe(1);
      expect(entries.some((entry) => entry.level === 'warn')).toBe(true);

      const okRes = await server.inject({ method: 'GET', url: '/flaky' });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json()).toHaveLength(1);
      expect(sleepCalls).toEqual([50, 50]);
      expect(randomCalls).toBe(2);

      const stableRes = await server.inject({ method: 'GET', url: '/stable' });
      expect(stableRes.statusCode).toBe(200);
      expect(randomCalls).toBe(2);
    } finally {
      await server.close();
    }
  });

  it('reflects live PostgreSQL changes (add, update, field add/remove, override set/clear, remove) without restarting the server', async () => {
    const { server } = createTestServer();
    const { logger: writerLogger } = createCapturingLogger();
    const writerService = new MockForgeService(new PrismaEndpointRepository(prisma), writerLogger);

    try {
      // Initially absent
      const initialRes = await server.inject({ method: 'GET', url: '/products' });
      expect(initialRes.statusCode).toBe(404);

      // Add Endpoint via separate service instance (simulating CLI mutation)
      await writerService.addEndpoint({
        method: 'GET',
        path: '/products',
        count: 1,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      });
      const afterAdd = await server.inject({ method: 'GET', url: '/products' });
      expect(afterAdd.statusCode).toBe(200);
      expect(afterAdd.json()).toHaveLength(1);
      expect(Object.keys(afterAdd.json<Array<Record<string, unknown>>>()[0] ?? {})).toEqual(['id']);

      // Add Field + update count
      await writerService.addField({
        method: 'GET',
        path: '/products',
        field: { name: 'price', fieldType: 'price' },
      });
      await writerService.updateEndpoint({
        method: 'GET',
        path: '/products',
        count: 3,
      });
      const afterFieldAndCount = await server.inject({ method: 'GET', url: '/products' });
      expect(afterFieldAndCount.statusCode).toBe(200);
      const bodyAfterUpdate = afterFieldAndCount.json<Array<Record<string, unknown>>>();
      expect(bodyAfterUpdate).toHaveLength(3);
      expect(Object.keys(bodyAfterUpdate[0] ?? {}).sort()).toEqual(['id', 'price']);

      // Remove Field
      await writerService.removeField({
        method: 'GET',
        path: '/products',
        fieldName: 'id',
      });
      const afterFieldRemove = await server.inject({ method: 'GET', url: '/products' });
      expect(afterFieldRemove.statusCode).toBe(200);
      expect(Object.keys(afterFieldRemove.json<Array<Record<string, unknown>>>()[0] ?? {})).toEqual(
        ['price'],
      );

      // Set Response Override -> Clear Response Override
      await writerService.setResponseOverride({
        method: 'GET',
        path: '/products',
        status: 503,
        body: { maintenance: true },
      });
      const afterOverrideSet = await server.inject({ method: 'GET', url: '/products' });
      expect(afterOverrideSet.statusCode).toBe(503);
      expect(afterOverrideSet.json()).toEqual({ maintenance: true });

      await writerService.clearResponseOverride({
        method: 'GET',
        path: '/products',
      });
      const afterOverrideClear = await server.inject({ method: 'GET', url: '/products' });
      expect(afterOverrideClear.statusCode).toBe(200);
      expect(afterOverrideClear.json()).toHaveLength(3);

      // Remove Endpoint
      await writerService.removeEndpoint({ method: 'GET', path: '/products' });
      const afterRemove = await server.inject({ method: 'GET', url: '/products' });
      expect(afterRemove.statusCode).toBe(404);
      expect(afterRemove.json()).toEqual({ error: 'Mock endpoint not found' });
    } finally {
      await server.close();
    }
  });

  it('uses default sleep, random, and Logger.getInstance() when optional hooks are omitted', async () => {
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository);
    await service.addEndpoint({
      method: 'GET',
      path: '/defaults',
      count: 1,
      latencyMs: 10,
      errorRate: 1,
      fields: [{ name: 'id', fieldType: 'uuid' }],
    });

    const server = createMockServer({ service });

    try {
      const startedAt = Date.now();
      const res = await server.inject({ method: 'GET', url: '/defaults' });
      const elapsedMs = Date.now() - startedAt;

      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'Simulated mock server error' });
      expect(elapsedMs).toBeGreaterThanOrEqual(5);
    } finally {
      await server.close();
      Logger.getInstance().close();
    }
  });
});
