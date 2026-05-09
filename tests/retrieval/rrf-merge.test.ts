import { describe, it, expect } from 'vitest';
import { rrfMerge, type RankedResult } from '../../src/retrieval/rrf-merge.js';

describe('rrfMerge', () => {
  it('merges vector and FTS results with K=60', () => {
    const vectorResults: RankedResult[] = [
      { chunkId: 'a', rank: 1 },
      { chunkId: 'b', rank: 2 },
      { chunkId: 'c', rank: 3 },
    ];
    const ftsResults: RankedResult[] = [
      { chunkId: 'b', rank: 1 },
      { chunkId: 'd', rank: 2 },
      { chunkId: 'a', rank: 3 },
    ];

    const merged = rrfMerge(vectorResults, ftsResults);

    // 'b' appears in both: 1/(60+2) + 1/(60+1) = 0.01613 + 0.01639 = 0.03252
    // 'a' appears in both: 1/(60+1) + 1/(60+3) = 0.01639 + 0.01587 = 0.03226
    // 'd' appears in FTS only: 1/(60+2) = 0.01613
    // 'c' appears in vector only: 1/(60+3) = 0.01587
    expect(merged[0].chunkId).toBe('b');
    expect(merged[1].chunkId).toBe('a');
    expect(merged[2].chunkId).toBe('d');
    expect(merged[3].chunkId).toBe('c');
  });

  it('returns chunks sorted by descending RRF score', () => {
    const vector: RankedResult[] = [
      { chunkId: 'x', rank: 1 },
      { chunkId: 'y', rank: 2 },
    ];
    const fts: RankedResult[] = [{ chunkId: 'z', rank: 1 }];

    const merged = rrfMerge(vector, fts);
    for (let i = 1; i < merged.length; i++) {
      expect(merged[i].score).toBeLessThanOrEqual(merged[i - 1].score);
    }
  });

  it('handles empty vector results', () => {
    const merged = rrfMerge([], [{ chunkId: 'a', rank: 1 }]);
    expect(merged).toHaveLength(1);
    expect(merged[0].chunkId).toBe('a');
    expect(merged[0].score).toBeCloseTo(1 / 61, 5);
  });

  it('handles empty FTS results', () => {
    const merged = rrfMerge([{ chunkId: 'a', rank: 1 }], []);
    expect(merged).toHaveLength(1);
    expect(merged[0].chunkId).toBe('a');
  });

  it('handles both empty', () => {
    expect(rrfMerge([], [])).toEqual([]);
  });

  it('accepts custom K parameter', () => {
    const vector: RankedResult[] = [{ chunkId: 'a', rank: 1 }];
    const fts: RankedResult[] = [{ chunkId: 'a', rank: 1 }];

    const merged = rrfMerge(vector, fts, 10);
    // 1/(10+1) + 1/(10+1) = 2/11
    expect(merged[0].score).toBeCloseTo(2 / 11, 5);
  });

  it('chunk appearing in both lists scores higher than single-list chunk at rank 1', () => {
    const vector: RankedResult[] = [
      { chunkId: 'both', rank: 2 },
      { chunkId: 'vector-only', rank: 1 },
    ];
    const fts: RankedResult[] = [{ chunkId: 'both', rank: 1 }];

    const merged = rrfMerge(vector, fts);
    const bothScore = merged.find((r) => r.chunkId === 'both')!.score;
    const vectorOnlyScore = merged.find((r) => r.chunkId === 'vector-only')!.score;
    expect(bothScore).toBeGreaterThan(vectorOnlyScore);
  });
});
