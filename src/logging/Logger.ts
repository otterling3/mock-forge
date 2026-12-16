import fs from 'fs';
import path from 'path';
import pino, { type Logger as PinoInstance } from 'pino';
import pinoPretty from 'pino-pretty';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LoggerOptions {
  level?: LogLevel;
  rootDir?: string;
}

type PinoDestination = ReturnType<typeof pino.destination>;

export class Logger {
  private static instance: Logger | null = null;

  private readonly pino: PinoInstance;
  private readonly fileDestination: PinoDestination;

  private constructor(options: LoggerOptions = {}) {
    let { rootDir, level } = options;

    rootDir = rootDir ?? process.cwd();
    level = level ?? 'info';

    const logDir = path.join(rootDir, 'logs');
    const logFilePath = path.join(logDir, 'log.txt');

    fs.mkdirSync(logDir, { recursive: true });

    this.fileDestination = pino.destination({
      dest: logFilePath,
      sync: false,
    });

    const stream = pinoPretty({
      colorize: true,
      translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
      ignore: 'pid,hostname',
      singleLine: true,
      customColors: 'debug:gray,info:white,warn:yellow,error:red',
      messageFormat: '{msg}',
    });

    this.pino = pino(
      {
        level,
        base: null,
        timestamp: pino.stdTimeFunctions.isoTime,
        formatters: {
          level: (label) => ({ level: label }), // makes it a text instead of log level in numbers 30 -> info.
        },
      },
      pino.multistream([
        { level, stream },
        { level, stream: this.fileDestination },
      ]),
    );
  }

  public static getInstance(options?: LoggerOptions): Logger {
    if (!this.instance) {
      this.instance = new Logger(options);
    }
    return this.instance;
  }

  public debug(message: string, meta?: unknown): void {
    this.log('debug', message, meta);
  }

  public info(message: string, meta?: unknown): void {
    this.log('info', message, meta);
  }

  public warn(message: string, meta?: unknown): void {
    this.log('warn', message, meta);
  }

  public error(message: string, meta?: unknown): void {
    this.log('error', message, meta);
  }

  public close(): void {
    try {
      this.fileDestination.flushSync?.();
    } catch {
      // Destination may still be opening asynchronously; end() flushes once ready.
    }
    this.fileDestination.end?.();
    Logger.instance = null;
  }

  private log(level: LogLevel, message: string, meta?: unknown): void {
    if (meta === undefined) {
      this.pino[level](message);
      return;
    }

    if (meta instanceof Error) {
      this.pino[level]({ err: meta }, message);
      return;
    }

    const payload = typeof meta === 'object' && meta !== null ? meta : { meta };
    this.pino[level](payload, message);
  }
}
