import { describe, it, expect } from 'vitest';
import { tier3Fallback } from '../../../src/retrieval/reranker/tier3-fallback.js';
import type { RerankerInput } from '../../../src/retrieval/reranker/types.js';

describe('tier3Fallback', () => {
  it('returns linearly decaying scores in original order', () => {
    const input: RerankerInput = {
      query: 'handle auth',
      chunks: [
        { chunkId: 'a', content: 'fn handle_auth()' },
        { chunkId: 'b', content: 'fn validate()' },
        { chunkId: 'c', content: 'fn login()' },
      ],
    };

    const result = tier3Fallback(input);

    expect(result.tier).toBe(3);
    expect(result.scores).toHaveLength(3);
    // First chunk gets highest score, linearly decaying
    expect(result.scores[0].chunkId).toBe('a');
    expect(result.scores[0].score).toBeCloseTo(1.0, 5);
    expect(result.scores[1].score).toBeLessThan(result.scores[0].score);
    expect(result.scores[2].score).toBeLessThan(result.scores[1].score);
  });

  it('handles single chunk', () => {
    const result = tier3Fallback({
      query: 'test',
      chunks: [{ chunkId: 'a', content: 'test content' }],
    });

    expect(result.scores).toHaveLength(1);
    expect(result.scores[0].score).toBeCloseTo(1.0, 5);
  });

  it('handles empty chunks', () => {
    const result = tier3Fallback({ query: 'test', chunks: [] });
    expect(result.scores).toEqual([]);
    expect(result.tier).toBe(3);
  });

  it('ensures all scores are between 0 and 1', () => {
    const chunks = Array.from({ length: 100 }, (_, i) => ({
      chunkId: `chunk-${i}`,
      content: `content ${i}`,
    }));

    const result = tier3Fallback({ query: 'test', chunks });

    for (const s of result.scores) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(1);
    }
  });
});
