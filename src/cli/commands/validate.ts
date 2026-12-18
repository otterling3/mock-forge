import type { Command } from 'commander';
import { ValidationReportError } from '../../services/ProjectValidator.js';
import type { CliContext } from '../types.js';

/**
 * Registers the `validate` command to check environment config, PostgreSQL migrations, and persisted Endpoint invariants.
 */
export function registerValidateCommand(program: Command, context: CliContext): void {
  program
    .command('validate')
    .description('Validate environment configuration, database migrations, and endpoint schemas')
    .action(async () => {
      const report = await context.projectValidator.validate({
        cwd: context.cwd,
        validateEnv: () => context.validateEnv(),
      });

      for (const warning of report.warnings) {
        context.logger.warn(warning);
        context.stdout.write(`Warning: ${warning}\n`);
      }

      if (!report.ok) {
        throw new ValidationReportError(report);
      }

      context.logger.info('Validation passed', { endpointCount: report.endpointCount });
      context.stdout.write(
        `Validation passed: environment, PostgreSQL connectivity, migrations, and ${report.endpointCount} endpoint(s) are valid.\n`,
      );
    });
}
