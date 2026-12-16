import {
  clearResponseOverrideInputSchema,
  createEndpointInputSchema,
  setResponseOverrideInputSchema,
} from '../domain/schemas.js';
import type { EndpointDefinition } from '../domain/types.js';
import { Logger } from '../logging/Logger.js';
import type { EndpointRepository } from '../repositories/EndpointRepository.js';

export type ServiceLogger = Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;

export interface AddEndpointCommandInput {
  method?: unknown;
  path: unknown;
  count?: unknown;
  latencyMs?: unknown;
  errorRate?: unknown;
  fields: unknown;
}

export interface SetResponseOverrideCommandInput {
  method?: unknown;
  path: unknown;
  status?: unknown;
  body?: unknown;
}

export interface ClearResponseOverrideCommandInput {
  method?: unknown;
  path: unknown;
}

/**
 * Thin application facade coordinating Zod validation, repository persistence, and logging.
 */
export class MockForgeService {
  private readonly logger: ServiceLogger;

  public constructor(
    private readonly repository: EndpointRepository,
    logger?: ServiceLogger,
  ) {
    this.logger = logger ?? Logger.getInstance();
  }

  public async addEndpoint(input: AddEndpointCommandInput): Promise<EndpointDefinition> {
    const validated = createEndpointInputSchema.parse(input);
    const created = await this.repository.create(validated);
    this.logger.info('Created endpoint', {
      method: created.method,
      path: created.path,
      count: created.count,
      fields: created.fields.length,
    });
    return created;
  }

  public async listEndpoints(): Promise<EndpointDefinition[]> {
    const endpoints = await this.repository.findAll();
    this.logger.debug('Listed endpoints', { count: endpoints.length });
    return endpoints;
  }

  public async setResponseOverride(
    input: SetResponseOverrideCommandInput,
  ): Promise<EndpointDefinition> {
    const validated = setResponseOverrideInputSchema.parse(input);
    const updated = await this.repository.setResponseOverride(validated);
    this.logger.info('Set response override', {
      method: updated.method,
      path: updated.path,
      status: updated.responseOverride?.status,
    });
    return updated;
  }

  public async clearResponseOverride(
    input: ClearResponseOverrideCommandInput,
  ): Promise<EndpointDefinition> {
    const validated = clearResponseOverrideInputSchema.parse(input);
    const updated = await this.repository.clearResponseOverride(validated);
    this.logger.info('Cleared response override', {
      method: updated.method,
      path: updated.path,
    });
    return updated;
  }
}
