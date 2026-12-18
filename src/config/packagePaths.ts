import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = 'mockforge';
const PRISMA_CONFIG_FILES = ['prisma7.config.ts', 'prisma.config.ts'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readPackageJson(packageJsonPath: string): Record<string, unknown> | undefined {
  try {
    const raw = fsSync.readFileSync(packageJsonPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Returns true if the given directory contains a MockForge Prisma config file.
 */
export function hasPrismaConfig(dir: string): boolean {
  return PRISMA_CONFIG_FILES.some((filename) => fsSync.existsSync(path.join(dir, filename)));
}

/**
 * Walks up from `startDir` (or this module's directory) to locate the MockForge package root.
 */
export function findPackageRoot(startDir?: string): string {
  const initialDir = path.resolve(startDir ?? path.dirname(fileURLToPath(import.meta.url)));
  let dir = initialDir;

  while (true) {
    const pkg = readPackageJson(path.join(dir, 'package.json'));
    if (pkg?.['name'] === PACKAGE_NAME) {
      return dir;
    }

    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }

  throw new Error(
    `Unable to locate MockForge package root ("package.json" with "name": "${PACKAGE_NAME}") from "${initialDir}".`,
  );
}

/**
 * Resolves the working directory to pass to `prisma migrate deploy`, preferring `cwd` when it
 * has a Prisma config file and falling back to the MockForge package root otherwise.
 */
export function resolveMigrationCwd(cwd: string): string {
  if (hasPrismaConfig(cwd)) {
    return cwd;
  }

  const packageRoot = findPackageRoot();
  return hasPrismaConfig(packageRoot) ? packageRoot : cwd;
}

/**
 * Resolves the directory containing Prisma migrations, preferring `<cwd>/prisma/migrations` when
 * present and falling back to the MockForge package root's `prisma/migrations` directory.
 */
export function resolveMigrationsDir(cwd: string): string {
  const localMigrationsDir = path.join(cwd, 'prisma', 'migrations');
  if (fsSync.existsSync(localMigrationsDir)) {
    return localMigrationsDir;
  }

  return path.join(findPackageRoot(), 'prisma', 'migrations');
}

/**
 * Reads and validates the package `version` string from MockForge's `package.json`.
 */
export function getPackageVersion(startDir?: string): string {
  const packageJsonPath = path.join(findPackageRoot(startDir), 'package.json');
  const pkg = readPackageJson(packageJsonPath);
  const version = pkg?.['version'];

  if (typeof version !== 'string' || version.trim().length === 0) {
    throw new Error(`Invalid or missing "version" field in "${packageJsonPath}".`);
  }

  return version.trim();
}

/**
 * Reads the shared Postgres-only Docker Compose template asset with normalized LF line endings.
 */
export function readPostgresDockerComposeTemplate(startDir?: string): string {
  const templatePath = path.join(
    findPackageRoot(startDir),
    'templates',
    'docker-compose.postgres.yml',
  );
  return fsSync.readFileSync(templatePath, 'utf8').replaceAll('\r\n', '\n');
}
