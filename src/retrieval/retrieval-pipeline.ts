import { vectorSearch, type VectorSearchResult } from './vector-search.js';
import { ftsSearch, type FtsSearchResult } from './fts-search.js';
import { rrfMerge } from './rrf-merge.js';
import type { RerankerChain } from './reranker/reranker-chain.js';
import type { RerankerChunk } from './reranker/types.js';
import { mmrFilter, type MMRCandidate } from './mmr.js';
import { applyHeuristicBoosts, type BoostableChunk } from './heuristic-boosts.js';
import { deduplicateByFile } from './dedup.js';
import { applyTokenBudget } from './token-budget.js';
import type { ContextConfig } from './context-config.js';
import { RetrievalCache, buildCacheKey, type CacheableResult } from './retrieval-cache.js';
import { hydeExpand } from './hyde.js';
import { hydeConfig } from '../config.js';
import type { OllamaClient } from '../embedding/ollama-client.js';
import { logger } from '../lib/logger.js';

export interface SearchRequest {
  collectionId: string;
  query: string;
  config: ContextConfig;
}

export interface SearchResultItem {
  chunkId: string;
  documentId: string;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
}

export interface SearchResponse {
  results: SearchResultItem[];
  totalCandidates: number;
  rerankerTier: 1 | 2 | 3;
  cacheHit: boolean;
  latencyMs: number;
}

interface PipelineDeps {
  embedQuery: (query: string) => Promise<number[]>;
  rerankerChain: RerankerChain;
  cache: RetrievalCache;
  ollamaClient: OllamaClient | null;
  hydeModel: string;
  hydeTimeoutMs: number;
}

/**
 * Full retrieval pipeline orchestrator.
 *
 * Pipeline stages (from spec):
 * 1. Check cache
 * 2. Embed query
 * 3. Vector search + FTS search (parallel)
 * 4. RRF merge
 * 5. Rerank (3-tier chain)
 * 6. MMR diversity filter (if enabled and >3 results)
 * 7. Heuristic boosts (keyword, recency, frequency)
 * 8. Per-file dedup
 * 9. Token budgeting
 * 10. Cache result
 */
export class RetrievalPipeline {
  private deps: PipelineDeps;

  constructor(deps: PipelineDeps) {
    this.deps = deps;
  }

  async search(request: SearchRequest): Promise<SearchResponse> {
    const startTime = performance.now();
    const { collectionId, query, config } = request;

    // 1. Check cache
    const cacheKey = buildCacheKey({
      collectionId,
      query,
      topK: config.topK,
      similarityThreshold: config.similarityThreshold,
      keywords: config.keywords,
      mmrEnabled: config.mmrEnabled,
      mmrLambda: config.mmrLambda,
      rerankerThreshold: config.rerankerThreshold,
      maxChunksPerFile: config.maxChunksPerFile,
      tokenBudget: config.tokenBudget,
      hydeEnabled: config.hydeEnabled,
    });

    if (this.deps.cache.shouldCache(query, config.bypassCache)) {
      const cached = await this.deps.cache.get(cacheKey);
      if (cached) {
        return {
          ...(cached as unknown as SearchResponse),
          cacheHit: true,
          latencyMs: Math.round(performance.now() - startTime),
        };
      }
    }

    // 2. Embed query (with optional HyDE expansion)
    if (config.hydeEnabled && !this.deps.ollamaClient) {
      logger.warn(
        { collectionId },
        'hydeEnabled is true but pipeline has no OllamaClient — HyDE skipped. Set RAG_HYDE_ENABLED=true at server startup to enable.',
      );
    }
    const embeddingQuery = (config.hydeEnabled && this.deps.ollamaClient)
      ? await hydeExpand(query, this.deps.ollamaClient, {
          model: this.deps.hydeModel,
          timeoutMs: this.deps.hydeTimeoutMs,
          maxGeneratedChars: hydeConfig.maxGeneratedChars,
          maxQueryChars: hydeConfig.maxQueryChars,
          promptTemplate: hydeConfig.promptTemplate,
        })
      : query;

    const embedding = await this.deps.embedQuery(embeddingQuery);

    // 3. Vector search + FTS search (parallel)
    const [vectorResults, ftsResults] = await Promise.all([
      vectorSearch({
        collectionId,
        embedding,
        topK: config.topK * 3, // Fetch more candidates for RRF
        similarityThreshold: config.similarityThreshold,
      }),
      ftsSearch({
        collectionId,
        query,
        topK: config.topK * 3,
      }),
    ]);

    const totalCandidates = new Set([
      ...vectorResults.map((r) => r.chunkId),
      ...ftsResults.map((r) => r.chunkId),
    ]).size;

    // 4. RRF merge
    const rrfResults = rrfMerge(
      vectorResults.map((r) => ({ chunkId: r.chunkId, rank: r.rank })),
      ftsResults.map((r) => ({ chunkId: r.chunkId, rank: r.rank })),
    );

    // Build a lookup map for chunk data
    const chunkMap = new Map<string, VectorSearchResult | FtsSearchResult>();
    for (const r of vectorResults) chunkMap.set(r.chunkId, r);
    for (const r of ftsResults) {
      if (!chunkMap.has(r.chunkId)) chunkMap.set(r.chunkId, r);
    }

    // 5. Rerank (3-tier chain)
    const rerankerInput: RerankerChunk[] = rrfResults
      .map((r) => {
        const chunk = chunkMap.get(r.chunkId);
        if (!chunk) return null;
        return { chunkId: r.chunkId, content: chunk.content };
      })
      .filter((c): c is RerankerChunk => c !== null);

    const rerankerResult = await this.deps.rerankerChain.rerank({
      query,
      chunks: rerankerInput,
    });

    // Apply reranker scores and filter by threshold.
    // Guard against reranker returning IDs not in chunkMap (defensive filter).
    let scoredChunks = rerankerResult.scores
      .filter((s) => chunkMap.has(s.chunkId) && s.score >= config.rerankerThreshold)
      .map((s) => {
        const chunk = chunkMap.get(s.chunkId)!;
        return {
          chunkId: s.chunkId,
          documentId: chunk.documentId,
          content: chunk.content,
          score: s.score,
          metadata: chunk.metadata,
          // Use the chunk's own embedding for MMR diversity scoring.
          // VectorSearchResult carries the embedding; FTS-only chunks fall back
          // to the query embedding (treating them as maximally similar to any
          // selected chunk — conservative, avoids selecting multiple FTS-only results).
          embedding: (chunk as VectorSearchResult).embedding ?? embedding,
        };
      });

    // Enforce topK output cap unconditionally — MMR and token-budget do not guarantee this.
    scoredChunks = scoredChunks.slice(0, config.topK);

    // 6. MMR diversity filter
    if (config.mmrEnabled && scoredChunks.length > 3) {
      const mmrCandidates: MMRCandidate[] = scoredChunks.map((c) => ({
        chunkId: c.chunkId,
        score: c.score,
        embedding: c.embedding,
      }));

      const mmrResults = mmrFilter(mmrCandidates, {
        topK: config.topK,
        lambda: config.mmrLambda,
      });

      const mmrIds = new Set(mmrResults.map((r) => r.chunkId));
      scoredChunks = scoredChunks.filter((c) => mmrIds.has(c.chunkId));
    }

    // 7. Heuristic boosts
    const boostableChunks: BoostableChunk[] = scoredChunks.map((c) => ({
      chunkId: c.chunkId,
      score: c.score,
      content: c.content,
      lastModified: (c.metadata as { lastModified?: string }).lastModified
        ? new Date((c.metadata as { lastModified?: string }).lastModified!)
        : undefined,
      commitCount30d: (c.metadata as { commitCount30d?: number }).commitCount30d,
    }));

    const boostedChunks = applyHeuristicBoosts(boostableChunks, config.keywords);

    // 8. Per-file dedup
    // Pre-build a Map so the lookup is O(1) per chunk, not O(n).
    const scoredChunkMap = new Map(scoredChunks.map((c) => [c.chunkId, c]));
    const dedupedChunks = deduplicateByFile(
      boostedChunks.map((b) => {
        const original = scoredChunkMap.get(b.chunkId)!;
        return {
          chunkId: b.chunkId,
          documentId: original.documentId,
          content: original.content,
          score: b.score,
          metadata: original.metadata,
        };
      }),
      config.maxChunksPerFile,
    );

    // 9. Token budgeting
    const budgeted = applyTokenBudget(dedupedChunks, config.tokenBudget);

    const results: SearchResultItem[] = budgeted.selected.map((c) => ({
      chunkId: c.chunkId,
      documentId: c.documentId,
      content: c.content,
      score: c.score,
      metadata: (c as Record<string, unknown>).metadata as Record<string, unknown> ?? {},
    }));

    const response: SearchResponse = {
      results,
      totalCandidates,
      rerankerTier: rerankerResult.tier,
      cacheHit: false,
      latencyMs: Math.round(performance.now() - startTime),
    };

    // 10. Cache result
    if (this.deps.cache.shouldCache(query, config.bypassCache)) {
      await this.deps.cache.set(cacheKey, response as unknown as CacheableResult);
    }

    return response;
  }
}
