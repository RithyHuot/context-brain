import { Redis, type RedisOptions } from 'ioredis';
import { loadConfig } from '../config.js';
import { logger } from './logger.js';

/** Default options for long-lived BullMQ connections. */
const bullmqDefaults: RedisOptions = {
  maxRetriesPerRequest: null, // Required by BullMQ
  enableReadyCheck: true,
  lazyConnect: false,
};

/**
 * Create an ioredis connection using the configured REDIS_URL.
 * Pass `overrides` to customize options (e.g. health checks use
 * `{ lazyConnect: true, connectTimeout: 3000, maxRetriesPerRequest: 0 }`).
 */
export function createRedisConnection(
  role: string = 'default',
  overrides?: Partial<RedisOptions>,
): Redis {
  const config = loadConfig();

  const redis = new Redis(config.REDIS_URL, {
    ...bullmqDefaults,
    ...overrides,
  });

  redis.on('error', (err) => {
    logger.error({ err, role }, 'Redis connection error');
  });

  redis.on('connect', () => {
    logger.info({ role }, 'Redis connected');
  });

  return redis;
}

let _redis: Redis | null = null;

/**
 * Singleton Redis connection for publish/subscribe and general use.
 * Distinct from BullMQ worker connections (which use createRedisConnection).
 */
export function getRedis(): Redis {
  if (_redis) return _redis;
  _redis = createRedisConnection('singleton');
  return _redis;
}

export function resetRedis(): void {
  _redis?.disconnect();
  _redis = null;
}
