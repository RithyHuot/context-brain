import 'dotenv/config';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { getDb } from './db/index.js';
import { createRedisConnection } from './lib/redis.js';
import { createQueues } from './queues/setup.js';
import { IndexingLock } from './services/indexing-lock.js';
import { registerIndexingRoutes } from './routes/indexing.routes.js';
import { registerSSERoutes } from './routes/sse.routes.js';
import { setupMcpPool } from './mcp/index.js';
import { setupMcpGateway } from './mcp/gateway/index.js';

async function main(): Promise<void> {
  const config = loadConfig();

  // Create Redis + queues up front so documentsRoutes (registered inside buildApp)
  // can enqueue chunk jobs on document create/update.
  const redis = createRedisConnection('api');
  const queues = createQueues(redis);

  const app = await buildApp({
    logger: {
      level: config.LOG_LEVEL,
    },
    addChunkJob: queues.addChunkJob,
  });

  // Wire up routes that require external service connections (Redis, BullMQ).
  // These are registered here rather than in buildApp() to keep buildApp() testable
  // without requiring a Redis connection.
  const indexingDeps = {
    db: getDb(),
    queues,
    redis,
    lock: new IndexingLock(redis),
  };
  await registerIndexingRoutes(app, indexingDeps);
  await registerSSERoutes(app, () => createRedisConnection('sse-subscriber'));
  const mcpPool = await setupMcpPool(app);
  await setupMcpGateway(app, mcpPool);

  try {
    await app.listen({ port: config.PORT, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }

  // Graceful shutdown
  const shutdown = async () => {
    app.log.info('Shutting down...');
    await app.close();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
