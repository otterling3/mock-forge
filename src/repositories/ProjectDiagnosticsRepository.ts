import type { PersistedEndpointRow } from '../domain/schemas.js';

export interface ProjectTableStatus {
  migrationsTableExists: boolean;
  endpointTableExists: boolean;
  fieldTableExists: boolean;
}

export interface PrismaMigrationStatus {
  migrationName: string;
  finishedAt: Date | null;
  rolledBackAt: Date | null;
}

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
