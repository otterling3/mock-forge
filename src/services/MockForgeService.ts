import {
  addFieldInputSchema,
  createEndpointInputSchema,
  removeFieldInputSchema,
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

export interface AddFieldCommandInput {
  method?: unknown;
  path: unknown;
  field: unknown;
}

export interface RemoveFieldCommandInput {
  method?: unknown;
  path: unknown;
  fieldName: unknown;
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

  public async addField(input: AddFieldCommandInput): Promise<EndpointDefinition> {
    const validated = addFieldInputSchema.parse(input);
    const updated = await this.repository.addField(validated);
    this.logger.info('Added field to endpoint', {
      method: updated.method,
      path: updated.path,
      field: validated.field.name,
      fieldType: validated.field.fieldType,
    });
    return updated;
  }

  public async removeField(input: RemoveFieldCommandInput): Promise<EndpointDefinition> {
    const validated = removeFieldInputSchema.parse(input);
    const updated = await this.repository.removeField(validated);
    this.logger.info('Removed field from endpoint', {
      method: updated.method,
      path: updated.path,
      field: validated.fieldName,
    });
    return updated;
  }
}
