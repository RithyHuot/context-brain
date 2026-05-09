import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ftsSearch, buildTsQuery } from '../../src/retrieval/fts-search.js';

vi.mock('../../src/db/index.js', () => ({
  getDb: vi.fn(),
}));

vi.mock('../../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

describe('buildTsQuery', () => {
  it('converts a multi-word query into a tsquery string with & operator', () => {
    expect(buildTsQuery('handle auth request')).toBe('handle & auth & request');
  });

  it('handles single word', () => {
    expect(buildTsQuery('auth')).toBe('auth');
  });

  it('strips special characters that break tsquery syntax', () => {
    expect(buildTsQuery('foo:bar | baz!')).toBe('foo & bar & baz');
  });

  it('deduplicates words', () => {
    expect(buildTsQuery('auth auth login')).toBe('auth & login');
  });

  it('returns empty string for empty input', () => {
    expect(buildTsQuery('')).toBe('');
  });

  it('handles camelCase by splitting into parts', () => {
    // camelCase split: handleAuthRequest -> handle, Auth, Request
    expect(buildTsQuery('handleAuthRequest')).toBe('handleauthrequest & handle & auth & request');
  });
});

describe('ftsSearch', () => {
  const mockDb = {
    execute: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const { getDb } = await import('../../src/db/index.js');
    (getDb as ReturnType<typeof vi.fn>).mockReturnValue(mockDb);
  });

  it('returns ranked results from tsvector search', async () => {
    mockDb.execute.mockResolvedValue({
      rows: [
        { id: 'chunk-1', documentId: 'doc-1', content: 'fn handle_auth()', ftsRank: 0.8, metadata: {} },
        { id: 'chunk-2', documentId: 'doc-2', content: 'fn validate()', ftsRank: 0.5, metadata: {} },
      ],
    });

    const results = await ftsSearch({
      collectionId: 'col-1',
      query: 'handle auth',
      topK: 10,
    });

    expect(results).toHaveLength(2);
    expect(results[0].rank).toBe(1);
    expect(results[1].rank).toBe(2);
    expect(results[0].chunkId).toBe('chunk-1');
  });

  it('returns empty array for empty query', async () => {
    const results = await ftsSearch({
      collectionId: 'col-1',
      query: '',
      topK: 10,
    });

    expect(results).toEqual([]);
    expect(mockDb.execute).not.toHaveBeenCalled();
  });

  it('falls back to trigram search when tsvector query throws (e.g. all stop words)', async () => {
    mockDb.execute
      .mockRejectedValueOnce(new Error('syntax error in tsquery: "the & a"'))
      .mockResolvedValueOnce({
        rows: [
          { id: 'chunk-4', documentId: 'doc-4', content: 'the auth module', trigramSimilarity: 0.5, metadata: {} },
        ],
      });

    const results = await ftsSearch({
      collectionId: 'col-1',
      query: 'the a',
      topK: 10,
    });

    expect(mockDb.execute).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
    expect(results[0].chunkId).toBe('chunk-4');
  });

  it('re-throws unexpected DB errors (not stop-word tsquery errors)', async () => {
    mockDb.execute.mockRejectedValueOnce(new Error('connection refused'));

    await expect(
      ftsSearch({ collectionId: 'col-1', query: 'auth', topK: 10 }),
    ).rejects.toThrow('connection refused');
  });

  it('falls back to trigram search when tsvector returns no results', async () => {
    // First call (tsvector) returns empty, second call (trigram) returns results
    mockDb.execute
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: 'chunk-3', documentId: 'doc-3', content: 'handleClk', trigramSimilarity: 0.6, metadata: {} },
        ],
      });

    const results = await ftsSearch({
      collectionId: 'col-1',
      query: 'handleClick',
      topK: 10,
    });

    expect(mockDb.execute).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
    expect(results[0].chunkId).toBe('chunk-3');
  });

  it('re-throws unexpected DB errors (not stop-word related)', async () => {
    const connectionError = Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' });
    mockDb.execute.mockRejectedValueOnce(connectionError);

    await expect(
      ftsSearch({ collectionId: 'col-1', query: 'auth', topK: 10 }),
    ).rejects.toThrow('Connection refused');
    // Trigram fallback should NOT be called for non-stop-word errors
    expect(mockDb.execute).toHaveBeenCalledTimes(1);
  });

  it('falls back to trigram when PostgreSQL raises code 42601 (syntax_error from stop words)', async () => {
    const stopWordError = Object.assign(new Error('syntax error in tsquery'), { code: '42601' });
    mockDb.execute
      .mockRejectedValueOnce(stopWordError)
      .mockResolvedValueOnce({
        rows: [
          { id: 'chunk-5', documentId: 'doc-5', content: 'the module', trigramSimilarity: 0.4, metadata: {} },
        ],
      });

    const results = await ftsSearch({ collectionId: 'col-1', query: 'the', topK: 10 });
    expect(mockDb.execute).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1);
    expect(results[0].chunkId).toBe('chunk-5');
  });
});
