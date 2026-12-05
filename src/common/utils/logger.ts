type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levels: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function configuredLevel(): LogLevel {
  const fromEnv = process.env.LOG_LEVEL;
  if (fromEnv === 'debug' || fromEnv === 'info' || fromEnv === 'warn' || fromEnv === 'error') {
    return fromEnv;
  }
  // Tests stay quiet unless something is actually wrong.
  return process.env.NODE_ENV === 'test' ? 'error' : 'info';
}

function write(level: LogLevel, message: string, meta?: unknown): void {
  if (levels[level] < levels[configuredLevel()]) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}`;
  if (meta === undefined) {
    console[level === 'debug' ? 'log' : level](line);
  } else {
    console[level === 'debug' ? 'log' : level](line, meta);
  }
}

/** Minimal dependency-free logger; swap it for pino/winston in a bigger app. */
export const logger = {
  debug: (message: string, meta?: unknown): void => write('debug', message, meta),
  info: (message: string, meta?: unknown): void => write('info', message, meta),
  warn: (message: string, meta?: unknown): void => write('warn', message, meta),
  error: (message: string, meta?: unknown): void => write('error', message, meta),
};
