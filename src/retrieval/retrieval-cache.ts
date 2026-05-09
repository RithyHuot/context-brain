import { createHash } from 'node:crypto';
import { logger } from '../lib/logger.js';

const CACHE_PREFIX = 'rag:cache:';

export interface CacheConfig {
  ttlMs: number;
  maxQueryLength: number;
}

// Default values match config.ts schema defaults.
// In production, createRetrievalPipeline() always passes explicit values from
// loadConfig(), so these defaults are only used when constructing directly in tests.
const DEFAULT_CONFIG: CacheConfig = {
  ttlMs: 3_600_000,       // 1 hour — matches RAG_CACHE_TTL_MS default in config.ts
  maxQueryLength: 50_000, // matches RAG_CACHE_MAX_QUERY_LENGTH default in config.ts
};

export interface CacheableResult {
  results: unknown[];
  [key: string]: unknown;
}

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: string, ttl: number): Promise<unknown>;
}

/**
 * Build a deterministic cache key from sorted retrieval inputs.
 *
 * Results are cached in Redis (key: SHA-256 of sorted inputs, TTL: 1 hour)
 */
export function buildCacheKey(inputs: {
  collectionId: string;
  query: string;
  topK: number;
  similarityThreshold: number;
  keywords: string[];
  mmrEnabled: boolean;
  mmrLambda: number;
  rerankerThreshold: number;
  maxChunksPerFile: number;
  tokenBudget: number;
  hydeEnabled: boolean;
}): string {
  // Sort keywords for determinism; all other fields are scalars.
  const sortedKeywords = [...inputs.keywords].sort();

  const payload = JSON.stringify({
    collectionId: inputs.collectionId,
    query: inputs.query,
    topK: inputs.topK,
    similarityThreshold: inputs.similarityThreshold,
    keywords: sortedKeywords,
    mmrEnabled: inputs.mmrEnabled,
    mmrLambda: inputs.mmrLambda,
    rerankerThreshold: inputs.rerankerThreshold,
    maxChunksPerFile: inputs.maxChunksPerFile,
    tokenBudget: inputs.tokenBudget,
    hydeEnabled: inputs.hydeEnabled,
  });

  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Retrieval cache backed by Redis.
 *
 * Retrieval Cache: Results are cached in Redis (key: SHA-256 of sorted inputs,
 *  TTL: 1 hour via RAG_CACHE_TTL_MS). Skipped for queries exceeding 50,000
 *  characters (RAG_CACHE_MAX_QUERY_LENGTH) or when bypassCache: true is set.
 *  Cache failures are non-fatal — retrieval proceeds without caching.
 */
export class RetrievalCache {
  private redis: RedisLike;
  private config: CacheConfig;

  constructor(redis: RedisLike, config?: Partial<CacheConfig>) {
    this.redis = redis;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Check whether this request should use the cache.
   */
  shouldCache(query: string, bypassCache: boolean): boolean {
    if (bypassCache) return false;
    if (query.length > this.config.maxQueryLength) return false;
    return true;
  }

  /**
   * Get a cached result. Returns null on miss or error (non-fatal).
   */
  async get(key: string): Promise<CacheableResult | null> {
    try {
      const cached = await this.redis.get(`${CACHE_PREFIX}${key}`);
      if (!cached) return null;
      return JSON.parse(cached) as CacheableResult;
    } catch (err) {
      logger.warn({ err, key }, 'retrieval-cache: failed to read or parse cache entry');
      return null;
    }
  }

  /**
   * Set a cache entry with TTL. Non-fatal on error.
   */
  async set(key: string, value: CacheableResult): Promise<void> {
    try {
      await this.redis.set(
        `${CACHE_PREFIX}${key}`,
        JSON.stringify(value),
        'PX',
        this.config.ttlMs,
      );
    } catch {
      // Non-fatal: silently skip caching
    }
  }
}
