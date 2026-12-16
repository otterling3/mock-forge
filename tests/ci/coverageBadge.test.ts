import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const scriptPath = path.join(repoRoot, 'scripts', 'coverage-badge.mjs');

interface ShieldsEndpointBadge {
  schemaVersion: number;
  label: string;
  message: string;
  color: string;
}

describe('Coverage Badge Generator Seam', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  it('generates shields.io endpoint JSON with color thresholds from coverage-summary.json', async () => {
    const cases: Array<{ pct: number; expectedMessage: string; expectedColor: string }> = [
      { pct: 95.4, expectedMessage: '95.4%', expectedColor: 'brightgreen' },
      { pct: 84, expectedMessage: '84%', expectedColor: 'green' },
      { pct: 72.5, expectedMessage: '72.5%', expectedColor: 'yellowgreen' },
      { pct: 61, expectedMessage: '61%', expectedColor: 'yellow' },
      { pct: 55, expectedMessage: '55%', expectedColor: 'orange' },
      { pct: 42.1, expectedMessage: '42.1%', expectedColor: 'red' },
    ];

    for (const testCase of cases) {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-badge-'));
      tempDirs.push(tempDir);

      const inputPath = path.join(tempDir, 'coverage-summary.json');
      const outputPath = path.join(tempDir, 'coverage.json');

      await fs.writeFile(
        inputPath,
        JSON.stringify({
          total: {
            lines: { total: 100, covered: 90, skipped: 0, pct: testCase.pct },
            statements: { total: 100, covered: 90, skipped: 0, pct: testCase.pct },
            functions: { total: 10, covered: 9, skipped: 0, pct: testCase.pct },
            branches: { total: 20, covered: 18, skipped: 0, pct: testCase.pct },
          },
        }),
        'utf8',
      );

      await execFileAsync(process.execPath, [scriptPath, inputPath, outputPath], {
        cwd: repoRoot,
      });

      const badge = JSON.parse(await fs.readFile(outputPath, 'utf8')) as ShieldsEndpointBadge;
      expect(badge).toEqual({
        schemaVersion: 1,
        label: 'coverage',
        message: testCase.expectedMessage,
        color: testCase.expectedColor,
      });
    }
  });
});
