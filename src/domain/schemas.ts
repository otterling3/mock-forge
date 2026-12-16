import { z } from 'zod';
import { MockForgeError } from './errors.js';
import { FIELD_TYPES, HTTP_METHODS, type CreateFieldInput } from './types.js';

const RESERVED_NAMESPACE = '/_mockforge';
const FIELD_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function preprocessNumericInput(value: unknown): unknown {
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
 * Normalizes a static Endpoint path by ensuring a leading slash and stripping trailing slashes except root.
 */
export function normalizeEndpointPath(rawPath: string): string {
  const withLeadingSlash = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  if (withLeadingSlash === '/' || /^\/+$/.test(withLeadingSlash)) {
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
  z.number().int({ error: 'Count must be an integer' }).min(0, {
    error: 'Count must be a non-negative integer',
  }),
);

export const latencyMsSchema = z.preprocess(
  preprocessNumericInput,
  z.number().int({ error: 'Latency must be an integer' }).min(0, {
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
    .number()
    .int({ error: 'Response status must be an integer' })
    .min(100, { error: 'Response status must be between 100 and 599' })
    .max(599, { error: 'Response status must be between 100 and 599' }),
);

/**
 * Parses and validates a JSON string for Response Override bodies.
 */
export function parseJsonBody(rawJson: string): unknown {
  try {
    return JSON.parse(rawJson) as unknown;
  } catch (error) {
    throw new MockForgeError('VALIDATION_ERROR', 'Response override body must be valid JSON', {
      cause: error,
    });
  }
}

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
        message: 'At least one of --status or --body must be provided',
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
      message: 'At least one setting (--count, --latency, or --error-rate) must be provided',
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

export const persistedFieldSchema = z.object({
  id: z.string().min(1),
  endpointId: z.string().min(1),
  name: fieldNameSchema,
  fieldType: fieldTypeSchema,
  createdAt: z.date(),
  updatedAt: z.date(),
});

export const persistedEndpointSchema = z.object({
  id: z.string().min(1),
  method: httpMethodSchema,
  path: endpointPathSchema,
  count: countSchema,
  latencyMs: latencyMsSchema,
  errorRate: errorRateSchema,
  responseOverride: z
    .object({
      status: responseStatusSchema,
      body: z.unknown(),
    })
    .nullable(),
  fields: z.array(persistedFieldSchema),
  createdAt: z.date(),
  updatedAt: z.date(),
});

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

  return fieldInputSchema.parse({
    name: rawName,
    fieldType: rawType,
  });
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
