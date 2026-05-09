import Fastify, { type FastifyInstance } from 'fastify';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { healthRoutes } from './routes/health.js';
import { collectionsRoutes } from './routes/collections.js';
import { documentsRoutes, type AddChunkJob } from './routes/documents.js';
import { conversationsRoutes } from './routes/conversations.js';
import { searchRoute } from './routes/search.js';
import { setPipeline, getPipeline } from './routes/collection-pipeline.js';
import { createRetrievalPipeline } from './retrieval/create-pipeline.js';
import { EmbeddingProvider } from './embedding/embedding-provider.js';
import { OllamaClient } from './embedding/ollama-client.js';
import { getRedis } from './lib/redis.js';
import { loadConfig } from './config.js';
import { AppError } from './lib/errors.js';
import { getDb } from './db/index.js';
import { mergeContextConfig } from './retrieval/context-config.js';
import {
  type SearchFn,
  buildAnswerRoute,
  buildConversationMessagesRoute,
} from './routes/conversation-messages.js';
import { resolveAllProviders, ProviderFallbackChain, INSTALL_HINTS } from './chat/index.js';
import { logger } from './lib/logger.js';

export interface AppOptions {
  logger?: boolean | object;
  addChunkJob?: AddChunkJob;
}

export async function buildApp(
  options: AppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? {
      level: loadConfig().LOG_LEVEL,
    },
  });

  // Plugins
  await app.register(errorHandlerPlugin);

  // Routes
  await app.register(healthRoutes, { prefix: '/api/health' });
  await app.register(collectionsRoutes, { prefix: '/api/collections' });
  await app.register(documentsRoutes, { prefix: '/api', addChunkJob: options.addChunkJob });
  await app.register(conversationsRoutes, { prefix: '/api' });
  await app.register(searchRoute);

  // Wire retrieval pipeline — done after route registration so routes are ready
  // to receive requests before the pipeline is injected.
  const config = loadConfig();
  const embeddingProvider = new EmbeddingProvider({
    ollamaBaseUrl: config.OLLAMA_URL,
    model: config.EMBEDDING_MODEL,
    dimensions: config.EMBEDDING_DIMENSIONS,
  });

  const pipeline = createRetrievalPipeline({
    redis: getRedis(),
    // Always construct the client so per-request `hydeEnabled` toggles honored,
    // regardless of the `RAG_HYDE_ENABLED` server default. The env flag is the
    // default when a request omits the field; it's not a capability gate.
    // Users toggling HyDE from the Settings panel would otherwise silently no-op.
    ollamaClient: new OllamaClient({ baseUrl: config.OLLAMA_URL }),
    embedQuery: async (query: string) => {
      const result = await embeddingProvider.embed([query]);
      const embedding = result.embeddings[0];

      if (!embedding) {
        throw AppError.internal('Embedding provider returned no embedding for query');
      }

      if (embedding.length !== config.EMBEDDING_DIMENSIONS) {
        throw AppError.internal(
          `Embedding provider returned invalid embedding dimension: expected ${config.EMBEDDING_DIMENSIONS}, received ${embedding.length}`,
        );
      }

      return embedding;
    },
  });

  setPipeline(pipeline);

  // ── Initialize chat system ─────────────────────────────────────────────────
  // Log warnings up front for any CLI that isn't on PATH; actual binary paths
  // are resolved again per-invocation inside ProviderFallbackChain so installing
  // a CLI or setting *_CLI_PATH mid-session works without a restart.
  const resolved = resolveAllProviders();

  // Claude is the preferred provider; when missing, the chain silently falls
  // through to Ollama which changes answer quality. Surface the impact + a
  // concrete install hint so operators don't have to dig through logs.
  if (!resolved.claude) {
    logger.warn(
      { installHint: INSTALL_HINTS.claude },
      `Claude CLI not resolvable — chat and Ask AI will fall back to Ollama. Install: ${INSTALL_HINTS.claude}`,
    );
  }

  const providerChain = new ProviderFallbackChain({
    providers: [{ id: 'claude' }, { id: 'ollama' }, { id: 'gemini' }],
    // maxRetries: 0 — streaming responses cannot safely retry the same provider:
    // once chat:chunk events have been sent to the client, re-spawning the CLI
    // would emit duplicate chunks. Provider fallback (A → B → C) still works.
    maxRetries: 0,
    baseDelayMs: 1000,
    circuitBreakerThreshold: 3,
    circuitBreakerResetMs: 60_000,
  });

  // Search adapter: wraps retrieval pipeline's search method for the chat system
  const searchFn: SearchFn = async (collectionId, query, options = {}) => {
    const pipe = getPipeline();
    const searchResponse = await pipe.search({
      collectionId,
      query,
      config: mergeContextConfig(options, { hydeEnabled: config.RAG_HYDE_ENABLED }),
    });
    return {
      results: searchResponse.results.map((r) => ({
        chunkId: r.chunkId,
        documentId: r.documentId,
        content: r.content,
        score: r.score,
        metadata: r.metadata as { filepath?: string; wasSummarized?: boolean; originalLength?: number },
      })),
      totalCandidates: searchResponse.totalCandidates,
      rerankerTier: searchResponse.rerankerTier,
      cacheHit: searchResponse.cacheHit,
      latencyMs: searchResponse.latencyMs,
    };
  };

  // Register conversation message route (CLI passthrough: Claude → Ollama → Gemini)
  buildConversationMessagesRoute(app, { providerChain });
  buildAnswerRoute(app, { db: getDb(), searchFn, providerChain });

  return app;
}
