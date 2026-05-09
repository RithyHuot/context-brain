import type { FastifyInstance } from 'fastify';
import { eq, desc, and, count } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { collections, conversations, conversationMessages } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { parsePagination, paginatedResponse } from '../lib/pagination.js';

const uuidSchema = z.string().uuid();

function validateUuid(id: string, field = 'id'): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.validation('Invalid UUID format', [
      { path: field, message: 'Must be a valid UUID' },
    ]);
  }
  return result.data;
}

function validateUuidOrNotFound(id: string, resource: string): string {
  const result = uuidSchema.safeParse(id);
  if (!result.success) {
    throw AppError.notFound(resource, id);
  }
  return result.data;
}

/** Auto-generate a title from the first user message (~50 chars). */
function generateTitle(content: string): string {
  const cleaned = content.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 50) return cleaned;
  // Truncate at word boundary
  const truncated = cleaned.slice(0, 50);
  const lastSpace = truncated.lastIndexOf(' ');
  return (lastSpace > 20 ? truncated.slice(0, lastSpace) : truncated) + '...';
}

export async function conversationsRoutes(app: FastifyInstance): Promise<void> {
  const db = getDb();

  // ── GET /api/conversations ──────────────────────────────────────
  // List conversations (paginated, filterable by collectionId, status)
  app.get('/conversations', async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const { collectionId: rawCollectionId, status } = query as { collectionId?: string; status?: string };
    const { limit, offset } = parsePagination(query);

    const collectionIdFilter =
      typeof rawCollectionId === 'string' && uuidSchema.safeParse(rawCollectionId).success
        ? rawCollectionId
        : undefined;

    const conditions = [];
    if (collectionIdFilter) {
      conditions.push(eq(conversations.collectionId, collectionIdFilter));
    }
    if (status) {
      conditions.push(eq(conversations.status, status));
    }

    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [[{ total }], results] = await Promise.all([
      db.select({ total: count() }).from(conversations).where(where),
      db
        .select()
        .from(conversations)
        .where(where)
        .orderBy(desc(conversations.updatedAt))
        .limit(limit)
        .offset(offset),
    ]);

    return reply.send(paginatedResponse(results, total, limit, offset));
  });

  // ── POST /api/conversations ─────────────────────────────────────
  // Create a new conversation
  app.post('/conversations', async (request, reply) => {
    const { collectionId: rawCollectionId, title } = (request.body ?? {}) as {
      collectionId?: string;
      title?: string;
    };

    if (title !== undefined && (typeof title !== 'string' || title.length > 255)) {
      throw AppError.validation('Invalid title', [
        { path: 'title', message: 'title must be a string with at most 255 characters' },
      ]);
    }

    if (!rawCollectionId) {
      throw AppError.validation('collectionId is required', [
        { path: 'collectionId', message: 'This field is required' },
      ]);
    }

    const collectionId = validateUuid(rawCollectionId, 'collectionId');

    const collection = await db.query.collections.findFirst({
      where: eq(collections.id, collectionId),
    });
    if (!collection) {
      throw AppError.notFound('Collection', collectionId);
    }

    const [created] = await db
      .insert(conversations)
      .values({
        collectionId,
        title: title ?? null,
        status: 'active',
      })
      .returning();

    return reply.code(201).send(created);
  });

  // ── GET /api/conversations/:id ──────────────────────────────────
  // Get conversation details
  app.get('/conversations/:id', async (request, reply) => {
    const { id: rawId } = request.params as { id: string };
    const id = validateUuidOrNotFound(rawId, 'Conversation');

    const conversation = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);

    if (conversation.length === 0) {
      throw AppError.notFound('Conversation', id);
    }

    return reply.send(conversation[0]);
  });

  // ── DELETE /api/conversations/:id ───────────────────────────────
  // Delete conversation and all messages (CASCADE)
  app.delete('/conversations/:id', async (request, reply) => {
    const { id: rawId } = request.params as { id: string };
    const id = validateUuidOrNotFound(rawId, 'Conversation');

    const existing = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
    });

    if (!existing) {
      throw AppError.notFound('Conversation', id);
    }

    // CASCADE deletes messages automatically
    await db.delete(conversations).where(eq(conversations.id, id));

    return reply.code(204).send();
  });

  // ── GET /api/conversations/:id/messages ─────────────────────────
  // List messages (paginated, ordered by createdAt)
  app.get('/conversations/:id/messages', async (request, reply) => {
    const { id: rawId } = request.params as { id: string };
    const id = validateUuidOrNotFound(rawId, 'Conversation');
    const { limit, offset } = parsePagination(request.query as Record<string, unknown>);

    // Verify conversation exists before returning messages
    const existing = await db.query.conversations.findFirst({
      where: eq(conversations.id, id),
    });
    if (!existing) {
      throw AppError.notFound('Conversation', id);
    }

    const [[{ total }], messages] = await Promise.all([
      db
        .select({ total: count() })
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, id)),
      db
        .select()
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, id))
        .orderBy(conversationMessages.createdAt)
        .limit(limit)
        .offset(offset),
    ]);

    return reply.send(paginatedResponse(messages, total, limit, offset));
  });
}

export { generateTitle };
