import type { Command } from 'commander';
import { z } from 'zod';
import { loadEnv } from '../../config/env.js';
import { createMockServer } from '../../server/createMockServer.js';
import type { CliContext, ServerStartOptions } from '../types.js';

interface StartCommandOptions {
  host?: string;
  port?: string;
}

export interface SignalTarget {
  on(event: 'SIGINT' | 'SIGTERM', listener: (signal: NodeJS.Signals) => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM', listener: (signal: NodeJS.Signals) => void): unknown;
}

export interface StartMockServerRuntimeOptions extends ServerStartOptions {
  signals?: SignalTarget;
  onReady?: (address: string) => void;
}

const hostSchema = z.string().trim().min(1, { error: 'Host must not be empty' });

const portSchema = z.preprocess(
  (value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        return Number.NaN;
      }
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : Number.NaN;
    }
    return value;
  },
  z
    .number({ error: 'Port must be an integer between 1 and 65535' })
    .int({ error: 'Port must be an integer between 1 and 65535' })
    .min(1, { error: 'Port must be between 1 and 65535' })
    .max(65535, { error: 'Port must be between 1 and 65535' }),
);

/**
 * Starts the Fastify mock HTTP server and waits for SIGINT/SIGTERM for graceful shutdown.
 */
export async function startMockServer(options: StartMockServerRuntimeOptions): Promise<void> {
  const server = createMockServer({
    service: options.service,
    logger: options.logger,
  });

  let address: string;
  try {
    address = await server.listen({
      host: options.host,
      port: options.port,
    });
  } catch (error) {
    await server.close().catch(() => undefined);
    throw error;
  }

  options.logger.info('MockForge server started', {
    address,
    host: options.host,
    port: options.port,
  });
  options.stdout.write(`MockForge server listening on ${address}\n`);
  options.onReady?.(address);

  const signalTarget = options.signals ?? process;

  await new Promise<void>((resolve, reject) => {
    let shuttingDown = false;

    const handleSignal = (signal: NodeJS.Signals): void => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      signalTarget.off('SIGINT', handleSignal);
      signalTarget.off('SIGTERM', handleSignal);

      options.logger.info('Shutting down MockForge server', { signal });
      options.stdout.write(`Shutting down MockForge server (${signal})...\n`);

      void server
        .close()
        .then(() => {
          options.logger.info('MockForge server stopped');
          resolve();
        })
        .catch((error: unknown) => {
          reject(error instanceof Error ? error : new Error(String(error)));
        });
    };

    signalTarget.on('SIGINT', handleSignal);
    signalTarget.on('SIGTERM', handleSignal);
  });
}

/**
 * Registers the `start` command for launching the Fastify mock HTTP server.
 */
export function registerStartCommand(program: Command, context: CliContext): void {
  program
    .command('start')
    .description('Start the Fastify mock HTTP server')
    .option('-p, --port <port>', 'Port to listen on (defaults to PORT env or 3000)')
    .option('-H, --host <host>', 'Host address to bind (defaults to HOST env or 127.0.0.1)')
    .action(async (options: StartCommandOptions) => {
      let host = options.host !== undefined ? hostSchema.parse(options.host) : undefined;
      let port = options.port !== undefined ? portSchema.parse(options.port) : undefined;

      if (host === undefined || port === undefined) {
        const env = loadEnv();
        host ??= env.HOST;
        port ??= env.PORT;
      }

      await context.serverStarter({
        host,
        port,
        service: context.getService(),
        logger: context.logger,
        stdout: context.stdout,
      });
    });
}
