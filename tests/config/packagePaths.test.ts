import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  findPackageRoot,
  getPackageVersion,
  hasPrismaConfig,
  readPostgresDockerComposeTemplate,
  resolveMigrationCwd,
  resolveMigrationsDir,
} from '../../src/config/packagePaths.js';

const EXPECTED_REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('Package Paths & Metadata Seam (packagePaths)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('detects prisma7.config.ts and prisma.config.ts with hasPrismaConfig', async () => {
    const emptyDir = await makeTempDir('mockforge-prisma-empty-');
    const prisma7Dir = await makeTempDir('mockforge-prisma7-');
    const prismaDir = await makeTempDir('mockforge-prisma-');

    await fs.writeFile(path.join(prisma7Dir, 'prisma7.config.ts'), 'export default {};\n', 'utf8');
    await fs.writeFile(path.join(prismaDir, 'prisma.config.ts'), 'export default {};\n', 'utf8');

    expect(hasPrismaConfig(emptyDir)).toBe(false);
    expect(hasPrismaConfig(prisma7Dir)).toBe(true);
    expect(hasPrismaConfig(prismaDir)).toBe(true);
  });

  it('finds the MockForge package root and throws a clear error when missing', async () => {
    expect(findPackageRoot()).toBe(EXPECTED_REPO_ROOT);
    expect(findPackageRoot(path.join(EXPECTED_REPO_ROOT, 'src', 'cli', 'commands'))).toBe(
      EXPECTED_REPO_ROOT,
    );

    const isolatedDir = await makeTempDir('mockforge-no-pkg-');
    await fs.writeFile(
      path.join(isolatedDir, 'package.json'),
      JSON.stringify({ name: 'other-package', version: '1.0.0' }),
      'utf8',
    );

    expect(() => findPackageRoot(isolatedDir)).toThrowError(/mockforge/i);
  });

  it('resolves migration cwd to cwd when Prisma config exists locally, else falls back to package root', async () => {
    const emptyCwd = await makeTempDir('mockforge-mig-cwd-empty-');
    const localCwd = await makeTempDir('mockforge-mig-cwd-local-');
    await fs.writeFile(path.join(localCwd, 'prisma.config.ts'), 'export default {};\n', 'utf8');

    expect(resolveMigrationCwd(localCwd)).toBe(localCwd);
    expect(resolveMigrationCwd(emptyCwd)).toBe(EXPECTED_REPO_ROOT);
  });

  it('resolves migrations directory to local prisma/migrations when present, else falls back to package root', async () => {
    const emptyCwd = await makeTempDir('mockforge-migs-empty-');
    const localCwd = await makeTempDir('mockforge-migs-local-');
    const localMigrations = path.join(localCwd, 'prisma', 'migrations');
    await fs.mkdir(localMigrations, { recursive: true });

    expect(resolveMigrationsDir(localCwd)).toBe(localMigrations);
    expect(resolveMigrationsDir(emptyCwd)).toBe(
      path.join(EXPECTED_REPO_ROOT, 'prisma', 'migrations'),
    );
  });

  it('reads and validates the package version from package.json', async () => {
    const pkg = z
      .object({ version: z.string() })
      .parse(JSON.parse(await fs.readFile(path.join(EXPECTED_REPO_ROOT, 'package.json'), 'utf8')));

    expect(getPackageVersion()).toBe(pkg.version);

    const badPkgDir = await makeTempDir('mockforge-bad-version-');
    await fs.writeFile(
      path.join(badPkgDir, 'package.json'),
      JSON.stringify({ name: 'mockforge', version: '   ' }),
      'utf8',
    );

    expect(() => getPackageVersion(badPkgDir)).toThrowError(/version/i);
  });

  it('reads the Postgres-only Docker Compose template asset with LF line endings', async () => {
    const rawAsset = await fs.readFile(
      path.join(EXPECTED_REPO_ROOT, 'templates', 'docker-compose.postgres.yml'),
      'utf8',
    );
    const template = readPostgresDockerComposeTemplate();

    expect(template).toBe(rawAsset.replaceAll('\r\n', '\n'));
    expect(template).not.toContain('\r\n');
    expect(template).toContain('postgres:17-alpine');
    expect(template).toContain('POSTGRES_DB: mockforge');
    expect(template).not.toContain('Dockerfile');
  });
});
