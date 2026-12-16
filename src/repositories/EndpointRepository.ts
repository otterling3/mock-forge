import type {
  ValidatedAddFieldInput,
  ValidatedClearResponseOverrideInput,
  ValidatedCreateEndpointInput,
  ValidatedRemoveFieldInput,
  ValidatedSetResponseOverrideInput,
  ValidatedUpdateEndpointInput,
} from '../domain/schemas.js';
import type { EndpointDefinition, HttpMethod } from '../domain/types.js';

/**
 * Persistence boundary for MockForge Endpoints and their nested Fields.
 */
export interface EndpointRepository {
  create(input: ValidatedCreateEndpointInput): Promise<EndpointDefinition>;
  findAll(): Promise<EndpointDefinition[]>;
  findByMethodAndPath(method: HttpMethod, path: string): Promise<EndpointDefinition | null>;
  setResponseOverride(input: ValidatedSetResponseOverrideInput): Promise<EndpointDefinition>;
  clearResponseOverride(input: ValidatedClearResponseOverrideInput): Promise<EndpointDefinition>;
  update(input: ValidatedUpdateEndpointInput): Promise<EndpointDefinition>;
  delete(method: HttpMethod, path: string): Promise<void>;
  addField(input: ValidatedAddFieldInput): Promise<EndpointDefinition>;
  removeField(input: ValidatedRemoveFieldInput): Promise<EndpointDefinition>;
}
