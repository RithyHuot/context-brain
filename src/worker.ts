import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { queueConfig, workerConfig, loadConfig, maintenanceConfig } from './config.js';
import { logger } from './lib/logger.js';
import { processDiscoveryJob } from './queues/discovery.job.js';
import { processOrphanSweep } from './queues/maintenance.job.js';
import { IndexingLock } from './services/indexing-lock.js';
import { SqliteIndex } from './ingestion/sqlite-index.js';
import { createQueues } from './queues/setup.js';
import { createEmbedWorker } from './workers/embed-worker.js';

const ORPHAN_SWEEP_JOB_NAME = 'orphan-sweep';

export interface WorkerInstances {
  indexing: Worker;
  embedding: Worker;
  maintenance: Worker;
  closeAll: () => Promise<void>;
}

export function createWorkers(
  connection: Redis,
  db: any,
): WorkerInstances {
  const lock = new IndexingLock(connection);
  const queues = createQueues(connection);
  const config = loadConfig();

  // SQLite index cache (per collection) — used by the discovery job for SQLite
  // pre-indexing of code structure. The document-embedding queue is handled
  // by the embed worker (processEmbedJob) which does chunking + embedding + pgvector.
  const sqliteIndexCache = new Map<string, SqliteIndex>();

  function getSqliteIndex(collectionId: string): SqliteIndex {
    const cached = sqliteIndexCache.get(collectionId);
    if (cached) return cached;

    const idx = new SqliteIndex(config.INDEXES_DIR, collectionId);
    idx.initialize();
    sqliteIndexCache.set(collectionId, idx);
    return idx;
  }

  // ── Indexing Worker (discovery queue) ───────────────
  const indexing = new Worker(
    queueConfig.indexing.name,
    async (job) => {
      logger.info({ jobId: job.id, collectionId: job.data.collectionId }, 'Processing discovery job');
      await processDiscoveryJob(job.data, {
        db,
        queues,
        redis: connection,
        lock,
        getSqliteIndex,
      });
    },
    {
      connection,
      concurrency: queueConfig.indexing.concurrency,
      lockDuration: workerConfig.lockDuration,
      stalledInterval: workerConfig.stalledInterval,
      maxStalledCount: workerConfig.maxStalledCount,
    },
  );

  indexing.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Discovery job failed');
  });

  indexing.on('completed', (job) => {
    logger.info({ jobId: job.id }, 'Discovery job completed');
  });

  // ── Embed Worker (document-embedding queue) ─────────
  // Handles chunking + summarization + embedding + pgvector writes.
  const embedding = createEmbedWorker({
    concurrency: queueConfig.documentEmbedding.concurrency,
  });

  // ── Maintenance Worker ──────────────────────────────
  const maintenance = new Worker(
    queueConfig.maintenance.name,
    async () => {
      logger.debug('Running orphan sweep');
      await processOrphanSweep({ db, redis: connection, lock });
    },
    {
      connection,
      concurrency: queueConfig.maintenance.concurrency,
    },
  );

  maintenance.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Maintenance job failed');
  });

  // Schedule the repeating orphan-sweep. BullMQ dedupes repeatable jobs by the
  // combination of (name, repeat options), so re-calling `.add` on every worker
  // start is idempotent — it won't multiply into many parallel schedules.
  queues.maintenance
    .add(
      ORPHAN_SWEEP_JOB_NAME,
      {},
      { repeat: { every: maintenanceConfig.orphanSweepIntervalMs } },
    )
    .then(() => {
      logger.info(
        { intervalMs: maintenanceConfig.orphanSweepIntervalMs },
        'Scheduled repeating orphan-sweep maintenance job',
      );
    })
    .catch((err) => {
      logger.error({ err }, 'Failed to schedule orphan-sweep maintenance job');
    });

  // ── Lifecycle ───────────────────────────────────────
  async function closeAll(): Promise<void> {
    logger.info('Shutting down workers...');

    for (const idx of sqliteIndexCache.values()) {
      idx.close();
    }
    sqliteIndexCache.clear();

    await Promise.all([
      indexing.close(),
      embedding.close(),
      maintenance.close(),
    ]);

    await queues.closeAll();
    logger.info('All workers shut down');
  }

  return { indexing, embedding, maintenance, closeAll };
}
