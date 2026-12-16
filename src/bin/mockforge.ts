#!/usr/bin/env node
import { runCli } from '../cli/program.js';
import { Logger } from '../logging/Logger.js';

void runCli(process.argv.slice(2)).then((result) => {
  process.exitCode = result.exitCode;
  Logger.getInstance().close();
});
