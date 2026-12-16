import type { Env } from '../config/env.js';
import type { Logger } from '../logging/Logger.js';
import type { MockForgeService } from '../services/MockForgeService.js';
import type { PromptAdapter } from './prompts/PromptAdapter.js';

export type CliLogger = Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;

export interface OutputWriter {
  write(chunk: string): void;
}

export interface ServerStartOptions {
  host: string;
  port: number;
  service: MockForgeService;
  logger: CliLogger;
  stdout: OutputWriter;
}

export type ServerStarter = (options: ServerStartOptions) => Promise<void>;

export interface MigrationRunnerOptions {
  cwd: string;
  databaseUrl: string;
}

export type MigrationRunner = (options: MigrationRunnerOptions) => Promise<void>;

/**
 * External boundary dependencies injected into the Commander CLI program seam.
 */
export interface CliDependencies {
  service?: MockForgeService;
  logger?: CliLogger;
  stdout?: OutputWriter;
  stderr?: OutputWriter;
  isInteractive?: boolean;
  promptAdapter?: PromptAdapter;
  cwd?: string;
  serverStarter?: ServerStarter;
  envSource?: Record<string, string | undefined>;
  validateEnv?: () => Env;
  migrationRunner?: MigrationRunner;
}

export interface CliRunResult {
  exitCode: number;
}

/**
 * Resolved dependencies shared across CLI command modules.
 */
export interface CliContext {
  getService(): MockForgeService;
  logger: CliLogger;
  stdout: OutputWriter;
  stderr: OutputWriter;
  isInteractive: boolean;
  promptAdapter: PromptAdapter;
  cwd: string;
  serverStarter: ServerStarter;
  validateEnv(): Env;
  migrationRunner: MigrationRunner;
}
