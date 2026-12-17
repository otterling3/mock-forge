import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { CliLogger } from '../../src/cli/types.js';
import type { ServerLogger } from '../../src/server/createMockServer.js';
import type { ServiceLogger } from '../../src/services/MockForgeService.js';
import {
  createBufferWriter,
  createCapturingLogger,
  createSilentLogger,
  createSpyLogger,
  type CapturedLogEntry,
  type CapturingLogger,
  type SpyLogger,
  type TestLogger,
} from './io.js';

describe('Test I/O helpers', () => {
  it('createBufferWriter starts empty and concatenates sequential written chunks in order', () => {
    const buffer = createBufferWriter();

    expect(buffer.output()).toBe('');

    buffer.writer.write('hello ');
    buffer.writer.write('mockforge');
    buffer.writer.write('\n');

    expect(buffer.output()).toBe('hello mockforge\n');
  });

  it('createSilentLogger provides no-op logger methods compatible with all layer logger interfaces', () => {
    const logger = createSilentLogger();

    expectTypeOf(logger).toExtend<TestLogger>();
    expectTypeOf(logger).toExtend<CliLogger>();
    expectTypeOf(logger).toExtend<ServerLogger>();
    expectTypeOf(logger).toExtend<ServiceLogger>();

    expect(() => {
      logger.debug('debug msg');
      logger.debug('debug meta', { a: 1 });
      logger.info('info msg');
      logger.info('info meta', 42);
      logger.warn('warn msg');
      logger.warn('warn meta', null);
      logger.error('error msg');
      logger.error('error meta', new Error('boom'));
    }).not.toThrow();
  });

  it('createCapturingLogger records all levels in order, omits undefined meta, preserves falsy meta, and mirrors warnings and errors', () => {
    const capturing = createCapturingLogger();

    expectTypeOf(capturing).toExtend<CapturingLogger>();
    expectTypeOf(capturing.entries).toExtend<CapturedLogEntry[]>();

    capturing.logger.debug('d1');
    capturing.logger.info('i1', 0);
    capturing.logger.warn('w1', null);
    capturing.logger.warn('w2');
    capturing.logger.error('e1', { code: 'E_FAIL' });

    expect(capturing.entries).toEqual([
      { level: 'debug', message: 'd1' },
      { level: 'info', message: 'i1', meta: 0 },
      { level: 'warn', message: 'w1', meta: null },
      { level: 'warn', message: 'w2' },
      { level: 'error', message: 'e1', meta: { code: 'E_FAIL' } },
    ]);
    expect(Object.hasOwn(capturing.entries[0]!, 'meta')).toBe(false);
    expect(Object.hasOwn(capturing.entries[3]!, 'meta')).toBe(false);

    expect(capturing.warnings).toEqual([
      { level: 'warn', message: 'w1', meta: null },
      { level: 'warn', message: 'w2' },
    ]);
    expect(capturing.errors).toEqual([{ level: 'error', message: 'e1', meta: { code: 'E_FAIL' } }]);
  });

  it('createSpyLogger exposes Vitest mock functions for each log level and satisfies all layer logger interfaces', () => {
    const logger = createSpyLogger();

    expectTypeOf(logger).toExtend<SpyLogger>();
    expectTypeOf(logger).toExtend<TestLogger>();
    expectTypeOf(logger).toExtend<CliLogger>();
    expectTypeOf(logger).toExtend<ServerLogger>();
    expectTypeOf(logger).toExtend<ServiceLogger>();

    expect(vi.isMockFunction(logger.debug)).toBe(true);
    expect(vi.isMockFunction(logger.info)).toBe(true);
    expect(vi.isMockFunction(logger.warn)).toBe(true);
    expect(vi.isMockFunction(logger.error)).toBe(true);

    logger.warn('connection failed', { host: 'localhost' });
    logger.info('listening');

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('connection failed', { host: 'localhost' });
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('listening');
    expect(logger.debug).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
