#!/usr/bin/env node
import { runCli } from '../cli/program.js';
import { formatErrorMessage } from '../domain/errors.js';
import { Logger } from '../logging/Logger.js';

async function main(): Promise<void> {
  try {
    const result = await runCli(process.argv.slice(2));
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`Error: ${formatErrorMessage(error)}\n`);
    process.exitCode = 1;
  } finally {
    try {
      Logger.closeIfInitialized();
    } catch (error) {
      process.stderr.write(`Error: ${formatErrorMessage(error)}\n`);
      process.exitCode = 1;
    }
  }
}

void main();
