import type { Command } from 'commander';
import { MockForgeError } from '../../domain/errors.js';
import { countSchema, parseFieldSpecs } from '../../domain/schemas.js';
import type { EndpointDefinition } from '../../domain/types.js';
import {
  isInteractiveSession,
  promptEndpointFields,
  promptEndpointPath,
  promptHttpMethod,
  zodPromptValidator,
} from '../prompts/cliPrompts.js';
import type { CliContext } from '../types.js';

interface EndpointAddOptions {
  method?: string;
  count?: string;
  fields?: string;
  latency?: string;
  errorRate?: string;
  interactive?: boolean;
}

interface EndpointUpdateOptions {
  method?: string;
  count?: string;
  latency?: string;
  errorRate?: string;
}

interface EndpointRemoveOptions {
  method?: string;
}

function formatEndpointSummary(endpoint: EndpointDefinition): string {
  const fieldsSummary =
    endpoint.fields.length > 0
      ? endpoint.fields.map((field) => `${field.name}:${field.fieldType}`).join(', ')
      : '(none)';

  const overrideSummary =
    endpoint.responseOverride !== null
      ? `${endpoint.responseOverride.status} ${JSON.stringify(endpoint.responseOverride.body)}`
      : 'none';

  return (
    `${endpoint.method} ${endpoint.path} | ` +
    `count: ${endpoint.count} | ` +
    `latency: ${endpoint.latencyMs}ms | ` +
    `errorRate: ${endpoint.errorRate} | ` +
    `fields: [${fieldsSummary}] | ` +
    `override: ${overrideSummary}`
  );
}

/**
 * Registers the `endpoint` command group (`endpoint add`, `endpoint list`, `endpoint update`, `endpoint remove`) on the CLI program.
 */
export function registerEndpointCommands(program: Command, context: CliContext): void {
  const endpointCommand = program.command('endpoint').description('Manage mock HTTP endpoints');

  endpointCommand
    .command('add [path]')
    .description('Add a new mock endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('-c, --count <n>', 'Number of synthetic records to generate', '10')
    .option('-f, --fields <spec>', 'Comma-separated <name>:<fieldType> specifications')
    .option('-l, --latency <ms>', 'Artificial latency in milliseconds', '0')
    .option('-e, --error-rate <rate>', 'Fault injection error rate between 0 and 1', '0')
    .option('--no-interactive', 'Disable interactive prompts')
    .action(async (pathArg: string | undefined, options: EndpointAddOptions, command: Command) => {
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

      const resolvedCount =
        command.getOptionValueSource('count') === 'cli' || !interactive
          ? options.count
          : await context.promptAdapter.input({
              message: 'Number of records to generate:',
              default: '10',
              validate: zodPromptValidator(countSchema),
            });

      const fields =
        options.fields !== undefined
          ? parseFieldSpecs(options.fields)
          : interactive
            ? await promptEndpointFields(context.promptAdapter)
            : [];

      const created = await context.getService().addEndpoint({
        method: resolvedMethod,
        path: resolvedPath,
        count: resolvedCount,
        latencyMs: options.latency,
        errorRate: options.errorRate,
        fields,
      });

      const fieldSummary = created.fields
        .map((field) => `${field.name}:${field.fieldType}`)
        .join(', ');
      context.stdout.write(
        `Created endpoint ${created.method} ${created.path} (count: ${created.count}, latency: ${created.latencyMs}ms, errorRate: ${created.errorRate}, fields: ${fieldSummary})\n`,
      );
    });

  endpointCommand
    .command('list')
    .description('List all configured mock endpoints')
    .action(async () => {
      const endpoints = await context.getService().listEndpoints();
      if (endpoints.length === 0) {
        context.stdout.write(
          'No endpoints configured. Use "mockforge endpoint add" to create one.\n',
        );
        return;
      }

      for (const endpoint of endpoints) {
        context.stdout.write(`${formatEndpointSummary(endpoint)}\n`);
      }
    });

  endpointCommand
    .command('update <path>')
    .description('Update settings on an existing mock endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('-c, --count <n>', 'Number of synthetic records to generate')
    .option('-l, --latency <ms>', 'Artificial latency in milliseconds')
    .option('-e, --error-rate <rate>', 'Fault injection error rate between 0 and 1')
    .action(async (pathArg: string, options: EndpointUpdateOptions) => {
      const updated = await context.getService().updateEndpoint({
        method: options.method,
        path: pathArg,
        count: options.count,
        latencyMs: options.latency,
        errorRate: options.errorRate,
      });

      context.stdout.write(
        `Updated endpoint ${updated.method} ${updated.path} (count: ${updated.count}, latency: ${updated.latencyMs}ms, errorRate: ${updated.errorRate})\n`,
      );
    });

  endpointCommand
    .command('remove <path>')
    .description('Remove an existing mock endpoint and its fields')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .action(async (pathArg: string, options: EndpointRemoveOptions) => {
      const removed = await context.getService().removeEndpoint({
        method: options.method,
        path: pathArg,
      });

      context.stdout.write(`Removed endpoint ${removed.method} ${removed.path}\n`);
    });
}
