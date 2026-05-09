//
// Exercises src/routes/documents.ts against an in-memory Drizzle stub so
// the test suite never writes to a real Postgres instance. See
// tests/helpers/db-stub.ts for the stub; it mocks the narrow query surface
// this route uses (select/insert/update/delete + eq/and/count).

import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';

import { dbStub, dbStubState, resetDbStub } from '../helpers/db-stub.js';

// Intercept Drizzle helpers used by the route. Returning plain descriptor
// objects lets the stub interpret them instead of running SQL.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return {
    ...actual,
    eq: (col: unknown, val: unknown) => ({ _op: 'eq', col, val }),
    and: (...conds: unknown[]) => ({ _op: 'and', conds: conds.filter(Boolean) }),
    count: () => ({ _op: 'count' }),
  };
});

// Route pulls in getDb from this module; redirect to the stub.
vi.mock('../../src/db/index.js', () => ({
  getDb: () => dbStub,
}));

// Pre-import after mocks are registered.
const { documentsRoutes } = await import('../../src/routes/documents.js');
const { errorHandlerPlugin } = await import('../../src/plugins/error-handler.js');

async function makeApp(addChunkJob?: (documentId: string, collectionId: string) => Promise<void>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(errorHandlerPlugin);
  await app.register(async (instance) => {
    await documentsRoutes(instance, { addChunkJob });
  }, { prefix: '/api' });
  await app.ready();
  return app;
}

function seedCollection(name = 'Test Collection'): string {
  const id = randomUUID();
  const now = new Date();
  dbStubState.collections.set(id, {
    id,
    name,
    embeddingProvider: 'ollama',
    embeddingModel: 'nomic-embed-text-v2-moe',
    embeddingDimensions: 768,
    chunkingConfig: { strategy: 'markdown', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

describe('Documents CRUD', () => {
  let app: FastifyInstance;
  let collectionId: string;

  beforeEach(async () => {
    resetDbStub();
    collectionId = seedCollection();
    app = await makeApp();
  });

  describe('POST /api/collections/:id/documents', () => {
    it('creates a document with required fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'auth.ts',
          content: 'export function handleAuth() {}',
          mimeType: 'text/x-typescript',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.id).toBeDefined();
      expect(body.name).toBe('auth.ts');
      expect(body.status).toBe('unprocessed');
      expect(body.collectionId).toBe(collectionId);
    });

    it('creates a document with all optional fields', async () => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'README.md',
          content: '# Hello\n\nThis is a readme.',
          mimeType: 'text/markdown',
          documentType: 'markdown',
          source: 'upload',
          metadata: { path: '/workspace/README.md' },
        },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.documentType).toBe('markdown');
      expect(body.source).toBe('upload');
    });

    it('returns 400 when required fields are missing', async () => {
      const response = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: { name: 'no-content.ts' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 404 for non-existent collection', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/collections/00000000-0000-0000-0000-000000000000/documents',
        payload: {
          name: 'file.ts',
          content: 'content',
          mimeType: 'text/typescript',
        },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('GET /api/collections/:id/documents', () => {
    it('returns empty list for new collection', async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/collections/${collectionId}/documents`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toEqual([]);
      expect(body.total).toBe(0);
    });

    it('returns documents with pagination', async () => {
      for (let i = 1; i <= 3; i++) {
        await app.inject({
          method: 'POST',
          url: `/api/collections/${collectionId}/documents`,
          payload: {
            name: `file${i}.ts`,
            content: `content ${i}`,
            mimeType: 'text/x-typescript',
          },
        });
      }

      const response = await app.inject({
        method: 'GET',
        url: `/api/collections/${collectionId}/documents?limit=2`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toHaveLength(2);
      expect(body.total).toBe(3);
    });

    it('filters by status', async () => {
      await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'file.ts',
          content: 'content',
          mimeType: 'text/x-typescript',
        },
      });

      const response = await app.inject({
        method: 'GET',
        url: `/api/collections/${collectionId}/documents?status=unprocessed`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toHaveLength(1);
    });
  });

  describe('GET /api/documents/:id', () => {
    it('returns a document by ID', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'test.ts',
          content: 'test content',
          mimeType: 'text/x-typescript',
        },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'GET',
        url: `/api/documents/${id}`,
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().id).toBe(id);
      expect(response.json().name).toBe('test.ts');
    });

    it('returns 404 for non-existent document', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/documents/00000000-0000-0000-0000-000000000000',
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('PATCH /api/documents/:id', () => {
    it('updates document metadata fields', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'original.ts',
          content: 'original content',
          mimeType: 'text/x-typescript',
        },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/documents/${id}`,
        payload: {
          name: 'renamed.ts',
          metadata: { language: 'typescript' },
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().name).toBe('renamed.ts');
    });

    it('updates content and resets status to unprocessed', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'file.ts',
          content: 'old content',
          mimeType: 'text/x-typescript',
        },
      });
      const { id } = createResponse.json();

      // Simulate a status transition the indexing worker would do in prod.
      const row = dbStubState.documents.get(id);
      if (row) dbStubState.documents.set(id, { ...row, status: 'indexed' });

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/documents/${id}`,
        payload: {
          content: 'new content',
        },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.content).toBe('new content');
      expect(body.status).toBe('unprocessed');
    });

    it('returns 404 for non-existent document', async () => {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/documents/00000000-0000-0000-0000-000000000000',
        payload: { name: 'nope' },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe('DELETE /api/documents/:id', () => {
    it('deletes a document', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'to-delete.ts',
          content: 'delete me',
          mimeType: 'text/x-typescript',
        },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/documents/${id}`,
      });

      expect(response.statusCode).toBe(204);

      const getResponse = await app.inject({
        method: 'GET',
        url: `/api/documents/${id}`,
      });
      expect(getResponse.statusCode).toBe(404);
    });
  });

  describe('GET /api/documents/:id/chunks', () => {
    it('returns empty chunks for new document', async () => {
      const createResponse = await app.inject({
        method: 'POST',
        url: `/api/collections/${collectionId}/documents`,
        payload: {
          name: 'file.ts',
          content: 'content',
          mimeType: 'text/x-typescript',
        },
      });
      const { id } = createResponse.json();

      const response = await app.inject({
        method: 'GET',
        url: `/api/documents/${id}/chunks`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.data).toEqual([]);
      expect(body.total).toBe(0);
    });
  });
});

describe('Documents chunk-job enqueueing', () => {
  let app: FastifyInstance;
  let collectionId: string;
  const addChunkJob = vi.fn<(documentId: string, collectionId: string) => Promise<void>>().mockResolvedValue(undefined);

  beforeEach(async () => {
    resetDbStub();
    addChunkJob.mockClear();
    collectionId = seedCollection('Enqueue Test Collection');
    app = await makeApp(addChunkJob);
  });

  it('enqueues a chunk job when a document is created', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/collections/${collectionId}/documents`,
      payload: {
        name: 'file.ts',
        content: 'export const x = 1;',
        mimeType: 'text/x-typescript',
      },
    });

    expect(response.statusCode).toBe(201);
    const { id } = response.json();
    expect(addChunkJob).toHaveBeenCalledTimes(1);
    expect(addChunkJob).toHaveBeenCalledWith(id, collectionId);
  });

  it('enqueues a chunk job when document content changes via PATCH', async () => {
    const createResponse = await app.inject({
      method: 'POST',
      url: `/api/collections/${collectionId}/documents`,
      payload: {
        name: 'file.ts',
        content: 'old',
        mimeType: 'text/x-typescript',
      },
    });
    const { id } = createResponse.json();
    addChunkJob.mockClear();

    const patchResponse = await app.inject({
      method: 'PATCH',
      url: `/api/documents/${id}`,
      payload: { content: 'new' },
    });

    expect(patchResponse.statusCode).toBe(200);
    expect(addChunkJob).toHaveBeenCalledTimes(1);
    expect(addChunkJob).toHaveBeenCalledWith(id, collectionId);
  });

  it('does not enqueue a chunk job on metadata-only PATCH', async () => {
    const createResponse = await app.inject({
      method: 'POST',
      url: `/api/collections/${collectionId}/documents`,
      payload: {
        name: 'file.ts',
        content: 'content',
        mimeType: 'text/x-typescript',
      },
    });
    const { id } = createResponse.json();
    addChunkJob.mockClear();

    const patchResponse = await app.inject({
      method: 'PATCH',
      url: `/api/documents/${id}`,
      payload: { name: 'renamed.ts' },
    });

    expect(patchResponse.statusCode).toBe(200);
    expect(addChunkJob).not.toHaveBeenCalled();
  });
});
