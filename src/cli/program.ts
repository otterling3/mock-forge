import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import dotenv from 'dotenv';
import { ZodError } from 'zod';
import { parseEnv, type Env } from '../config/env.js';
import { createPrismaClient, getPrismaClient } from '../database/prisma.js';
import { MockForgeError } from '../domain/errors.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createLazyLogger, type AppLogger } from '../logging/Logger.js';
import { PrismaEndpointRepository } from '../repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../services/MockForgeService.js';
import { registerEndpointCommands } from './commands/endpoint.js';
import { registerFieldCommands } from './commands/field.js';
import { registerGenerateCommand } from './commands/generate.js';
import { registerInitCommand } from './commands/init.js';
import { registerResponseCommands } from './commands/response.js';
import { registerStartCommand, startMockServer } from './commands/start.js';
import { registerValidateCommand } from './commands/validate.js';
import { InquirerPromptAdapter } from './prompts/PromptAdapter.js';
import type {
  CliContext,
  CliDependencies,
  CliRunResult,
  MigrationRunner,
  OutputWriter,
} from './types.js';

const DATABASE_UNREACHABLE_HINT =
  'PostgreSQL is unreachable. Start it with "docker compose up -d".';

function isDatabaseConnectionError(error: unknown, visited = new Set<unknown>()): boolean {
  if (error === null || error === undefined || typeof error !== 'object' || visited.has(error)) {
    return false;
  }
  visited.add(error);

  const record = error as {
    code?: unknown;
    message?: unknown;
    cause?: unknown;
    errors?: unknown;
  };

  if (record.code === 'ECONNREFUSED' || record.code === 'P1001') {
    return true;
  }

  if (
    typeof record.message === 'string' &&
    (record.message.includes('ECONNREFUSED') ||
      record.message.includes("Can't reach database server"))
  ) {
    return true;
  }

  if (record.cause !== undefined && isDatabaseConnectionError(record.cause, visited)) {
    return true;
  }

  if (Array.isArray(record.errors)) {
    return record.errors.some((nested) => isDatabaseConnectionError(nested, visited));
  }

  return false;
}

function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

function resolveEnvFromCwd(cwd: string): Env {
  const envPath = path.join(cwd, '.env');
  const fileVars = fsSync.existsSync(envPath)
    ? dotenv.parse(fsSync.readFileSync(envPath, 'utf8'))
    : {};

  return parseEnv({ ...fileVars, ...process.env });
}

const moduleRequire = createRequire(import.meta.url);
const PRISMA_CONFIG_FILES = ['prisma7.config.ts', 'prisma.config.ts'] as const;

function hasPrismaConfig(dir: string): boolean {
  return PRISMA_CONFIG_FILES.some((filename) => fsSync.existsSync(path.join(dir, filename)));
}

function resolvePrismaCliPath(): string {
  try {
    return moduleRequire.resolve('prisma/build/index.js');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new MockForgeError(
      'DATABASE_ERROR',
      `Failed to locate Prisma CLI entrypoint ("prisma/build/index.js"): ${detail}`,
      { cause: error },
    );
  }
}

function findPackageRootWithPrismaConfig(): string | undefined {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    if (hasPrismaConfig(dir)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return undefined;
}

function resolveMigrationCwd(cwd: string): string {
  if (hasPrismaConfig(cwd)) {
    return cwd;
  }
  return findPackageRootWithPrismaConfig() ?? cwd;
}

const defaultMigrationRunner: MigrationRunner = async ({ cwd, databaseUrl }) => {
  const prismaCliPath = resolvePrismaCliPath();
  const migrationCwd = resolveMigrationCwd(cwd);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [prismaCliPath, 'migrate', 'deploy'], {
      cwd: migrationCwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdoutChunks.push(chunk.toString());
    });
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(chunk.toString());
    });

    child.on('error', (error) => {
      reject(
        new MockForgeError(
          'DATABASE_ERROR',
          `Failed to execute Prisma migrations: ${error.message}`,
          {
            cause: error,
          },
        ),
      );
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      const detail = stderrChunks.join('').trim() || stdoutChunks.join('').trim();
      const suffix = detail.length > 0 ? `: ${detail}` : '';
      reject(
        new MockForgeError(
          'DATABASE_ERROR',
          `Prisma migrate deploy failed with exit code ${code ?? 'unknown'}${suffix}`,
        ),
      );
    });
  });
};

function buildCliContext(
  deps: CliDependencies,
  onOwnedPrismaClient?: (client: PrismaClient) => void,
): CliContext {
  const logger: AppLogger = deps.logger ?? createLazyLogger();
  const stdout: OutputWriter = deps.stdout ?? process.stdout;
  const stderr: OutputWriter = deps.stderr ?? process.stderr;
  const isInteractive = deps.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const promptAdapter = deps.promptAdapter ?? new InquirerPromptAdapter();
  const cwd = deps.cwd ?? process.cwd();
  const serverStarter = deps.serverStarter ?? startMockServer;

  const validateEnv = (): Env => {
    if (deps.validateEnv) {
      return deps.validateEnv();
    }
    if (deps.envSource) {
      return parseEnv(deps.envSource);
    }
    return resolveEnvFromCwd(cwd);
  };

  const migrationRunner = deps.migrationRunner ?? defaultMigrationRunner;

  let resolvedService = deps.service;

  const getService = (): MockForgeService => {
    if (!resolvedService) {
      const databaseUrl = validateEnv().DATABASE_URL;
      const prisma =
        onOwnedPrismaClient || deps.validateEnv || deps.envSource || deps.cwd !== undefined
          ? createPrismaClient(databaseUrl)
          : getPrismaClient();
      onOwnedPrismaClient?.(prisma);
      resolvedService = new MockForgeService(new PrismaEndpointRepository(prisma), logger);
    }
    return resolvedService;
  };

  return {
    getService,
    logger,
    stdout,
    stderr,
    isInteractive,
    promptAdapter,
    cwd,
    serverStarter,
    validateEnv,
    migrationRunner,
  };
}

/**
 * Creates a configured Commander CLI program with injectable boundary dependencies.
 */
export function createCliProgram(
  deps: CliDependencies = {},
  onOwnedPrismaClient?: (client: PrismaClient) => void,
): Command {
  const context = buildCliContext(deps, onOwnedPrismaClient);
  const program = new Command('mockforge');

  program
    .description('MockForge CLI and local mock HTTP server generator')
    .version('0.3.1')
    .exitOverride()
    .configureOutput({
      writeOut: (str) => context.stdout.write(str),
      writeErr: (str) => context.stderr.write(str),
    })
    .showHelpAfterError('(add --help for additional information)');

  registerInitCommand(program, context);
  registerValidateCommand(program, context);
  registerEndpointCommands(program, context);
  registerFieldCommands(program, context);
  registerGenerateCommand(program, context);
  registerResponseCommands(program, context);
  registerStartCommand(program, context);

  return program;
}

/**
 * Executes the MockForge CLI program with the given user argument vector and returns an exit code.
 */
export async function runCli(argv: string[], deps: CliDependencies = {}): Promise<CliRunResult> {
  const logger: AppLogger = deps.logger ?? createLazyLogger();
  const stderr: OutputWriter = deps.stderr ?? process.stderr;
  let ownedPrisma: PrismaClient | undefined;

  const program = createCliProgram({ ...deps, logger, stderr }, (client) => {
    ownedPrisma = client;
  });

  try {
    await program.parseAsync(argv, { from: 'user' });
    return { exitCode: 0 };
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) {
        return { exitCode: 0 };
      }
      return { exitCode: error.exitCode || 1 };
    }

    if (error instanceof ZodError) {
      const message = formatZodError(error);
      logger.warn('CLI validation error', { message });
      stderr.write(`Error: ${message}\n`);
      return { exitCode: 1 };
    }

    if (error instanceof MockForgeError) {
      logger.warn('CLI domain error', { code: error.code, message: error.message });
      stderr.write(`Error: ${error.message}\n`);
      return { exitCode: 1 };
    }

    if (isDatabaseConnectionError(error)) {
      logger.warn('Database connection error', { message: DATABASE_UNREACHABLE_HINT });
      stderr.write(`Error: ${DATABASE_UNREACHABLE_HINT}\n`);
      return { exitCode: 1 };
    }

    const message = error instanceof Error ? error.message : String(error);
    logger.error('Unexpected CLI error', error);
    stderr.write(`Error: ${message}\n`);
    return { exitCode: 1 };
  } finally {
    if (ownedPrisma !== undefined) {
      await ownedPrisma.$disconnect();
    }
  }
}
