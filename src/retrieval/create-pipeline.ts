import { RetrievalPipeline } from './retrieval-pipeline.js';
import { RerankerChain } from './reranker/reranker-chain.js';
import { Tier1SidecarReranker } from './reranker/tier1-sidecar.js';
import { Tier2InProcessReranker } from './reranker/tier2-in-process.js';
import { RetrievalCache, type RedisLike } from './retrieval-cache.js';
import { loadConfig } from '../config.js';
import { logger } from '../lib/logger.js';
import type { OllamaClient } from '../embedding/ollama-client.js';

export interface PipelineFactoryDeps {
  redis: RedisLike;
  embedQuery: (query: string) => Promise<number[]>;
  ollamaClient?: OllamaClient | null;
}

/**
 * Factory function to create a fully-wired RetrievalPipeline.
 *
 * Called once during server startup. Dependencies are injected from
 * the application's existing Redis and embedding infrastructure.
 */
export function createRetrievalPipeline(deps: PipelineFactoryDeps): RetrievalPipeline {
  const config = loadConfig();

  const tier1 = config.RERANKER_TIER1_ENABLED
    ? new Tier1SidecarReranker({
        baseUrl: config.RERANKER_URL,
        maxChunks: config.RERANKER_MAX_CHUNKS,
      })
    : null;

  const rerankerChain = new RerankerChain(tier1, new Tier2InProcessReranker());

  const cache = new RetrievalCache(deps.redis, {
    ttlMs: config.RAG_CACHE_TTL_MS,
    maxQueryLength: config.RAG_CACHE_MAX_QUERY_LENGTH,
  });

  const hydeEnabled = loadConfig().RAG_HYDE_ENABLED;
  if (hydeEnabled && !deps.ollamaClient) {
    logger.warn('RAG_HYDE_ENABLED=true but no OllamaClient was provided to createRetrievalPipeline — HyDE will be skipped');
  }

  return new RetrievalPipeline({
    embedQuery: deps.embedQuery,
    rerankerChain,
    cache,
    ollamaClient: deps.ollamaClient ?? null,
    hydeModel: config.HYDE_MODEL,
    hydeTimeoutMs: config.HYDE_TIMEOUT_MS,
  });
}
