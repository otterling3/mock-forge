import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client as PgClient } from 'pg';
import { getTestDatabaseUrl, quotePgIdentifier } from './db.js';

const execFileAsync = promisify(execFile);
const moduleRequire = createRequire(import.meta.url);
const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const MAINTENANCE_DATABASES = ['postgres', 'template1'] as const;

const PG_INVALID_CATALOG_NAME = '3D000';
const PG_DUPLICATE_DATABASE = '42P04';
const PG_CANNOT_CONNECT_NOW = '57P03';

const RETRYABLE_CONNECTION_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  PG_CANNOT_CONNECT_NOW,
]);

const RETRYABLE_CONNECTION_MESSAGES = [
  'ECONNREFUSED',
  'the database system is starting up',
  'the database system is not yet accepting connections',
  'Connection terminated unexpectedly',
  'Connection terminated',
] as const;

const DEFAULT_MAX_CONNECT_ATTEMPTS = 10;
const DEFAULT_RETRY_DELAY_MS = 500;

export interface TestDatabaseConfig {
  databaseName: string;
  maintenanceUrls: string[];
  isLocalHost: boolean;
  host: string;
}

export interface EnsureTestDatabaseOptions {
  startPostgres?: () => Promise<void>;
  maxConnectAttempts?: number;
  retryDelayMs?: number;
}

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  cause?: unknown;
  errors?: unknown;
}

function formatUnknownError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function matchesErrorGraph(
  error: unknown,
  predicate: (errorLike: ErrorLike) => boolean,
  visited = new Set<unknown>(),
): boolean {
  if (error === null || error === undefined || typeof error !== 'object' || visited.has(error)) {
    return false;
  }
  visited.add(error);

  const errorLike = error as ErrorLike;
  if (predicate(errorLike)) {
    return true;
  }

  if (errorLike.cause !== undefined && matchesErrorGraph(errorLike.cause, predicate, visited)) {
    return true;
  }

  if (Array.isArray(errorLike.errors)) {
    return errorLike.errors.some((nested) => matchesErrorGraph(nested, predicate, visited));
  }

  return false;
}

function isPgErrorCode(error: unknown, code: string): boolean {
  return matchesErrorGraph(error, (errorLike) => errorLike.code === code);
}

function isRetryableConnectionError(error: unknown): boolean {
  return matchesErrorGraph(error, (errorLike) => {
    if (typeof errorLike.code === 'string' && RETRYABLE_CONNECTION_CODES.has(errorLike.code)) {
      return true;
    }

    const { message } = errorLike;
    return (
      typeof message === 'string' &&
      RETRYABLE_CONNECTION_MESSAGES.some((fragment) => message.includes(fragment))
    );
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Extracts the target database name, maintenance connection URLs, and locality info
 * from a PostgreSQL connection URL.
 */
export function parseTestDatabaseConfig(databaseUrl: string): TestDatabaseConfig {
  const parsed = new URL(databaseUrl);
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  if (databaseName.length === 0) {
    throw new Error('TEST_DATABASE_URL must specify a database name in its path');
  }

  const maintenanceUrlSet = new Set<string>();
  for (const candidate of MAINTENANCE_DATABASES) {
    const maintenanceUrl = new URL(databaseUrl);
    maintenanceUrl.pathname = `/${candidate}`;
    maintenanceUrl.searchParams.delete('schema');
    maintenanceUrlSet.add(maintenanceUrl.toString());
  }

  return {
    databaseName,
    maintenanceUrls: [...maintenanceUrlSet],
    isLocalHost: LOCAL_HOSTS.has(parsed.hostname.toLowerCase()),
    host: parsed.host,
  };
}

/**
 * Connects to a PostgreSQL maintenance database and creates the target test database
 * if it does not already exist. Optionally starts local PostgreSQL on connection failure.
 */
export async function ensureTestDatabaseExists(
  databaseUrl: string,
  options: EnsureTestDatabaseOptions = {},
): Promise<{ created: boolean; databaseName: string }> {
  const config = parseTestDatabaseConfig(databaseUrl);
  const maxConnectAttempts = options.maxConnectAttempts ?? DEFAULT_MAX_CONNECT_ATTEMPTS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

  async function tryConnectAnyMaintenanceDb(): Promise<PgClient> {
    let lastError: unknown;

    for (const maintenanceUrl of config.maintenanceUrls) {
      const client = new PgClient({
        connectionString: maintenanceUrl,
        connectionTimeoutMillis: 5_000,
      });
      try {
        await client.connect();
        return client;
      } catch (error) {
        await client.end().catch(() => undefined);
        lastError = error;

        if (isPgErrorCode(error, PG_INVALID_CATALOG_NAME)) {
          continue;
        }

        throw error;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to connect to any maintenance database on ${config.host}`);
  }

  let client: PgClient | undefined;
  let initialError: unknown;
  try {
    client = await tryConnectAnyMaintenanceDb();
  } catch (error) {
    if (!isRetryableConnectionError(error) || !config.isLocalHost || !options.startPostgres) {
      throw error;
    }
    initialError = error;
  }

  if (!client) {
    try {
      await options.startPostgres!();
    } catch (startError) {
      throw new Error(
        `PostgreSQL is unreachable at ${config.host} and starting it automatically failed: ${formatUnknownError(startError)}`,
        { cause: startError },
      );
    }

    let lastConnectError: unknown = initialError;
    for (let attempt = 1; attempt <= maxConnectAttempts; attempt += 1) {
      try {
        client = await tryConnectAnyMaintenanceDb();
        break;
      } catch (retryError) {
        lastConnectError = retryError;
        if (!isRetryableConnectionError(retryError) || attempt === maxConnectAttempts) {
          break;
        }
        await delay(retryDelayMs);
      }
    }

    if (!client) {
      throw new Error(
        `PostgreSQL at ${config.host} did not become ready after ${maxConnectAttempts} attempts: ${formatUnknownError(lastConnectError)}`,
        { cause: lastConnectError },
      );
    }
  }

  try {
    const existing = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      config.databaseName,
    ]);
    if ((existing.rowCount ?? 0) > 0) {
      return { created: false, databaseName: config.databaseName };
    }

    try {
      await client.query(`CREATE DATABASE ${quotePgIdentifier(config.databaseName)}`);
    } catch (error) {
      if (isPgErrorCode(error, PG_DUPLICATE_DATABASE)) {
        return { created: false, databaseName: config.databaseName };
      }
      throw error;
    }

    return { created: true, databaseName: config.databaseName };
  } finally {
    await client.end();
  }
}

async function deployTestMigrations(databaseUrl: string): Promise<void> {
  const prismaCliPath = moduleRequire.resolve('prisma/build/index.js');

  await execFileAsync(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
    cwd: DEFAULT_REPO_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    timeout: 60_000,
  });
}

async function startLocalPostgresContainer(): Promise<void> {
  const composePath = path.join(DEFAULT_REPO_ROOT, 'docker-compose.yml');
  if (!fsSync.existsSync(composePath)) {
    throw new Error(`docker-compose.yml was not found at ${composePath}`);
  }

  await execFileAsync('docker', ['compose', 'up', '-d', '--wait', 'postgres'], {
    cwd: DEFAULT_REPO_ROOT,
    timeout: 60_000,
  });
}

/**
 * Ensures the test PostgreSQL database exists (starting local Docker Postgres if needed)
 * and has all Prisma migrations deployed.
 */
export async function ensureTestDatabaseReady(
  databaseUrl?: string,
): Promise<{ created: boolean; databaseName: string }> {
  const url = databaseUrl ?? getTestDatabaseUrl();
  const result = await ensureTestDatabaseExists(url, {
    startPostgres: startLocalPostgresContainer,
  });
  await deployTestMigrations(url);
  return result;
}
