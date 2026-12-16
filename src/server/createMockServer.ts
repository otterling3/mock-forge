import Fastify, { type FastifyInstance } from 'fastify';
import { endpointPathSchema, httpMethodSchema } from '../domain/schemas.js';
import { Logger } from '../logging/Logger.js';
import type { MockForgeService } from '../services/MockForgeService.js';

export type ServerLogger = Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
export type SleepFn = (ms: number) => Promise<void>;
export type RandomFn = () => number;

export interface CreateMockServerOptions {
  service: MockForgeService;
  logger?: ServerLogger;
  sleep?: SleepFn;
  random?: RandomFn;
}

const NOT_FOUND_BODY = { error: 'Mock endpoint not found' } as const;
const FAULT_INJECTION_BODY = { error: 'Simulated mock server error' } as const;

const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function stripQueryString(url: string): string {
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
}

/**
 * Creates a Fastify mock HTTP server that dynamically dispatches requests against PostgreSQL.
 */
export function createMockServer(options: CreateMockServerOptions): FastifyInstance {
  const logger = options.logger ?? Logger.getInstance();
  const { service } = options;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  const app = Fastify({ logger: false });

  app.get('/_mockforge/health', async (request, reply) => {
    logger.info('Incoming health check request', {
      method: request.method,
      url: request.url,
    });
    return reply.code(200).send({ status: 'ok' });
  });

  app.all('/*', async (request, reply) => {
    const rawPath = stripQueryString(request.url);
    logger.info('Incoming mock request', {
      method: request.method,
      url: request.url,
    });

    const parsedMethod = httpMethodSchema.safeParse(request.method);
    const parsedPath = endpointPathSchema.safeParse(rawPath);
    if (!parsedMethod.success || !parsedPath.success) {
      logger.warn('Mock endpoint not found', {
        method: request.method,
        path: rawPath,
        status: 404,
      });
      return reply.code(404).send(NOT_FOUND_BODY);
    }

    const endpoint = await service.findEndpoint(parsedMethod.data, parsedPath.data);
    if (!endpoint) {
      logger.warn('Mock endpoint not found', {
        method: parsedMethod.data,
        path: parsedPath.data,
        status: 404,
      });
      return reply.code(404).send(NOT_FOUND_BODY);
    }

    if (endpoint.latencyMs > 0) {
      await sleep(endpoint.latencyMs);
    }

    if (endpoint.responseOverride !== null) {
      const { status, body } = endpoint.responseOverride;
      logger.info('Served mock response override', {
        method: endpoint.method,
        path: endpoint.path,
        status,
      });
      if (status === 204 || status === 304) {
        return reply.code(status).send();
      }
      return reply
        .code(status)
        .type('application/json; charset=utf-8')
        .send(JSON.stringify(body ?? null));
    }

    if (endpoint.errorRate > 0 && random() < endpoint.errorRate) {
      logger.warn('Triggered simulated fault injection', {
        method: endpoint.method,
        path: endpoint.path,
        errorRate: endpoint.errorRate,
        status: 500,
      });
      return reply.code(500).send(FAULT_INJECTION_BODY);
    }

    const records = service.generateRecordsForEndpoint(endpoint);
    const status = endpoint.method === 'POST' ? 201 : 200;
    logger.info('Served mock records', {
      method: endpoint.method,
      path: endpoint.path,
      status,
      count: records.length,
    });
    return reply.code(status).send(records);
  });

  return app;
}
