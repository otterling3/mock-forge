import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
  createPrismaClient,
  disconnectPrismaClient,
  getPrismaClient,
} from '../../src/database/prisma.js';
import { disconnectPrismaClient as exportedDisconnectPrismaClient } from '../../src/index.js';

describe('Lazy Prisma client module', () => {
  const originalDatabaseUrl = process.env['DATABASE_URL'];
  const originalNodeEnv = process.env['NODE_ENV'];

  afterEach(async () => {
    vi.restoreAllMocks();
    await disconnectPrismaClient();

    if (originalDatabaseUrl === undefined) {
      delete process.env['DATABASE_URL'];
    } else {
      process.env['DATABASE_URL'] = originalDatabaseUrl;
    }

    if (originalNodeEnv === undefined) {
      delete process.env['NODE_ENV'];
    } else {
      process.env['NODE_ENV'] = originalNodeEnv;
    }
  });

  it('creates a PrismaClient when given an explicit connection string even without DATABASE_URL in process.env', async () => {
    delete process.env['DATABASE_URL'];

    const client = createPrismaClient('postgresql://postgres:postgres@localhost:5432/mockforge');
    expect(client).toBeDefined();
    await client.$disconnect();
  });

  it('validates environment lazily in getPrismaClient when DATABASE_URL is missing', () => {
    process.env['DATABASE_URL'] = '';

    expect(() => getPrismaClient()).toThrowError(ZodError);
  });

  it('caches and reuses the same PrismaClient instance when NODE_ENV is production', () => {
    process.env['NODE_ENV'] = 'production';
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/mockforge';

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(second).toBe(first);
  });

  it('disconnects the cached client and clears the singleton in disconnectPrismaClient()', async () => {
    process.env['NODE_ENV'] = 'production';
    process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@localhost:5432/mockforge';

    const first = getPrismaClient();
    const disconnectSpy = vi.spyOn(first, '$disconnect');

    await disconnectPrismaClient();

    expect(disconnectSpy).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();
    expect(second).not.toBe(first);
  });

  it('treats disconnectPrismaClient() as a safe no-op when no client is cached', async () => {
    await expect(disconnectPrismaClient()).resolves.toBeUndefined();
  });

  it('exports disconnectPrismaClient from the public package entry point', () => {
    expect(exportedDisconnectPrismaClient).toBe(disconnectPrismaClient);
  });
});
