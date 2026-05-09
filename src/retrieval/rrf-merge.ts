export interface RankedResult {
  chunkId: string;
  rank: number;
}

export interface RRFResult {
  chunkId: string;
  score: number;
}

/**
 * Reciprocal Rank Fusion (RRF) merge.
 *
 * Combines two rank-ordered lists (1-indexed, ascending rank) into a single
 * scored list. A chunk appearing in both lists gets a higher combined score
 * than one appearing in only one. k=60 dampens the influence of top ranks
 * so the fusion is stable.
 */
export function rrfMerge(
  vectorResults: RankedResult[],
  ftsResults: RankedResult[],
  k: number = 60,
): RRFResult[] {
  const scores = new Map<string, number>();

  for (const r of vectorResults) {
    scores.set(r.chunkId, (scores.get(r.chunkId) ?? 0) + 1 / (k + r.rank));
  }
  for (const r of ftsResults) {
    scores.set(r.chunkId, (scores.get(r.chunkId) ?? 0) + 1 / (k + r.rank));
  }

  return [...scores.entries()]
    .map(([chunkId, score]) => ({ chunkId, score }))
    .sort((a, b) => b.score - a.score);
}
