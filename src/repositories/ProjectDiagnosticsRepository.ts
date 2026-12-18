import type { PersistedEndpointRow } from '../domain/schemas.js';

/**
 * Presence flags for required MockForge and Prisma tables in the Project database.
 */
export interface ProjectTableStatus {
  migrationsTableExists: boolean;
  endpointTableExists: boolean;
  fieldTableExists: boolean;
}

/**
 * Applied or incomplete migration record from `_prisma_migrations`.
 */
export interface PrismaMigrationStatus {
  migrationName: string;
  finishedAt: Date | null;
  rolledBackAt: Date | null;
}

/**
 * Endpoint IDs with mismatched Response Override status and JSON body persistence.
 */
export interface ResponseOverrideIntegrity {
  missingOverrideBodyIds: ReadonlySet<string>;
  orphanedOverrideBodyIds: ReadonlySet<string>;
}

/**
 * Diagnostics and schema-inspection boundary for validating a MockForge Project database.
 */
export interface ProjectDiagnosticsRepository {
  checkConnectivity(): Promise<void>;
  getTableStatus(): Promise<ProjectTableStatus>;
  listMigrations(): Promise<PrismaMigrationStatus[]>;
  getResponseOverrideIntegrity(): Promise<ResponseOverrideIntegrity>;
  findRawEndpoints(): Promise<PersistedEndpointRow[]>;
  disconnect(): Promise<void>;
}
