import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { eq, and, count } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { getDb } from '../db/index.js';
import { collections, documents, documentChunks } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { parsePagination, paginatedResponse } from '../lib/pagination.js';

export type AddChunkJob = (documentId: string, collectionId: string) => Promise<void>;

export interface DocumentsRoutesOptions {
  addChunkJob?: AddChunkJob;
}

const uuidSchema = z.string().uuid();

const createDocumentSchema = z.object({
  name: z.string().min(1).max(500),
  content: z.string().min(1),
  mimeType: z.string().min(1).max(100),
  documentType: z
    .enum(['code', 'markdown', 'pdf', 'text', 'other'])
    .optional(),
  source: z.string().max(255).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const updateDocumentSchema = z.object({
  name: z.string().min(1).max(500).optional(),
  content: z.string().min(1).optional(),
  mimeType: z.string().min(1).max(100).optional(),
  documentType: z
    .enum(['code', 'markdown', 'pdf', 'text', 'other'])
    .optional(),
  source: z.string().max(255).nullable().optional(),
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

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function documentsRoutes(
  app: FastifyInstance,
  opts: DocumentsRoutesOptions = {},
): Promise<void> {
  const db = getDb();
  const { addChunkJob } = opts;

  async function enqueueChunkJob(documentId: string, collectionId: string): Promise<void> {
    if (!addChunkJob) {
      logger.warn(
        { documentId, collectionId },
        'Document created/updated but no chunk job enqueued — addChunkJob not wired. Document will remain unprocessed.',
      );
      return;
    }
    await addChunkJob(documentId, collectionId);
  }

  // ── Collection-scoped routes: /api/collections/:id/documents ──────────────

  // POST /api/collections/:id/documents — create document
  app.post(
    '/collections/:id/documents',
    async (request, reply) => {
      const { id: collectionId } = request.params as { id: string };
      const validCollectionId = validateUuid(collectionId);

      // Verify collection exists
      const [collection] = await db
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.id, validCollectionId))
        .limit(1);

      if (!collection) {
        throw AppError.notFound('Collection', validCollectionId);
      }

      const parseResult = createDocumentSchema.safeParse(request.body);
      if (!parseResult.success) {
        throw AppError.validation(
          'Invalid request body',
          parseResult.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        );
      }

      const data = parseResult.data;
      const contentHash = sha256(data.content);

      const [created] = await db
        .insert(documents)
        .values({
          collectionId: validCollectionId,
          name: data.name,
          mimeType: data.mimeType,
          content: data.content,
          documentType: data.documentType ?? 'other',
          source: data.source ?? null,
          metadata: data.metadata ?? null,
          contentHash,
          status: 'unprocessed',
        })
        .returning();

      await enqueueChunkJob(created.id, validCollectionId);

      return reply.status(201).send(created);
    },
  );

  // GET /api/collections/:id/documents — list documents in collection
  app.get(
    '/collections/:id/documents',
    async (request, reply) => {
      const { id: collectionId } = request.params as { id: string };
      const validCollectionId = validateUuid(collectionId);

      // Verify collection exists
      const [collection] = await db
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.id, validCollectionId))
        .limit(1);

      if (!collection) {
        throw AppError.notFound('Collection', validCollectionId);
      }

      const qs = request.query as Record<string, unknown>;
      const { limit, offset } = parsePagination(qs);
      const statusFilter = qs.status as string | undefined;
      const typeFilter = qs.documentType as string | undefined;

      const conditions = [eq(documents.collectionId, validCollectionId)];
      if (statusFilter) conditions.push(eq(documents.status, statusFilter));
      if (typeFilter) conditions.push(eq(documents.documentType, typeFilter));
      const where = and(...conditions)!;

      const [items, totalResult] = await Promise.all([
        db.select().from(documents).where(where).orderBy(documents.createdAt).limit(limit).offset(offset),
        db.select({ count: count() }).from(documents).where(where),
      ]);

      const total = Number(totalResult[0]?.count ?? 0);
      return reply.send(paginatedResponse(items, total, limit, offset));
    },
  );

  // ── Document-scoped routes: /api/documents/:id ────────────────────────────

  // GET /api/documents/:id — get document by ID
  app.get('/documents/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const [document] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, validId))
      .limit(1);

    if (!document) {
      throw AppError.notFound('Document', validId);
    }

    return reply.send(document);
  });

  // PATCH /api/documents/:id — update document
  app.patch('/documents/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const parseResult = updateDocumentSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw AppError.validation(
        'Invalid request body',
        parseResult.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      );
    }

    const data = parseResult.data;

    const updateFields: Record<string, unknown> = {
      updatedAt: new Date(),
    };
    if (data.name !== undefined) updateFields.name = data.name;
    if (data.content !== undefined) {
      updateFields.content = data.content;
      updateFields.contentHash = sha256(data.content);
      updateFields.status = 'unprocessed';
    }
    if (data.mimeType !== undefined) updateFields.mimeType = data.mimeType;
    if (data.documentType !== undefined) updateFields.documentType = data.documentType;
    if (data.source !== undefined) updateFields.source = data.source;
    if (data.metadata !== undefined) updateFields.metadata = data.metadata;

    const [updated] = await db
      .update(documents)
      .set(updateFields)
      .where(eq(documents.id, validId))
      .returning();

    if (!updated) {
      throw AppError.notFound('Document', validId);
    }

    if (data.content !== undefined) {
      await enqueueChunkJob(updated.id, updated.collectionId);
    }

    return reply.send(updated);
  });

  // DELETE /api/documents/:id — delete document
  app.delete('/documents/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const [deleted] = await db
      .delete(documents)
      .where(eq(documents.id, validId))
      .returning({ id: documents.id });

    if (!deleted) {
      throw AppError.notFound('Document', validId);
    }

    return reply.status(204).send();
  });

  // GET /api/documents/:id/chunks — get document chunks
  app.get('/documents/:id/chunks', async (request, reply) => {
    const { id } = request.params as { id: string };
    const validId = validateUuid(id);

    const [document] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.id, validId))
      .limit(1);

    if (!document) {
      throw AppError.notFound('Document', validId);
    }

    const { limit, offset } = parsePagination(
      request.query as Record<string, unknown>,
    );

    const [items, totalResult] = await Promise.all([
      db
        .select()
        .from(documentChunks)
        .where(eq(documentChunks.documentId, validId))
        .orderBy(documentChunks.chunkIndex)
        .limit(limit)
        .offset(offset),
      db
        .select({ count: count() })
        .from(documentChunks)
        .where(eq(documentChunks.documentId, validId)),
    ]);

    const total = totalResult[0]?.count ?? 0;
    return reply.send(paginatedResponse(items, total, limit, offset));
  });
}
