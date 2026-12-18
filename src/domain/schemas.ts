import { z, type ZodError } from 'zod';
import { MockForgeError } from './errors.js';
import { FIELD_TYPES, HTTP_METHODS, type CreateFieldInput } from './types.js';

const RESERVED_NAMESPACE = '/_mockforge';
const FIELD_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Formats each issue in a `ZodError` as `"path: message"` or `"message"` when the path is empty.
 */
export function formatZodIssues(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const issuePath = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `${issuePath}${issue.message}`;
  });
}

/**
 * Joins formatted `ZodError` issues into a single semicolon-delimited error message.
 */
export function formatZodError(error: ZodError): string {
  return formatZodIssues(error).join('; ');
}

/**
 * Preprocesses string numeric CLI/env inputs by trimming and parsing finite numbers.
 */
export function preprocessNumericInput(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return Number.NaN;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return value;
}

/**
 * Normalizes a static Endpoint path by ensuring a leading slash, collapsing repeated leading slashes,
 * and stripping trailing slashes except root.
 */
export function normalizeEndpointPath(rawPath: string): string {
  const collapsedLeading = rawPath.replace(/^\/+/, '/');
  const withLeadingSlash = collapsedLeading.startsWith('/')
    ? collapsedLeading
    : `/${collapsedLeading}`;
  if (withLeadingSlash === '/') {
    return '/';
  }
  return withLeadingSlash.replace(/\/+$/, '');
}

/**
 * Returns true if the normalized path falls under the reserved `/_mockforge` internal namespace.
 */
export function isReservedEndpointPath(normalizedPath: string): boolean {
  return (
    normalizedPath === RESERVED_NAMESPACE || normalizedPath.startsWith(`${RESERVED_NAMESPACE}/`)
  );
}

export const httpMethodSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.enum(HTTP_METHODS));

export const endpointPathSchema = z
  .string()
  .superRefine((rawPath, ctx) => {
    if (rawPath.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'Endpoint path must not be empty',
      });
      return;
    }

    if (/\s/.test(rawPath)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Endpoint path must not contain whitespace',
      });
      return;
    }

    if (rawPath.includes('?')) {
      ctx.addIssue({
        code: 'custom',
        message: 'Endpoint path must not contain query strings (?)',
      });
      return;
    }
  })
  .transform((rawPath) => normalizeEndpointPath(rawPath))
  .superRefine((normalizedPath, ctx) => {
    if (isReservedEndpointPath(normalizedPath)) {
      ctx.addIssue({
        code: 'custom',
        message: `Path "${normalizedPath}" uses the reserved "${RESERVED_NAMESPACE}" internal namespace`,
      });
    }
  });

export const fieldNameSchema = z
  .string()
  .regex(
    FIELD_NAME_REGEX,
    'Field name must start with a letter or underscore and contain only letters, numbers, underscores, or hyphens',
  );

export const fieldTypeSchema = z.enum(FIELD_TYPES);

export const fieldInputSchema = z.object({
  name: fieldNameSchema,
  fieldType: fieldTypeSchema,
});

export const countSchema = z.preprocess(
  preprocessNumericInput,
  z
    .number({ error: 'Count must be a non-negative integer' })
    .int({ error: 'Count must be an integer' })
    .min(0, {
      error: 'Count must be a non-negative integer',
    }),
);

export const latencyMsSchema = z.preprocess(
  preprocessNumericInput,
  z
    .number({ error: 'Latency must be a non-negative integer' })
    .int({ error: 'Latency must be an integer' })
    .min(0, {
      error: 'Latency must be a non-negative integer',
    }),
);

export const errorRateSchema = z.preprocess(
  preprocessNumericInput,
  z
    .number({ error: 'Error rate must be a number between 0 and 1' })
    .min(0, { error: 'Error rate must be between 0 and 1' })
    .max(1, { error: 'Error rate must be between 0 and 1' }),
);

export const responseStatusSchema = z.preprocess(
  preprocessNumericInput,
  z
    .number({ error: 'Response status must be an integer between 100 and 599' })
    .int({ error: 'Response status must be an integer' })
    .min(100, { error: 'Response status must be between 100 and 599' })
    .max(599, { error: 'Response status must be between 100 and 599' }),
);

export const jsonValueSchema = z.json();

export const responseBodyJsonSchema = z.string().transform((rawJson, ctx) => {
  try {
    return JSON.parse(rawJson) as z.infer<typeof jsonValueSchema>;
  } catch {
    ctx.addIssue({
      code: 'custom',
      message: 'Response override body must be valid JSON',
    });
    return z.NEVER;
  }
});

export const setResponseOverrideInputSchema = z
  .object({
    method: httpMethodSchema.default('GET'),
    path: endpointPathSchema,
    status: responseStatusSchema.optional(),
    body: jsonValueSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.status === undefined && data.body === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'At least one of response status or response body must be provided',
      });
    }
  })
  .transform((data) => ({
    method: data.method,
    path: data.path,
    status: data.status ?? 200,
    body: data.body !== undefined ? data.body : {},
  }));

export type ValidatedSetResponseOverrideInput = z.infer<typeof setResponseOverrideInputSchema>;

export const clearResponseOverrideInputSchema = z.object({
  method: httpMethodSchema.default('GET'),
  path: endpointPathSchema,
});

export type ValidatedClearResponseOverrideInput = z.infer<typeof clearResponseOverrideInputSchema>;

export const createEndpointInputSchema = z.object({
  method: httpMethodSchema.default('GET'),
  path: endpointPathSchema,
  count: countSchema.default(10),
  latencyMs: latencyMsSchema.default(0),
  errorRate: errorRateSchema.default(0),
  fields: z
    .array(fieldInputSchema)
    .min(1, { error: 'At least one field is required when creating an endpoint' })
    .superRefine((fields, ctx) => {
      const seen = new Set<string>();
      for (const [index, field] of fields.entries()) {
        if (seen.has(field.name)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'name'],
            message: `Duplicate field name "${field.name}"`,
          });
        }
        seen.add(field.name);
      }
    }),
});

export type ValidatedCreateEndpointInput = z.infer<typeof createEndpointInputSchema>;

export const endpointTargetSchema = z.object({
  method: httpMethodSchema.default('GET'),
  path: endpointPathSchema,
});

export type ValidatedEndpointTarget = z.infer<typeof endpointTargetSchema>;

export const updateEndpointInputSchema = z
  .object({
    method: httpMethodSchema.default('GET'),
    path: endpointPathSchema,
    count: countSchema.optional(),
    latencyMs: latencyMsSchema.optional(),
    errorRate: errorRateSchema.optional(),
  })
  .refine(
    (data) =>
      data.count !== undefined || data.latencyMs !== undefined || data.errorRate !== undefined,
    {
      message: 'At least one Endpoint setting (count, latency, or error rate) must be provided',
    },
  );

export type ValidatedUpdateEndpointInput = z.infer<typeof updateEndpointInputSchema>;

export const addFieldInputSchema = z.object({
  method: httpMethodSchema.default('GET'),
  path: endpointPathSchema,
  field: fieldInputSchema,
});

export type ValidatedAddFieldInput = z.infer<typeof addFieldInputSchema>;

export const removeFieldInputSchema = z.object({
  method: httpMethodSchema.default('GET'),
  path: endpointPathSchema,
  fieldName: fieldNameSchema,
});

export type ValidatedRemoveFieldInput = z.infer<typeof removeFieldInputSchema>;

export interface PersistedFieldRow {
  name: string;
  fieldType: string;
}

export interface PersistedEndpointRow {
  id: string;
  method: string;
  path: string;
  count: number;
  latencyMs: number;
  errorRate: number;
  responseOverrideStatus: number | null;
  responseOverrideBody: unknown;
  fields: PersistedFieldRow[];
}

export interface PersistedEndpointValidationContext {
  missingOverrideBodyIds?: ReadonlySet<string>;
  orphanedOverrideBodyIds?: ReadonlySet<string>;
}

/**
 * Single invariant check executed against a persisted Endpoint row.
 */
export type EndpointRowRule = (
  endpoint: PersistedEndpointRow,
  label: string,
  context: PersistedEndpointValidationContext,
) => string[];

/**
 * Validates that a persisted Endpoint row uses a supported HTTP method.
 */
export function validateEndpointRowMethod(endpoint: PersistedEndpointRow, label: string): string[] {
  if (!(HTTP_METHODS as readonly string[]).includes(endpoint.method)) {
    return [
      `${label}: Invalid HTTP method "${endpoint.method}". Expected one of ${HTTP_METHODS.join(', ')}.`,
    ];
  }
  return [];
}

/**
 * Validates that a persisted Endpoint row has a valid, already-normalized path.
 */
export function validateEndpointRowPath(endpoint: PersistedEndpointRow, label: string): string[] {
  const pathResult = endpointPathSchema.safeParse(endpoint.path);
  if (!pathResult.success) {
    const detail = pathResult.error.issues.map((issue) => issue.message).join('; ');
    return [`${label}: Invalid path "${endpoint.path}" (${detail}).`];
  }

  const normalizedPath = normalizeEndpointPath(endpoint.path);
  if (normalizedPath !== endpoint.path) {
    return [`${label}: Path "${endpoint.path}" is not normalized (expected "${normalizedPath}").`];
  }

  return [];
}

/**
 * Validates `count`, `latencyMs`, and `errorRate` invariants on a persisted Endpoint row.
 */
export function validateEndpointRowNumericSettings(
  endpoint: PersistedEndpointRow,
  label: string,
): string[] {
  const errors: string[] = [];

  const countResult = countSchema.safeParse(endpoint.count);
  if (!countResult.success) {
    errors.push(`${label}: Invalid count (${endpoint.count}); must be a non-negative integer.`);
  }

  const latencyResult = latencyMsSchema.safeParse(endpoint.latencyMs);
  if (!latencyResult.success) {
    errors.push(
      `${label}: Invalid latencyMs (${endpoint.latencyMs}); must be a non-negative integer.`,
    );
  }

  const errorRateResult = Number.isFinite(endpoint.errorRate)
    ? errorRateSchema.safeParse(endpoint.errorRate)
    : undefined;
  if (!errorRateResult || !errorRateResult.success) {
    errors.push(
      `${label}: Invalid errorRate (${endpoint.errorRate}); must be a finite number between 0 and 1.`,
    );
  }

  return errors;
}

/**
 * Validates paired Response Override status and JSON body invariants on a persisted Endpoint row.
 */
export function validateEndpointRowResponseOverride(
  endpoint: PersistedEndpointRow,
  label: string,
  context: PersistedEndpointValidationContext,
): string[] {
  const errors: string[] = [];

  if (endpoint.responseOverrideStatus !== null) {
    const statusResult = responseStatusSchema.safeParse(endpoint.responseOverrideStatus);
    if (!statusResult.success) {
      errors.push(
        `${label}: Invalid response override status (${endpoint.responseOverrideStatus}); must be an integer between 100 and 599.`,
      );
    }

    if (context.missingOverrideBodyIds?.has(endpoint.id)) {
      errors.push(
        `${label}: Response override status ${endpoint.responseOverrideStatus} is set without a JSON response override body.`,
      );
    } else {
      const bodyResult = jsonValueSchema.safeParse(endpoint.responseOverrideBody);
      if (!bodyResult.success) {
        errors.push(`${label}: Response override body is not valid JSON.`);
      }
    }
  } else if (
    context.orphanedOverrideBodyIds?.has(endpoint.id) ||
    endpoint.responseOverrideBody !== null
  ) {
    errors.push(
      `${label}: Response override body is persisted without a response override status.`,
    );
  }

  return errors;
}

/**
 * Validates Field name, uniqueness, and Field Type invariants on a persisted Endpoint row.
 */
export function validateEndpointRowFields(endpoint: PersistedEndpointRow, label: string): string[] {
  const errors: string[] = [];
  const seenFieldNames = new Set<string>();

  for (const field of endpoint.fields) {
    const nameResult = fieldNameSchema.safeParse(field.name);
    if (!nameResult.success) {
      const detail = nameResult.error.issues.map((issue) => issue.message).join('; ');
      errors.push(`${label}: Invalid field name "${field.name}" (${detail}).`);
    }

    if (seenFieldNames.has(field.name)) {
      errors.push(`${label}: Duplicate field name "${field.name}".`);
    }
    seenFieldNames.add(field.name);

    const typeResult = fieldTypeSchema.safeParse(field.fieldType);
    if (!typeResult.success) {
      errors.push(
        `${label}: Field "${field.name}" has unsupported Field Type "${field.fieldType}".`,
      );
    }
  }

  return errors;
}

export const DEFAULT_ENDPOINT_ROW_RULES: readonly EndpointRowRule[] = [
  validateEndpointRowMethod,
  validateEndpointRowPath,
  validateEndpointRowNumericSettings,
  validateEndpointRowResponseOverride,
  validateEndpointRowFields,
];

/**
 * Validates all domain invariants on a persisted Endpoint row and its Field rows.
 */
export function validatePersistedEndpointRow(
  endpoint: PersistedEndpointRow,
  context: PersistedEndpointValidationContext = {},
  rules: readonly EndpointRowRule[] = DEFAULT_ENDPOINT_ROW_RULES,
): string[] {
  const label = `Endpoint (${endpoint.id}) ${endpoint.method} ${endpoint.path}`;
  return rules.flatMap((rule) => rule(endpoint, label, context));
}

/**
 * Parses a single `<name>:<fieldType>` specification string.
 */
export function parseFieldSpec(rawSpec: string): CreateFieldInput {
  const trimmed = rawSpec.trim();
  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    throw new MockForgeError(
      'VALIDATION_ERROR',
      `Invalid field spec "${rawSpec}". Expected "<name>:<fieldType>".`,
    );
  }

  const [rawName, rawType] = parts;
  if (
    rawName === undefined ||
    rawType === undefined ||
    rawName.length === 0 ||
    rawType.length === 0
  ) {
    throw new MockForgeError(
      'VALIDATION_ERROR',
      `Invalid field spec "${rawSpec}". Expected "<name>:<fieldType>".`,
    );
  }

  const result = fieldInputSchema.safeParse({
    name: rawName,
    fieldType: rawType,
  });
  if (!result.success) {
    throw new MockForgeError(
      'VALIDATION_ERROR',
      `Invalid field spec "${rawSpec}": ${formatZodError(result.error)}`,
    );
  }

  return result.data;
}

/**
 * Parses a comma-separated list of `<name>:<fieldType>` field specifications.
 */
export function parseFieldSpecs(rawSpecs: string): CreateFieldInput[] {
  if (rawSpecs.trim().length === 0) {
    return [];
  }

  const segments = rawSpecs.split(',');
  return segments.map((segment) => {
    const trimmed = segment.trim();
    if (trimmed.length === 0) {
      throw new MockForgeError(
        'VALIDATION_ERROR',
        `Invalid field list "${rawSpecs}". Empty field specification found.`,
      );
    }
    return parseFieldSpec(trimmed);
  });
}
