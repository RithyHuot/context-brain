import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, count, isNotNull, and } from 'drizzle-orm';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { logger } from '../lib/logger.js';
import { AppError } from '../lib/errors.js';
import type { IndexingLock } from '../services/indexing-lock.js';
import type { AppQueues } from '../queues/setup.js';
import { collections, documents, documentChunks } from '../db/schema.js';

const uuidSchema = z.string().uuid();

function validateUuid(id: string): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.validation('Invalid UUID format', [
      { path: 'id', message: 'Must be a valid UUID' },
    ]);
  }
  return result.data;
}

interface IndexingDeps {
  db: any;
  queues: AppQueues;
  redis: Redis;
  lock: IndexingLock;
}

interface CollectionParams {
  id: string;
}

export async function handleTriggerIndex(
  request: FastifyRequest<{ Params: CollectionParams }>,
  reply: FastifyReply,
  deps: IndexingDeps,
): Promise<void> {
  const { id: rawId } = request.params as CollectionParams;
  const id = validateUuid(rawId);
  const { db, queues, lock } = deps;

  const [collection] = await db.select().from(collections).where(eq(collections.id, id)).execute();
  if (!collection) {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: `Collection not found: ${id}` } });
    return;
  }

  const isLocked = await lock.isLocked(id);
  if (isLocked) {
    reply.status(409).send({ error: { code: 'CONFLICT', message: 'Indexing is already in progress for this collection' } });
    return;
  }

  if (!collection.sourcePath) {
    reply.status(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Collection has no sourcePath configured' } });
    return;
  }

  await queues.addDiscoveryJob(id, collection.sourcePath);
  reply.status(202).send({ jobId: `discover-${id}`, message: 'Indexing started' });
}

export async function handleFullReindex(
  request: FastifyRequest<{ Params: CollectionParams }>,
  reply: FastifyReply,
  deps: IndexingDeps,
): Promise<void> {
  const { id: rawId } = request.params as CollectionParams;
  const id = validateUuid(rawId);
  const { db, queues, lock } = deps;

  const [collection] = await db.select().from(collections).where(eq(collections.id, id)).execute();
  if (!collection) {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: `Collection not found: ${id}` } });
    return;
  }

  const isLocked = await lock.isLocked(id);
  if (isLocked) {
    reply.status(409).send({ error: { code: 'CONFLICT', message: 'Indexing is already in progress for this collection' } });
    return;
  }

  if (!collection.sourcePath) {
    reply.status(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Collection has no sourcePath configured' } });
    return;
  }

  await db.update(documents).set({ status: 'unprocessed' }).where(eq(documents.collectionId, id)).execute();
  await queues.addDiscoveryJob(id, collection.sourcePath);
  reply.status(202).send({ jobId: `discover-${id}`, message: 'Full re-index started' });
}

export async function handleCancelIndex(
  request: FastifyRequest<{ Params: CollectionParams }>,
  reply: FastifyReply,
  deps: IndexingDeps,
): Promise<void> {
  const { id: rawId } = request.params as CollectionParams;
  const id = validateUuid(rawId);
  const { redis, lock, queues } = deps;

  const isLocked = await lock.isLocked(id);
  if (!isLocked) {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'No indexing in progress for this collection' } });
    return;
  }

  await redis.set(`index:cancel:${id}`, '1', 'EX', 300);

  let jobsCancelled = 0;
  try {
    const waitingJobs = await (queues.indexing as any).getJobs(['waiting', 'delayed']);
    for (const job of waitingJobs) {
      if (job.data?.collectionId === id) { await job.remove(); jobsCancelled++; }
    }
    const embedJobs = await (queues.documentEmbedding as any).getJobs(['waiting', 'delayed']);
    for (const job of embedJobs) {
      if (job.data?.collectionId === id) { await job.remove(); jobsCancelled++; }
    }
  } catch (err) {
    logger.error({ err, collectionId: id }, 'Error removing queued jobs');
  }

  await lock.forceRelease(id);
  reply.send({ cancelled: true, jobsCancelled });
}

export async function handleIndexStatus(
  request: FastifyRequest<{ Params: CollectionParams }>,
  reply: FastifyReply,
  deps: IndexingDeps,
): Promise<void> {
  const { id: rawId } = request.params as CollectionParams;
  const id = validateUuid(rawId);
  const { db, lock } = deps;

  const [collection] = await db.select().from(collections).where(eq(collections.id, id)).execute();
  if (!collection) {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: `Collection not found: ${id}` } });
    return;
  }

  const isLocked = await lock.isLocked(id);
  const [docs, chunkResult, vectorResult] = await Promise.all([
    db
      .select({ id: documents.id, status: documents.status })
      .from(documents)
      .where(eq(documents.collectionId, id))
      .execute(),
    db
      .select({ count: count() })
      .from(documentChunks)
      .where(eq(documentChunks.collectionId, id))
      .execute(),
    db
      .select({ count: count() })
      .from(documentChunks)
      .where(and(eq(documentChunks.collectionId, id), isNotNull(documentChunks.embedding)))
      .execute(),
  ]);

  const statusCounts = { unprocessed: 0, processing: 0, indexed: 0, error: 0 };
  for (const doc of docs) {
    const s = doc.status as keyof typeof statusCounts;
    if (s in statusCounts) statusCounts[s]++;
  }

  const totalFiles = docs.length;
  const filesProcessed = statusCounts.indexed;
  const failedFiles = statusCounts.error;
  const chunksCreated = Number(chunkResult[0]?.count ?? 0);
  const vectorsCreated = Number(vectorResult[0]?.count ?? 0);

  let status: string;
  if (isLocked || statusCounts.processing > 0) status = 'processing';
  else if (totalFiles === 0) status = 'idle';
  else if (statusCounts.unprocessed > 0) status = 'queued';
  else if (failedFiles === totalFiles && totalFiles > 0) status = 'failed';
  else status = 'completed';

  reply.send({
    collectionId: id,
    status,
    filesDiscovered: totalFiles,
    filesProcessed,
    chunksCreated,
    vectorsCreated,
    failedFiles,
    startedAt: null,
    completedAt: null,
    errors: [],
  });
}

export async function handleDeleteCache(
  request: FastifyRequest<{ Params: CollectionParams }>,
  reply: FastifyReply,
  deps: IndexingDeps,
): Promise<void> {
  const { id: rawId } = request.params as CollectionParams;
  const id = validateUuid(rawId);
  const { db, queues } = deps;

  const [collection] = await db.select().from(collections).where(eq(collections.id, id)).execute();
  if (!collection) {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: `Collection not found: ${id}` } });
    return;
  }

  const config = loadConfig();
  const sqlitePath = join(config.INDEXES_DIR, `${id}.sqlite`);

  try {
    await unlink(sqlitePath);
    logger.info({ sqlitePath }, 'Deleted SQLite index file');
  } catch (err: any) {
    if (err.code !== 'ENOENT') {
      logger.error({ err, sqlitePath }, 'Failed to delete SQLite index file');
    }
  }

  if (collection.sourcePath) {
    await queues.addDiscoveryJob(id, collection.sourcePath);
    return reply.status(202).send({ message: 'Index cache deleted. Full re-index queued.' });
  }

  reply.status(202).send({ message: 'Index cache deleted.' });
}

export async function registerIndexingRoutes(app: FastifyInstance, deps: IndexingDeps): Promise<void> {
  app.post<{ Params: CollectionParams }>('/api/collections/:id/index', async (req, reply) => handleTriggerIndex(req, reply, deps));
  app.post<{ Params: CollectionParams }>('/api/collections/:id/index/full', async (req, reply) => handleFullReindex(req, reply, deps));
  app.post<{ Params: CollectionParams }>('/api/collections/:id/index/cancel', async (req, reply) => handleCancelIndex(req, reply, deps));
  app.get<{ Params: CollectionParams }>('/api/collections/:id/index/status', async (req, reply) => handleIndexStatus(req, reply, deps));
  app.delete<{ Params: CollectionParams }>('/api/collections/:id/index/cache', async (req, reply) => handleDeleteCache(req, reply, deps));
}
