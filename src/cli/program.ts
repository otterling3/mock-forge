import { Command, CommanderError } from 'commander';
import { ZodError } from 'zod';
import { createPrismaClient, getPrismaClient } from '../database/prisma.js';
import { MockForgeError } from '../domain/errors.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { Logger } from '../logging/Logger.js';
import { PrismaEndpointRepository } from '../repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../services/MockForgeService.js';
import { registerEndpointCommands } from './commands/endpoint.js';
import { registerFieldCommands } from './commands/field.js';
import { registerGenerateCommand } from './commands/generate.js';
import { registerResponseCommands } from './commands/response.js';
import { registerStartCommand, startMockServer } from './commands/start.js';
import { InquirerPromptAdapter } from './prompts/PromptAdapter.js';
import type {
  CliContext,
  CliDependencies,
  CliLogger,
  CliRunResult,
  OutputWriter,
} from './types.js';

function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}

function buildCliContext(
  deps: CliDependencies,
  onOwnedPrismaClient?: (client: PrismaClient) => void,
): CliContext {
  const logger: CliLogger = deps.logger ?? Logger.getInstance();
  const stdout: OutputWriter = deps.stdout ?? process.stdout;
  const stderr: OutputWriter = deps.stderr ?? process.stderr;
  const isInteractive = deps.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const promptAdapter = deps.promptAdapter ?? new InquirerPromptAdapter();
  const cwd = deps.cwd ?? process.cwd();
  const serverStarter = deps.serverStarter ?? startMockServer;

  let resolvedService = deps.service;

  const getService = (): MockForgeService => {
    if (!resolvedService) {
      const prisma = onOwnedPrismaClient ? createPrismaClient() : getPrismaClient();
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
    .version('0.1.0')
    .exitOverride()
    .configureOutput({
      writeOut: (str) => context.stdout.write(str),
      writeErr: (str) => context.stderr.write(str),
    })
    .showHelpAfterError('(add --help for additional information)');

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
  const logger: CliLogger = deps.logger ?? Logger.getInstance();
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
