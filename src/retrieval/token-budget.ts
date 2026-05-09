const CHARS_PER_TOKEN = 4;

export interface TokenBudgetChunk {
  chunkId: string;
  content: string;
  score: number;
  [key: string]: unknown;
}

export interface TokenBudgetResult<T extends TokenBudgetChunk> {
  selected: T[];
  pruned: T[];
  totalTokens: number;
}

/**
 * Estimate token count from character length.
 * Uses ~4 chars per token heuristic .
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Apply token budget to a list of chunks using greedy knapsack selection.
 *
 * Sorts by value density (score / tokens) descending, then greedily fills
 * the budget. Chunks that don't fit are pruned.
 *
 * Greedy selection by value density (score x compressionRatio / tokens)
 * Since compressionRatio is not always available at this stage, we use
 * score / tokens as a simplified density metric.
 *
 * Token Budgeting: Server-side enforcement of context window limits before
 *  sending to the LLM, estimating ~4 chars per token.
 */
export function applyTokenBudget<T extends TokenBudgetChunk>(
  chunks: T[],
  tokenBudget: number,
): TokenBudgetResult<T> {
  if (chunks.length === 0) {
    return { selected: [], pruned: [], totalTokens: 0 };
  }

  // Calculate tokens for each chunk and sort by value density
  const withTokens = chunks.map((chunk) => {
    const tokens = estimateTokens(chunk.content);
    return {
      chunk,
      tokens,
      density: chunk.score / Math.max(tokens, 1),
    };
  });

  withTokens.sort((a, b) => b.density - a.density);

  const selected: T[] = [];
  const pruned: T[] = [];
  let usedTokens = 0;

  for (const item of withTokens) {
    if (usedTokens + item.tokens <= tokenBudget) {
      selected.push(item.chunk);
      usedTokens += item.tokens;
    } else {
      pruned.push(item.chunk);
    }
  }

  return { selected, pruned, totalTokens: usedTokens };
}
