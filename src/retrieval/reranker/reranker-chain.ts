import type { RerankerInput, RerankerResult, Reranker } from './types.js';
import { tier3Fallback } from './tier3-fallback.js';
import { logger } from '../../lib/logger.js';

type LogFn = (message: string, error: Error) => void;

const defaultLog: LogFn = (message, error) => {
  logger.warn({ err: error }, message);
};

/**
 * 3-tier reranker chain.
 *
 * Tries Tier 1 (Nemotron sidecar) -> Tier 2 (in-process MiniLM) -> Tier 3 (unranked fallback).
 * Failures are non-fatal — the chain always returns a result.
 *
 * Tier 1 is skipped when constructed with `null` (e.g. RERANKER_TIER1_ENABLED=false).
 *
 * "Three-tier resilient chain — retrieval never fails due to reranker unavailability"
 */
export class RerankerChain implements Reranker {
  constructor(
    private tier1: Reranker | null,
    private tier2: Reranker,
    private logWarning: LogFn = defaultLog,
  ) {}

  async rerank(input: RerankerInput): Promise<RerankerResult> {
    if (input.chunks.length === 0) {
      return { scores: [], tier: 3 };
    }

    // Tier 1 — Nemotron sidecar (skipped when disabled)
    if (this.tier1) {
      try {
        return await this.tier1.rerank(input);
      } catch (err) {
        this.logWarning(
          'Tier 1 reranker (Nemotron sidecar) failed, falling to Tier 2',
          err instanceof Error ? err : new Error(String(err)),
        );
      }
    }

    // Tier 2 — In-process cross-encoder
    try {
      return await this.tier2.rerank(input);
    } catch (err) {
      this.logWarning(
        'Tier 2 reranker (in-process MiniLM) failed, falling to Tier 3 (unranked)',
        err instanceof Error ? err : new Error(String(err)),
      );
    }

    // Tier 3 — Unranked fallback (always succeeds)
    return tier3Fallback(input);
  }
}
