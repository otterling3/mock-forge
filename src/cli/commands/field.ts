import type { Command } from 'commander';
import { MockForgeError } from '../../domain/errors.js';
import { parseFieldSpec } from '../../domain/schemas.js';
import {
  isInteractiveSession,
  promptEndpointPath,
  promptFieldDefinition,
  promptHttpMethod,
} from '../prompts/cliPrompts.js';
import type { CliContext } from '../types.js';

interface FieldAddOptions {
  method?: string;
  interactive?: boolean;
}

interface FieldMethodOption {
  method?: string;
}

/**
 * Registers the `field` command group (`field add`, `field remove`) on the CLI program.
 */
export function registerFieldCommands(program: Command, context: CliContext): void {
  const fieldCommand = program
    .command('field')
    .description('Manage fields on existing mock endpoints');

  fieldCommand
    .command('add [path] [fieldSpec]')
    .description('Add a field (<name>:<fieldType>) to an existing mock endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('--no-interactive', 'Disable interactive prompts')
    .action(
      async (
        pathArg: string | undefined,
        fieldSpec: string | undefined,
        options: FieldAddOptions,
        command: Command,
      ) => {
        const interactive = isInteractiveSession(context, options.interactive);

        const resolvedPath =
          pathArg !== undefined
            ? pathArg
            : interactive
              ? await promptEndpointPath(context.promptAdapter)
              : undefined;

        if (resolvedPath === undefined) {
          throw new MockForgeError('VALIDATION_ERROR', 'Endpoint path is required');
        }

        const resolvedMethod =
          command.getOptionValueSource('method') === 'cli' || !interactive
            ? options.method
            : await promptHttpMethod(context.promptAdapter);

        const field =
          fieldSpec !== undefined
            ? parseFieldSpec(fieldSpec)
            : interactive
              ? await promptFieldDefinition(context.promptAdapter)
              : undefined;

        if (field === undefined) {
          throw new MockForgeError(
            'VALIDATION_ERROR',
            'Field specification (<name>:<fieldType>) is required',
          );
        }

        const updated = await context.getService().addField({
          method: resolvedMethod,
          path: resolvedPath,
          field,
        });

        context.stdout.write(
          `Added field ${field.name}:${field.fieldType} to ${updated.method} ${updated.path}\n`,
        );
      },
    );

  fieldCommand
    .command('remove <path> <fieldName>')
    .description('Remove a field from an existing mock endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .action(async (pathArg: string, fieldName: string, options: FieldMethodOption) => {
      const updated = await context.getService().removeField({
        method: options.method,
        path: pathArg,
        fieldName,
      });

      context.stdout.write(`Removed field ${fieldName} from ${updated.method} ${updated.path}\n`);
    });
}
