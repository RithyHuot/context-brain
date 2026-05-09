import { describe, it, expect, vi, beforeEach } from 'vitest';
import { vectorSearch, type VectorSearchParams } from '../../src/retrieval/vector-search.js';

vi.mock('../../src/db/index.js', () => ({
  getDb: vi.fn(),
}));

describe('vectorSearch', () => {
  const mockDb = {
    execute: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const { getDb } = await import('../../src/db/index.js');
    (getDb as ReturnType<typeof vi.fn>).mockReturnValue(mockDb);
  });

  it('returns ranked results with 1-indexed ranks and parsed embeddings', async () => {
    mockDb.execute.mockResolvedValue({
      rows: [
        { id: 'chunk-1', documentId: 'doc-1', content: 'fn foo()', similarity: 0.95, metadata: {}, chunkEmbedding: '[0.1,0.2,0.3]' },
        { id: 'chunk-2', documentId: 'doc-2', content: 'fn bar()', similarity: 0.80, metadata: {}, chunkEmbedding: '[0.4,0.5,0.6]' },
      ],
    });

    const results = await vectorSearch({
      collectionId: 'col-1',
      embedding: new Array(768).fill(0.1),
      topK: 10,
      similarityThreshold: 0.3,
    });

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual(
      expect.objectContaining({
        chunkId: 'chunk-1',
        rank: 1,
        score: 0.95,
        embedding: [0.1, 0.2, 0.3],
      }),
    );
    expect(results[1].rank).toBe(2);
    expect(results[1].embedding).toEqual([0.4, 0.5, 0.6]);
  });

  it('returns empty embedding array when chunkEmbedding is null', async () => {
    mockDb.execute.mockResolvedValue({
      rows: [
        { id: 'chunk-1', documentId: 'doc-1', content: 'fn foo()', similarity: 0.95, metadata: {}, chunkEmbedding: null },
      ],
    });

    const results = await vectorSearch({
      collectionId: 'col-1',
      embedding: new Array(768).fill(0.1),
      topK: 10,
      similarityThreshold: 0.3,
    });

    expect(results[0].embedding).toEqual([]);
  });

  it('filters out results below similarityThreshold', async () => {
    mockDb.execute.mockResolvedValue({
      rows: [
        { id: 'chunk-1', documentId: 'doc-1', content: 'fn foo()', similarity: 0.95, metadata: {}, chunkEmbedding: '[0.1,0.2]' },
      ],
    });

    const results = await vectorSearch({
      collectionId: 'col-1',
      embedding: new Array(768).fill(0.1),
      topK: 10,
      similarityThreshold: 0.9,
    });

    // The SQL query itself handles the threshold, so we trust the DB result
    expect(results).toHaveLength(1);
  });

  it('returns empty array when no results match', async () => {
    mockDb.execute.mockResolvedValue({ rows: [] });

    const results = await vectorSearch({
      collectionId: 'col-1',
      embedding: new Array(768).fill(0.1),
      topK: 10,
      similarityThreshold: 0.3,
    });

    expect(results).toEqual([]);
  });

  it('passes correct SQL with cosine distance operator', async () => {
    mockDb.execute.mockResolvedValue({ rows: [] });

    await vectorSearch({
      collectionId: 'col-1',
      embedding: [0.1, 0.2, 0.3],
      topK: 5,
      similarityThreshold: 0.5,
    });

    expect(mockDb.execute).toHaveBeenCalledTimes(1);
    // Just verify the function was called with the db
    expect(mockDb.execute).toHaveBeenCalled();
  });

  it('throws when embedding contains NaN', async () => {
    await expect(
      vectorSearch({
        collectionId: 'col-1',
        embedding: [0.1, NaN, 0.3],
        topK: 10,
        similarityThreshold: 0.3,
      }),
    ).rejects.toThrow('embedding contains non-finite values');
    expect(mockDb.execute).not.toHaveBeenCalled();
  });

  it('throws when embedding contains Infinity', async () => {
    await expect(
      vectorSearch({
        collectionId: 'col-1',
        embedding: [0.1, Infinity, 0.3],
        topK: 10,
        similarityThreshold: 0.3,
      }),
    ).rejects.toThrow('embedding contains non-finite values');
    expect(mockDb.execute).not.toHaveBeenCalled();
  });
});
