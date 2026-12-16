import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKFLOWS_DIR = path.resolve(import.meta.dirname, '..', '..', '.github', 'workflows');

function readWorkflow(filename: string): string {
  return fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8');
}

describe('GitHub Actions CI/CD workflows', () => {
  it('defines a reusable ci.yml gate covering PostgreSQL tests, build, CLI smoke checks, and Docker build', () => {
    const ci = readWorkflow('ci.yml');

    expect(ci).toContain('pull_request:');
    expect(ci).toContain('workflow_call:');
    expect(ci).toContain('postgres:17-alpine');
    expect(ci).toContain('npm run typecheck');
    expect(ci).toContain('npm run lint');
    expect(ci).toContain('npm run format:check');
    expect(ci).toContain('npx prisma migrate deploy');
    expect(ci).toContain('npm run test:coverage');
    expect(ci).toContain('npm run build');
    expect(ci).toContain('node dist/bin/mockforge.js --help');
    expect(ci).toContain('node dist/bin/mockforge.js validate');
    expect(ci).toContain('node dist/bin/mockforge.js endpoint list');
    expect(ci).toContain('docker/build-push-action@v6');
    expect(ci).toContain("github.workflow == 'Tests'");
  });

  it('gates deploy-preview.yml on ci.yml before pushing GHCR preview images and creating a prerelease', () => {
    const preview = readWorkflow('deploy-preview.yml');

    expect(preview).toContain('workflow_dispatch:');
    expect(preview).toContain('uses: ./.github/workflows/ci.yml');
    expect(preview).toContain('needs: [verify]');
    expect(preview).toContain('environment: preview');
    expect(preview).toContain('${{ secrets.GITHUB_TOKEN }}');
    expect(preview).toContain('ghcr.io/${{ github.repository }}');
    expect(preview).toContain('scripts/package-release.mjs');
    expect(preview).toContain('.zip');
    expect(preview).toContain('--prerelease');
    expect(preview).toContain('gh release create "$TAG"');
  });

  it('gates deploy-production.yml on ci.yml before pushing GHCR production images and creating a release', () => {
    const production = readWorkflow('deploy-production.yml');

    expect(production).toContain("'v*'");
    expect(production).toContain('workflow_dispatch:');
    expect(production).toContain('uses: ./.github/workflows/ci.yml');
    expect(production).toContain('needs: [verify]');
    expect(production).toContain('environment: production');
    expect(production).toContain('${{ secrets.GITHUB_TOKEN }}');
    expect(production).toContain('ghcr.io/${{ github.repository }}');
    expect(production).toContain('scripts/package-release.mjs');
    expect(production).toContain('.zip');
    expect(production).toContain('gh release create "$TAG"');
  });
});
