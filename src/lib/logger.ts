import pino from 'pino';

const VALID_LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error', 'fatal']);

function resolveLogLevel(): string {
  const raw = process.env.LOG_LEVEL;
  return raw && VALID_LOG_LEVELS.has(raw) ? raw : 'info';
}

let _logger: ReturnType<typeof pino> | null = null;

/**
 * Lazily-initialized Pino logger.
 *
 * Reads LOG_LEVEL directly from process.env rather than via loadConfig() so
 * the logger is usable in MCP worker child processes, whose env strips
 * DATABASE_URL / REDIS_URL (see src/mcp/pool/pool-slot.ts#buildMcpWorkerEnv).
 * loadConfig() requires those fields and would throw on first logger use.
 */
export const logger = new Proxy({} as ReturnType<typeof pino>, {
  get(_target, prop) {
    if (!_logger) {
      _logger = pino({
        level: resolveLogLevel(),
        transport:
          process.env.NODE_ENV === 'development'
            ? { target: 'pino-pretty', options: { colorize: true } }
            : undefined,
      });
    }
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument -- proxy forwarding
    const value = Reflect.get(_logger, prop);
    if (typeof value === 'function') {
      return value.bind(_logger);
    }
    return value;
  },
});

export type Logger = ReturnType<typeof pino>;

/** Reset the logger singleton (for tests). */
export function resetLogger(): void {
  _logger = null;
}