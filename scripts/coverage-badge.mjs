import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

/**
 * Selects a shields.io color for a line-coverage percentage.
 * @param {number} pct
 * @returns {string}
 */
export function resolveCoverageColor(pct) {
  if (pct >= 90) return 'brightgreen';
  if (pct >= 80) return 'green';
  if (pct >= 70) return 'yellowgreen';
  if (pct >= 60) return 'yellow';
  if (pct >= 50) return 'orange';
  return 'red';
}

/**
 * Builds a shields.io endpoint payload from a Vitest coverage-summary.json object.
 * @param {{ total?: { lines?: { pct?: number } } }} summary
 */
export function createCoverageBadge(summary) {
  const pct = summary?.total?.lines?.pct;
  if (typeof pct !== 'number' || !Number.isFinite(pct)) {
    throw new Error('coverage-summary.json is missing numeric total.lines.pct');
  }

  const rounded = Number(pct.toFixed(1));
  return {
    schemaVersion: 1,
    label: 'coverage',
    message: `${rounded}%`,
    color: resolveCoverageColor(rounded),
  };
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isMain) {
  const inputPath = process.argv[2] ?? 'coverage/coverage-summary.json';
  const outputPath = process.argv[3] ?? 'coverage.json';
  const raw = await fs.readFile(inputPath, 'utf8');
  const badge = createCoverageBadge(JSON.parse(raw));
  await fs.writeFile(outputPath, `${JSON.stringify(badge, null, 2)}\n`, 'utf8');
}
