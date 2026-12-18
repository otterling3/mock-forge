import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { hostSchema, parseEnv, portSchema } from '../../src/config/env.js';
import { hostSchema as rootHostSchema, portSchema as rootPortSchema } from '../../src/index.js';

describe('Environment Validation Seam (parseEnv)', () => {
  it('succeeds with only DATABASE_URL and applies defaults without requiring TEST_DATABASE_URL', () => {
    const parsed = parseEnv({
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
    });

    expect(parsed).toEqual({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
      HOST: '127.0.0.1',
      PORT: 3000,
    });
  });

  it('treats empty strings as undefined so optional fields and defaults still apply', () => {
    const parsed = parseEnv({
      NODE_ENV: '',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
      TEST_DATABASE_URL: '',
      HOST: '',
      PORT: '',
    });

    expect(parsed).toEqual({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
      HOST: '127.0.0.1',
      PORT: 3000,
    });
  });

  it('parses valid explicit NODE_ENV, TEST_DATABASE_URL, trimmed HOST, and coerced PORT', () => {
    const parsed = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
      TEST_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge_test',
      HOST: '  0.0.0.0  ',
      PORT: '8080',
    });

    expect(parsed).toEqual({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
      TEST_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge_test',
      HOST: '0.0.0.0',
      PORT: 8080,
    });
  });

  it('fails fast with ZodError when DATABASE_URL is missing or empty', () => {
    expect(() => parseEnv({})).toThrowError(ZodError);
    expect(() => parseEnv({ DATABASE_URL: '' })).toThrowError(ZodError);

    try {
      parseEnv({});
    } catch (error) {
      expect(error).toBeInstanceOf(ZodError);
      if (!(error instanceof ZodError)) {
        throw error;
      }
      expect(error.issues.some((issue) => issue.path.join('.') === 'DATABASE_URL')).toBe(true);
    }
  });

  it('fails fast with ZodError for malformed URLs, invalid NODE_ENV, blank HOST, and invalid PORT values', () => {
    const base = {
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
    };

    expect(() => parseEnv({ DATABASE_URL: 'not-a-url' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, TEST_DATABASE_URL: 'not-a-url' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, NODE_ENV: 'staging' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, HOST: '   ' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, PORT: '0' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, PORT: '65536' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, PORT: '3000.5' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, PORT: 'abc' })).toThrowError(ZodError);
    expect(() => parseEnv({ ...base, PORT: '   ' })).toThrowError(ZodError);
  });

  it('does not mutate process.env when parsing raw environment maps', () => {
    const beforeDatabaseUrl = process.env['DATABASE_URL'];
    const beforeHost = process.env['HOST'];

    parseEnv({
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/isolated',
      HOST: '0.0.0.0',
      PORT: '4000',
    });

    expect(process.env['DATABASE_URL']).toBe(beforeDatabaseUrl);
    expect(process.env['HOST']).toBe(beforeHost);
  });

  it('exports shared hostSchema and portSchema from env config and package root with matching error messages', () => {
    expect(rootHostSchema).toBe(hostSchema);
    expect(rootPortSchema).toBe(portSchema);

    expect(hostSchema.parse('  0.0.0.0  ')).toBe('0.0.0.0');
    expect(portSchema.parse(' 8080 ')).toBe(8080);
    expect(portSchema.parse(8080)).toBe(8080);

    const base = {
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge',
    };

    const getIssues = (fn: () => unknown): string[] => {
      try {
        fn();
      } catch (error) {
        expect(error).toBeInstanceOf(ZodError);
        if (!(error instanceof ZodError)) {
          throw error;
        }
        return error.issues.map((issue) => issue.message);
      }
      throw new Error('Expected ZodError');
    };

    expect(getIssues(() => hostSchema.parse('   '))).toEqual(['Host must not be empty']);
    expect(getIssues(() => parseEnv({ ...base, HOST: '   ' }))).toEqual(['Host must not be empty']);

    expect(getIssues(() => portSchema.parse('   '))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);
    expect(getIssues(() => parseEnv({ ...base, PORT: '   ' }))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);

    expect(getIssues(() => portSchema.parse('abc'))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);
    expect(getIssues(() => parseEnv({ ...base, PORT: 'abc' }))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);

    expect(getIssues(() => portSchema.parse('3000.5'))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);
    expect(getIssues(() => parseEnv({ ...base, PORT: '3000.5' }))).toEqual([
      'Port must be an integer between 1 and 65535',
    ]);

    expect(getIssues(() => portSchema.parse('0'))).toEqual(['Port must be between 1 and 65535']);
    expect(getIssues(() => parseEnv({ ...base, PORT: '0' }))).toEqual([
      'Port must be between 1 and 65535',
    ]);

    expect(getIssues(() => portSchema.parse('65536'))).toEqual([
      'Port must be between 1 and 65535',
    ]);
    expect(getIssues(() => parseEnv({ ...base, PORT: '65536' }))).toEqual([
      'Port must be between 1 and 65535',
    ]);
  });
});
