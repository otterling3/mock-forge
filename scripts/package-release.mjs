import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

export const RELEASE_ENTRIES = [
  'dist',
  'package.json',
  'package-lock.json',
  'prisma',
  'prisma7.config.ts',
  'templates',
  '.env.example',
  'README.md',
];

const DEFAULT_REPO_ROOT = path.resolve(import.meta.dirname, '..');

export function readReleaseDockerComposeTemplate(repoRoot = DEFAULT_REPO_ROOT) {
  const templatePath = path.join(
    path.resolve(repoRoot),
    'templates',
    'docker-compose.postgres.yml',
  );
  return fs.readFileSync(templatePath, 'utf8').replaceAll('\r\n', '\n');
}

export const RELEASE_DOCKER_COMPOSE_TEMPLATE = readReleaseDockerComposeTemplate();

export function writeReleaseDockerCompose(stagingDir, repoRoot = DEFAULT_REPO_ROOT) {
  fs.writeFileSync(
    path.join(stagingDir, 'docker-compose.yml'),
    readReleaseDockerComposeTemplate(repoRoot),
    'utf8',
  );
}

function runCommand(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: 'pipe',
    ...options,
  });
}

function writeLaunchers(stagingDir) {
  const cmdLauncher = '@echo off\r\nnode "%~dp0dist\\bin\\mockforge.js" %*\r\n';
  fs.writeFileSync(path.join(stagingDir, 'mockforge.cmd'), cmdLauncher, 'utf8');

  const shLauncher =
    '#!/usr/bin/env sh\n' +
    'SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\n' +
    'exec node "$SCRIPT_DIR/dist/bin/mockforge.js" "$@"\n';
  const shPath = path.join(stagingDir, 'mockforge');
  fs.writeFileSync(shPath, shLauncher, { encoding: 'utf8', mode: 0o755 });
  fs.chmodSync(shPath, 0o755);
}

function smokeTestStagedLauncher(stagingDir) {
  const output =
    process.platform === 'win32'
      ? runCommand('cmd.exe', ['/c', 'mockforge.cmd', '--help'], { cwd: stagingDir })
      : runCommand(path.join(stagingDir, 'mockforge'), ['--help'], { cwd: stagingDir });

  if (!output.includes('Usage: mockforge')) {
    throw new Error(`Unexpected launcher smoke test output:\n${output}`);
  }
}

function createZipArchive(stagingDir, outputZipPath) {
  fs.mkdirSync(path.dirname(outputZipPath), { recursive: true });
  fs.rmSync(outputZipPath, { force: true });

  if (process.platform === 'win32') {
    runCommand(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:MOCKFORGE_STAGING, $env:MOCKFORGE_ZIP)',
      ],
      {
        env: {
          ...process.env,
          MOCKFORGE_STAGING: stagingDir,
          MOCKFORGE_ZIP: outputZipPath,
        },
      },
    );
    return;
  }

  runCommand('zip', ['-r', '-q', '-y', outputZipPath, '.'], { cwd: stagingDir });
}

/**
 * Stages a self-contained MockForge release directory (including launchers and production
 * dependencies) and packages it into a zip archive at `outputZipPath`.
 */
export function buildReleaseZip(outputZipPath, repoRoot = process.cwd()) {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedOut = path.resolve(resolvedRoot, outputZipPath);
  const cliEntry = path.join(resolvedRoot, 'dist', 'bin', 'mockforge.js');

  if (!fs.existsSync(cliEntry)) {
    throw new Error(`Missing built CLI entry at ${cliEntry}. Run "npm run build" first.`);
  }

  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockforge-release-'));

  try {
    for (const entry of RELEASE_ENTRIES) {
      const src = path.join(resolvedRoot, entry);
      if (!fs.existsSync(src)) {
        throw new Error(`Missing required release entry: ${src}`);
      }
      fs.cpSync(src, path.join(stagingDir, entry), { recursive: true });
    }

    writeLaunchers(stagingDir);
    writeReleaseDockerCompose(stagingDir, resolvedRoot);

    if (process.platform === 'win32') {
      runCommand('cmd.exe', ['/c', 'npm', 'ci', '--omit=dev', '--ignore-scripts'], {
        cwd: stagingDir,
      });
    } else {
      runCommand('npm', ['ci', '--omit=dev', '--ignore-scripts'], {
        cwd: stagingDir,
      });
    }

    smokeTestStagedLauncher(stagingDir);
    createZipArchive(stagingDir, resolvedOut);
    return resolvedOut;
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  const outputPath = process.argv[2] ?? 'mockforge-release.zip';
  const builtPath = buildReleaseZip(outputPath);
  process.stdout.write(`Created release archive: ${builtPath}\n`);
}
