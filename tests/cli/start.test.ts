import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startMockServer } from '../../src/cli/commands/start.js';
import { runCli } from '../../src/cli/program.js';
import type { CliDependencies, ServerStartOptions } from '../../src/cli/types.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { PrismaEndpointRepository } from '../../src/repositories/PrismaEndpointRepository.js';
import { MockForgeService } from '../../src/services/MockForgeService.js';
import { createTestPrismaClient, getTestDatabaseUrl, resetTestDatabase } from '../helpers/db.js';
import { createBufferWriter, createSilentLogger } from '../helpers/io.js';

describe('CLI Program Seam — start', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrismaClient();
  });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  function createTestDeps(serverStarter?: CliDependencies['serverStarter']) {
    const out = createBufferWriter();
    const err = createBufferWriter();
    const logger = createSilentLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);

    const deps: CliDependencies = {
      service,
      logger,
      stdout: out.writer,
      stderr: err.writer,
      isInteractive: false,
      ...(serverStarter !== undefined ? { serverStarter } : {}),
    };

    return { deps, service, logger, getStdout: out.output, getStderr: err.output };
  }

  it('parses --host and --port flags and invokes serverStarter with validated options', async () => {
    const startCalls: ServerStartOptions[] = [];
    const { deps, service, logger, getStderr } = createTestDeps((options) => {
      startCalls.push(options);
      return Promise.resolve();
    });

    const result = await runCli(['start', '--host', '0.0.0.0', '--port', '4000'], deps);

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(startCalls).toHaveLength(1);
    expect(startCalls[0]?.host).toBe('0.0.0.0');
    expect(startCalls[0]?.port).toBe(4000);
    expect(startCalls[0]?.service).toBe(service);
    expect(startCalls[0]?.logger).toBe(logger);
  });

  it('defaults host and port from loadEnv() HOST and PORT when flags are omitted', async () => {
    const originalDbUrl = process.env['DATABASE_URL'];
    const originalHost = process.env['HOST'];
    const originalPort = process.env['PORT'];

    process.env['DATABASE_URL'] = process.env['TEST_DATABASE_URL'];
    delete process.env['HOST'];
    delete process.env['PORT'];

    try {
      const defaultCalls: ServerStartOptions[] = [];
      const defaultRun = createTestDeps((options) => {
        defaultCalls.push(options);
        return Promise.resolve();
      });

      const defaultRes = await runCli(['start'], defaultRun.deps);
      expect(defaultRes.exitCode).toBe(0);
      expect(defaultRun.getStderr()).toBe('');
      expect(defaultCalls[0]?.host).toBe('127.0.0.1');
      expect(defaultCalls[0]?.port).toBe(3000);

      process.env['HOST'] = '0.0.0.0';
      process.env['PORT'] = '4567';

      const envCalls: ServerStartOptions[] = [];
      const envRun = createTestDeps((options) => {
        envCalls.push(options);
        return Promise.resolve();
      });

      const envRes = await runCli(['start'], envRun.deps);
      expect(envRes.exitCode).toBe(0);
      expect(envRun.getStderr()).toBe('');
      expect(envCalls[0]?.host).toBe('0.0.0.0');
      expect(envCalls[0]?.port).toBe(4567);
    } finally {
      if (originalDbUrl === undefined) {
        delete process.env['DATABASE_URL'];
      } else {
        process.env['DATABASE_URL'] = originalDbUrl;
      }
      if (originalHost === undefined) {
        delete process.env['HOST'];
      } else {
        process.env['HOST'] = originalHost;
      }
      if (originalPort === undefined) {
        delete process.env['PORT'];
      } else {
        process.env['PORT'] = originalPort;
      }
    }
  });

  it('rejects invalid --port and blank --host values and propagates serverStarter errors', async () => {
    for (const badPort of ['0', '65536', '3000.5', 'abc', '   ']) {
      let called = false;
      const run = createTestDeps(() => {
        called = true;
        return Promise.resolve();
      });
      const res = await runCli(['start', '--host', '127.0.0.1', '--port', badPort], run.deps);
      expect(res.exitCode).toBe(1);
      expect(called).toBe(false);
      expect(run.getStderr()).toMatch(/port/i);
    }

    let hostCalled = false;
    const blankHostRun = createTestDeps(() => {
      hostCalled = true;
      return Promise.resolve();
    });
    const blankHostRes = await runCli(
      ['start', '--host', '   ', '--port', '3000'],
      blankHostRun.deps,
    );
    expect(blankHostRes.exitCode).toBe(1);
    expect(hostCalled).toBe(false);
    expect(blankHostRun.getStderr()).toMatch(/host/i);

    const failRun = createTestDeps(() => Promise.reject(new Error('listen EADDRINUSE')));
    const failRes = await runCli(['start', '--host', '127.0.0.1', '--port', '3000'], failRun.deps);
    expect(failRes.exitCode).toBe(1);
    expect(failRun.getStderr()).toContain('listen EADDRINUSE');
  });

  it('validates --host and --port identically to parseEnv hostSchema and portSchema', async () => {
    const startCalls: ServerStartOptions[] = [];
    const trimmedRun = createTestDeps((options) => {
      startCalls.push(options);
      return Promise.resolve();
    });
    const trimmedRes = await runCli(
      ['start', '--host', '  0.0.0.0  ', '--port', ' 4000 '],
      trimmedRun.deps,
    );
    expect(trimmedRes.exitCode).toBe(0);
    expect(startCalls[0]?.host).toBe('0.0.0.0');
    expect(startCalls[0]?.port).toBe(4000);

    const blankHostRun = createTestDeps(() => Promise.resolve());
    const blankHostRes = await runCli(
      ['start', '--host', '   ', '--port', '3000'],
      blankHostRun.deps,
    );
    expect(blankHostRes.exitCode).toBe(1);
    expect(blankHostRun.getStderr()).toContain('Host must not be empty');

    for (const [badPort, expectedMessage] of [
      ['   ', 'Port must be an integer between 1 and 65535'],
      ['abc', 'Port must be an integer between 1 and 65535'],
      ['3000.5', 'Port must be an integer between 1 and 65535'],
      ['0', 'Port must be between 1 and 65535'],
      ['65536', 'Port must be between 1 and 65535'],
    ] as const) {
      const badPortRun = createTestDeps(() => Promise.resolve());
      const badPortRes = await runCli(
        ['start', '--host', '127.0.0.1', '--port', badPort],
        badPortRun.deps,
      );
      expect(badPortRes.exitCode).toBe(1);
      expect(badPortRun.getStderr()).toContain(expectedMessage);
    }
  });

  it('starts the real Fastify server over HTTP and shuts down gracefully on SIGTERM', async () => {
    const out = createBufferWriter();
    const logger = createSilentLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);
    await service.addEndpoint({
      method: 'GET',
      path: '/ping',
      count: 1,
      fields: [{ name: 'id', fieldType: 'uuid' }],
    });

    const signals = new EventEmitter();
    let readyAddress = '';

    const serverPromise = startMockServer({
      host: '127.0.0.1',
      port: 0,
      service,
      logger,
      stdout: out.writer,
      signals,
      onReady: (address) => {
        readyAddress = address;
      },
    });

    // Wait briefly until onReady fires
    for (let i = 0; i < 50 && readyAddress.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(readyAddress).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(out.output()).toContain(readyAddress);

    const healthRes = await fetch(`${readyAddress}/_mockforge/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: 'ok' });

    const pingRes = await fetch(`${readyAddress}/ping`);
    expect(pingRes.status).toBe(200);
    const pingBody = (await pingRes.json()) as Array<Record<string, unknown>>;
    expect(pingBody).toHaveLength(1);
    expect(typeof pingBody[0]?.['id']).toBe('string');

    signals.emit('SIGTERM', 'SIGTERM');
    await serverPromise;

    expect(out.output()).toContain('SIGTERM');
    expect(signals.listenerCount('SIGINT')).toBe(0);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  it('shuts down gracefully on SIGINT and cleans up when listen fails', async () => {
    const out = createBufferWriter();
    const logger = createSilentLogger();
    const repository = new PrismaEndpointRepository(prisma);
    const service = new MockForgeService(repository, logger);

    const signals = new EventEmitter();
    let readyAddress = '';

    const serverPromise = startMockServer({
      host: '127.0.0.1',
      port: 0,
      service,
      logger,
      stdout: out.writer,
      signals,
      onReady: (address) => {
        readyAddress = address;
      },
    });

    for (let i = 0; i < 50 && readyAddress.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(readyAddress).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const port = Number(new URL(readyAddress).port);

    // Attempting to bind a second server to the same port should reject cleanly
    await expect(
      startMockServer({
        host: '127.0.0.1',
        port,
        service,
        logger,
        stdout: out.writer,
        signals: new EventEmitter(),
      }),
    ).rejects.toThrow();

    signals.emit('SIGINT', 'SIGINT');
    await serverPromise;

    expect(out.output()).toContain('SIGINT');
    expect(signals.listenerCount('SIGINT')).toBe(0);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  it('defaults host and port from injected envSource without mutating process.env', async () => {
    const startCalls: ServerStartOptions[] = [];
    const { deps, getStderr } = createTestDeps((options) => {
      startCalls.push(options);
      return Promise.resolve();
    });

    const result = await runCli(['start'], {
      ...deps,
      envSource: {
        DATABASE_URL: getTestDatabaseUrl(),
        HOST: '127.0.0.2',
        PORT: '4321',
      },
    });

    expect(result.exitCode).toBe(0);
    expect(getStderr()).toBe('');
    expect(startCalls).toHaveLength(1);
    expect(startCalls[0]?.host).toBe('127.0.0.2');
    expect(startCalls[0]?.port).toBe(4321);
  });

  it('resolves DATABASE_URL from envSource and cwd/.env when service is not injected', async () => {
    const originalDbUrl = process.env['DATABASE_URL'];
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockforge-env-cwd-'));

    try {
      process.env['DATABASE_URL'] = 'postgresql://postgres:postgres@127.0.0.1:59999/unreachable';

      const envSourceOut = createBufferWriter();
      const envSourceErr = createBufferWriter();
      const envSourceRes = await runCli(['endpoint', 'list'], {
        logger: createSilentLogger(),
        stdout: envSourceOut.writer,
        stderr: envSourceErr.writer,
        isInteractive: false,
        envSource: {
          DATABASE_URL: getTestDatabaseUrl(),
          NODE_ENV: 'test',
        },
      });
      expect(envSourceRes.exitCode).toBe(0);
      expect(envSourceErr.output()).toBe('');

      delete process.env['DATABASE_URL'];
      await fs.writeFile(
        path.join(tempDir, '.env'),
        `DATABASE_URL="${getTestDatabaseUrl()}"\nHOST="127.0.0.1"\nPORT="3000"\n`,
        'utf8',
      );

      const cwdOut = createBufferWriter();
      const cwdErr = createBufferWriter();
      const cwdRes = await runCli(['endpoint', 'list'], {
        logger: createSilentLogger(),
        stdout: cwdOut.writer,
        stderr: cwdErr.writer,
        isInteractive: false,
        cwd: tempDir,
      });
      expect(cwdRes.exitCode).toBe(0);
      expect(cwdErr.output()).toBe('');
    } finally {
      if (originalDbUrl === undefined) {
        delete process.env['DATABASE_URL'];
      } else {
        process.env['DATABASE_URL'] = originalDbUrl;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
