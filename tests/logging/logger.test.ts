import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  createLazyLogger,
  Logger,
  type AppLogger,
  type LoggerStreamEntry,
} from '../../src/logging/Logger.js';

const logLineSchema = z.record(z.string(), z.unknown());

describe('Logger', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    Logger.closeIfInitialized();
    await Promise.all(
      tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
  });

  async function createTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-logger-'));
    tempDirs.push(dir);
    return dir;
  }

  it('tracks singleton initialization state and closes only when initialized', async () => {
    const rootDir = await createTempDir();

    expect(Logger.isInitialized()).toBe(false);
    expect(() => Logger.closeIfInitialized()).not.toThrow();
    expect(Logger.isInitialized()).toBe(false);

    const first = Logger.getInstance({ rootDir });
    const second = Logger.getInstance({ rootDir });
    const asAppLogger: AppLogger = first;

    expect(first).toBe(second);
    expect(Logger.isInitialized()).toBe(true);
    expect(typeof asAppLogger.debug).toBe('function');
    expect(typeof asAppLogger.info).toBe('function');
    expect(typeof asAppLogger.warn).toBe('function');
    expect(typeof asAppLogger.error).toBe('function');

    Logger.closeIfInitialized();
    expect(Logger.isInitialized()).toBe(false);
  });

  it('writes to injected streams without creating logs directory on disk', async () => {
    const rootDir = await createTempDir();
    const lines: string[] = [];
    const customStream: LoggerStreamEntry = {
      level: 'debug',
      stream: {
        write(chunk: string): void {
          lines.push(chunk);
        },
      },
    };

    const logger = Logger.getInstance({
      level: 'debug',
      rootDir,
      streams: [customStream],
    });

    logger.debug('debug event', { step: 1 });
    logger.info('info event', { ok: true });
    logger.warn('warn event');
    logger.error('error event', new Error('boom'));
    Logger.closeIfInitialized();

    const parsed = lines.map((line) => logLineSchema.parse(JSON.parse(line)));
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({ level: 'debug', msg: 'debug event', step: 1 });
    expect(parsed[1]).toMatchObject({ level: 'info', msg: 'info event', ok: true });
    expect(parsed[2]).toMatchObject({ level: 'warn', msg: 'warn event' });
    expect(parsed[3]).toMatchObject({
      level: 'error',
      msg: 'error event',
      err: { message: 'boom' },
    });

    await expect(fs.access(path.join(rootDir, 'logs'))).rejects.toThrow();
  });

  it('createLazyLogger defers Logger initialization and disk creation until a log call occurs', async () => {
    const rootDir = await createTempDir();

    const lazyLogger = createLazyLogger({ rootDir });

    expect(typeof lazyLogger.info).toBe('function');
    expect(Logger.isInitialized()).toBe(false);
    await expect(fs.access(path.join(rootDir, 'logs'))).rejects.toThrow();

    const lines: string[] = [];
    Logger.closeIfInitialized();
    const lazyWithStream = createLazyLogger({
      level: 'debug',
      rootDir,
      streams: [
        {
          level: 'debug',
          stream: {
            write(chunk: string): void {
              lines.push(chunk);
            },
          },
        },
      ],
    });

    expect(Logger.isInitialized()).toBe(false);

    lazyWithStream.warn('deferred warning', { reason: 'test' });
    expect(Logger.isInitialized()).toBe(true);

    lazyWithStream.debug('after init');
    lazyWithStream.info('still active');
    lazyWithStream.error('err event');
    Logger.closeIfInitialized();

    const parsed = lines.map((line) => logLineSchema.parse(JSON.parse(line)));
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({ level: 'warn', msg: 'deferred warning', reason: 'test' });
    expect(parsed[1]).toMatchObject({ level: 'debug', msg: 'after init' });
    expect(parsed[2]).toMatchObject({ level: 'info', msg: 'still active' });
    expect(parsed[3]).toMatchObject({ level: 'error', msg: 'err event' });
    await expect(fs.access(path.join(rootDir, 'logs'))).rejects.toThrow();

    // Default options create logs/log.txt only once a log is emitted
    expect(Logger.isInitialized()).toBe(false);
    lazyLogger.info('persisted line');
    expect(Logger.isInitialized()).toBe(true);
    Logger.closeIfInitialized();

    await vi.waitFor(async () => {
      const logContent = await fs.readFile(path.join(rootDir, 'logs', 'log.txt'), 'utf8');
      expect(logContent).toContain('persisted line');
    });
  });
});
