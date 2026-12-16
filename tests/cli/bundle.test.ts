import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestPrismaClient, getTestDatabaseUrl, resetTestDatabase } from '../helpers/db.js';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const binPath = path.join(repoRoot, 'dist', 'bin', 'mockforge.js');
const indexJsPath = path.join(repoRoot, 'dist', 'index.js');
const indexDtsPath = path.join(repoRoot, 'dist', 'index.d.ts');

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
    const pkg = JSON.parse(rawPkg) as {
      version?: string;
      scripts?: Record<string, string>;
      bin?: Record<string, string>;
      dependencies?: Record<string, string>;
    };

    expect(pkg.version).toBe('0.3.0');
    expect(pkg.dependencies?.['prisma']).toBeDefined();
    expect(pkg.scripts?.['build']).toBe('tsup');
    expect(pkg.bin?.['mockforge']).toBe('./dist/bin/mockforge.js');

    const releaseScript = await fs.readFile(
      path.join(repoRoot, 'scripts', 'package-release.mjs'),
      'utf8',
    );
    expect(releaseScript).toContain("['-r', '-q', '-y'");

    const [binContent, indexContent, dtsContent] = await Promise.all([
      fs.readFile(binPath, 'utf8'),
      fs.readFile(indexJsPath, 'utf8'),
      fs.readFile(indexDtsPath, 'utf8'),
    ]);

    expect(binContent.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(indexContent.length).toBeGreaterThan(0);
    expect(dtsContent.length).toBeGreaterThan(0);
  });

  it('executes bundled CLI --version and --help', async () => {
    const { stdout: versionOut } = await runBundledCli(['--version']);
    expect(versionOut.trim()).toBe('0.3.0');

    const { stdout } = await runBundledCli(['--help']);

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
  });

  it('executes bundled CLI validate and endpoint list against PostgreSQL', async () => {
    const testDbUrl = getTestDatabaseUrl();

    const validateResult = await runBundledCli(['validate'], {
      cwd: repoRoot,
      env: { DATABASE_URL: testDbUrl },
    });
    expect(validateResult.stdout).toContain('Validation passed');

    const tempCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-bundle-'));
    tempDirs.push(tempCwd);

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
  });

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

    const [envContent, composeContent] = await Promise.all([
      fs.readFile(path.join(tempCwd, '.env'), 'utf8'),
      fs.readFile(path.join(tempCwd, 'docker-compose.yml'), 'utf8'),
    ]);
    expect(envContent).toContain('DATABASE_URL=');
    expect(composeContent).toContain('postgres:17-alpine');
  }, 30_000);
});
