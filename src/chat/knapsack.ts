import type { ContextBlock, KnapsackResult } from './types.js';

/**
 * Calculate value density for a context block.
 * Higher density = more information value per token consumed.
 *
 * Formula: (score * compressionRatio) / tokens
 *
 * A pre-summarized block (compressionRatio > 1) with a high relevance score
 * will have higher density than a raw block of equivalent score that costs
 * more tokens.
 */
function valueDensity(block: ContextBlock): number {
  // Guard against zero-token blocks: treat as infinitely dense (free)
  if (block.tokens <= 0) return Infinity;
  return (block.score * block.compressionRatio) / block.tokens;
}

/**
 * Greedy knapsack selection of context blocks.
 *
 * Sorts blocks by value density descending, then greedily selects blocks
 * that fit within the token budget. Blocks that don't fit are pruned.
 *
 * Selected blocks maintain value-density order (highest first) for the
 * assembled prompt's MIDDLE section.
 *
 * Pruned blocks are NOT given placeholders in the prompt. They ARE included
 * in the chat:sources SSE event so the UI can show which sources were found
 * but excluded due to budget constraints.
 *
 * @param blocks - Candidate context blocks from hybrid search
 * @param tokenBudget - Maximum tokens for the middle section
 * @returns Selected and pruned blocks with usage stats
 */
export function selectContextBlocks(
  blocks: ContextBlock[],
  tokenBudget: number,
): KnapsackResult {
  if (blocks.length === 0) {
    return { selected: [], pruned: [], usedTokens: 0, budgetTokens: tokenBudget };
  }

  // Sort by value density descending (do not mutate input)
  const sorted = [...blocks].sort((a, b) => valueDensity(b) - valueDensity(a));

  const selected: ContextBlock[] = [];
  const pruned: ContextBlock[] = [];
  let usedTokens = 0;

  for (const block of sorted) {
    if (usedTokens + block.tokens <= tokenBudget) {
      selected.push(block);
      usedTokens += block.tokens;
    } else {
      pruned.push(block);
    }
  }

  return { selected, pruned, usedTokens, budgetTokens: tokenBudget };
}
