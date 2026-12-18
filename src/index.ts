export { createCliProgram, runCli } from './cli/program.js';
export type { CliDependencies, CliRunResult } from './cli/types.js';
export { envSchema, hostSchema, loadEnv, parseEnv, portSchema, type Env } from './config/env.js';
export { createPrismaClient, disconnectPrismaClient, getPrismaClient } from './database/prisma.js';
export { MockForgeError, type MockForgeErrorCode } from './domain/errors.js';
export {
  DEFAULT_ENDPOINT_ROW_RULES,
  formatZodError,
  formatZodIssues,
  parseFieldSpec,
  parseFieldSpecs,
  validatePersistedEndpointRow,
  type EndpointRowRule,
  type PersistedEndpointRow,
  type PersistedEndpointValidationContext,
  type PersistedFieldRow,
} from './domain/schemas.js';
export { FIELD_TYPES, HTTP_METHODS } from './domain/types.js';
export type {
  CreateFieldInput,
  EndpointDefinition,
  FieldDefinition,
  FieldType,
  HttpMethod,
  JsonArray,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  MockRecord,
  ResponseOverride,
} from './domain/types.js';
export { FieldGeneratorRegistry } from './generators/FieldGeneratorRegistry.js';
export {
  createLazyLogger,
  Logger,
  type AppLogger,
  type LoggerOptions,
  type LoggerStreamEntry,
  type LogLevel,
} from './logging/Logger.js';
export { PrismaEndpointRepository } from './repositories/PrismaEndpointRepository.js';
export { PrismaProjectDiagnosticsRepository } from './repositories/PrismaProjectDiagnosticsRepository.js';
export type {
  PrismaMigrationStatus,
  ProjectDiagnosticsRepository,
  ProjectTableStatus,
  ResponseOverrideIntegrity,
} from './repositories/ProjectDiagnosticsRepository.js';
export { createMockServer, type CreateMockServerOptions } from './server/createMockServer.js';
export {
  MockForgeService,
  type AddEndpointCommandInput,
  type AddFieldCommandInput,
  type ClearResponseOverrideCommandInput,
  type GenerateDatasetFilter,
  type GeneratedDataset,
  type RemoveEndpointCommandInput,
  type RemoveFieldCommandInput,
  type SetResponseOverrideCommandInput,
  type UpdateEndpointCommandInput,
} from './services/MockForgeService.js';
export {
  createDefaultProjectValidationRules,
  ProjectValidator,
  ValidationReportError,
  type ProjectValidationContext,
  type ProjectValidationRule,
  type ProjectValidationRuleResult,
  type ProjectValidatorOptions,
  type ValidationReport,
} from './services/ProjectValidator.js';
