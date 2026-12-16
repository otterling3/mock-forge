import type { Command } from 'commander';
import { MockForgeError } from '../../domain/errors.js';
import { responseBodyJsonSchema, responseStatusSchema } from '../../domain/schemas.js';
import {
  isInteractiveSession,
  promptEndpointPath,
  promptHttpMethod,
  zodPromptValidator,
} from '../prompts/cliPrompts.js';
import type { CliContext } from '../types.js';

interface ResponseSetOptions {
  method?: string;
  status?: string;
  body?: string;
  interactive?: boolean;
}

interface ResponseClearOptions {
  method?: string;
}

/**
 * Registers the `response` command group (`response set`, `response clear`) on the CLI program.
 */
export function registerResponseCommands(program: Command, context: CliContext): void {
  const responseCommand = program
    .command('response')
    .description('Manage deterministic Response Overrides on mock endpoints');

  responseCommand
    .command('set [path]')
    .description('Set a deterministic Response Override on an endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('-s, --status <code>', 'HTTP response status code (100-599)')
    .option('-b, --body <json>', 'JSON response body')
    .option('--no-interactive', 'Disable interactive prompts')
    .action(async (pathArg: string | undefined, options: ResponseSetOptions, command: Command) => {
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

      const resolvedStatus =
        options.status !== undefined
          ? options.status
          : interactive
            ? await context.promptAdapter.input({
                message: 'Response HTTP status code (100-599):',
                default: '200',
                validate: zodPromptValidator(responseStatusSchema),
              })
            : undefined;

      const rawBody =
        options.body !== undefined
          ? options.body
          : interactive
            ? await context.promptAdapter.input({
                message: 'JSON response body:',
                default: '{}',
                validate: zodPromptValidator(responseBodyJsonSchema),
              })
            : undefined;

      const parsedBody = rawBody !== undefined ? responseBodyJsonSchema.parse(rawBody) : undefined;

      const updated = await context.getService().setResponseOverride({
        method: resolvedMethod,
        path: resolvedPath,
        status: resolvedStatus,
        body: parsedBody,
      });

      const override = updated.responseOverride;
      context.stdout.write(
        `Set response override on ${updated.method} ${updated.path} (${override?.status} ${JSON.stringify(override?.body)})\n`,
      );
    });

  responseCommand
    .command('clear [path]')
    .description('Clear an active Response Override from an endpoint')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .action(async (pathArg: string | undefined, options: ResponseClearOptions) => {
      if (pathArg === undefined) {
        throw new MockForgeError('VALIDATION_ERROR', 'Endpoint path is required');
      }

      const updated = await context.getService().clearResponseOverride({
        method: options.method,
        path: pathArg,
      });

      context.stdout.write(`Cleared response override on ${updated.method} ${updated.path}\n`);
    });
}
