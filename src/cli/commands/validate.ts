import fs from 'node:fs/promises';
import path from 'node:path';
import { CommanderError, type Command } from 'commander';
import { ZodError } from 'zod';
import type { Env } from '../../config/env.js';
import { createPrismaClient } from '../../database/prisma.js';
import {
  countSchema,
  endpointPathSchema,
  errorRateSchema,
  fieldNameSchema,
  fieldTypeSchema,
  jsonValueSchema,
  latencyMsSchema,
  normalizeEndpointPath,
  responseStatusSchema,
} from '../../domain/schemas.js';
import { HTTP_METHODS } from '../../domain/types.js';
import type { Endpoint, Field, PrismaClient } from '../../generated/prisma/client.js';
import type { CliContext } from '../types.js';

interface MigrationTableCheckRow {
  migrations_table: string | null;
  endpoint_table: string | null;
  field_table: string | null;
}

interface PrismaMigrationRow {
  migration_name: string;
  finished_at: Date | null;
  rolled_back_at: Date | null;
}

interface NullOverrideBodyRow {
  id: string;
}

type PersistedEndpointWithFields = Endpoint & { fields: Field[] };

function formatZodIssues(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const fieldPath = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `Environment config invalid — ${fieldPath}${issue.message}`;
  });
}

function failValidation(context: CliContext, errors: string[]): never {
  for (const error of errors) {
    context.stderr.write(`Error: ${error}\n`);
  }
  context.logger.warn('Validation failed', { errorCount: errors.length, errors });
  throw new CommanderError(1, 'mockforge.validate', 'Validation failed');
}

async function listLocalMigrationNames(cwd: string): Promise<string[]> {
  const migrationsDir = path.join(cwd, 'prisma', 'migrations');
  try {
    const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function validateMigrationsAndSchema(
  prisma: PrismaClient,
  cwd: string,
): Promise<{ errors: string[]; hasEndpointTables: boolean }> {
  const errors: string[] = [];

  const tableRows = await prisma.$queryRaw<MigrationTableCheckRow[]>`
    SELECT
      to_regclass('_prisma_migrations')::text AS migrations_table,
      to_regclass('"Endpoint"')::text AS endpoint_table,
      to_regclass('"Field"')::text AS field_table
  `;
  const tableStatus = tableRows[0];

  if (!tableStatus?.migrations_table) {
    errors.push(
      'Database migrations have not been applied ("_prisma_migrations" table is missing). Run "mockforge init" or "npx prisma migrate deploy".',
    );
  } else {
    const migrationRows = await prisma.$queryRaw<PrismaMigrationRow[]>`
      SELECT migration_name, finished_at, rolled_back_at
      FROM "_prisma_migrations"
    `;

    for (const row of migrationRows) {
      if (row.finished_at === null && row.rolled_back_at === null) {
        errors.push(
          `Failed or incomplete migration "${row.migration_name}" in "_prisma_migrations".`,
        );
      }
    }

    const appliedMigrations = new Set(
      migrationRows
        .filter((row) => row.finished_at !== null && row.rolled_back_at === null)
        .map((row) => row.migration_name),
    );

    if (appliedMigrations.size === 0) {
      errors.push('No applied Prisma migrations found in "_prisma_migrations".');
    }

    const localMigrations = await listLocalMigrationNames(cwd);
    for (const localName of localMigrations) {
      if (!appliedMigrations.has(localName)) {
        errors.push(`Pending local migration "${localName}" has not been applied to the database.`);
      }
    }
  }

  if (!tableStatus?.endpoint_table) {
    errors.push(
      'Required table "Endpoint" does not exist. Run "mockforge init" or apply migrations.',
    );
  }
  if (!tableStatus?.field_table) {
    errors.push('Required table "Field" does not exist. Run "mockforge init" or apply migrations.');
  }

  return {
    errors,
    hasEndpointTables: Boolean(tableStatus?.endpoint_table && tableStatus?.field_table),
  };
}

function validateEndpointRow(
  endpoint: PersistedEndpointWithFields,
  nullOverrideBodyIds: Set<string>,
): string[] {
  const errors: string[] = [];
  const label = `Endpoint (${endpoint.id}) ${endpoint.method} ${endpoint.path}`;

  if (!(HTTP_METHODS as readonly string[]).includes(endpoint.method)) {
    errors.push(
      `${label}: Invalid HTTP method "${endpoint.method}". Expected one of ${HTTP_METHODS.join(', ')}.`,
    );
  }

  const pathResult = endpointPathSchema.safeParse(endpoint.path);
  if (!pathResult.success) {
    const detail = pathResult.error.issues.map((issue) => issue.message).join('; ');
    errors.push(`${label}: Invalid path "${endpoint.path}" (${detail}).`);
  } else if (normalizeEndpointPath(endpoint.path) !== endpoint.path) {
    errors.push(
      `${label}: Path "${endpoint.path}" is not normalized (expected "${normalizeEndpointPath(endpoint.path)}").`,
    );
  }

  const countResult = countSchema.safeParse(endpoint.count);
  if (!countResult.success) {
    errors.push(`${label}: Invalid count (${endpoint.count}); must be a non-negative integer.`);
  }

  const latencyResult = latencyMsSchema.safeParse(endpoint.latencyMs);
  if (!latencyResult.success) {
    errors.push(
      `${label}: Invalid latencyMs (${endpoint.latencyMs}); must be a non-negative integer.`,
    );
  }

  const errorRateResult = Number.isFinite(endpoint.errorRate)
    ? errorRateSchema.safeParse(endpoint.errorRate)
    : undefined;
  if (!errorRateResult || !errorRateResult.success) {
    errors.push(
      `${label}: Invalid errorRate (${endpoint.errorRate}); must be a finite number between 0 and 1.`,
    );
  }

  if (endpoint.responseOverrideStatus !== null) {
    const statusResult = responseStatusSchema.safeParse(endpoint.responseOverrideStatus);
    if (!statusResult.success) {
      errors.push(
        `${label}: Invalid response override status (${endpoint.responseOverrideStatus}); must be an integer between 100 and 599.`,
      );
    }

    if (nullOverrideBodyIds.has(endpoint.id)) {
      errors.push(
        `${label}: Response override status ${endpoint.responseOverrideStatus} is set without a JSON response override body.`,
      );
    } else {
      const bodyResult = jsonValueSchema.safeParse(endpoint.responseOverrideBody);
      if (!bodyResult.success) {
        errors.push(`${label}: Response override body is not valid JSON.`);
      }
    }
  } else if (endpoint.responseOverrideBody !== null) {
    errors.push(
      `${label}: Response override body is persisted without a response override status.`,
    );
  }

  const seenFieldNames = new Set<string>();
  for (const field of endpoint.fields) {
    const nameResult = fieldNameSchema.safeParse(field.name);
    if (!nameResult.success) {
      const detail = nameResult.error.issues.map((issue) => issue.message).join('; ');
      errors.push(`${label}: Invalid field name "${field.name}" (${detail}).`);
    }

    if (seenFieldNames.has(field.name)) {
      errors.push(`${label}: Duplicate field name "${field.name}".`);
    }
    seenFieldNames.add(field.name);

    const typeResult = fieldTypeSchema.safeParse(field.fieldType);
    if (!typeResult.success) {
      errors.push(
        `${label}: Field "${field.name}" has unsupported Field Type "${field.fieldType}".`,
      );
    }
  }

  return errors;
}

/**
 * Registers the `validate` command to check environment config, PostgreSQL migrations, and persisted Endpoint invariants.
 */
export function registerValidateCommand(program: Command, context: CliContext): void {
  program
    .command('validate')
    .description('Validate environment configuration, database migrations, and endpoint schemas')
    .action(async () => {
      let env: Env;
      try {
        env = context.validateEnv();
      } catch (error) {
        if (error instanceof ZodError) {
          failValidation(context, formatZodIssues(error));
        }
        const message = error instanceof Error ? error.message : String(error);
        failValidation(context, [`Environment config invalid — ${message}`]);
      }

      const prisma = createPrismaClient(env.DATABASE_URL);

      try {
        try {
          await prisma.$queryRaw`SELECT 1`;
        } catch (error) {
          const detail = error instanceof Error ? error.message.trim() : String(error);
          failValidation(context, [
            `PostgreSQL is unreachable (${detail}). Start the database with "docker compose up -d".`,
          ]);
        }

        const { errors, hasEndpointTables } = await validateMigrationsAndSchema(
          prisma,
          context.cwd,
        );

        let endpointCount = 0;
        if (hasEndpointTables) {
          const [endpoints, nullBodyRows] = await Promise.all([
            prisma.endpoint.findMany({
              include: { fields: { orderBy: { createdAt: 'asc' } } },
              orderBy: [{ path: 'asc' }, { method: 'asc' }],
            }),
            prisma.$queryRaw<NullOverrideBodyRow[]>`
              SELECT "id"
              FROM "Endpoint"
              WHERE "responseOverrideStatus" IS NOT NULL
                AND "responseOverrideBody" IS NULL
            `,
          ]);

          const nullOverrideBodyIds = new Set(nullBodyRows.map((row) => row.id));
          endpointCount = endpoints.length;

          for (const endpoint of endpoints) {
            if (endpoint.fields.length === 0) {
              const warningMessage = `Endpoint ${endpoint.method} ${endpoint.path} has 0 fields`;
              context.logger.warn(warningMessage, {
                method: endpoint.method,
                path: endpoint.path,
              });
              context.stdout.write(`Warning: ${warningMessage}\n`);
            }

            errors.push(...validateEndpointRow(endpoint, nullOverrideBodyIds));
          }
        }

        if (errors.length > 0) {
          failValidation(context, errors);
        }

        context.logger.info('Validation passed', { endpointCount });
        context.stdout.write(
          `Validation passed: environment, PostgreSQL connectivity, migrations, and ${endpointCount} endpoint(s) are valid.\n`,
        );
      } finally {
        await prisma.$disconnect();
      }
    });
}
