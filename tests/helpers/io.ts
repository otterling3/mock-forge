import { vi, type Mock } from 'vitest';
import type { OutputWriter } from '../../src/cli/types.js';
import type { Logger, LogLevel } from '../../src/logging/Logger.js';

export type TestLogger = Pick<Logger, LogLevel>;

export interface BufferWriter {
  readonly writer: OutputWriter;
  readonly output: () => string;
}

export interface CapturedLogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly meta?: unknown;
}

export interface CapturingLogger {
  readonly logger: TestLogger;
  readonly entries: CapturedLogEntry[];
  readonly warnings: CapturedLogEntry[];
  readonly errors: CapturedLogEntry[];
}

export type SpyLogger = {
  readonly [K in LogLevel]: Mock<Logger[K]>;
};

/**
 * Creates an in-memory OutputWriter that buffers written chunks for test assertions.
 */
export function createBufferWriter(): BufferWriter {
  const chunks: string[] = [];

  return {
    writer: {
      write(chunk: string): void {
        chunks.push(chunk);
      },
    },
    output: () => chunks.join(''),
  };
}

/**
 * Creates a no-op logger satisfying CLI, service, and server logger interfaces.
 */
export function createSilentLogger(): TestLogger {
  return {
    debug(): void {},
    info(): void {},
    warn(): void {},
    error(): void {},
  };
}

/**
 * Creates a logger that captures all log entries in order along with warning and error subsets.
 */
export function createCapturingLogger(): CapturingLogger {
  const entries: CapturedLogEntry[] = [];
  const warnings: CapturedLogEntry[] = [];
  const errors: CapturedLogEntry[] = [];

  function record(level: LogLevel, message: string, meta?: unknown): void {
    const entry: CapturedLogEntry =
      meta !== undefined ? { level, message, meta } : { level, message };
    entries.push(entry);
    if (level === 'warn') {
      warnings.push(entry);
    } else if (level === 'error') {
      errors.push(entry);
    }
  }

  return {
    logger: {
      debug(message: string, meta?: unknown): void {
        record('debug', message, meta);
      },
      info(message: string, meta?: unknown): void {
        record('info', message, meta);
      },
      warn(message: string, meta?: unknown): void {
        record('warn', message, meta);
      },
      error(message: string, meta?: unknown): void {
        record('error', message, meta);
      },
    },
    entries,
    warnings,
    errors,
  };
}

/**
 * Creates a logger backed by Vitest spy functions for asserting log calls and arguments.
 */
export function createSpyLogger(): SpyLogger {
  return {
    debug: vi.fn<Logger['debug']>(),
    info: vi.fn<Logger['info']>(),
    warn: vi.fn<Logger['warn']>(),
    error: vi.fn<Logger['error']>(),
  };
}
