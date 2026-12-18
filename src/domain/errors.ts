export type MockForgeErrorCode =
  | 'VALIDATION_ERROR'
  | 'DUPLICATE_ENDPOINT'
  | 'ENDPOINT_NOT_FOUND'
  | 'DUPLICATE_FIELD'
  | 'FIELD_NOT_FOUND'
  | 'DATABASE_ERROR';

interface MockForgeErrorOptions {
  cause?: unknown;
}

/**
 * Typed domain error thrown by MockForge validation, repository, and service layers.
 */
export class MockForgeError extends Error {
  public readonly code: MockForgeErrorCode;

  public constructor(code: MockForgeErrorCode, message: string, options?: MockForgeErrorOptions) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'MockForgeError';
    this.code = code;
  }
}

/**
 * Formats an unknown thrown value into a concise error message string.
 */
export function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
