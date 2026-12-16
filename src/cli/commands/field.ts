import type { Command } from 'commander';
import { parseFieldSpec } from '../../domain/schemas.js';
import type { CliContext } from '../types.js';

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
    .command('add <path> <fieldSpec>')
    .description('Add a field (<name>:<fieldType>) to an existing mock endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .action(async (pathArg: string, fieldSpec: string, options: FieldMethodOption) => {
      const field = parseFieldSpec(fieldSpec);
      const updated = await context.getService().addField({
        method: options.method,
        path: pathArg,
        field,
      });

      context.stdout.write(
        `Added field ${field.name}:${field.fieldType} to ${updated.method} ${updated.path}\n`,
      );
    });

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
