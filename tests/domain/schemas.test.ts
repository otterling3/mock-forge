import { describe, expect, it } from 'vitest';
import { z, ZodError } from 'zod';
import { formatErrorMessage, MockForgeError } from '../../src/domain/errors.js';
import {
  DEFAULT_ENDPOINT_ROW_RULES,
  formatZodError,
  formatZodIssues,
  parseFieldSpec,
  parseFieldSpecs,
  setResponseOverrideInputSchema,
  updateEndpointInputSchema,
  validateEndpointRowFields,
  validateEndpointRowMethod,
  validateEndpointRowNumericSettings,
  validateEndpointRowPath,
  validateEndpointRowResponseOverride,
  validatePersistedEndpointRow,
  type EndpointRowRule,
  type PersistedEndpointRow,
} from '../../src/domain/schemas.js';

describe('Library API Seam — Domain Schemas and Field Spec Parsing', () => {
  describe('formatErrorMessage', () => {
    it('extracts Error.message and stringifies non-Error values', () => {
      expect(formatErrorMessage(new Error('boom'))).toBe('boom');
      expect(formatErrorMessage('plain failure')).toBe('plain failure');
      expect(formatErrorMessage(42)).toBe('42');
    });
  });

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

  describe('validatePersistedEndpointRow and EndpointRowRule composition', () => {
    const validRow: PersistedEndpointRow = {
      id: 'ep-1',
      method: 'GET',
      path: '/users',
      count: 10,
      latencyMs: 0,
      errorRate: 0,
      responseOverrideStatus: null,
      responseOverrideBody: null,
      fields: [{ name: 'id', fieldType: 'uuid' }],
    };

    it('exports the five default EndpointRowRule validators and collects all violations in one pass', () => {
      expect(DEFAULT_ENDPOINT_ROW_RULES).toEqual([
        validateEndpointRowMethod,
        validateEndpointRowPath,
        validateEndpointRowNumericSettings,
        validateEndpointRowResponseOverride,
        validateEndpointRowFields,
      ]);

      const corruptRow: PersistedEndpointRow = {
        id: 'ep-bad',
        method: 'options',
        path: 'users/',
        count: -1,
        latencyMs: -2,
        errorRate: 2,
        responseOverrideStatus: 999,
        responseOverrideBody: null,
        fields: [
          { name: '1bad', fieldType: 'email' },
          { name: 'goodName', fieldType: 'email' },
          { name: 'goodName', fieldType: 'unknownType' },
        ],
      };

      const errors = validatePersistedEndpointRow(corruptRow, {
        missingOverrideBodyIds: new Set(['ep-bad']),
      });

      expect(errors).toHaveLength(10);
      expect(errors.some((e) => e.includes('Invalid HTTP method'))).toBe(true);
      expect(errors.some((e) => e.includes('Path "users/" is not normalized'))).toBe(true);
      expect(errors.some((e) => e.includes('Invalid count'))).toBe(true);
      expect(errors.some((e) => e.includes('Invalid latencyMs'))).toBe(true);
      expect(errors.some((e) => e.includes('Invalid errorRate'))).toBe(true);
      expect(errors.some((e) => e.includes('Invalid response override status'))).toBe(true);
      expect(errors.some((e) => e.includes('without a JSON response override body'))).toBe(true);
      expect(errors.some((e) => e.includes('Invalid field name "1bad"'))).toBe(true);
      expect(errors.some((e) => e.includes('Duplicate field name "goodName"'))).toBe(true);
      expect(errors.some((e) => e.includes('unsupported Field Type "unknownType"'))).toBe(true);
    });

    it('supports custom EndpointRowRule lists without modifying existing rules', () => {
      const noRootEndpointRule: EndpointRowRule = (endpoint, label) =>
        endpoint.path === '/' ? [`${label}: Root path is disallowed by custom rule.`] : [];

      const rootRow: PersistedEndpointRow = {
        ...validRow,
        path: '/',
      };

      expect(validatePersistedEndpointRow(rootRow)).toEqual([]);
      expect(
        validatePersistedEndpointRow(rootRow, {}, [
          ...DEFAULT_ENDPOINT_ROW_RULES,
          noRootEndpointRule,
        ]),
      ).toEqual(['Endpoint (ep-1) GET /: Root path is disallowed by custom rule.']);
    });
  });
});
