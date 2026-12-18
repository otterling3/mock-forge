import dotenv from 'dotenv';
import { z } from 'zod';
import { preprocessNumericInput } from '../domain/schemas.js';

export const hostSchema = z.string().trim().min(1, { error: 'Host must not be empty' });

export const portSchema = z.preprocess(
  preprocessNumericInput,
  z
    .number({ error: 'Port must be an integer between 1 and 65535' })
    .int({ error: 'Port must be an integer between 1 and 65535' })
    .min(1, { error: 'Port must be between 1 and 65535' })
    .max(65535, { error: 'Port must be between 1 and 65535' }),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  TEST_DATABASE_URL: z.url().optional(),
  HOST: hostSchema.default('127.0.0.1'),
  PORT: portSchema.default(3000),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validates an environment variable map without mutating `process.env`.
 */
export function parseEnv(rawEnv: Record<string, string | undefined>): Env {
  const normalized = Object.fromEntries(
    Object.entries(rawEnv).map(([key, value]) => [key, value === '' ? undefined : value]),
  );

  return envSchema.parse(normalized);
}

/**
 * Lazily loads `.env` (if present) and validates `process.env`.
 */
export function loadEnv(): Env {
  dotenv.config({ quiet: true });
  return parseEnv(process.env);
}
