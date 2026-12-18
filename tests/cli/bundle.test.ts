import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runCli } from '../../src/cli/program.js';
import { readPostgresDockerComposeTemplate } from '../../src/config/packagePaths.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { Logger } from '../../src/logging/Logger.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, getTestDatabaseUrl, resetTestDatabase } from '../helpers/db.js';
import { createBufferWriter, createSpyLogger } from '../helpers/io.js';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const binPath = path.join(repoRoot, 'dist', 'bin', 'mockforge.js');
const indexJsPath = path.join(repoRoot, 'dist', 'index.js');
const indexDtsPath = path.join(repoRoot, 'dist', 'index.d.ts');

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function runBundledCli(
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> } = {},
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(process.execPath, [binPath, ...args], {
    cwd: options.cwd ?? repoRoot,
    env: { ...process.env, ...options.env },
    timeout: 20_000,
  });
  return { stdout, stderr };
}

describe('Bundled CLI & Package Seam', () => {
  let prisma: PrismaClient;
  const tempDirs: string[] = [];

  beforeAll(async () => {
    prisma = createTestPrismaClient();
    const tsupBin = path.join(repoRoot, 'node_modules', 'tsup', 'dist', 'cli-default.js');
    await execFileAsync(process.execPath, [tsupBin], {
      cwd: repoRoot,
      env: process.env,
      timeout: 60_000,
    });
  }, 60_000);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('configures tsup build, bin entry, and emits dist/bin/mockforge.js with shebang and index declarations', async () => {
    const rawPkg = await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8');
    const pkg = z
      .object({
        version: z.string(),
        scripts: z.record(z.string(), z.string()),
        bin: z.record(z.string(), z.string()),
        dependencies: z.record(z.string(), z.string()),
      })
      .parse(JSON.parse(rawPkg));

    expect(pkg.version.trim().length).toBeGreaterThan(0);
    expect(pkg.dependencies['prisma']).toBeDefined();
    expect(pkg.scripts['build']).toBe('tsup');
    expect(pkg.bin['mockforge']).toBe('./dist/bin/mockforge.js');

    const [releaseScript, dockerfile] = await Promise.all([
      fs.readFile(path.join(repoRoot, 'scripts', 'package-release.mjs'), 'utf8'),
      fs.readFile(path.join(repoRoot, 'Dockerfile'), 'utf8'),
    ]);
    expect(releaseScript).toContain("['-r', '-q', '-y'");
    expect(releaseScript).not.toMatch(/RELEASE_ENTRIES\s*=\s*\[[^\]]*'docker-compose\.yml'/);
    expect(releaseScript).toMatch(/RELEASE_ENTRIES\s*=\s*\[[^\]]*'templates'/);
    expect(dockerfile).not.toMatch(
      /FROM\s+[^\n]*AS\s+builder[\s\S]*COPY\s+templates\s+\.\/templates[\s\S]*FROM\s+[^\n]*AS\s+runner/,
    );
    expect(dockerfile).toMatch(/FROM\s+[^\n]*AS\s+runner[\s\S]*COPY\s+templates\s+\.\/templates/);

    const [binContent, indexContent, dtsContent] = await Promise.all([
      fs.readFile(binPath, 'utf8'),
      fs.readFile(indexJsPath, 'utf8'),
      fs.readFile(indexDtsPath, 'utf8'),
    ]);

    expect(binContent.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(indexContent.length).toBeGreaterThan(0);
    expect(dtsContent.length).toBeGreaterThan(0);

    const publicExports: unknown = await import(pathToFileURL(indexJsPath).href);
    expect(isRecord(publicExports)).toBe(true);
    if (!isRecord(publicExports)) {
      throw new Error('Expected built package entrypoint to export an object');
    }
    expect('greet' in publicExports).toBe(false);
    expect(typeof publicExports['createLazyLogger']).toBe('function');
    expect(typeof publicExports['disconnectPrismaClient']).toBe('function');
    expect(typeof publicExports['ProjectValidator']).toBe('function');
    expect(typeof publicExports['ValidationReportError']).toBe('function');
    expect(typeof publicExports['PrismaProjectDiagnosticsRepository']).toBe('function');
    expect(dtsContent).not.toMatch(/\bgreet\b/);
    expect(dtsContent).not.toMatch(/\bCliLogger\b/);
    expect(dtsContent).toMatch(/\bAppLogger\b/);
    expect(dtsContent).toMatch(/\bLoggerStreamEntry\b/);
    expect(dtsContent).toMatch(/\bcreateLazyLogger\b/);
    expect(dtsContent).toMatch(/\bdisconnectPrismaClient\b/);
    expect(dtsContent).toMatch(/\bProjectValidator\b/);
    expect(dtsContent).toMatch(/\bValidationReportError\b/);
    expect(dtsContent).toMatch(/\bValidationReport\b/);
    expect(dtsContent).toMatch(/\bProjectDiagnosticsRepository\b/);
    expect(dtsContent).toMatch(/\bPrismaProjectDiagnosticsRepository\b/);
  });

  it('executes runCli --version and --help without initializing Logger or creating logs on disk', async () => {
    const tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-runcli-nolog-'));
    tempDirs.push(tempCwd);
    const previousCwd = process.cwd();
    Logger.closeIfInitialized();

    try {
      process.chdir(tempCwd);

      for (const args of [['--version'], ['--help']]) {
        const out = createBufferWriter();
        const err = createBufferWriter();
        const result = await runCli(args, {
          stdout: out.writer,
          stderr: err.writer,
        });

        expect(result.exitCode).toBe(0);
        expect(Logger.isInitialized()).toBe(false);
        await expect(fs.access(path.join(tempCwd, 'logs'))).rejects.toThrow();
        await expect(fs.access(path.join(tempCwd, 'logs', 'log.txt'))).rejects.toThrow();
      }
    } finally {
      process.chdir(previousCwd);
      Logger.closeIfInitialized();
    }
  });

  it('executes bundled CLI --version and --help without creating a logs directory or log file', async () => {
    const tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-bundle-nolog-'));
    tempDirs.push(tempCwd);

    const pkg = z
      .object({ version: z.string() })
      .parse(JSON.parse(await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8')));
    const { stdout: versionOut } = await runBundledCli(['--version'], { cwd: tempCwd });
    expect(versionOut.trim()).toBe(pkg.version);

    const { stdout } = await runBundledCli(['--help'], { cwd: tempCwd });

    expect(stdout).toContain('Usage: mockforge');
    for (const commandName of [
      'init',
      'validate',
      'endpoint',
      'field',
      'generate',
      'response',
      'start',
    ]) {
      expect(stdout).toContain(commandName);
    }

    await expect(fs.access(path.join(tempCwd, 'logs'))).rejects.toThrow();
    await expect(fs.access(path.join(tempCwd, 'logs', 'log.txt'))).rejects.toThrow();
  });

  it('executes bundled CLI validate (from repo root and empty directory) and endpoint list against PostgreSQL', async () => {
    const testDbUrl = getTestDatabaseUrl();

    const validateResult = await runBundledCli(['validate'], {
      cwd: repoRoot,
      env: { DATABASE_URL: testDbUrl },
    });
    expect(validateResult.stdout).toContain('Validation passed');

    const tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-bundle-'));
    tempDirs.push(tempCwd);

    const emptyDirValidateResult = await runBundledCli(['validate'], {
      cwd: tempCwd,
      env: { DATABASE_URL: testDbUrl },
    });
    expect(emptyDirValidateResult.stdout).toContain('Validation passed');

    const addResult = await runBundledCli(
      ['endpoint', 'add', '/bundle-users', '--fields', 'id:uuid,email:email', '--count', '2'],
      {
        cwd: tempCwd,
        env: { DATABASE_URL: testDbUrl },
      },
    );
    expect(addResult.stdout).toContain('/bundle-users');

    const listResult = await runBundledCli(['endpoint', 'list'], {
      cwd: tempCwd,
      env: { DATABASE_URL: testDbUrl },
    });
    expect(listResult.stdout).toContain('GET');
    expect(listResult.stdout).toContain('/bundle-users');
  }, 30_000);

  it('executes bundled CLI init from an empty directory without shell or .bin shim errors', async () => {
    const testDbUrl = getTestDatabaseUrl();
    const tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-bundle-init-'));
    tempDirs.push(tempCwd);

    const { stdout, stderr } = await runBundledCli(['init'], {
      cwd: tempCwd,
      env: { DATABASE_URL: testDbUrl },
    });

    expect(stdout).toContain('MockForge project initialized successfully.');
    expect(stderr).not.toContain('DEP0190');

    const [envContent, composeContent, rawTemplate] = await Promise.all([
      fs.readFile(path.join(tempCwd, '.env'), 'utf8'),
      fs.readFile(path.join(tempCwd, 'docker-compose.yml'), 'utf8'),
      fs.readFile(path.join(repoRoot, 'templates', 'docker-compose.postgres.yml'), 'utf8'),
    ]);
    expect(envContent).toContain('DATABASE_URL=');
    expect(composeContent).toBe(rawTemplate.replaceAll('\r\n', '\n'));
    expect(composeContent).toContain('postgres:17-alpine');
  }, 30_000);

  it('writes a Postgres-only docker-compose.yml matching templates/docker-compose.postgres.yml across init and package-release.mjs', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-release-compose-'));
    tempDirs.push(tempDir);

    const templateAsset = (
      await fs.readFile(path.join(repoRoot, 'templates', 'docker-compose.postgres.yml'), 'utf8')
    ).replaceAll('\r\n', '\n');

    const releaseScriptUrl = pathToFileURL(
      path.join(repoRoot, 'scripts', 'package-release.mjs'),
    ).href;
    const { stdout: releaseTemplateJson } = await execFileAsync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { RELEASE_ENTRIES, RELEASE_DOCKER_COMPOSE_TEMPLATE, readReleaseDockerComposeTemplate, writeReleaseDockerCompose } from ${JSON.stringify(releaseScriptUrl)}; writeReleaseDockerCompose(${JSON.stringify(tempDir)}); process.stdout.write(JSON.stringify({ entries: RELEASE_ENTRIES, constant: RELEASE_DOCKER_COMPOSE_TEMPLATE, read: readReleaseDockerComposeTemplate(${JSON.stringify(repoRoot)}) }));`,
      ],
      { cwd: repoRoot, env: process.env, timeout: 15_000 },
    );

    const releaseInfo = z
      .object({
        entries: z.array(z.string()),
        constant: z.string(),
        read: z.string(),
      })
      .parse(JSON.parse(releaseTemplateJson));
    const generatedCompose = await fs.readFile(path.join(tempDir, 'docker-compose.yml'), 'utf8');

    expect(releaseInfo.entries).toContain('templates');
    expect(readPostgresDockerComposeTemplate()).toBe(templateAsset);
    expect(releaseInfo.constant).toBe(templateAsset);
    expect(releaseInfo.read).toBe(templateAsset);
    expect(generatedCompose).toBe(templateAsset);
    expect(generatedCompose).toContain('postgres:17-alpine');
    expect(generatedCompose).not.toContain('Dockerfile');
    expect(generatedCompose).not.toContain('build:');
  });

  it.each([
    'postgresql://postgres:postgres@localhost:59999/mockforge?schema=public',
    'postgresql://postgres:postgres@127.0.0.1:59999/mockforge?schema=public',
  ])(
    'prints a clean recovery hint instead of a Prisma stack trace when PostgreSQL is unreachable (%s)',
    async (unreachableUrl) => {
      const out = createBufferWriter();
      const err = createBufferWriter();
      const logger = createSpyLogger();

      const result = await runCli(['endpoint', 'list'], {
        logger,
        stdout: out.writer,
        stderr: err.writer,
        isInteractive: false,
        envSource: { DATABASE_URL: unreachableUrl },
      });

      expect(result.exitCode).toBe(1);
      expect(err.output()).toBe(
        'Error: PostgreSQL is unreachable. Start it with "docker compose up -d".\n',
      );
      expect(err.output()).not.toContain('Invalid `prisma.');
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.error).not.toHaveBeenCalled();
    },
  );

  it('prints the clean recovery hint when a service call rejects with a wrapped ECONNREFUSED cause or AggregateError', async () => {
    for (const wrappedError of [
      new Error('query failed', {
        cause: Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' }),
      }),
      new AggregateError(
        [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
        'Aggregate connection failure',
      ),
    ]) {
      const out = createBufferWriter();
      const err = createBufferWriter();
      const logger = createSpyLogger();
      const service = new MockForgeService(new PrismaEndpointRepository(prisma), logger);
      vi.spyOn(service, 'listEndpoints').mockRejectedValueOnce(wrappedError);

      const result = await runCli(['endpoint', 'list'], {
        service,
        logger,
        stdout: out.writer,
        stderr: err.writer,
        isInteractive: false,
      });

      expect(result.exitCode).toBe(1);
      expect(err.output()).toBe(
        'Error: PostgreSQL is unreachable. Start it with "docker compose up -d".\n',
      );
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.error).not.toHaveBeenCalled();
    }
  });
});
