import type { RerankerInput, RerankerResult, Reranker } from './types.js';
import { loadConfig } from '../../config.js';
import { AppError } from '../../lib/errors.js';

export interface Tier1Config {
  baseUrl: string;
  timeoutMs: number;
  maxChunks: number;
}

function getDefaultConfig(): Tier1Config {
  const config = loadConfig();
  return {
    baseUrl: config.RERANKER_URL,
    timeoutMs: 3_000,
    maxChunks: config.RERANKER_MAX_CHUNKS,
  };
}

/**
 * Tier 1 — Nemotron sidecar reranker.
 *
 * Calls the Python FastAPI reranker service at POST /rerank.
 * The sidecar runs nvidia/llama-nemotron-rerank-1b-v2 and processes
 * texts in batches of 16 server-side.
 *
 * Caps input at maxChunks (default 200) to prevent OOM on the sidecar.
 * Throws on 5xx, timeout, or network error — caller (reranker-chain) catches and falls through.
 */
export class Tier1SidecarReranker implements Reranker {
  private config: Tier1Config;

  constructor(config?: Partial<Tier1Config>) {
    const defaults = getDefaultConfig();
    const merged = { ...defaults, ...config };
    // Guard against non-positive maxChunks (e.g. from a NaN or negative env var parse)
    if (!Number.isFinite(merged.maxChunks) || merged.maxChunks <= 0) {
      merged.maxChunks = defaults.maxChunks;
    }
    this.config = merged;
  }

  async rerank(input: RerankerInput): Promise<RerankerResult> {
    const { query, chunks } = input;
    const { baseUrl, timeoutMs, maxChunks } = this.config;

    // Cap at maxChunks to prevent sidecar OOM
    const truncatedChunks = chunks.slice(0, maxChunks);
    const texts = truncatedChunks.map((c) => c.content);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}/rerank`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, texts }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AppError(
          502,
          'SERVICE_UNAVAILABLE',
          `Reranker sidecar returned ${response.status}: ${response.statusText}`,
        );
      }

      const data = (await response.json()) as { scores: number[] };

      if (!Array.isArray(data.scores) || data.scores.length !== truncatedChunks.length) {
        throw AppError.internal(
          `Reranker sidecar returned ${data.scores?.length ?? 0} scores for ${truncatedChunks.length} chunks`,
        );
      }

      if (data.scores.some((s) => !Number.isFinite(s))) {
        throw AppError.internal('Reranker sidecar returned non-finite score values');
      }

      return {
        tier: 1,
        scores: truncatedChunks.map((chunk, i) => ({
          chunkId: chunk.chunkId,
          score: data.scores[i],
        })),
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
