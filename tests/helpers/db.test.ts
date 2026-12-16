import { describe, expect, it } from 'vitest';
import { getTestDatabaseUrl } from './db.js';

describe('Test database helper (getTestDatabaseUrl)', () => {
  it('returns the validated TEST_DATABASE_URL from the provided environment map', () => {
    const url = getTestDatabaseUrl({
      TEST_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/mockforge_test',
    });

    expect(url).toBe('postgresql://postgres:postgres@localhost:5432/mockforge_test');
  });

  it('throws a descriptive error when TEST_DATABASE_URL is missing, empty, or malformed', () => {
    expect(() => getTestDatabaseUrl({})).toThrow(/TEST_DATABASE_URL/);
    expect(() => getTestDatabaseUrl({ TEST_DATABASE_URL: '' })).toThrow(/TEST_DATABASE_URL/);
    expect(() => getTestDatabaseUrl({ TEST_DATABASE_URL: 'not-a-url' })).toThrow(
      /TEST_DATABASE_URL/,
    );
  });
});
