import type { Redis } from 'ioredis';
import { eq, and, lt } from 'drizzle-orm';
import { logger } from '../lib/logger.js';
import { maintenanceConfig } from '../config.js';
import type { IndexingLock } from '../services/indexing-lock.js';
import { documents } from '../db/schema.js';

export interface OrphanSweepDeps {
  db: any;
  redis: Redis;
  lock: IndexingLock;
}

export async function processOrphanSweep(deps: OrphanSweepDeps): Promise<void> {
  const { db, redis, lock } = deps;

  try {
    await resetStuckDocuments(db);
  } catch (err) {
    logger.error({ err }, 'Orphan sweep: failed to reset stuck documents');
  }

  try {
    await cleanStaleLocks(redis, lock);
  } catch (err) {
    logger.error({ err }, 'Orphan sweep: failed to clean stale locks');
  }
}

async function resetStuckDocuments(db: any): Promise<void> {
  const staleThreshold = new Date(Date.now() - maintenanceConfig.staleProcessingTimeoutMs);

  const stuckDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.status, 'processing'), lt(documents.updatedAt, staleThreshold)))
    .execute();

  if (stuckDocs.length === 0) return;

  logger.info({ count: stuckDocs.length }, 'Orphan sweep: resetting stuck documents to unprocessed');

  for (const doc of stuckDocs) {
    try {
      await db
        .update(documents)
        .set({ status: 'unprocessed', errorMessage: null })
        .where(eq(documents.id, doc.id))
        .execute();

      logger.debug({ documentId: doc.id }, 'Reset stuck document to unprocessed');
    } catch (err) {
      logger.error({ err, documentId: doc.id }, 'Failed to reset stuck document');
    }
  }
}

async function cleanStaleLocks(redis: Redis, lock: IndexingLock): Promise<void> {
  // Use SCAN instead of KEYS to avoid blocking the Redis event loop on large keyspaces.
  let cursor = '0';
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', 'index:lock:*', 'COUNT', 100);
    cursor = nextCursor;

    for (const key of keys) {
      const ttl = await redis.ttl(key);

      if (ttl === -1) {
        const collectionId = key.replace('index:lock:', '');
        logger.warn({ collectionId, key }, 'Orphan sweep: cleaning stale lock');
        await lock.forceRelease(collectionId);
      }
    }
  } while (cursor !== '0');
}
