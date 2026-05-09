import { describe, it, expect } from 'vitest';
import { deduplicateByFile, type DedupChunk } from '../../src/retrieval/dedup.js';

describe('deduplicateByFile', () => {
  it('limits chunks per file to maxChunksPerFile', () => {
    const chunks: DedupChunk[] = [
      { chunkId: 'a1', documentId: 'doc-a', score: 0.9 },
      { chunkId: 'a2', documentId: 'doc-a', score: 0.85 },
      { chunkId: 'a3', documentId: 'doc-a', score: 0.8 },
      { chunkId: 'b1', documentId: 'doc-b', score: 0.7 },
    ];

    const result = deduplicateByFile(chunks, 2);
    expect(result).toHaveLength(3); // 2 from doc-a + 1 from doc-b
    expect(result.filter((c) => c.documentId === 'doc-a')).toHaveLength(2);
    expect(result.filter((c) => c.documentId === 'doc-b')).toHaveLength(1);
  });

  it('keeps the highest-scoring chunks per file', () => {
    const chunks: DedupChunk[] = [
      { chunkId: 'a1', documentId: 'doc-a', score: 0.5 },
      { chunkId: 'a2', documentId: 'doc-a', score: 0.9 },
      { chunkId: 'a3', documentId: 'doc-a', score: 0.7 },
    ];

    const result = deduplicateByFile(chunks, 2);
    const ids = result.map((c) => c.chunkId);
    expect(ids).toContain('a2'); // highest
    expect(ids).toContain('a3'); // second highest
    expect(ids).not.toContain('a1'); // lowest, dropped
  });

  it('preserves order of remaining chunks by score descending', () => {
    const chunks: DedupChunk[] = [
      { chunkId: 'a1', documentId: 'doc-a', score: 0.9 },
      { chunkId: 'b1', documentId: 'doc-b', score: 0.85 },
      { chunkId: 'a2', documentId: 'doc-a', score: 0.8 },
      { chunkId: 'a3', documentId: 'doc-a', score: 0.7 },
      { chunkId: 'b2', documentId: 'doc-b', score: 0.6 },
    ];

    const result = deduplicateByFile(chunks, 2);
    // Should be: a1(0.9), b1(0.85), a2(0.8), b2(0.6)
    expect(result.map((c) => c.chunkId)).toEqual(['a1', 'b1', 'a2', 'b2']);
  });

  it('handles empty input', () => {
    expect(deduplicateByFile([], 2)).toEqual([]);
  });

  it('handles maxChunksPerFile = 1', () => {
    const chunks: DedupChunk[] = [
      { chunkId: 'a1', documentId: 'doc-a', score: 0.9 },
      { chunkId: 'a2', documentId: 'doc-a', score: 0.8 },
      { chunkId: 'b1', documentId: 'doc-b', score: 0.7 },
    ];

    const result = deduplicateByFile(chunks, 1);
    expect(result).toHaveLength(2);
    expect(result[0].chunkId).toBe('a1');
    expect(result[1].chunkId).toBe('b1');
  });
});
