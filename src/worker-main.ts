/**
 * Worker process entry point.
 *
 * Run with: pnpm worker
 *
 * Starts all three BullMQ workers (indexing, document-embedding, maintenance)
 * and registers graceful shutdown handlers for SIGTERM and SIGINT.
 */
import 'dotenv/config';
import { getRedis } from './lib/redis.js';
import { getDb, closeDb } from './db/index.js';
import { createWorkers } from './worker.js';
import { logger } from './lib/logger.js';

async function main(): Promise<void> {
  const redis = getRedis();
  const db = getDb();

  const workers = createWorkers(redis, db);

  logger.info('Worker process started (indexing, document-embedding, maintenance)');

  async function shutdown(signal: string): Promise<void> {
    logger.info({ signal }, 'Shutting down worker process...');
    await workers.closeAll();
    await closeDb();
    redis.disconnect();
    logger.info('Worker process stopped');
    process.exit(0);
  }

  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
}

main().catch((err) => {
  logger.error({ err }, 'Worker startup failed');
  process.exit(1);
});
