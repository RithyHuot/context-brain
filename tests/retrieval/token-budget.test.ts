import { describe, it, expect } from 'vitest';
import {
  estimateTokens,
  applyTokenBudget,
  type TokenBudgetChunk,
} from '../../src/retrieval/token-budget.js';

describe('estimateTokens', () => {
  it('estimates ~4 chars per token', () => {
    expect(estimateTokens('hello world')).toBe(3); // 11 chars / 4 = 2.75 -> ceil = 3
  });

  it('returns 0 for empty string', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('handles long strings', () => {
    const text = 'a'.repeat(400);
    expect(estimateTokens(text)).toBe(100); // 400 / 4 = 100
  });
});

describe('applyTokenBudget', () => {
  it('returns all chunks when within budget', () => {
    const chunks: TokenBudgetChunk[] = [
      { chunkId: 'a', content: 'a'.repeat(40), score: 0.9 }, // 10 tokens
      { chunkId: 'b', content: 'b'.repeat(40), score: 0.8 }, // 10 tokens
    ];

    const result = applyTokenBudget(chunks, 100);
    expect(result.selected).toHaveLength(2);
    expect(result.pruned).toHaveLength(0);
    expect(result.totalTokens).toBe(20);
  });

  it('prunes lowest-scored chunks when over budget', () => {
    const chunks: TokenBudgetChunk[] = [
      { chunkId: 'a', content: 'a'.repeat(400), score: 0.9 }, // 100 tokens
      { chunkId: 'b', content: 'b'.repeat(400), score: 0.8 }, // 100 tokens
      { chunkId: 'c', content: 'c'.repeat(400), score: 0.7 }, // 100 tokens
    ];

    const result = applyTokenBudget(chunks, 200);
    expect(result.selected).toHaveLength(2);
    expect(result.pruned).toHaveLength(1);
    expect(result.pruned[0].chunkId).toBe('c');
    expect(result.totalTokens).toBe(200);
  });

  it('handles empty chunks', () => {
    const result = applyTokenBudget([], 1000);
    expect(result.selected).toEqual([]);
    expect(result.pruned).toEqual([]);
    expect(result.totalTokens).toBe(0);
  });

  it('prunes all but one when budget is very small', () => {
    const chunks: TokenBudgetChunk[] = [
      { chunkId: 'a', content: 'a'.repeat(40), score: 0.9 },  // 10 tokens
      { chunkId: 'b', content: 'b'.repeat(400), score: 0.8 }, // 100 tokens
    ];

    const result = applyTokenBudget(chunks, 10);
    expect(result.selected).toHaveLength(1);
    expect(result.selected[0].chunkId).toBe('a');
  });

  it('uses value density (score/tokens) for selection when chunks have different sizes', () => {
    const chunks: TokenBudgetChunk[] = [
      { chunkId: 'big', content: 'x'.repeat(800), score: 0.9 },    // 200 tokens, density = 0.0045
      { chunkId: 'small', content: 'y'.repeat(40), score: 0.5 },   // 10 tokens, density = 0.05
    ];

    const result = applyTokenBudget(chunks, 50);
    // Small chunk has higher value density, should be selected
    expect(result.selected).toHaveLength(1);
    expect(result.selected[0].chunkId).toBe('small');
  });
});
