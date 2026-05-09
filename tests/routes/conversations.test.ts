import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../helpers/setup.js';
import { getDb, closeDb, resetDb } from '../../src/db/index.js';
import { resetConfig } from '../../src/config.js';
import { resetPipeline } from '../../src/routes/collection-pipeline.js';
import {
  collections,
  conversations,
  conversationMessages,
} from '../../src/db/schema.js';
import { eq } from 'drizzle-orm';

const TEST_DB_URL =
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@localhost:54320/context_brain_test';

const TEST_REDIS_URL =
  process.env.REDIS_URL ?? 'redis://localhost:56379';

describe('Conversations CRUD', () => {
  let app: FastifyInstance;
  let collectionId: string;
  let conversationId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.REDIS_URL = TEST_REDIS_URL;
    app = await createTestApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await closeDb();
    resetDb();
    resetConfig();
    resetPipeline();
  });

  beforeEach(async () => {
    const db = getDb(TEST_DB_URL);
    await db.delete(conversationMessages);
    await db.delete(conversations);
    await db.delete(collections);

    const [col] = await db
      .insert(collections)
      .values({ name: 'Test Collection' })
      .returning();
    collectionId = col.id;
  });

  describe('POST /api/conversations', () => {
    it('creates a conversation with required collectionId', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: {
          collectionId,
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.id).toBeDefined();
      expect(body.collectionId).toBe(collectionId);
      expect(body.status).toBe('active');
      expect(body.title).toBeNull();
    });

    it('creates a conversation with a custom title', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: {
          collectionId,
          title: 'Debugging Auth System',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.title).toBe('Debugging Auth System');
    });

    it('returns 400 when collectionId is missing', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: {
          title: 'No Collection',
        },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 400 for invalid collectionId UUID', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: { collectionId: 'not-a-uuid' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns 404 when collection does not exist', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: { collectionId: '00000000-0000-0000-0000-000000000000' },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('GET /api/conversations', () => {
    beforeEach(async () => {
      const db = getDb(TEST_DB_URL);
      const [conv] = await db
        .insert(conversations)
        .values({
          collectionId,
          title: 'First Chat',
          status: 'active',
        })
        .returning();
      conversationId = conv.id;
    });

    it('lists conversations with pagination', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/conversations?offset=0&limit=10',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(Array.isArray(body.data)).toBe(true);
      expect(typeof body.total).toBe('number');
      expect(body.limit).toBe(10);
      expect(body.offset).toBe(0);
    });

    it('filters conversations by collectionId', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations?collectionId=${collectionId}`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data.length).toBeGreaterThan(0);
      expect(body.data[0].collectionId).toBe(collectionId);
    });

    it('filters conversations by status', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/conversations?status=active',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data.length).toBeGreaterThan(0);
      expect(body.data[0].status).toBe('active');
    });

    it('ignores invalid ?collectionId filter and returns all', async () => {
      await getDb().insert(conversations).values([
        { collectionId, status: 'active' },
      ]);

      const res = await app.inject({ method: 'GET', url: '/api/conversations?collectionId=not-a-uuid' });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('GET /api/conversations/:id', () => {
    beforeEach(async () => {
      const db = getDb(TEST_DB_URL);
      const [conv] = await db
        .insert(conversations)
        .values({
          collectionId,
          title: 'Test Conversation',
          status: 'active',
        })
        .returning();
      conversationId = conv.id;
    });

    it('retrieves a conversation by id', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations/${conversationId}`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.id).toBe(conversationId);
      expect(body.title).toBe('Test Conversation');
      expect(body.collectionId).toBe(collectionId);
    });

    it('returns 404 for non-existent conversation', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/conversations/00000000-0000-0000-0000-000000000000',
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    });

    it('returns 404 for non-UUID id', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/conversations/bad-id' });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('DELETE /api/conversations/:id', () => {
    beforeEach(async () => {
      const db = getDb(TEST_DB_URL);
      const [conv] = await db
        .insert(conversations)
        .values({
          collectionId,
          title: 'To Delete',
          status: 'active',
        })
        .returning();
      conversationId = conv.id;
    });

    it('deletes a conversation', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: `/api/conversations/${conversationId}`,
      });

      expect(response.statusCode).toBe(204);

      // Verify deletion
      const getResponse = await app.inject({
        method: 'GET',
        url: `/api/conversations/${conversationId}`,
      });
      expect(getResponse.statusCode).toBe(404);
    });

    it('cascades delete to messages', async () => {
      const db = getDb(TEST_DB_URL);
      await db
        .insert(conversationMessages)
        .values({
          conversationId,
          role: 'user',
          content: 'Hello',
        })
        .returning();

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/conversations/${conversationId}`,
      });

      expect(response.statusCode).toBe(204);

      // Verify messages are deleted
      const messages = await db
        .select()
        .from(conversationMessages)
        .where(eq(conversationMessages.conversationId, conversationId));
      expect(messages.length).toBe(0);
    });

    it('returns 404 for non-existent conversation', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/conversations/00000000-0000-0000-0000-000000000000',
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    });

    it('returns 404 for non-UUID id', async () => {
      const res = await app.inject({ method: 'DELETE', url: '/api/conversations/bad-id' });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('GET /api/conversations/:id/messages', () => {
    beforeEach(async () => {
      const db = getDb(TEST_DB_URL);
      const [conv] = await db
        .insert(conversations)
        .values({
          collectionId,
          title: 'With Messages',
          status: 'active',
        })
        .returning();
      conversationId = conv.id;

      await db
        .insert(conversationMessages)
        .values([
          {
            conversationId,
            role: 'user',
            content: 'What is this code?',
          },
          {
            conversationId,
            role: 'assistant',
            content: 'This is a test function.',
          },
        ]);
    });

    it('lists messages for a conversation', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations/${conversationId}/messages`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.total).toBe(2);
      expect(body.data.length).toBe(2);
      expect(body.data[0].role).toBe('user');
      expect(body.data[1].role).toBe('assistant');
    });

    it('paginates messages', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations/${conversationId}/messages?offset=0&limit=1`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data.length).toBe(1);
      expect(body.total).toBe(2);
      expect(body.limit).toBe(1);
      expect(body.offset).toBe(0);
    });

    it('returns 404 for non-UUID conversation id', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/conversations/bad-id/messages' });
      expect(res.statusCode).toBe(404);
    });
  });
});
