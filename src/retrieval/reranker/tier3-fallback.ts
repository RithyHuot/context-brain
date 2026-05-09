import type { RerankerInput, RerankerResult } from './types.js';

/**
 * Tier 3 — Unranked fallback.
 *
 * Preserves the original RRF order with linearly decaying scores.
 * Used only when both Tier 1 (Nemotron sidecar) and Tier 2 (in-process MiniLM) fail.
 *
 * Score formula: 1 - (index / count), giving a linear decay from 1.0 to near-0.
 * For a single chunk, score = 1.0.
 */
export function tier3Fallback(input: RerankerInput): RerankerResult {
  const { chunks } = input;
  const count = chunks.length;

  if (count === 0) {
    return { scores: [], tier: 3 };
  }

  const scores = chunks.map((chunk, index) => ({
    chunkId: chunk.chunkId,
    score: 1 - index / count,
  }));

  return { scores, tier: 3 };
}
