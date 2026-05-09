import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, count } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { collections, documents, documentChunks } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { parsePagination, paginatedResponse } from '../lib/pagination.js';
import { getRedis } from '../lib/redis.js';
import { IndexingLock } from '../services/indexing-lock.js';

const uuidSchema = z.string().uuid();

const createCollectionSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  embeddingProvider: z.string().max(100).optional(),
  embeddingModel: z.string().max(100).optional(),
  embeddingDimensions: z.number().int().positive().optional(),
  sourcePath: z.string().max(500).optional(),
  chunkingConfig: z
    .object({
      strategy: z.enum(['recursive', 'paragraph', 'markdown', 'code']),
      maxChunkSize: z.number().int().positive(),
      overlap: z.number().int().min(0),
      summarizeChunks: z.boolean(),
    })
    .optional(),
  metadata: z.record(z.unknown()).optional(),
});

const updateCollectionSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().nullable().optional(),
  embeddingProvider: z.string().max(100).optional(),
  embeddingModel: z.string().max(100).optional(),
  embeddingDimensions: z.number().int().positive().optional(),
  sourcePath: z.string().max(500).nullable().optional(),
  chunkingConfig: z
    .object({
      strategy: z.enum(['recursive', 'paragraph', 'markdown', 'code']),
      maxChunkSize: z.number().int().positive(),
      overlap: z.number().int().min(0),
      summarizeChunks: z.boolean(),
    })
    .optional(),
  metadata: z.record(z.unknown()).nullable().optional(),
});

function validateUuid(id: string): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.validation('Invalid UUID format', [
      { path: 'id', message: 'Must be a valid UUID' },
    ]);
  }
  return result.data;
}

export async function collectionsRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  // GET /api/collections — list all collections
  app.get('/', async (request, reply) => {
    const { limit, offset } = parsePagination(
      request.query as Record<string, unknown>,
    );

    const [items, totalResult] = await Promise.all([
      db
        .select()
        .from(collections)
        .orderBy(collections.createdAt)
        .limit(limit)
        .offset(offset),
      db.select({ count: count() }).from(collections),
    ]);

    const total = totalResult[0]?.count ?? 0;
    return reply.send(paginatedResponse(items, total, limit, offset));
  });

  // POST /api/collections — create collection
  app.post('/', async (request, reply) => {
    const parseResult = createCollectionSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw AppError.validation('Invalid request body', parseResult.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })));
    }

    const data = parseResult.data;

    if (data.embeddingDimensions !== undefined && data.embeddingDimensions !== 768) {
      throw AppError.validation(
        'embeddingDimensions must be 768. Changing embedding dimensions requires a schema migration — all collections on this server use the same vector dimension.',
        [{ path: 'embeddingDimensions', message: 'Must be 768' }],
      );
    }

    const [created] = await db
      .insert(collections)
      .values({
        name: data.name,
        description: data.description ?? null,
        embeddingProvider: data.embeddingProvider ?? 'ollama',
        embeddingModel: data.embeddingModel ?? 'nomic-embed-text-v2-moe',
        embeddingDimensions: data.embeddingDimensions ?? 768,
        chunkingConfig: data.chunkingConfig ?? {
          strategy: 'markdown',
          maxChunkSize: 1500,
          overlap: 200,
          summarizeChunks: true,
        },
        sourcePath: data.sourcePath ?? null,
        metadata: data.metadata ?? null,
      })
      .returning();

    return reply.status(201).send(created);
  });

  // GET /api/collections/:id — get collection by ID
  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const [collection] = await db
      .select()
      .from(collections)
      .where(eq(collections.id, validId))
      .limit(1);

    if (!collection) {
      throw AppError.notFound('Collection', validId);
    }

    return reply.send(collection);
  });

  // PUT /api/collections/:id — update collection
  app.put('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const parseResult = updateCollectionSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw AppError.validation('Invalid request body', parseResult.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })));
    }

    const data = parseResult.data;

    if (data.embeddingDimensions !== undefined && data.embeddingDimensions !== 768) {
      throw AppError.validation(
        'embeddingDimensions must be 768. Changing embedding dimensions requires a schema migration — all collections on this server use the same vector dimension.',
        [{ path: 'embeddingDimensions', message: 'Must be 768' }],
      );
    }

    // Fetch current state so we can detect re-index-triggering changes.
    const [existing] = await db
      .select()
      .from(collections)
      .where(eq(collections.id, validId))
      .limit(1);

    if (!existing) {
      throw AppError.notFound('Collection', validId);
    }

    // Build update object, only including fields that were provided
    const updateFields: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (data.name !== undefined) updateFields.name = data.name;
    if (data.description !== undefined) updateFields.description = data.description;
    if (data.embeddingProvider !== undefined) updateFields.embeddingProvider = data.embeddingProvider;
    if (data.embeddingModel !== undefined) updateFields.embeddingModel = data.embeddingModel;
    if (data.embeddingDimensions !== undefined) updateFields.embeddingDimensions = data.embeddingDimensions;
    if (data.sourcePath !== undefined) updateFields.sourcePath = data.sourcePath;
    if (data.chunkingConfig !== undefined) updateFields.chunkingConfig = data.chunkingConfig;
    if (data.metadata !== undefined) updateFields.metadata = data.metadata;

    // Detect re-index-triggering changes before entering the transaction.
    const cfg = existing.chunkingConfig;
    const existingStrategy =
      cfg !== null && typeof cfg === 'object' && !Array.isArray(cfg) && 'strategy' in cfg
        ? String((cfg as Record<string, unknown>).strategy)
        : undefined;
    const modelChanged = data.embeddingModel !== undefined && data.embeddingModel !== existing.embeddingModel;
    const strategyChanged = data.chunkingConfig?.strategy !== undefined && data.chunkingConfig.strategy !== existingStrategy;

    // If model or strategy is changing, reject the request while indexing is active
    // to avoid resetting documents that are currently being processed.
    if (modelChanged || strategyChanged) {
      const redis = getRedis();
      const lock = new IndexingLock(redis);
      const isLocked = await lock.isLocked(validId);
      if (isLocked) {
        throw AppError.conflict(
          `Cannot update embedding model or chunking strategy while indexing is in progress for collection ${validId}. Cancel the indexing job first.`,
        );
      }
    }

    // Atomically update the collection and reset documents when needed.
    const { updated, reindexRequired } = await db.transaction(async (tx) => {
      const [txUpdated] = await tx
        .update(collections)
        .set(updateFields)
        .where(eq(collections.id, validId))
        .returning();

      if (!txUpdated) {
        throw AppError.notFound('Collection', validId);
      }

      // When the embedding model or chunking strategy changes, all existing document
      // chunks are stale (wrong embedding space or wrong chunk boundaries). Reset
      // documents to 'unprocessed' so the next indexing run rebuilds them.
      // The caller should follow up with POST /api/collections/:id/index/full.
      if (modelChanged || strategyChanged) {
        await tx
          .update(documents)
          .set({ status: 'unprocessed', updatedAt: new Date() })
          .where(eq(documents.collectionId, validId));
        logger.info({ collectionId: validId, modelChanged, strategyChanged }, 'Collection settings changed — documents reset to unprocessed');
      }

      return { updated: txUpdated, reindexRequired: modelChanged || strategyChanged };
    });

    return reply.send({ ...updated, reindexRequired });
  });

  // DELETE /api/collections/:id — delete collection (cascade)
  // ?force=true signals workers to stop (cancel flag + lock release) before deleting.
  // Without ?force=true the delete still proceeds; active workers will fail naturally
  // when they find the collection is gone.
  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const force = (request.query as Record<string, string>).force === 'true';

    if (force) {
      // Best-effort: signal workers to stop and release the indexing lock.
      // Uses the singleton Redis connection — no extra TCP connection per request.
      try {
        const redis = getRedis();
        await redis.set(`index:cancel:${validId}`, '1', 'EX', 300);
        const lock = new IndexingLock(redis);
        await lock.forceRelease(validId);
        logger.info({ collectionId: validId }, 'Force delete: cancel flag set and lock released');
      } catch (err) {
        logger.warn({ err, collectionId: validId }, 'Force delete: cleanup failed (best-effort); proceeding with delete');
      }
    }

    const [deleted] = await db
      .delete(collections)
      .where(eq(collections.id, validId))
      .returning({ id: collections.id });

    if (!deleted) {
      throw AppError.notFound('Collection', validId);
    }

    return reply.status(204).send();
  });

  // GET /api/collections/:id/stats — collection statistics
  app.get('/:id/stats', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const [collection] = await db
      .select()
      .from(collections)
      .where(eq(collections.id, validId))
      .limit(1);

    if (!collection) {
      throw AppError.notFound('Collection', validId);
    }

    const [docCount] = await db
      .select({ count: count() })
      .from(documents)
      .where(eq(documents.collectionId, validId));

    const [chunkCount] = await db
      .select({ count: count() })
      .from(documentChunks)
      .where(eq(documentChunks.collectionId, validId));

    return reply.send({
      totalDocuments: docCount?.count ?? 0,
      totalChunks: chunkCount?.count ?? 0,
      lastSyncedAt: collection.lastSyncedAt ?? null,
    });
  });
}