import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

// Mock the Redis singleton so the PUT re-index and force-delete paths don't
// hang on a missing test Redis. The default test REDIS_URL points at a port
// no one is listening on, and ioredis (configured for BullMQ with
// maxRetriesPerRequest: null) retries indefinitely, turning these tests into
// 15-second timeouts. We stub only the handful of commands the route calls.
vi.mock('../../src/lib/redis.js', () => {
  const fake = {
    get: vi.fn().mockResolvedValue(null),          // isLocked → false
    set: vi.fn().mockResolvedValue('OK'),          // cancel flag / lock acquire
    del: vi.fn().mockResolvedValue(1),             // forceRelease
    eval: vi.fn().mockResolvedValue(1),            // release / extend scripts
    publish: vi.fn().mockResolvedValue(0),
    subscribe: vi.fn().mockResolvedValue(undefined),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    on: vi.fn(),
    off: vi.fn(),
    quit: vi.fn().mockResolvedValue('OK'),
    disconnect: vi.fn(),
  };
  return {
    getRedis: vi.fn(() => fake),
    resetRedis: vi.fn(),
    createRedisConnection: vi.fn(() => fake),
  };
});

import { createTestApp } from '../helpers/setup.js';
import { getDb, closeDb, resetDb } from '../../src/db/index.js';
import { collections, documents, documentChunks } from '../../src/db/schema.js';
import { sql } from 'drizzle-orm';
import { resetConfig } from '../../src/config.js';

const TEST_DB_URL =
  process.env.DATABASE_URL ??
  'postgres://postgres:postgres@localhost:54320/context_brain_test';

describe('Collections CRUD', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DB_URL;
    // loadConfig() requires REDIS_URL; provide a default for tests
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:56379';
    app = await createTestApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await closeDb();
    resetDb();
    resetConfig();
  });

  beforeEach(async () => {
    const db = getDb(TEST_DB_URL);
    // Clean up in correct FK order
    await db.delete(documentChunks);
    await db.delete(documents);
    await db.delete(collections);
  });

  // ── POST /api/collections ────────────────────────

  describe('POST /api/collections', () => {
    it('creates a collection with required fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          name: 'My Collection',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.id).toBeDefined();
      expect(body.name).toBe('My Collection');
      expect(body.embeddingProvider).toBe('ollama');
      expect(body.embeddingModel).toBe('nomic-embed-text-v2-moe');
      expect(body.embeddingDimensions).toBe(768);
      expect(body.createdAt).toBeDefined();
    });

    it('creates a collection with all optional fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          name: 'Code Collection',
          description: 'My code base',
          embeddingProvider: 'openai',
          embeddingModel: 'text-embedding-3-small',
          embeddingDimensions: 768,
          sourcePath: '/workspace/my-project',
          chunkingConfig: {
            strategy: 'code',
            maxChunkSize: 2000,
            overlap: 300,
            summarizeChunks: false,
          },
          metadata: { language: 'typescript' },
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.name).toBe('Code Collection');
      expect(body.description).toBe('My code base');
      expect(body.embeddingProvider).toBe('openai');
      expect(body.embeddingDimensions).toBe(768);
      expect(body.sourcePath).toBe('/workspace/my-project');
    });

    it('rejects embeddingDimensions that differ from configured value', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          name: 'Bad Dimensions',
          embeddingDimensions: 1536,
        },
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.message).toMatch(/768/);
    });

    it('accepts embeddingDimensions equal to configured value', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          name: 'Good Dimensions',
          embeddingDimensions: 768,
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.embeddingDimensions).toBe(768);
    });

    it('returns 400 when name is missing', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {},
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ── GET /api/collections ─────────────────────────

  describe('GET /api/collections', () => {
    it('returns empty list initially', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/collections',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toEqual([]);
      expect(body.total).toBe(0);
      expect(body.limit).toBe(100);
      expect(body.offset).toBe(0);
    });

    it('returns created collections with pagination', async () => {
      // Create 3 collections
      for (let i = 1; i <= 3; i++) {
        await app.inject({
          method: 'POST',
          url: '/api/collections',
          payload: { name: `Collection ${i}` },
        });
      }

      const response = await app.inject({
        method: 'GET',
        url: '/api/collections?limit=2&offset=0',
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toHaveLength(2);
      expect(body.total).toBe(3);
      expect(body.limit).toBe(2);
      expect(body.offset).toBe(0);
    });
  });

  // ── GET /api/collections/:id ─────────────────────

  describe('GET /api/collections/:id', () => {
    it('returns a collection by ID', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Test Collection' },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'GET',
        url: `/api/collections/${id}`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.id).toBe(id);
      expect(body.name).toBe('Test Collection');
    });

    it('returns 404 for non-existent collection', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/collections/00000000-0000-0000-0000-000000000000',
      });

      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    });

    it('returns 400 for invalid UUID', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/collections/not-a-uuid',
      });

      expect(response.statusCode).toBe(400);
    });
  });

  // ── PUT /api/collections/:id ─────────────────────

  describe('PUT /api/collections/:id', () => {
    it('updates collection fields', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Original Name' },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${id}`,
        payload: {
          name: 'Updated Name',
          description: 'Now with description',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.name).toBe('Updated Name');
      expect(body.description).toBe('Now with description');
    });

    it('returns 404 for non-existent collection', async () => {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/collections/00000000-0000-0000-0000-000000000000',
        payload: { name: 'Nope' },
      });

      expect(response.statusCode).toBe(404);
    });

    it('rejects embeddingDimensions update that differs from configured value', async () => {
      const createResp = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Dimension Test' },
      });
      const collection = createResp.json();

      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${collection.id}`,
        payload: { embeddingDimensions: 1536 },
      });

      expect(response.statusCode).toBe(400);
      const body = response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.message).toMatch(/768/);
    });

    it('accepts embeddingDimensions update equal to configured value', async () => {
      const createResp = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Dimension Update Test' },
      });
      const collection = createResp.json();

      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${collection.id}`,
        payload: { embeddingDimensions: 768 },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.embeddingDimensions).toBe(768);
    });

    it('resets documents to unprocessed when embedding model changes', async () => {
      const db = getDb(TEST_DB_URL);
      const createResp = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Model Change Test', embeddingModel: 'nomic-embed-text-v2-moe' },
      });
      const { id } = createResp.json();

      // Insert a document with status 'indexed'
      await db.insert(documents).values({
        collectionId: id,
        name: 'test.ts',
        mimeType: 'text/plain',
        content: 'content',
        documentType: 'code',
        contentHash: 'abc',
        status: 'indexed',
      });

      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${id}`,
        payload: { embeddingModel: 'mxbai-embed-large' },
      });

      expect(response.statusCode).toBe(200);
      // Server resets docs; response is the plain collection row (no reindexRequired field)
      expect(response.json().embeddingModel).toBe('mxbai-embed-large');

      const [doc] = await db.select({ status: documents.status }).from(documents).where(sql`collection_id = ${id}`);
      expect(doc?.status).toBe('unprocessed');
    });

    it('resets documents to unprocessed and returns reindexRequired when chunking strategy changes', async () => {
      const db = getDb(TEST_DB_URL);
      const createResp = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: {
          name: 'Strategy Change Test',
          embeddingModel: 'nomic-embed-text-v2-moe',
          chunkingConfig: { strategy: 'recursive', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
        },
      });
      expect(createResp.statusCode).toBe(201);
      const { id } = createResp.json();

      // Insert a document with status 'indexed'
      await db.insert(documents).values({
        collectionId: id,
        name: 'test.md',
        mimeType: 'text/plain',
        content: 'some markdown content',
        documentType: 'text',
        contentHash: 'abc123',
        status: 'indexed',
      });

      // Change strategy from 'recursive' to 'markdown' (model unchanged)
      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${id}`,
        payload: {
          chunkingConfig: { strategy: 'markdown', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      // Server must return reindexRequired: true for strategy changes
      expect(body.reindexRequired).toBe(true);

      // Document must be reset to 'unprocessed'
      const [doc] = await db.select({ status: documents.status }).from(documents).where(sql`collection_id = ${id}`);
      expect(doc?.status).toBe('unprocessed');
    });

    it('does NOT reset documents when only the name changes', async () => {
      const db = getDb(TEST_DB_URL);
      const createResp = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Name Only Test' },
      });
      const { id } = createResp.json();

      await db.insert(documents).values({
        collectionId: id,
        name: 'file.ts',
        mimeType: 'text/plain',
        content: 'x',
        documentType: 'code',
        contentHash: 'def',
        status: 'indexed',
      });

      const response = await app.inject({
        method: 'PUT',
        url: `/api/collections/${id}`,
        payload: { name: 'Renamed Collection' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().name).toBe('Renamed Collection');

      const [doc] = await db.select({ status: documents.status }).from(documents).where(sql`collection_id = ${id}`);
      expect(doc?.status).toBe('indexed');
    });
  });

  // ── DELETE /api/collections/:id ──────────────────

  describe('DELETE /api/collections/:id', () => {
    it('deletes a collection', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'To Delete' },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/collections/${id}`,
      });

      expect(response.statusCode).toBe(204);

      // Verify it is gone
      const getResponse = await app.inject({
        method: 'GET',
        url: `/api/collections/${id}`,
      });
      expect(getResponse.statusCode).toBe(404);
    });

    it('returns 404 for non-existent collection', async () => {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/collections/00000000-0000-0000-0000-000000000000',
      });

      expect(response.statusCode).toBe(404);
    });

    it('deletes a collection with ?force=true (cleanup is best-effort)', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Force Delete Test' },
      });
      const { id } = createResponse.json();

      // ?force=true triggers Redis cleanup which fails gracefully when Redis
      // is unavailable (fail-fast connection); delete still proceeds.
      const response = await app.inject({
        method: 'DELETE',
        url: `/api/collections/${id}?force=true`,
      });

      expect(response.statusCode).toBe(204);

      const getResponse = await app.inject({ method: 'GET', url: `/api/collections/${id}` });
      expect(getResponse.statusCode).toBe(404);
    });
  });

  // ── GET /api/collections/:id/stats ───────────────

  describe('GET /api/collections/:id/stats', () => {
    it('returns zero stats for empty collection', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: '/api/collections',
        payload: { name: 'Stats Collection' },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'GET',
        url: `/api/collections/${id}/stats`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.totalDocuments).toBe(0);
      expect(body.totalChunks).toBe(0);
      expect(body.lastSyncedAt).toBeNull();
    });
  });
});