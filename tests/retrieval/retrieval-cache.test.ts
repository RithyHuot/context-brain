import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RetrievalCache,
  buildCacheKey,
} from '../../src/retrieval/retrieval-cache.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
  resetLogger: vi.fn(),
}));

const BASE_KEY_INPUTS = {
  collectionId: 'col-1',
  query: 'auth',
  topK: 10,
  similarityThreshold: 0.3,
  keywords: [] as string[],
  mmrEnabled: true,
  mmrLambda: 0.7,
  rerankerThreshold: 0.0,
  maxChunksPerFile: 2,
  tokenBudget: 30_000,
  hydeEnabled: false,
};

describe('buildCacheKey', () => {
  it('produces a deterministic SHA-256 hash from sorted inputs', () => {
    const key1 = buildCacheKey({ ...BASE_KEY_INPUTS, keywords: ['b', 'a'] });
    // Same inputs in different keyword order should produce same key
    const key2 = buildCacheKey({ ...BASE_KEY_INPUTS, keywords: ['a', 'b'] });

    expect(key1).toBe(key2);
    expect(key1).toMatch(/^[a-f0-9]{64}$/); // SHA-256 hex
  });

  it('produces different keys for different queries', () => {
    const key1 = buildCacheKey({ ...BASE_KEY_INPUTS, query: 'auth' });
    const key2 = buildCacheKey({ ...BASE_KEY_INPUTS, query: 'login' });
    expect(key1).not.toBe(key2);
  });

  it('produces different keys for different collections', () => {
    const key1 = buildCacheKey({ ...BASE_KEY_INPUTS, collectionId: 'col-1' });
    const key2 = buildCacheKey({ ...BASE_KEY_INPUTS, collectionId: 'col-2' });
    expect(key1).not.toBe(key2);
  });

  it('produces different keys for different mmrLambda values', () => {
    const key1 = buildCacheKey({ ...BASE_KEY_INPUTS, mmrLambda: 0.7 });
    const key2 = buildCacheKey({ ...BASE_KEY_INPUTS, mmrLambda: 0.5 });
    expect(key1).not.toBe(key2);
  });

  it('produces different keys for different tokenBudget values', () => {
    const key1 = buildCacheKey({ ...BASE_KEY_INPUTS, tokenBudget: 30_000 });
    const key2 = buildCacheKey({ ...BASE_KEY_INPUTS, tokenBudget: 10_000 });
    expect(key1).not.toBe(key2);
  });
});

describe('RetrievalCache', () => {
  const mockRedis = {
    get: vi.fn(),
    set: vi.fn(),
  };

  let cache: RetrievalCache;

  beforeEach(() => {
    vi.clearAllMocks();
    cache = new RetrievalCache(mockRedis as any, {
      ttlMs: 3_600_000,
      maxQueryLength: 50_000,
    });
  });

  it('returns cached result on hit', async () => {
    const cachedData = JSON.stringify({ results: [{ chunkId: 'a', score: 0.9 }] });
    mockRedis.get.mockResolvedValue(cachedData);

    const result = await cache.get('some-key');
    expect(result).toEqual({ results: [{ chunkId: 'a', score: 0.9 }] });
    expect(mockRedis.get).toHaveBeenCalledWith('rag:cache:some-key');
  });

  it('returns null on cache miss', async () => {
    mockRedis.get.mockResolvedValue(null);

    const result = await cache.get('missing-key');
    expect(result).toBeNull();
  });

  it('sets cache with TTL in milliseconds converted to seconds', async () => {
    await cache.set('some-key', { results: [] });

    expect(mockRedis.set).toHaveBeenCalledWith(
      'rag:cache:some-key',
      JSON.stringify({ results: [] }),
      'PX',
      3_600_000,
    );
  });

  it('skips cache for queries exceeding maxQueryLength', async () => {
    const longQuery = 'a'.repeat(50_001);
    const result = cache.shouldCache(longQuery, false);
    expect(result).toBe(false);
  });

  it('skips cache when bypassCache is true', async () => {
    const result = cache.shouldCache('short query', true);
    expect(result).toBe(false);
  });

  it('allows cache for normal queries', async () => {
    const result = cache.shouldCache('short query', false);
    expect(result).toBe(true);
  });

  it('handles Redis errors gracefully (non-fatal)', async () => {
    mockRedis.get.mockRejectedValue(new Error('Connection lost'));

    const result = await cache.get('some-key');
    expect(result).toBeNull(); // Non-fatal: returns null
  });

  it('handles Redis set errors gracefully (non-fatal)', async () => {
    mockRedis.set.mockRejectedValue(new Error('Connection lost'));

    // Should not throw
    await expect(cache.set('some-key', { results: [] })).resolves.not.toThrow();
  });
});
