import {
  createEndpointInputSchema,
  endpointTargetSchema,
  updateEndpointInputSchema,
  type ValidatedEndpointTarget,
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

export interface UpdateEndpointCommandInput {
  method?: unknown;
  path: unknown;
  count?: unknown;
  latencyMs?: unknown;
  errorRate?: unknown;
}

export interface RemoveEndpointCommandInput {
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

  public async updateEndpoint(input: UpdateEndpointCommandInput): Promise<EndpointDefinition> {
    const validated = updateEndpointInputSchema.parse(input);
    const updated = await this.repository.update(validated);
    this.logger.info('Updated endpoint', {
      method: updated.method,
      path: updated.path,
      count: updated.count,
      latencyMs: updated.latencyMs,
      errorRate: updated.errorRate,
    });
    return updated;
  }

  public async removeEndpoint(input: RemoveEndpointCommandInput): Promise<ValidatedEndpointTarget> {
    const validated = endpointTargetSchema.parse(input);
    await this.repository.delete(validated.method, validated.path);
    this.logger.info('Removed endpoint', {
      method: validated.method,
      path: validated.path,
    });
    return validated;
  }
}
