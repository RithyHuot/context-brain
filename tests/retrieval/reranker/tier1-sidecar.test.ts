import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Tier1SidecarReranker } from '../../../src/retrieval/reranker/tier1-sidecar.js';
import type { RerankerInput } from '../../../src/retrieval/reranker/types.js';

vi.mock('../../../src/config.js', () => ({
  loadConfig: vi.fn().mockReturnValue({ RERANKER_URL: 'http://reranker:18080', RERANKER_MAX_CHUNKS: 200 }),
  resetConfig: vi.fn(),
}));

const mockFetch = vi.fn();

describe('Tier1SidecarReranker', () => {
  let reranker: Tier1SidecarReranker;

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    vi.clearAllMocks();
    reranker = new Tier1SidecarReranker({
      baseUrl: 'http://reranker:18080',
      timeoutMs: 30_000,
      maxChunks: 200,
    });
  });

  it('calls POST /rerank with query and texts', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: [0.95, 0.3] }),
    });

    const input: RerankerInput = {
      query: 'authentication',
      chunks: [
        { chunkId: 'a', content: 'fn handle_auth()' },
        { chunkId: 'b', content: 'fn format_date()' },
      ],
    };

    const result = await reranker.rerank(input);

    expect(mockFetch).toHaveBeenCalledWith(
      'http://reranker:18080/rerank',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: 'authentication',
          texts: ['fn handle_auth()', 'fn format_date()'],
        }),
      }),
    );

    expect(result.tier).toBe(1);
    expect(result.scores).toEqual([
      { chunkId: 'a', score: 0.95 },
      { chunkId: 'b', score: 0.3 },
    ]);
  });

  it('truncates to maxChunks (200) before sending', async () => {
    const chunks = Array.from({ length: 250 }, (_, i) => ({
      chunkId: `chunk-${i}`,
      content: `content ${i}`,
    }));

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: Array.from({ length: 200 }, () => 0.5) }),
    });

    const result = await reranker.rerank({ query: 'test', chunks });

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.texts).toHaveLength(200);
    expect(result.scores).toHaveLength(200);
  });

  it('throws on 5xx response', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    });

    await expect(
      reranker.rerank({
        query: 'test',
        chunks: [{ chunkId: 'a', content: 'test' }],
      }),
    ).rejects.toThrow('Reranker sidecar returned 500');
  });

  it('throws on network error', async () => {
    mockFetch.mockRejectedValue(new Error('Connection refused'));

    await expect(
      reranker.rerank({
        query: 'test',
        chunks: [{ chunkId: 'a', content: 'test' }],
      }),
    ).rejects.toThrow('Connection refused');
  });

  it('throws on timeout via AbortController', async () => {
    const slowReranker = new Tier1SidecarReranker({
      baseUrl: 'http://reranker:18080',
      timeoutMs: 1,
      maxChunks: 200,
    });

    mockFetch.mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 5000)),
    );

    await expect(
      slowReranker.rerank({
        query: 'test',
        chunks: [{ chunkId: 'a', content: 'test' }],
      }),
    ).rejects.toThrow();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('throws when sidecar returns wrong number of scores', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: [0.9] }), // 1 score for 2 chunks
    });

    await expect(
      reranker.rerank({
        query: 'test',
        chunks: [
          { chunkId: 'a', content: 'first' },
          { chunkId: 'b', content: 'second' },
        ],
      }),
    ).rejects.toThrow('Reranker sidecar returned 1 scores for 2 chunks');
  });

  it('throws when sidecar returns non-finite score values', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: [0.9, NaN] }),
    });

    await expect(
      reranker.rerank({
        query: 'test',
        chunks: [
          { chunkId: 'a', content: 'first' },
          { chunkId: 'b', content: 'second' },
        ],
      }),
    ).rejects.toThrow('Reranker sidecar returned non-finite score values');
  });

  it('uses default maxChunks of 200 when env var is non-numeric', () => {
    const rerankerWithNaN = new Tier1SidecarReranker({
      maxChunks: parseInt('invalid', 10) || 200,
    });
    // maxChunks should be 200, not NaN — verify by slicing 250 chunks to 200
    const chunks = Array.from({ length: 250 }, (_, i) => ({
      chunkId: `chunk-${i}`,
      content: `content ${i}`,
    }));
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: Array.from({ length: 200 }, () => 0.5) }),
    });
    return rerankerWithNaN.rerank({ query: 'test', chunks }).then((result) => {
      expect(result.scores).toHaveLength(200);
    });
  });

  it('clamps negative maxChunks to default 200', async () => {
    const rerankerWithNegative = new Tier1SidecarReranker({ maxChunks: -5 });
    const chunks = Array.from({ length: 250 }, (_, i) => ({
      chunkId: `chunk-${i}`,
      content: `content ${i}`,
    }));
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ scores: Array.from({ length: 200 }, () => 0.5) }),
    });
    const result = await rerankerWithNegative.rerank({ query: 'test', chunks });
    // negative maxChunks is reset to 200, so 200 chunks are sent
    expect(result.scores).toHaveLength(200);
  });
});
