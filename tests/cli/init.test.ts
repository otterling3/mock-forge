import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../../src/cli/program.js';
import type { CliDependencies, MigrationRunnerOptions } from '../../src/cli/types.js';
import { getTestDatabaseUrl } from '../helpers/db.js';
import { createBufferWriter, createSilentLogger } from '../helpers/io.js';

describe('CLI Program Seam — init', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  async function createTempCwd(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-init-'));
    tempDirs.push(dir);
    return dir;
  }

  it('scaffolds .env and docker-compose.yml, verifies PostgreSQL connectivity, and runs migrations', async () => {
    const cwd = await createTempCwd();
    const out = createBufferWriter();
    const err = createBufferWriter();
    const migrationCalls: MigrationRunnerOptions[] = [];
    const migrationRunner = vi.fn((options: MigrationRunnerOptions) => {
      migrationCalls.push(options);
      return Promise.resolve();
    });
    const testDbUrl = getTestDatabaseUrl();

    const deps: CliDependencies = {
      logger: createSilentLogger(),
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
      cwd,
      envSource: {
        DATABASE_URL: testDbUrl,
        NODE_ENV: 'test',
      },
      migrationRunner,
    };

    const result = await runCli(['init'], deps);

    expect(result.exitCode).toBe(0);
    expect(err.output()).toBe('');
    expect(out.output()).toContain('.env');
    expect(out.output()).toContain('docker-compose.yml');

    const envContent = await fs.readFile(path.join(cwd, '.env'), 'utf8');
    expect(envContent).toContain('DATABASE_URL=');
    expect(envContent).toContain('HOST=');
    expect(envContent).toContain('PORT=');

    const composeContent = await fs.readFile(path.join(cwd, 'docker-compose.yml'), 'utf8');
    expect(composeContent).toContain('postgres:17-alpine');
    expect(composeContent).toContain('POSTGRES_DB: mockforge');

    expect(migrationRunner).toHaveBeenCalledTimes(1);
    expect(migrationCalls[0]).toEqual({
      cwd,
      databaseUrl: testDbUrl,
    });
  });

  it('preserves existing .env and docker-compose.yml by default, and overwrites them when --force is passed', async () => {
    const cwd = await createTempCwd();
    const customEnv = 'DATABASE_URL="postgresql://custom:custom@localhost:5432/custom"\n';
    const customCompose = 'services:\n  postgres:\n    image: custom-postgres\n';
    await fs.writeFile(path.join(cwd, '.env'), customEnv, 'utf8');
    await fs.writeFile(path.join(cwd, 'docker-compose.yml'), customCompose, 'utf8');

    const migrationRunner = vi.fn(async () => {});
    const testDbUrl = getTestDatabaseUrl();

    const firstOut = createBufferWriter();
    const firstErr = createBufferWriter();
    const firstResult = await runCli(['init'], {
      logger: createSilentLogger(),
      stdout: firstOut.writer,
      stderr: firstErr.writer,
      isInteractive: false,
      cwd,
      envSource: { DATABASE_URL: testDbUrl },
      migrationRunner,
    });

    expect(firstResult.exitCode).toBe(0);
    expect(firstErr.output()).toBe('');
    expect(await fs.readFile(path.join(cwd, '.env'), 'utf8')).toBe(customEnv);
    expect(await fs.readFile(path.join(cwd, 'docker-compose.yml'), 'utf8')).toBe(customCompose);
    expect(migrationRunner).toHaveBeenCalledTimes(1);

    const forceOut = createBufferWriter();
    const forceErr = createBufferWriter();
    const forceResult = await runCli(['init', '--force'], {
      logger: createSilentLogger(),
      stdout: forceOut.writer,
      stderr: forceErr.writer,
      isInteractive: false,
      cwd,
      envSource: { DATABASE_URL: testDbUrl },
      migrationRunner,
    });

    expect(forceResult.exitCode).toBe(0);
    expect(forceErr.output()).toBe('');
    expect(await fs.readFile(path.join(cwd, '.env'), 'utf8')).toContain(
      'DATABASE_URL="postgresql://postgres:postgres@localhost:5432/mockforge?schema=public"',
    );
    expect(await fs.readFile(path.join(cwd, 'docker-compose.yml'), 'utf8')).toContain(
      'postgres:17-alpine',
    );
    expect(migrationRunner).toHaveBeenCalledTimes(2);
  });

  it('exits 1 with an actionable "docker compose up -d" recovery hint when PostgreSQL is unreachable', async () => {
    const cwd = await createTempCwd();
    const out = createBufferWriter();
    const err = createBufferWriter();
    const migrationRunner = vi.fn(async () => {});

    const result = await runCli(['init'], {
      logger: createSilentLogger(),
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
      cwd,
      envSource: {
        DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:59999/mockforge?schema=public',
      },
      migrationRunner,
    });

    expect(result.exitCode).toBe(1);
    expect(err.output()).toContain('docker compose up -d');
    expect(migrationRunner).not.toHaveBeenCalled();
  });

  it('exits 1 on invalid env configuration or failing migrationRunner', async () => {
    const cwd = await createTempCwd();
    const invalidEnvOut = createBufferWriter();
    const invalidEnvErr = createBufferWriter();
    const skippedRunner = vi.fn(async () => {});

    const invalidEnvResult = await runCli(['init'], {
      logger: createSilentLogger(),
      stdout: invalidEnvOut.writer,
      stderr: invalidEnvErr.writer,
      isInteractive: false,
      cwd,
      envSource: {
        DATABASE_URL: 'not-a-valid-url',
        PORT: '99999',
      },
      migrationRunner: skippedRunner,
    });

    expect(invalidEnvResult.exitCode).toBe(1);
    expect(invalidEnvErr.output()).toContain('DATABASE_URL');
    expect(invalidEnvErr.output()).toContain('PORT');
    expect(skippedRunner).not.toHaveBeenCalled();

    const failingRunnerOut = createBufferWriter();
    const failingRunnerErr = createBufferWriter();
    const failingRunnerResult = await runCli(['init'], {
      logger: createSilentLogger(),
      stdout: failingRunnerOut.writer,
      stderr: failingRunnerErr.writer,
      isInteractive: false,
      cwd,
      envSource: {
        DATABASE_URL: getTestDatabaseUrl(),
      },
      migrationRunner: () => Promise.reject(new Error('Migration P3009 failed')),
    });

    expect(failingRunnerResult.exitCode).toBe(1);
    expect(failingRunnerErr.output()).toContain('Migration P3009 failed');
  });

  it('does not read docker-compose.postgres.yml eagerly at module import time', async () => {
    vi.resetModules();
    const readFileSyncSpy = vi.spyOn(fsSync, 'readFileSync');

    try {
      await import('../../src/cli/commands/init.js');
      const readTargets = readFileSyncSpy.mock.calls.map(([filePath]) => String(filePath));
      expect(readTargets.some((target) => target.endsWith('docker-compose.postgres.yml'))).toBe(
        false,
      );
    } finally {
      readFileSyncSpy.mockRestore();
      vi.resetModules();
    }
  });
});
