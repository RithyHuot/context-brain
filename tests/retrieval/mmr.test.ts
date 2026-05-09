import { describe, it, expect } from 'vitest';
import { mmrFilter, cosineSimilarity } from '../../src/retrieval/mmr.js';
import type { MMRCandidate } from '../../src/retrieval/mmr.js';

describe('cosineSimilarity', () => {
  it('returns 1.0 for identical vectors', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1.0, 5);
  });

  it('returns 0 for orthogonal vectors', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0.0, 5);
  });

  it('returns -1 for opposite vectors', () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1.0, 5);
  });

  it('handles zero vectors gracefully (returns 0)', () => {
    expect(cosineSimilarity([0, 0], [1, 0])).toBe(0);
  });

  it('returns 0 for mismatched vector lengths', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0])).toBe(0);
  });

  it('returns 0 when either vector contains non-finite values', () => {
    expect(cosineSimilarity([1, NaN], [1, 0])).toBe(0);
    expect(cosineSimilarity([1, 0], [Infinity, 0])).toBe(0);
  });
});

describe('mmrFilter', () => {
  // Create candidates with distinct embeddings to simulate diversity
  const candidates: MMRCandidate[] = [
    { chunkId: 'a', score: 0.9, embedding: [1, 0, 0] },
    { chunkId: 'b', score: 0.85, embedding: [0.99, 0.1, 0] }, // very similar to 'a'
    { chunkId: 'c', score: 0.8, embedding: [0, 1, 0] },       // very different from 'a'
    { chunkId: 'd', score: 0.7, embedding: [0, 0, 1] },       // very different from all
    { chunkId: 'e', score: 0.6, embedding: [0.5, 0.5, 0] },   // moderate similarity
  ];

  it('selects the highest-scoring candidate first', () => {
    const result = mmrFilter(candidates, { topK: 3, lambda: 0.7 });
    expect(result[0].chunkId).toBe('a');
  });

  it('penalizes candidates similar to already-selected ones', () => {
    const result = mmrFilter(candidates, { topK: 3, lambda: 0.7 });
    // 'b' is very similar to 'a', so 'c' (diverse) should be selected before 'b'
    const ids = result.map((r) => r.chunkId);
    expect(ids).toContain('c');
    // 'b' should be pushed down due to similarity to 'a'
    const cIndex = ids.indexOf('c');
    const bIndex = ids.indexOf('b');
    if (bIndex !== -1) {
      expect(cIndex).toBeLessThan(bIndex);
    }
  });

  it('returns all candidates when topK >= count', () => {
    const result = mmrFilter(candidates, { topK: 10, lambda: 0.7 });
    expect(result).toHaveLength(5);
  });

  it('returns empty array for empty input', () => {
    expect(mmrFilter([], { topK: 5, lambda: 0.7 })).toEqual([]);
  });

  it('returns empty array when topK is 0', () => {
    expect(mmrFilter(candidates, { topK: 0, lambda: 0.7 })).toEqual([]);
  });

  it('returns empty array when topK is negative', () => {
    expect(mmrFilter(candidates, { topK: -1, lambda: 0.7 })).toEqual([]);
  });

  it('with lambda=1.0, behaves as pure relevance (no diversity)', () => {
    const result = mmrFilter(candidates, { topK: 5, lambda: 1.0 });
    // Should be sorted by score descending
    for (let i = 1; i < result.length; i++) {
      expect(result[i].score).toBeLessThanOrEqual(result[i - 1].score);
    }
  });

  it('with lambda=0.0, maximizes diversity', () => {
    const result = mmrFilter(candidates, { topK: 3, lambda: 0.0 });
    // First should still be highest score, but subsequent should maximize distance
    expect(result[0].chunkId).toBe('a');
  });

  it('is disabled (returns input order) when count <= 3', () => {
    const small = candidates.slice(0, 3);
    const result = mmrFilter(small, { topK: 3, lambda: 0.7, minResultsForMmr: 4 });
    expect(result.map((r) => r.chunkId)).toEqual(['a', 'b', 'c']);
  });
});
