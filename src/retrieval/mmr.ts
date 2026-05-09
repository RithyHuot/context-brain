export interface MMRCandidate {
  chunkId: string;
  score: number;
  embedding: number[];
}

export interface MMROptions {
  topK: number;
  lambda: number;
  /** Minimum result count to apply MMR. Below this, return input order. Default: 4 */
  minResultsForMmr?: number;
}

/**
 * Cosine similarity between two vectors.
 * Returns 0 if either vector has zero magnitude, vectors differ in length,
 * or either vector contains non-finite values.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const ai = a[i];
    const bi = b[i];
    if (!Number.isFinite(ai) || !Number.isFinite(bi)) return 0;
    dotProduct += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }

  const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
  if (magnitude === 0) return 0;

  return dotProduct / magnitude;
}

/**
 * Maximal Marginal Relevance (MMR) diversity filter.
 *
 * Iteratively selects results that balance relevance with diversity.
 * Default lambda=0.7 means 70% relevance, 30% diversity.
 *
 * MMR score = lambda * relevance(d) - (1 - lambda) * max(similarity(d, selected_i))
 *
 * MMR (Maximal Marginal Relevance): Iteratively selects results that balance
 *  relevance with diversity (lambda 0.7, enabled by default when >3 results)
 */
export function mmrFilter(
  candidates: MMRCandidate[],
  options: MMROptions,
): MMRCandidate[] {
  const { topK, lambda, minResultsForMmr = 4 } = options;

  if (candidates.length === 0) return [];

  // Guard against non-positive topK
  if (topK <= 0) return [];

  // Skip MMR when too few results
  if (candidates.length < minResultsForMmr) {
    return candidates.slice(0, topK);
  }

  const selected: MMRCandidate[] = [];
  const remaining = new Set(candidates.map((_, i) => i));

  // Always pick the highest-scored candidate first
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (const idx of remaining) {
    if (candidates[idx].score > bestScore) {
      bestScore = candidates[idx].score;
      bestIdx = idx;
    }
  }
  selected.push(candidates[bestIdx]);
  remaining.delete(bestIdx);

  // Iteratively select remaining candidates
  while (selected.length < topK && remaining.size > 0) {
    let bestMmrScore = -Infinity;
    let bestMmrIdx = -1;

    for (const idx of remaining) {
      const candidate = candidates[idx];
      const relevance = candidate.score;

      // Max similarity to any already-selected result
      let maxSimilarity = -Infinity;
      for (const sel of selected) {
        const sim = cosineSimilarity(candidate.embedding, sel.embedding);
        if (sim > maxSimilarity) {
          maxSimilarity = sim;
        }
      }

      const mmrScore = lambda * relevance - (1 - lambda) * maxSimilarity;

      if (mmrScore > bestMmrScore) {
        bestMmrScore = mmrScore;
        bestMmrIdx = idx;
      }
    }

    if (bestMmrIdx === -1) break;

    selected.push(candidates[bestMmrIdx]);
    remaining.delete(bestMmrIdx);
  }

  return selected;
}
