export type MockForgeErrorCode =
  | 'VALIDATION_ERROR'
  | 'DUPLICATE_ENDPOINT'
  | 'ENDPOINT_NOT_FOUND'
  | 'RESERVED_PATH'
  | 'DUPLICATE_FIELD'
  | 'FIELD_NOT_FOUND'
  | 'DATABASE_ERROR'
  | 'INTERNAL_ERROR';

export interface MockForgeErrorOptions {
  cause?: unknown;
  details?: unknown;
}

/**
 * Typed domain error thrown by MockForge validation, repository, and service layers.
 */
export class MockForgeError extends Error {
  public readonly code: MockForgeErrorCode;
  public readonly details?: unknown;

  public constructor(code: MockForgeErrorCode, message: string, options?: MockForgeErrorOptions) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'MockForgeError';
    this.code = code;
    if (options?.details !== undefined) {
      this.details = options.details;
    }
  }
}
