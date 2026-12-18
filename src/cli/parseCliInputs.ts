import type { z } from 'zod';
import {
  countSchema,
  errorRateSchema,
  httpMethodSchema,
  latencyMsSchema,
  responseBodyJsonSchema,
  responseStatusSchema,
} from '../domain/schemas.js';
import type { HttpMethod, JsonValue } from '../domain/types.js';

function parseOptionalCliInput<Output, Input>(
  raw: string | undefined,
  schema: z.ZodType<Output, Input>,
): Output | undefined {
  return raw === undefined ? undefined : schema.parse(raw);
}

/**
 * Coerces and normalizes a raw CLI `--method` option into a validated `HttpMethod`.
 */
export function parseCliHttpMethod(raw: string | undefined): HttpMethod | undefined {
  return parseOptionalCliInput(raw, httpMethodSchema);
}

/**
 * Coerces a raw CLI `--count` option into a validated non-negative integer.
 */
export function parseCliCount(raw: string | undefined): number | undefined {
  return parseOptionalCliInput(raw, countSchema);
}

/**
 * Coerces a raw CLI `--latency` option into a validated non-negative integer in milliseconds.
 */
export function parseCliLatencyMs(raw: string | undefined): number | undefined {
  return parseOptionalCliInput(raw, latencyMsSchema);
}

/**
 * Coerces a raw CLI `--error-rate` option into a validated fault injection rate between 0 and 1.
 */
export function parseCliErrorRate(raw: string | undefined): number | undefined {
  return parseOptionalCliInput(raw, errorRateSchema);
}

/**
 * Coerces a raw CLI `--status` option into a validated HTTP status code (100-599).
 */
export function parseCliResponseStatus(raw: string | undefined): number | undefined {
  return parseOptionalCliInput(raw, responseStatusSchema);
}

/**
 * Parses a raw CLI `--body` JSON string into a validated `JsonValue`.
 */
export function parseCliResponseBody(raw: string | undefined): JsonValue | undefined {
  return parseOptionalCliInput(raw, responseBodyJsonSchema);
}
