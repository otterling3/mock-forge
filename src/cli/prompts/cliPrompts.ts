import type { z } from 'zod';
import { endpointPathSchema, fieldNameSchema } from '../../domain/schemas.js';
import {
  FIELD_TYPES,
  HTTP_METHODS,
  type CreateFieldInput,
  type FieldType,
  type HttpMethod,
} from '../../domain/types.js';
import type { CliContext } from '../types.js';
import type { PromptAdapter } from './PromptAdapter.js';

/**
 * Returns true when running in an interactive TTY and `--no-interactive` was not passed.
 */
export function isInteractiveSession(
  context: CliContext,
  interactiveOption: boolean | undefined,
): boolean {
  return context.isInteractive && interactiveOption !== false;
}

/**
 * Converts a Zod schema into an `@inquirer/prompts`-compatible synchronous validator function.
 */
export function zodPromptValidator(schema: z.ZodType): (value: string) => true | string {
  return (value: string) => {
    const result = schema.safeParse(value);
    if (result.success) {
      return true;
    }
    return result.error.issues[0]?.message ?? 'Invalid input';
  };
}

/**
 * Prompts for a static Endpoint path with Zod validation.
 */
export async function promptEndpointPath(adapter: PromptAdapter): Promise<string> {
  return adapter.input({
    message: 'Endpoint path (e.g. /users):',
    validate: zodPromptValidator(endpointPathSchema),
  });
}

/**
 * Prompts the user to select one of the supported HTTP methods.
 */
export async function promptHttpMethod(adapter: PromptAdapter): Promise<HttpMethod> {
  return adapter.select<HttpMethod>({
    message: 'HTTP method:',
    choices: HTTP_METHODS.map((method) => ({ name: method, value: method })),
    default: 'GET',
  });
}

/**
 * Prompts for a single Field's name and curated Field Type.
 */
export async function promptFieldDefinition(
  adapter: PromptAdapter,
  existingNames: ReadonlySet<string> = new Set(),
): Promise<CreateFieldInput> {
  const existingSnapshot = new Set(existingNames);
  const validateName = zodPromptValidator(fieldNameSchema);
  const name = await adapter.input({
    message: 'Field name:',
    validate: (value: string) => {
      const baseResult = validateName(value);
      if (baseResult !== true) {
        return baseResult;
      }
      if (existingSnapshot.has(value)) {
        return `Field "${value}" has already been added`;
      }
      return true;
    },
  });

  const fieldType = await adapter.select<FieldType>({
    message: `Field type for "${name}":`,
    choices: FIELD_TYPES.map((type) => ({ name: type, value: type })),
  });

  return { name, fieldType };
}

/**
 * Guides interactive creation of one or more Fields for a new Endpoint.
 */
export async function promptEndpointFields(adapter: PromptAdapter): Promise<CreateFieldInput[]> {
  const fields: CreateFieldInput[] = [];
  const seenNames = new Set<string>();

  let shouldAddMore = true;
  while (shouldAddMore) {
    const field = await promptFieldDefinition(adapter, seenNames);
    fields.push(field);
    seenNames.add(field.name);
    shouldAddMore = await adapter.confirm({
      message: 'Add another field?',
      default: false,
    });
  }

  return fields;
}
