export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

export const FIELD_TYPES = [
  'uuid',
  'fullName',
  'firstName',
  'lastName',
  'email',
  'phone',
  'username',
  'number',
  'integer',
  'float',
  'boolean',
  'date',
  'url',
  'text',
  'sentence',
  'word',
  'avatar',
  'city',
  'country',
  'company',
  'price',
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

export interface ResponseOverride {
  status: number;
  body: unknown;
}

export interface FieldDefinition {
  id: string;
  endpointId: string;
  name: string;
  fieldType: FieldType;
  createdAt: Date;
  updatedAt: Date;
}

export interface EndpointDefinition {
  id: string;
  method: HttpMethod;
  path: string;
  count: number;
  latencyMs: number;
  errorRate: number;
  responseOverride: ResponseOverride | null;
  fields: FieldDefinition[];
  createdAt: Date;
  updatedAt: Date;
}

export type MockRecord = Record<string, unknown>;

export interface CreateFieldInput {
  name: string;
  fieldType: FieldType;
}

export interface CreateEndpointInput {
  method?: HttpMethod | undefined;
  path: string;
  count?: number | undefined;
  latencyMs?: number | undefined;
  errorRate?: number | undefined;
  fields: CreateFieldInput[];
}
