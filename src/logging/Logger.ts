import fs from 'node:fs';
import path from 'node:path';
import pino, { type Logger as PinoInstance } from 'pino';
import pinoPretty from 'pino-pretty';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppLogger {
  debug(message: string, meta?: unknown): void;
  info(message: string, meta?: unknown): void;
  warn(message: string, meta?: unknown): void;
  error(message: string, meta?: unknown): void;
}

export interface LoggerStreamEntry {
  level?: LogLevel;
  stream: pino.DestinationStream;
}

export interface LoggerOptions {
  level?: LogLevel;
  rootDir?: string;
  streams?: readonly LoggerStreamEntry[];
}

type PinoDestination = ReturnType<typeof pino.destination>;

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveRootLogLevel(
  defaultLevel: LogLevel,
  entries: readonly pino.StreamEntry<LogLevel>[],
): LogLevel {
  let resolved = defaultLevel;
  for (const entry of entries) {
    const entryLevel = entry.level ?? defaultLevel;
    if (LOG_LEVEL_PRIORITY[entryLevel] < LOG_LEVEL_PRIORITY[resolved]) {
      resolved = entryLevel;
    }
  }
  return resolved;
}

function createPinoInstance(
  level: LogLevel,
  streams: readonly pino.StreamEntry<LogLevel>[],
): PinoInstance {
  return pino(
    {
      level,
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }), // makes it a text instead of log level in numbers 30 -> info.
      },
    },
    pino.multistream([...streams]),
  );
}

export class Logger implements AppLogger {
  private static instance: Logger | null = null;

  private readonly pino: PinoInstance;
  private readonly fileDestination: PinoDestination | null;

  private constructor(options: LoggerOptions = {}) {
    const rootDir = options.rootDir ?? process.cwd();
    const level = options.level ?? 'info';

    if (options.streams !== undefined) {
      this.fileDestination = null;
      if (options.streams.length === 0) {
        this.pino = pino({ enabled: false });
        return;
      }

      const streams: pino.StreamEntry<LogLevel>[] = options.streams.map((entry) => ({
        level: entry.level ?? level,
        stream: entry.stream,
      }));

      this.pino = createPinoInstance(resolveRootLogLevel(level, streams), streams);
      return;
    }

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

    this.pino = createPinoInstance(level, [
      { level, stream },
      { level, stream: this.fileDestination },
    ]);
  }

  public static getInstance(options?: LoggerOptions): Logger {
    if (!this.instance) {
      this.instance = new Logger(options);
    }
    return this.instance;
  }

  public static isInitialized(): boolean {
    return this.instance !== null;
  }

  public static closeIfInitialized(): void {
    this.instance?.close();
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
    if (this.fileDestination !== null) {
      try {
        this.fileDestination.flushSync?.();
      } catch {
        // Destination may still be opening asynchronously; end() flushes once ready.
      }
      this.fileDestination.end?.();
    }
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

/**
 * Returns an AppLogger proxy that defers initializing the Logger singleton until a log call is emitted.
 */
export function createLazyLogger(options?: LoggerOptions): AppLogger {
  const emit = (level: LogLevel, message: string, meta?: unknown): void => {
    Logger.getInstance(options)[level](message, meta);
  };

  return {
    debug(message, meta) {
      emit('debug', message, meta);
    },
    info(message, meta) {
      emit('info', message, meta);
    },
    warn(message, meta) {
      emit('warn', message, meta);
    },
    error(message, meta) {
      emit('error', message, meta);
    },
  };
}
