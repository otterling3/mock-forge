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

/**
 * Primitive JSON scalar value.
 */
export type JsonPrimitive = string | number | boolean | null;

/**
 * JSON object mapping string keys to JSON values.
 */
export type JsonObject = { [key: string]: JsonValue };

/**
 * JSON array of JSON values.
 */
export type JsonArray = JsonValue[];

/**
 * Recursive union representing any valid JSON value.
 */
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;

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
