import { describe, expect, it } from 'vitest';
import { z, ZodError } from 'zod';
import { MockForgeError } from '../../src/domain/errors.js';
import {
  formatZodError,
  formatZodIssues,
  parseFieldSpec,
  parseFieldSpecs,
  setResponseOverrideInputSchema,
  updateEndpointInputSchema,
} from '../../src/domain/schemas.js';

describe('Library API Seam — Domain Schemas and Field Spec Parsing', () => {
  describe('formatZodIssues and formatZodError', () => {
    it('formats root and nested Zod issues consistently', () => {
      const schema = z.object({
        name: z.string().min(3, 'Too short'),
        nested: z.object({
          count: z.number().int('Must be integer'),
        }),
      });

      const parsed = schema.safeParse({ name: 'ab', nested: { count: 1.5 } });
      expect(parsed.success).toBe(false);
      if (parsed.success) return;

      expect(formatZodIssues(parsed.error)).toEqual([
        'name: Too short',
        'nested.count: Must be integer',
      ]);
      expect(formatZodError(parsed.error)).toBe('name: Too short; nested.count: Must be integer');
    });

    it('omits path prefix when an issue path is empty', () => {
      const rootSchema = z.string().min(2, 'Root value too short');
      const parsed = rootSchema.safeParse('x');
      expect(parsed.success).toBe(false);
      if (parsed.success) return;

      expect(formatZodIssues(parsed.error)).toEqual(['Root value too short']);
      expect(formatZodError(parsed.error)).toBe('Root value too short');
    });
  });

  describe('parseFieldSpec and parseFieldSpecs', () => {
    it('parses valid field specs into CreateFieldInput', () => {
      expect(parseFieldSpec(' user_id:uuid ')).toEqual({
        name: 'user_id',
        fieldType: 'uuid',
      });
      expect(parseFieldSpecs('id:uuid, email:email')).toEqual([
        { name: 'id', fieldType: 'uuid' },
        { name: 'email', fieldType: 'email' },
      ]);
      expect(parseFieldSpecs('   ')).toEqual([]);
    });

    it.each([
      { label: 'missing colon delimiter', rawSpec: 'username' },
      { label: 'extra colon delimiter', rawSpec: 'a:b:c' },
      { label: 'empty name', rawSpec: ':uuid' },
      { label: 'empty fieldType', rawSpec: 'id:' },
      { label: 'invalid field name starting with digit', rawSpec: '1bad:uuid' },
      { label: 'invalid field name with space', rawSpec: 'bad name:uuid' },
      { label: 'unsupported FieldType', rawSpec: 'id:bogus' },
    ])(
      'throws MockForgeError("VALIDATION_ERROR") instead of ZodError for $label',
      ({ rawSpec }) => {
        let caught: unknown;
        try {
          parseFieldSpec(rawSpec);
        } catch (error) {
          caught = error;
        }

        expect(caught).toBeInstanceOf(MockForgeError);
        expect(caught).not.toBeInstanceOf(ZodError);
        if (caught instanceof MockForgeError) {
          expect(caught.code).toBe('VALIDATION_ERROR');
          expect(caught.message).toContain(`Invalid field spec "${rawSpec}"`);
        }
      },
    );
  });

  describe('CLI-flag-free domain validation messages', () => {
    it('uses domain wording without CLI flag names when setResponseOverrideInputSchema omits status and body', () => {
      const result = setResponseOverrideInputSchema.safeParse({
        method: 'GET',
        path: '/users',
      });
      expect(result.success).toBe(false);
      if (result.success) return;

      const formatted = formatZodError(result.error);
      expect(formatted).toBe('At least one of response status or response body must be provided');
      expect(formatted).not.toMatch(/--[a-z]/i);
    });

    it('uses domain wording without CLI flag names when updateEndpointInputSchema omits settings', () => {
      const result = updateEndpointInputSchema.safeParse({
        method: 'GET',
        path: '/users',
      });
      expect(result.success).toBe(false);
      if (result.success) return;

      const formatted = formatZodError(result.error);
      expect(formatted).toBe(
        'At least one Endpoint setting (count, latency, or error rate) must be provided',
      );
      expect(formatted).not.toMatch(/--[a-z]/i);
    });
  });
});
