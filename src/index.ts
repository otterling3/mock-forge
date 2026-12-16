export { createCliProgram, runCli } from './cli/program.js';
export type { CliDependencies, CliLogger, CliRunResult } from './cli/types.js';
export { envSchema, loadEnv, parseEnv, type Env } from './config/env.js';
export { createPrismaClient, getPrismaClient } from './database/prisma.js';
export { MockForgeError, type MockForgeErrorCode } from './domain/errors.js';
export { FIELD_TYPES, HTTP_METHODS } from './domain/types.js';
export type {
  EndpointDefinition,
  FieldDefinition,
  FieldType,
  HttpMethod,
  MockRecord,
  ResponseOverride,
} from './domain/types.js';
export { FieldGeneratorRegistry } from './generators/FieldGeneratorRegistry.js';
export { Logger, type LogLevel, type LoggerOptions } from './logging/Logger.js';
export { PrismaEndpointRepository } from './repositories/PrismaEndpointRepository.js';
export { createMockServer, type CreateMockServerOptions } from './server/createMockServer.js';
export { MockForgeService } from './services/MockForgeService.js';

/**
 * Returns a greeting message for the given target.
 */
export function greet(name: string): string {
  const trimmed = name.trim();
  return `Hello, ${trimmed.length > 0 ? trimmed : 'World'}!`;
}
