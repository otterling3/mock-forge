import {
  addFieldInputSchema,
  clearResponseOverrideInputSchema,
  createEndpointInputSchema,
  endpointPathSchema,
  endpointTargetSchema,
  httpMethodSchema,
  removeFieldInputSchema,
  setResponseOverrideInputSchema,
  updateEndpointInputSchema,
  type ValidatedEndpointTarget,
} from '../domain/schemas.js';
import { MockForgeError } from '../domain/errors.js';
import type {
  CreateFieldInput,
  EndpointDefinition,
  HttpMethod,
  JsonValue,
  MockRecord,
} from '../domain/types.js';
import { FieldGeneratorRegistry } from '../generators/FieldGeneratorRegistry.js';
import { Logger, type AppLogger } from '../logging/Logger.js';
import type { EndpointRepository } from '../repositories/EndpointRepository.js';

/**
 * Target Endpoint identifier shared across service command inputs.
 */
export interface EndpointTargetCommandInput {
  method?: HttpMethod | undefined;
  path: string;
}

/**
 * Optional Endpoint generation and simulation settings shared across create and update inputs.
 */
export interface EndpointSettingsCommandInput {
  count?: number | undefined;
  latencyMs?: number | undefined;
  errorRate?: number | undefined;
}

/**
 * Command input for creating a new Endpoint definition with its initial Fields.
 */
export interface AddEndpointCommandInput
  extends EndpointTargetCommandInput, EndpointSettingsCommandInput {
  fields: readonly CreateFieldInput[];
}

/**
 * Command input for configuring or updating an Endpoint's Response Override.
 */
export interface SetResponseOverrideCommandInput extends EndpointTargetCommandInput {
  status?: number | undefined;
  body?: JsonValue | undefined;
}

/**
 * Command input for removing an Endpoint's active Response Override.
 */
export type ClearResponseOverrideCommandInput = EndpointTargetCommandInput;

/**
 * Command input for updating an existing Endpoint's count, latency, or error rate.
 */
export type UpdateEndpointCommandInput = EndpointTargetCommandInput & EndpointSettingsCommandInput;

/**
 * Command input identifying an Endpoint to delete.
 */
export type RemoveEndpointCommandInput = EndpointTargetCommandInput;

/**
 * Command input for adding a single Field to an existing Endpoint.
 */
export interface AddFieldCommandInput extends EndpointTargetCommandInput {
  field: CreateFieldInput;
}

/**
 * Command input for removing a named Field from an existing Endpoint.
 */
export interface RemoveFieldCommandInput extends EndpointTargetCommandInput {
  fieldName: string;
}

/**
 * Optional method and path filter for `MockForgeService.generateDataset`.
 */
export interface GenerateDatasetFilter {
  endpoint?: string | undefined;
  method?: HttpMethod | undefined;
}

/**
 * Generated synthetic Records keyed by `"<METHOD> <path>"`.
 */
export type GeneratedDataset = Record<string, MockRecord[]>;
/**
 * Thin application facade coordinating Zod validation, repository persistence, record generation, and logging.
 */
export class MockForgeService {
  private readonly logger: AppLogger;
  private readonly generatorRegistry: FieldGeneratorRegistry;

  public constructor(
    private readonly repository: EndpointRepository,
    logger?: AppLogger,
    generatorRegistry?: FieldGeneratorRegistry,
  ) {
    this.logger = logger ?? Logger.getInstance();
    this.generatorRegistry = generatorRegistry ?? new FieldGeneratorRegistry();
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

  public async findEndpoint(method: HttpMethod, path: string): Promise<EndpointDefinition | null> {
    return this.repository.findByMethodAndPath(method, path);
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

  /**
   * Synthesizes `count` fresh Records for an Endpoint, ignoring Response Overrides and Fault Injection.
   */
  public generateRecordsForEndpoint(endpoint: EndpointDefinition): MockRecord[] {
    if (endpoint.fields.length === 0) {
      this.logger.warn('Endpoint has no fields; generating empty records', {
        method: endpoint.method,
        path: endpoint.path,
        count: endpoint.count,
      });
    }

    return this.generatorRegistry.generateRecords(endpoint.fields, endpoint.count);
  }

  /**
   * Synthesizes a dataset keyed by `"<METHOD> <path>"` for all or filtered Endpoints.
   */
  public async generateDataset(filter: GenerateDatasetFilter = {}): Promise<GeneratedDataset> {
    const normalizedPath =
      filter.endpoint !== undefined ? endpointPathSchema.parse(filter.endpoint) : undefined;
    const normalizedMethod: HttpMethod | undefined =
      filter.method !== undefined ? httpMethodSchema.parse(filter.method) : undefined;

    const endpoints = await this.resolveEndpointsForDataset(normalizedPath, normalizedMethod);

    const dataset: GeneratedDataset = {};
    for (const endpoint of endpoints) {
      dataset[`${endpoint.method} ${endpoint.path}`] = this.generateRecordsForEndpoint(endpoint);
    }

    this.logger.info('Generated synthetic dataset', {
      endpointCount: endpoints.length,
    });

    return dataset;
  }

  private async resolveEndpointsForDataset(
    path?: string,
    method?: HttpMethod,
  ): Promise<EndpointDefinition[]> {
    if (path !== undefined && method !== undefined) {
      const match = await this.repository.findByMethodAndPath(method, path);
      if (!match) {
        throw new MockForgeError('ENDPOINT_NOT_FOUND', `Endpoint ${method} ${path} not found`);
      }
      return [match];
    }

    const all = await this.repository.findAll();

    if (path !== undefined) {
      const matches = all.filter((endpoint) => endpoint.path === path);
      if (matches.length === 0) {
        throw new MockForgeError('ENDPOINT_NOT_FOUND', `Endpoint ${path} not found`);
      }
      return matches;
    }

    if (method !== undefined) {
      const matches = all.filter((endpoint) => endpoint.method === method);
      if (matches.length === 0) {
        throw new MockForgeError('ENDPOINT_NOT_FOUND', `Endpoint with method ${method} not found`);
      }
      return matches;
    }

    return all;
  }
}
