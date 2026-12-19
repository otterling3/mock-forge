import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv, type Env } from '../../src/config/env.js';
import type { PersistedEndpointRow } from '../../src/domain/schemas.js';
import type { ProjectDiagnosticsRepository } from '../../src/repositories/ProjectDiagnosticsRepository.js';
import {
  createDefaultProjectValidationRules,
  ProjectValidator,
  ValidationReportError,
  type ProjectValidationRule,
} from '../../src/services/ProjectValidator.js';
import { TEST_POSTGRES_BASE_URL } from '../helpers/db.js';

function createValidEnv(overrides: Partial<Env> = {}): Env {
  return {
    DATABASE_URL: `${TEST_POSTGRES_BASE_URL}/mockforge?schema=public`,
    PORT: 3000,
    HOST: '127.0.0.1',
    NODE_ENV: 'test',
    ...overrides,
  };
}

function createStubDiagnostics(overrides: Partial<ProjectDiagnosticsRepository> = {}) {
  const checkConnectivity = vi.fn<ProjectDiagnosticsRepository['checkConnectivity']>(() =>
    Promise.resolve(),
  );
  const getTableStatus = vi.fn<ProjectDiagnosticsRepository['getTableStatus']>(() =>
    Promise.resolve({
      migrationsTableExists: true,
      endpointTableExists: true,
      fieldTableExists: true,
    }),
  );
  const listMigrations = vi.fn<ProjectDiagnosticsRepository['listMigrations']>(() =>
    Promise.resolve([
      {
        migrationName: '20261216050132_init',
        finishedAt: new Date('2026-12-16T05:01:32.000Z'),
        rolledBackAt: null,
      },
    ]),
  );
  const getResponseOverrideIntegrity = vi.fn<
    ProjectDiagnosticsRepository['getResponseOverrideIntegrity']
  >(() =>
    Promise.resolve({
      missingOverrideBodyIds: new Set<string>(),
      orphanedOverrideBodyIds: new Set<string>(),
    }),
  );
  const findRawEndpoints = vi.fn<ProjectDiagnosticsRepository['findRawEndpoints']>(() =>
    Promise.resolve([]),
  );
  const disconnect = vi.fn<ProjectDiagnosticsRepository['disconnect']>(() => Promise.resolve());

  const diagnostics: ProjectDiagnosticsRepository = {
    checkConnectivity,
    getTableStatus,
    listMigrations,
    getResponseOverrideIntegrity,
    findRawEndpoints,
    disconnect,
    ...overrides,
  };

  return {
    diagnostics,
    spies: {
      checkConnectivity,
      getTableStatus,
      listMigrations,
      getResponseOverrideIntegrity,
      findRawEndpoints,
      disconnect,
    },
  };
}

describe('Library API Seam — ProjectValidator', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  async function createEmptyTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-validator-'));
    tempDirs.push(dir);
    return dir;
  }

  it('returns a structured ValidationReport and disconnects diagnostics on pass and failure', async () => {
    const cwd = await createEmptyTempDir();
    const validStub = createStubDiagnostics({
      findRawEndpoints: () =>
        Promise.resolve([
          {
            id: 'ep-1',
            method: 'GET',
            path: '/users',
            count: 5,
            latencyMs: 0,
            errorRate: 0,
            responseOverrideStatus: null,
            responseOverrideBody: null,
            fields: [{ name: 'id', fieldType: 'uuid' }],
          },
        ]),
    });

    const validator = new ProjectValidator({
      diagnosticsFactory: () => validStub.diagnostics,
    });
    const report = await validator.validate({ cwd, validateEnv: () => createValidEnv() });

    expect(report).toEqual({
      ok: true,
      errors: [],
      warnings: [],
      endpointCount: 1,
    });
    expect(validStub.spies.disconnect).toHaveBeenCalledTimes(1);

    const unreachableStub = createStubDiagnostics({
      checkConnectivity: () => Promise.reject(new Error('PostgreSQL is unreachable')),
    });
    const failingValidator = new ProjectValidator({
      diagnosticsFactory: () => unreachableStub.diagnostics,
    });
    const failReport = await failingValidator.validate({
      cwd,
      validateEnv: () => createValidEnv(),
    });

    expect(failReport.ok).toBe(false);
    expect(failReport.errors).toEqual(['PostgreSQL is unreachable']);
    expect(failReport.endpointCount).toBe(0);
    expect(unreachableStub.spies.disconnect).toHaveBeenCalledTimes(1);
    expect(unreachableStub.spies.getTableStatus).not.toHaveBeenCalled();
  });

  it('stops after reporting formatted ZodError issues when environment config is invalid', async () => {
    const cwd = await createEmptyTempDir();
    const diagnosticsFactory = vi.fn(() => createStubDiagnostics().diagnostics);
    const validator = new ProjectValidator({ diagnosticsFactory });

    const report = await validator.validate({
      cwd,
      validateEnv: () => parseEnv({ DATABASE_URL: 'bad-url', NODE_ENV: 'staging' }),
    });

    expect(report.ok).toBe(false);
    expect(
      report.errors.some((err) => err.startsWith('Environment config invalid — DATABASE_URL:')),
    ).toBe(true);
    expect(
      report.errors.some((err) => err.startsWith('Environment config invalid — NODE_ENV:')),
    ).toBe(true);
    expect(diagnosticsFactory).not.toHaveBeenCalled();
  });

  it('reports all corrupt Endpoint, Field, and Response Override violations across multiple rows in a single pass plus zero-field warnings', async () => {
    const cwd = await createEmptyTempDir();
    const rows: PersistedEndpointRow[] = [
      {
        id: 'ep-1',
        method: 'options',
        path: 'users/',
        count: -1,
        latencyMs: -2,
        errorRate: 1.5,
        responseOverrideStatus: 999,
        responseOverrideBody: { ok: true },
        fields: [
          { name: '1bad', fieldType: 'email' },
          { name: 'validName', fieldType: 'bogusType' },
        ],
      },
      {
        id: 'ep-2',
        method: 'GET',
        path: '/_mockforge/internal',
        count: 1,
        latencyMs: 0,
        errorRate: 0,
        responseOverrideStatus: null,
        responseOverrideBody: null,
        fields: [],
      },
      {
        id: 'ep-3',
        method: 'POST',
        path: '/missing-body',
        count: 2,
        latencyMs: 0,
        errorRate: 0,
        responseOverrideStatus: 200,
        responseOverrideBody: null,
        fields: [{ name: 'id', fieldType: 'uuid' }],
      },
    ];

    const { diagnostics } = createStubDiagnostics({
      findRawEndpoints: () => Promise.resolve(rows),
      getResponseOverrideIntegrity: () =>
        Promise.resolve({
          missingOverrideBodyIds: new Set(['ep-3']),
          orphanedOverrideBodyIds: new Set(['ep-2']),
        }),
    });

    const validator = new ProjectValidator({
      diagnosticsFactory: () => diagnostics,
    });
    const report = await validator.validate({ cwd, validateEnv: () => createValidEnv() });

    expect(report.ok).toBe(false);
    expect(report.endpointCount).toBe(3);
    expect(report.warnings).toEqual(['Endpoint GET /_mockforge/internal has 0 fields']);
    expect(report.errors.some((e) => e.includes('Invalid HTTP method "options"'))).toBe(true);
    expect(report.errors.some((e) => e.includes('Path "users/" is not normalized'))).toBe(true);
    expect(report.errors.some((e) => e.includes('Invalid count (-1)'))).toBe(true);
    expect(report.errors.some((e) => e.includes('Invalid latencyMs (-2)'))).toBe(true);
    expect(report.errors.some((e) => e.includes('Invalid errorRate (1.5)'))).toBe(true);
    expect(report.errors.some((e) => e.includes('Invalid response override status (999)'))).toBe(
      true,
    );
    expect(report.errors.some((e) => e.includes('Invalid field name "1bad"'))).toBe(true);
    expect(report.errors.some((e) => e.includes('unsupported Field Type "bogusType"'))).toBe(true);
    expect(report.errors.some((e) => e.includes('/_mockforge/internal'))).toBe(true);
    expect(
      report.errors.some((e) => e.includes('persisted without a response override status')),
    ).toBe(true);
    expect(report.errors.some((e) => e.includes('without a JSON response override body'))).toBe(
      true,
    );
  });

  it('falls back to the MockForge package root migrations directory when cwd has no prisma/migrations', async () => {
    const emptyCwd = await createEmptyTempDir();
    const { diagnostics } = createStubDiagnostics({
      listMigrations: () =>
        Promise.resolve([
          {
            migrationName: '20260101000000_other_migration',
            finishedAt: new Date('2026-01-01T00:00:00.000Z'),
            rolledBackAt: null,
          },
        ]),
    });

    const validator = new ProjectValidator({
      diagnosticsFactory: () => diagnostics,
    });
    const report = await validator.validate({ cwd: emptyCwd, validateEnv: () => createValidEnv() });

    expect(report.ok).toBe(false);
    expect(report.errors).toContain(
      'Pending local migration "20261216050132_init" has not been applied to the database.',
    );
  });

  it('supports Open/Closed extensibility via composable rules and wraps reports in ValidationReportError', async () => {
    const cwd = await createEmptyTempDir();
    const customRule: ProjectValidationRule = (context) => {
      if (context.endpointCount === 0) {
        return {
          warnings: ['Project currently defines 0 endpoints'],
          errors: ['Custom policy requires at least one endpoint'],
        };
      }
      return {};
    };

    const validator = new ProjectValidator({
      diagnosticsFactory: () => createStubDiagnostics().diagnostics,
      rules: [...createDefaultProjectValidationRules(), customRule],
    });

    const report = await validator.validate({ cwd, validateEnv: () => createValidEnv() });
    expect(report).toEqual({
      ok: false,
      errors: ['Custom policy requires at least one endpoint'],
      warnings: ['Project currently defines 0 endpoints'],
      endpointCount: 0,
    });

    const err = new ValidationReportError(report);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('ValidationReportError');
    expect(err.report).toBe(report);
  });
});
