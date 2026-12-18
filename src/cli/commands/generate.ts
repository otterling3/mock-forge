import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import { MockForgeError } from '../../domain/errors.js';
import { parseCliHttpMethod } from '../parseCliInputs.js';
import type { CliContext } from '../types.js';

interface GenerateCommandOptions {
  out?: string;
  endpoint?: string;
  method?: string;
}

/**
 * Registers the `generate` command for exporting synthetic Records to formatted JSON.
 */
export function registerGenerateCommand(program: Command, context: CliContext): void {
  program
    .command('generate')
    .description('Generate and export synthetic records for mock endpoints to JSON')
    .option('-o, --out <path>', 'Output JSON file path', 'data.json')
    .option('-e, --endpoint <path>', 'Filter export to a specific endpoint path')
    .option('-m, --method <method>', 'Filter export to a specific HTTP method')
    .action(async (options: GenerateCommandOptions) => {
      const rawOut = options.out ?? 'data.json';
      if (rawOut.trim().length === 0) {
        throw new MockForgeError('VALIDATION_ERROR', 'Output path must not be empty');
      }

      const dataset = await context.getService().generateDataset({
        endpoint: options.endpoint,
        method: parseCliHttpMethod(options.method),
      });

      const outputPath = path.resolve(context.cwd, rawOut);
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.writeFile(outputPath, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');

      const keys = Object.keys(dataset);
      const totalRecords = keys.reduce((sum, key) => sum + (dataset[key]?.length ?? 0), 0);
      context.stdout.write(
        `Exported ${totalRecords} record(s) across ${keys.length} endpoint(s) to ${outputPath}\n`,
      );
    });
}
