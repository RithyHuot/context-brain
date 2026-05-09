import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import { searchRoute } from '../../src/routes/search.js';
import { resetPipeline, setPipeline } from '../../src/routes/collection-pipeline.js';

// Mock the pipeline
const mockSearch = vi.fn();
vi.mock('../../src/retrieval/retrieval-pipeline.js', () => ({
  RetrievalPipeline: vi.fn().mockImplementation(() => ({
    search: mockSearch,
  })),
}));

// Mock collection existence check
const mockGetCollection = vi.fn();
vi.mock('../../src/db/index.js', () => ({
  getDb: vi.fn().mockImplementation(() => ({
    query: { collections: { findFirst: mockGetCollection } },
  })),
}));

describe('POST /api/collections/:id/search', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    resetPipeline();
    setPipeline({ search: mockSearch } as any);
    app = Fastify();
    await app.register(searchRoute);
    await app.ready();

    mockGetCollection.mockResolvedValue({ id: '00000000-0000-0000-0000-000000000001', name: 'Test' });
  });

  it('returns 200 with search results', async () => {
    mockSearch.mockResolvedValue({
      results: [
        {
          chunkId: 'chunk-1',
          documentId: 'doc-1',
          content: 'function handleAuth()',
          score: 0.95,
          metadata: {},
        },
      ],
      totalCandidates: 10,
      rerankerTier: 1,
      cacheHit: false,
      latencyMs: 42,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: { query: 'authentication' },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.results).toHaveLength(1);
    expect(body.results[0].chunkId).toBe('chunk-1');
    expect(body.rerankerTier).toBe(1);
    expect(body.cacheHit).toBe(false);
    expect(body.latencyMs).toBe(42);
  });

  it('returns 400 when query is missing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 when query exceeds 10,000 characters', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: { query: 'a'.repeat(10_001) },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).toContain('10,000');
  });

  it('accepts a query of exactly 10,000 characters', async () => {
    mockSearch.mockResolvedValue({
      results: [],
      totalCandidates: 0,
      rerankerTier: 3,
      cacheHit: false,
      latencyMs: 5,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: { query: 'a'.repeat(10_000) },
    });

    expect(response.statusCode).toBe(200);
  });

  it('returns 400 for invalid contextConfig values', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: {
        query: 'test',
        contextConfig: { topK: -1 },
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it('returns 404 when collection does not exist', async () => {
    mockGetCollection.mockResolvedValue(null);

    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/nonexistent/search',
      payload: { query: 'test' },
    });

    expect(response.statusCode).toBe(404);
  });

  it('accepts optional topK, similarityThreshold, keywords', async () => {
    mockSearch.mockResolvedValue({
      results: [],
      totalCandidates: 0,
      rerankerTier: 3,
      cacheHit: false,
      latencyMs: 5,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/collections/00000000-0000-0000-0000-000000000001/search',
      payload: {
        query: 'test',
        topK: 5,
        similarityThreshold: 0.5,
        keywords: ['handleAuth'],
        contextConfig: { mmrLambda: 0.5 },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        collectionId: '00000000-0000-0000-0000-000000000001',
        query: 'test',
        config: expect.objectContaining({
          topK: 5,
          similarityThreshold: 0.5,
          keywords: ['handleAuth'],
          mmrLambda: 0.5,
        }),
      }),
    );
  });
});
