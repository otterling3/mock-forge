import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '../../src/logging/Logger.js';

describe('Binary Entrypoint Seam (src/bin/mockforge.ts)', () => {
  const originalExitCode = process.exitCode;
  const originalArgv = process.argv;

  afterEach(() => {
    process.exitCode = originalExitCode;
    process.argv = originalArgv;
    vi.restoreAllMocks();
    vi.doUnmock('../../src/cli/program.js');
    vi.doUnmock('../../src/logging/Logger.js');
    vi.resetModules();
    Logger.closeIfInitialized();
  });

  it('writes Error to stderr, closes initialized Logger, and sets exitCode 1 when runCli rejects', async () => {
    vi.resetModules();
    process.argv = ['node', 'mockforge', '--help'];
    process.exitCode = undefined;

    const closeSpy = vi.fn();
    vi.doMock('../../src/cli/program.js', () => ({
      runCli: vi.fn(() => Promise.reject(new Error('Unexpected boot failure'))),
    }));
    vi.doMock('../../src/logging/Logger.js', () => ({
      Logger: {
        closeIfInitialized: closeSpy,
      },
    }));

    const stderrChunks: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stderrChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });

    await import('../../src/bin/mockforge.js');

    await vi.waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    expect(stderrChunks.join('')).toBe('Error: Unexpected boot failure\n');
    expect(process.exitCode).toBe(1);
  });

  it('closes a real initialized Logger and exits with code 1 when runCli rejects', async () => {
    vi.resetModules();
    process.argv = ['node', 'mockforge', 'endpoint', 'list'];
    process.exitCode = undefined;

    const { Logger: FreshLogger } = await import('../../src/logging/Logger.js');
    FreshLogger.getInstance({
      level: 'info',
      streams: [{ level: 'info', stream: { write: () => {} } }],
    });
    expect(FreshLogger.isInitialized()).toBe(true);

    const closeSpy = vi.spyOn(FreshLogger, 'closeIfInitialized');
    vi.doMock('../../src/cli/program.js', () => ({
      runCli: vi.fn(() => Promise.reject(new Error('database down'))),
    }));

    const stderrChunks: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stderrChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });

    await import('../../src/bin/mockforge.js');

    await vi.waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    expect(FreshLogger.isInitialized()).toBe(false);
    expect(stderrChunks.join('')).toBe('Error: database down\n');
    expect(process.exitCode).toBe(1);
  });

  it('writes Error to stderr and sets exitCode 1 when Logger.closeIfInitialized throws in finally', async () => {
    vi.resetModules();
    process.argv = ['node', 'mockforge', '--version'];
    process.exitCode = undefined;

    const closeSpy = vi.fn(() => {
      throw new Error('Failed to flush logger');
    });
    vi.doMock('../../src/cli/program.js', () => ({
      runCli: vi.fn(() => Promise.resolve({ exitCode: 0 })),
    }));
    vi.doMock('../../src/logging/Logger.js', () => ({
      Logger: {
        closeIfInitialized: closeSpy,
      },
    }));

    const stderrChunks: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stderrChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });

    await import('../../src/bin/mockforge.js');

    await vi.waitFor(() => {
      expect(closeSpy).toHaveBeenCalledTimes(1);
    });

    expect(stderrChunks.join('')).toBe('Error: Failed to flush logger\n');
    expect(process.exitCode).toBe(1);
  });
});
