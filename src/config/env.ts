import dotenv from 'dotenv';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  TEST_DATABASE_URL: z.url().optional(),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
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
