import { afterEach, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { createPrismaClient, getPrismaClient } from '../../src/database/prisma.js';

describe('Lazy Prisma client module', () => {
  const originalDatabaseUrl = process.env['DATABASE_URL'];

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env['DATABASE_URL'];
    } else {
      process.env['DATABASE_URL'] = originalDatabaseUrl;
    }
  });

  it('creates a PrismaClient when given an explicit connection string even without DATABASE_URL in process.env', async () => {
    delete process.env['DATABASE_URL'];

    const client = createPrismaClient('postgresql://postgres:postgres@localhost:5432/mockforge');
    expect(client).toBeDefined();
    await client.$disconnect();
  });

  it('validates environment lazily in getPrismaClient when DATABASE_URL is missing', () => {
    delete process.env['DATABASE_URL'];

    expect(() => getPrismaClient()).toThrowError(ZodError);
  });
});
