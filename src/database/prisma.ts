import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Creates a PrismaClient using the provided connection string or lazily loaded DATABASE_URL.
 */
export function createPrismaClient(connectionString?: string): PrismaClient {
  const resolvedConnectionString = connectionString ?? loadEnv().DATABASE_URL;
  const adapter = new PrismaPg({ connectionString: resolvedConnectionString });
  return new PrismaClient({ adapter });
}

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

/**
 * Lazily returns a shared PrismaClient instance for application usage.
 */
export function getPrismaClient(): PrismaClient {
  if (globalForPrisma.prisma) {
    return globalForPrisma.prisma;
  }

  const env = loadEnv();
  const client = createPrismaClient(env.DATABASE_URL);

  if (env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = client;
  }

  return client;
}
