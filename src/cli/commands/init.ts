import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import { createPrismaClient } from '../../database/prisma.js';
import { MockForgeError } from '../../domain/errors.js';
import type { CliContext } from '../types.js';

const DEFAULT_ENV_TEMPLATE = [
  'DATABASE_URL="postgresql://postgres:postgres@localhost:5432/mockforge?schema=public"',
  'TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/mockforge_test?schema=public"',
  'HOST="127.0.0.1"',
  'PORT="3000"',
  '',
].join('\n');

const DEFAULT_DOCKER_COMPOSE_TEMPLATE = [
  'services:',
  '  postgres:',
  '    image: postgres:17-alpine',
  '    environment:',
  '      POSTGRES_USER: postgres',
  '      POSTGRES_PASSWORD: postgres',
  '      POSTGRES_DB: mockforge',
  '    ports:',
  "      - '5432:5432'",
  '    volumes:',
  '      - postgres_data:/var/lib/postgresql/data',
  '    healthcheck:',
  "      test: ['CMD-SHELL', 'pg_isready -U postgres -d mockforge']",
  '      interval: 5s',
  '      timeout: 5s',
  '      retries: 5',
  '',
  'volumes:',
  '  postgres_data:',
  '',
].join('\n');

interface InitCommandOptions {
  force?: boolean;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function scaffoldFile(
  cwd: string,
  filename: string,
  content: string,
  force: boolean,
  stdout: CliContext['stdout'],
): Promise<void> {
  const filePath = path.join(cwd, filename);
  const exists = await fileExists(filePath);
  if (exists && !force) {
    stdout.write(`Skipped ${filename} (already exists)\n`);
    return;
  }

  await fs.writeFile(filePath, content, 'utf8');
  stdout.write(exists ? `Overwrote ${filename}\n` : `Created ${filename}\n`);
}

/**
 * Registers the `init` command to bootstrap a MockForge Project.
 */
export function registerInitCommand(program: Command, context: CliContext): void {
  program
    .command('init')
    .description('Initialize a MockForge project, validate config, and deploy Prisma migrations')
    .option('-f, --force', 'Overwrite existing .env and docker-compose.yml files', false)
    .action(async (options: InitCommandOptions) => {
      const force = Boolean(options.force);
      await fs.mkdir(context.cwd, { recursive: true });
      await scaffoldFile(context.cwd, '.env', DEFAULT_ENV_TEMPLATE, force, context.stdout);
      await scaffoldFile(
        context.cwd,
        'docker-compose.yml',
        DEFAULT_DOCKER_COMPOSE_TEMPLATE,
        force,
        context.stdout,
      );

      const env = context.validateEnv();

      const prisma = createPrismaClient(env.DATABASE_URL);
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch (error) {
        const detail = error instanceof Error ? error.message.trim() : String(error);
        throw new MockForgeError(
          'DATABASE_ERROR',
          `Unable to reach PostgreSQL (${detail}). Start the database with "docker compose up -d" and re-run "mockforge init".`,
          { cause: error },
        );
      } finally {
        await prisma.$disconnect();
      }

      await context.migrationRunner({
        cwd: context.cwd,
        databaseUrl: env.DATABASE_URL,
      });

      context.logger.info('Initialized MockForge project', { cwd: context.cwd });
      context.stdout.write('MockForge project initialized successfully.\n');
    });
}
