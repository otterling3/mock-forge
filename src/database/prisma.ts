import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnv } from '../config/env.js';
import { MockForgeError } from '../domain/errors.js';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Creates a PrismaClient using the provided connection string or lazily loaded DATABASE_URL.
 */
export function createPrismaClient(connectionString?: string): PrismaClient {
  const resolvedConnectionString = connectionString ?? loadEnv().DATABASE_URL;
  const adapter = new PrismaPg({ connectionString: resolvedConnectionString });
  return new PrismaClient({ adapter });
}

/**
 * Verifies PostgreSQL connectivity by executing `SELECT 1` on the given PrismaClient or connection URL.
 */
export async function checkDatabaseConnectivity(
  target: string | PrismaClient,
  recoverySuffix?: string,
): Promise<void> {
  const ownsClient = typeof target === 'string';
  const prisma = ownsClient ? createPrismaClient(target) : target;

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    const detail = error instanceof Error ? error.message.trim() : String(error);
    const suffix = recoverySuffix ? ` ${recoverySuffix}` : '';
    throw new MockForgeError(
      'DATABASE_ERROR',
      `PostgreSQL is unreachable (${detail}). Start the database with "docker compose up -d"${suffix}.`,
      { cause: error },
    );
  } finally {
    if (ownsClient) {
      await prisma.$disconnect();
    }
  }
}

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient | undefined;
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
  globalForPrisma.prisma = client;

  return client;
}

/**
 * Disconnects and clears the cached singleton PrismaClient, if initialized.
 */
export async function disconnectPrismaClient(): Promise<void> {
  const client = globalForPrisma.prisma;
  globalForPrisma.prisma = undefined;

  if (client) {
    await client.$disconnect();
  }
}
