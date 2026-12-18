import type { Command } from 'commander';
import { countSchema, parseFieldSpecs } from '../../domain/schemas.js';
import type { EndpointDefinition } from '../../domain/types.js';
import {
  parseCliCount,
  parseCliErrorRate,
  parseCliHttpMethod,
  parseCliLatencyMs,
} from '../parseCliInputs.js';
import {
  promptEndpointFields,
  resolveEndpointTargetInputs,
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
      const {
        interactive,
        path: resolvedPath,
        method: resolvedMethod,
      } = await resolveEndpointTargetInputs(context, {
        pathArg,
        methodOption: options.method,
        interactiveOption: options.interactive,
        command,
      });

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
        method: parseCliHttpMethod(resolvedMethod),
        path: resolvedPath,
        count: parseCliCount(resolvedCount),
        latencyMs: parseCliLatencyMs(options.latency),
        errorRate: parseCliErrorRate(options.errorRate),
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
        method: parseCliHttpMethod(options.method),
        path: pathArg,
        count: parseCliCount(options.count),
        latencyMs: parseCliLatencyMs(options.latency),
        errorRate: parseCliErrorRate(options.errorRate),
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
        method: parseCliHttpMethod(options.method),
        path: pathArg,
      });

      context.stdout.write(`Removed endpoint ${removed.method} ${removed.path}\n`);
    });
}
