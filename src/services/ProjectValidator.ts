import fs from 'node:fs/promises';
import { ZodError } from 'zod';
import type { Env } from '../config/env.js';
import { resolveMigrationsDir } from '../config/packagePaths.js';
import { createPrismaClient } from '../database/prisma.js';
import { formatErrorMessage } from '../domain/errors.js';
import { formatZodIssues, validatePersistedEndpointRow } from '../domain/schemas.js';
import { PrismaProjectDiagnosticsRepository } from '../repositories/PrismaProjectDiagnosticsRepository.js';
import type { ProjectDiagnosticsRepository } from '../repositories/ProjectDiagnosticsRepository.js';

/**
 * Aggregated outcome produced by `ProjectValidator.validate`.
 */
export interface ValidationReport {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly endpointCount: number;
}

/**
 * Mutable execution context shared sequentially across `ProjectValidationRule` checks.
 */
export interface ProjectValidationContext {
  cwd: string;
  validateEnv: () => Env;
  env?: Env;
  diagnostics?: ProjectDiagnosticsRepository;
  diagnosticsFactory: (databaseUrl: string) => ProjectDiagnosticsRepository;
  endpointCount: number;
  hasEndpointTables?: boolean;
}

/**
 * Diagnostics and control-flow signal returned by a single `ProjectValidationRule`.
 */
export interface ProjectValidationRuleResult {
  readonly errors?: readonly string[];
  readonly warnings?: readonly string[];
  readonly stop?: boolean;
}

/**
 * Pluggable validation step executed against a `ProjectValidationContext`.
 */
export type ProjectValidationRule = (
  context: ProjectValidationContext,
) => Promise<ProjectValidationRuleResult> | ProjectValidationRuleResult;

/**
 * Configuration options for constructing a `ProjectValidator` instance.
 */
export interface ProjectValidatorOptions {
  rules?: readonly ProjectValidationRule[];
  diagnosticsFactory?: (databaseUrl: string) => ProjectDiagnosticsRepository;
}

/**
 * Error carrying a structured `ValidationReport` when `mockforge validate` detects failures.
 */
export class ValidationReportError extends Error {
  public readonly report: ValidationReport;

  public constructor(report: ValidationReport, message = 'Validation failed') {
    super(message);
    this.name = 'ValidationReportError';
    this.report = report;
  }
}

async function listMigrationNames(cwd: string): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir(cwd);
  try {
    const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

const validateEnvironmentRule: ProjectValidationRule = (context) => {
  try {
    context.env = context.validateEnv();
    return {};
  } catch (error) {
    if (error instanceof ZodError) {
      return {
        errors: formatZodIssues(error).map((issue) => `Environment config invalid — ${issue}`),
        stop: true,
      };
    }

    return {
      errors: [`Environment config invalid — ${formatErrorMessage(error)}`],
      stop: true,
    };
  }
};

const validateConnectivityRule: ProjectValidationRule = async (context) => {
  if (!context.env) {
    return { stop: true };
  }

  const diagnostics = context.diagnosticsFactory(context.env.DATABASE_URL);
  context.diagnostics = diagnostics;

  try {
    await diagnostics.checkConnectivity();
    return {};
  } catch (error) {
    return {
      errors: [formatErrorMessage(error)],
      stop: true,
    };
  }
};

async function resolveEndpointTablesAvailability(
  diagnostics: ProjectDiagnosticsRepository,
  context: ProjectValidationContext,
): Promise<{
  hasEndpointTables: boolean;
  tableStatus?: Awaited<ReturnType<ProjectDiagnosticsRepository['getTableStatus']>>;
}> {
  if (context.hasEndpointTables !== undefined) {
    return { hasEndpointTables: context.hasEndpointTables };
  }

  const tableStatus = await diagnostics.getTableStatus();
  const hasEndpointTables = tableStatus.endpointTableExists && tableStatus.fieldTableExists;
  context.hasEndpointTables = hasEndpointTables;
  return { hasEndpointTables, tableStatus };
}

const validateMigrationsAndSchemaRule: ProjectValidationRule = async (context) => {
  if (!context.diagnostics) {
    return {};
  }

  const errors: string[] = [];
  const { tableStatus } = await resolveEndpointTablesAvailability(context.diagnostics, context);
  const resolvedTableStatus = tableStatus ?? (await context.diagnostics.getTableStatus());

  if (!resolvedTableStatus.migrationsTableExists) {
    errors.push(
      'Database migrations have not been applied ("_prisma_migrations" table is missing). Run "mockforge init" or "npx prisma migrate deploy".',
    );
  } else {
    const migrationRows = await context.diagnostics.listMigrations();

    for (const row of migrationRows) {
      if (row.finishedAt === null && row.rolledBackAt === null) {
        errors.push(
          `Failed or incomplete migration "${row.migrationName}" in "_prisma_migrations".`,
        );
      }
    }

    const appliedMigrations = new Set(
      migrationRows
        .filter((row) => row.finishedAt !== null && row.rolledBackAt === null)
        .map((row) => row.migrationName),
    );

    if (appliedMigrations.size === 0) {
      errors.push('No applied Prisma migrations found in "_prisma_migrations".');
    }

    const localMigrations = await listMigrationNames(context.cwd);
    for (const localName of localMigrations) {
      if (!appliedMigrations.has(localName)) {
        errors.push(`Pending local migration "${localName}" has not been applied to the database.`);
      }
    }
  }

  if (!resolvedTableStatus.endpointTableExists) {
    errors.push(
      'Required table "Endpoint" does not exist. Run "mockforge init" or apply migrations.',
    );
  }
  if (!resolvedTableStatus.fieldTableExists) {
    errors.push('Required table "Field" does not exist. Run "mockforge init" or apply migrations.');
  }

  return { errors };
};

const validatePersistedEndpointsRule: ProjectValidationRule = async (context) => {
  if (!context.diagnostics) {
    return {};
  }

  const { hasEndpointTables } = await resolveEndpointTablesAvailability(
    context.diagnostics,
    context,
  );
  if (!hasEndpointTables) {
    return {};
  }

  const [endpoints, overrideIntegrity] = await Promise.all([
    context.diagnostics.findRawEndpoints(),
    context.diagnostics.getResponseOverrideIntegrity(),
  ]);

  context.endpointCount = endpoints.length;

  const warnings: string[] = [];
  const errors: string[] = [];

  for (const endpoint of endpoints) {
    if (endpoint.fields.length === 0) {
      warnings.push(`Endpoint ${endpoint.method} ${endpoint.path} has 0 fields`);
    }

    errors.push(...validatePersistedEndpointRow(endpoint, overrideIntegrity));
  }

  return { errors, warnings };
};

/**
 * Returns the default ordered list of validation rules executed by `ProjectValidator`.
 */
export function createDefaultProjectValidationRules(): ProjectValidationRule[] {
  return [
    validateEnvironmentRule,
    validateConnectivityRule,
    validateMigrationsAndSchemaRule,
    validatePersistedEndpointsRule,
  ];
}

/**
 * Orchestrates pluggable validation rules across environment config, database connectivity,
 * migrations, and persisted Endpoint/Field invariants.
 */
export class ProjectValidator {
  private readonly rules: readonly ProjectValidationRule[];
  private readonly diagnosticsFactory: (databaseUrl: string) => ProjectDiagnosticsRepository;

  public constructor(options: ProjectValidatorOptions = {}) {
    this.rules = options.rules ?? createDefaultProjectValidationRules();
    this.diagnosticsFactory =
      options.diagnosticsFactory ??
      ((databaseUrl) => new PrismaProjectDiagnosticsRepository(createPrismaClient(databaseUrl)));
  }

  public async validate(options: {
    cwd: string;
    validateEnv: () => Env;
  }): Promise<ValidationReport> {
    const errors: string[] = [];
    const warnings: string[] = [];
    const context: ProjectValidationContext = {
      cwd: options.cwd,
      validateEnv: options.validateEnv,
      diagnosticsFactory: this.diagnosticsFactory,
      endpointCount: 0,
    };

    try {
      for (const rule of this.rules) {
        const result = await rule(context);
        if (result.errors) {
          errors.push(...result.errors);
        }
        if (result.warnings) {
          warnings.push(...result.warnings);
        }
        if (result.stop) {
          break;
        }
      }
    } finally {
      if (context.diagnostics !== undefined) {
        await context.diagnostics.disconnect();
      }
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      endpointCount: context.endpointCount,
    };
  }
}
