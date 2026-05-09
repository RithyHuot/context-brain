import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { buildAnswerRoute, type SearchFn } from '../../src/routes/conversation-messages.js';
import { errorHandlerPlugin } from '../../src/plugins/error-handler.js';

// Mock the provider chain so we don't spawn a real CLI.
// ProviderFallbackChain.execute is what the route invokes; the route doesn't
// use its return value, so just resolve.
const mockExecute = vi.fn().mockResolvedValue(undefined);

// Minimal fake DB — the route only calls `db.query.collections.findFirst`.
const mockFindFirst = vi.fn();
const fakeDb = {
  query: { collections: { findFirst: mockFindFirst } },
} as unknown as Parameters<typeof buildAnswerRoute>[1]['db'];

const COLLECTION_ID = '00000000-0000-0000-0000-000000000001';

describe('POST /api/collections/:id/answer — contextConfig', () => {
  let app: FastifyInstance;
  let searchSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockFindFirst.mockResolvedValue({ id: COLLECTION_ID, name: 'Test' });

    searchSpy = vi.fn().mockResolvedValue({
      results: [],
      totalCandidates: 0,
      rerankerTier: 3 as const,
      cacheHit: false,
      latencyMs: 1,
    });

    app = Fastify();
    await app.register(errorHandlerPlugin);
    buildAnswerRoute(app, {
      db: fakeDb,
      searchFn: searchSpy as unknown as SearchFn,
      providerChain: { execute: mockExecute } as any,
    });
    await app.ready();
  });

  it('forwards contextConfig booleans into searchFn options', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/collections/${COLLECTION_ID}/answer`,
      payload: {
        query: 'hello',
        contextConfig: {
          hydeEnabled: true,
          mmrEnabled: false,
          bypassCache: true,
        },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(searchSpy).toHaveBeenCalledTimes(1);
    const [, , options] = searchSpy.mock.calls[0];
    expect(options).toMatchObject({
      hydeEnabled: true,
      mmrEnabled: false,
      bypassCache: true,
    });
  });

  it('top-level topK overrides contextConfig.topK', async () => {
    await app.inject({
      method: 'POST',
      url: `/api/collections/${COLLECTION_ID}/answer`,
      payload: { query: 'q', topK: 25, contextConfig: { topK: 5, hydeEnabled: true } },
    });
    const [, , options] = searchSpy.mock.calls[0];
    expect(options).toMatchObject({ topK: 25, hydeEnabled: true });
  });

  it('returns 400 when contextConfig is structurally invalid', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/collections/${COLLECTION_ID}/answer`,
      payload: { query: 'q', contextConfig: { topK: 9999 } },
    });
    expect(response.statusCode).toBe(400);
  });

  it('accepts queryExpansionEnabled in the body as a no-op (no error)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/collections/${COLLECTION_ID}/answer`,
      payload: { query: 'q', contextConfig: { queryExpansionEnabled: true } },
    });
    expect(response.statusCode).toBe(200);
  });

  it('works when contextConfig is absent (backward compat)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/collections/${COLLECTION_ID}/answer`,
      payload: { query: 'q', topK: 7 },
    });
    expect(response.statusCode).toBe(200);
    const [, , options] = searchSpy.mock.calls[0];
    expect(options).toMatchObject({ topK: 7 });
  });
});
