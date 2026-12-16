import { describe, expect, it } from 'vitest';
import { greet } from '../src/index.js';

describe('smoke test', () => {
  it('runs unit tests and resolves TypeScript source imports', () => {
    expect(greet('MockForge')).toBe('Hello, MockForge!');
  });

  it('falls back to World when given blank input', () => {
    expect(greet('   ')).toBe('Hello, World!');
  });
});
