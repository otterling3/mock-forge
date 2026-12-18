import { checkDatabaseConnectivity } from '../database/prisma.js';
import type { PersistedEndpointRow } from '../domain/schemas.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { INCLUDE_ORDERED_FIELDS } from './PrismaEndpointRepository.js';
import type {
  PrismaMigrationStatus,
  ProjectDiagnosticsRepository,
  ProjectTableStatus,
  ResponseOverrideIntegrity,
} from './ProjectDiagnosticsRepository.js';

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

interface OverrideBodyIntegrityRow {
  id: string;
  missing_body: boolean;
  orphaned_body: boolean;
}

/**
 * Prisma/PostgreSQL implementation of `ProjectDiagnosticsRepository`.
 */
export class PrismaProjectDiagnosticsRepository implements ProjectDiagnosticsRepository {
  public constructor(private readonly prisma: PrismaClient) {}

  public async checkConnectivity(): Promise<void> {
    await checkDatabaseConnectivity(this.prisma);
  }

  public async getTableStatus(): Promise<ProjectTableStatus> {
    const tableRows = await this.prisma.$queryRaw<MigrationTableCheckRow[]>`
      SELECT
        to_regclass('_prisma_migrations')::text AS migrations_table,
        to_regclass('"Endpoint"')::text AS endpoint_table,
        to_regclass('"Field"')::text AS field_table
    `;
    const row = tableRows[0];

    return {
      migrationsTableExists: Boolean(row?.migrations_table),
      endpointTableExists: Boolean(row?.endpoint_table),
      fieldTableExists: Boolean(row?.field_table),
    };
  }

  public async listMigrations(): Promise<PrismaMigrationStatus[]> {
    const rows = await this.prisma.$queryRaw<PrismaMigrationRow[]>`
      SELECT migration_name, finished_at, rolled_back_at
      FROM "_prisma_migrations"
    `;

    return rows.map((row) => ({
      migrationName: row.migration_name,
      finishedAt: row.finished_at,
      rolledBackAt: row.rolled_back_at,
    }));
  }

  public async getResponseOverrideIntegrity(): Promise<ResponseOverrideIntegrity> {
    const rows = await this.prisma.$queryRaw<OverrideBodyIntegrityRow[]>`
      SELECT
        "id",
        ("responseOverrideStatus" IS NOT NULL AND "responseOverrideBody" IS NULL) AS "missing_body",
        ("responseOverrideStatus" IS NULL AND "responseOverrideBody" IS NOT NULL) AS "orphaned_body"
      FROM "Endpoint"
      WHERE ("responseOverrideStatus" IS NOT NULL AND "responseOverrideBody" IS NULL)
         OR ("responseOverrideStatus" IS NULL AND "responseOverrideBody" IS NOT NULL)
    `;

    return {
      missingOverrideBodyIds: new Set(rows.filter((row) => row.missing_body).map((row) => row.id)),
      orphanedOverrideBodyIds: new Set(
        rows.filter((row) => row.orphaned_body).map((row) => row.id),
      ),
    };
  }

  public async findRawEndpoints(): Promise<PersistedEndpointRow[]> {
    const rows = await this.prisma.endpoint.findMany({
      include: INCLUDE_ORDERED_FIELDS,
      orderBy: [{ path: 'asc' }, { method: 'asc' }],
    });

    return rows.map((row) => ({
      id: row.id,
      method: row.method,
      path: row.path,
      count: row.count,
      latencyMs: row.latencyMs,
      errorRate: row.errorRate,
      responseOverrideStatus: row.responseOverrideStatus,
      responseOverrideBody: row.responseOverrideBody,
      fields: row.fields.map((field) => ({
        name: field.name,
        fieldType: field.fieldType,
      })),
    }));
  }

  public async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
