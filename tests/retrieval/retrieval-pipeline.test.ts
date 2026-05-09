import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RetrievalPipeline } from '../../src/retrieval/retrieval-pipeline.js';
import type { ContextConfig } from '../../src/retrieval/context-config.js';
import { DEFAULT_CONTEXT_CONFIG } from '../../src/retrieval/context-config.js';

// Mock the logger to avoid config validation (no DATABASE_URL/REDIS_URL in unit tests).
// Use vi.hoisted so mockLoggerWarn is available inside the vi.mock() factory (TDZ-safe).
const { mockLoggerWarn } = vi.hoisted(() => ({ mockLoggerWarn: vi.fn() }));
vi.mock('../../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: mockLoggerWarn, error: vi.fn() },
}));

// Mock hydeExpand so tests don't call Ollama
const mockHydeExpand = vi.fn();
vi.mock('../../src/retrieval/hyde.js', () => ({
  hydeExpand: (...args: unknown[]) => mockHydeExpand(...args),
}));

// Mock config so hydeConfig works without a real env
vi.mock('../../src/config.js', () => ({
  hydeConfig: {
    maxGeneratedChars: 1000,
    maxQueryChars: 2000,
    promptTemplate: (q: string) => `Generate: ${q}`,
  },
}));

// Mock all pipeline dependencies
const mockVectorSearch = vi.fn();
const mockFtsSearch = vi.fn();
const mockEmbedQuery = vi.fn();
const mockRerankerChain = { rerank: vi.fn() };
const mockCache = {
  shouldCache: vi.fn().mockReturnValue(false),
  get: vi.fn().mockResolvedValue(null),
  set: vi.fn().mockResolvedValue(undefined),
};

vi.mock('../../src/retrieval/vector-search.js', () => ({
  vectorSearch: (...args: unknown[]) => mockVectorSearch(...args),
}));
vi.mock('../../src/retrieval/fts-search.js', () => ({
  ftsSearch: (...args: unknown[]) => mockFtsSearch(...args),
}));

describe('RetrievalPipeline', () => {
  let pipeline: RetrievalPipeline;

  beforeEach(() => {
    vi.clearAllMocks();

    mockCache.shouldCache.mockReturnValue(false);
    mockCache.get.mockResolvedValue(null);
    mockCache.set.mockResolvedValue(undefined);

    mockEmbedQuery.mockResolvedValue(new Array(768).fill(0.1));

    mockVectorSearch.mockResolvedValue([
      { chunkId: 'a', documentId: 'doc-1', content: 'fn handle_auth()', score: 0.9, metadata: {}, rank: 1, embedding: [0.1, 0.2] },
      { chunkId: 'b', documentId: 'doc-2', content: 'fn validate()', score: 0.8, metadata: {}, rank: 2, embedding: [0.3, 0.4] },
    ]);

    mockFtsSearch.mockResolvedValue([
      { chunkId: 'b', documentId: 'doc-2', content: 'fn validate()', score: 0.7, metadata: {}, rank: 1 },
      { chunkId: 'c', documentId: 'doc-3', content: 'fn login()', score: 0.5, metadata: {}, rank: 2 },
    ]);

    mockRerankerChain.rerank.mockResolvedValue({
      tier: 1,
      scores: [
        { chunkId: 'b', score: 0.95 },
        { chunkId: 'a', score: 0.85 },
        { chunkId: 'c', score: 0.6 },
      ],
    });

    mockHydeExpand.mockResolvedValue('expanded text');

    pipeline = new RetrievalPipeline({
      embedQuery: mockEmbedQuery,
      rerankerChain: mockRerankerChain as any,
      cache: mockCache as any,
      ollamaClient: null,
      hydeModel: 'phi4-mini',
      hydeTimeoutMs: 3000,
    });
  });

  it('runs the full pipeline and returns results', async () => {
    const result = await pipeline.search({
      collectionId: 'col-1',
      query: 'authentication',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    expect(result.results.length).toBeGreaterThan(0);
    expect(result.rerankerTier).toBe(1);
    expect(result.cacheHit).toBe(false);
    expect(result.totalCandidates).toBeGreaterThan(0);
    expect(typeof result.latencyMs).toBe('number');
  });

  it('runs vector and FTS search in parallel', async () => {
    await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    expect(mockVectorSearch).toHaveBeenCalledOnce();
    expect(mockFtsSearch).toHaveBeenCalledOnce();
  });

  it('passes the reranker tier through to the result', async () => {
    mockRerankerChain.rerank.mockResolvedValue({
      tier: 3,
      scores: [{ chunkId: 'a', score: 0.5 }],
    });

    const result = await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    expect(result.rerankerTier).toBe(3);
  });

  it('returns cached result when cache hits', async () => {
    const cachedResult = {
      results: [{ chunkId: 'cached', score: 0.99 }],
      totalCandidates: 1,
      rerankerTier: 1,
      cacheHit: true,
      latencyMs: 5,
    };

    mockCache.shouldCache.mockReturnValue(true);
    mockCache.get.mockResolvedValue(cachedResult);

    const result = await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    expect(result.cacheHit).toBe(true);
    expect(result.results[0].chunkId).toBe('cached');
    expect(mockVectorSearch).not.toHaveBeenCalled();
    expect(mockFtsSearch).not.toHaveBeenCalled();
  });

  it('applies per-file dedup limiting chunks per document', async () => {
    // 3 chunks from same doc
    mockVectorSearch.mockResolvedValue([
      { chunkId: 'a1', documentId: 'doc-1', content: 'fn1', score: 0.9, metadata: {}, rank: 1, embedding: [0.1, 0.2] },
      { chunkId: 'a2', documentId: 'doc-1', content: 'fn2', score: 0.85, metadata: {}, rank: 2, embedding: [0.3, 0.4] },
      { chunkId: 'a3', documentId: 'doc-1', content: 'fn3', score: 0.8, metadata: {}, rank: 3, embedding: [0.5, 0.6] },
    ]);
    mockFtsSearch.mockResolvedValue([]);
    mockRerankerChain.rerank.mockResolvedValue({
      tier: 3,
      scores: [
        { chunkId: 'a1', score: 0.9 },
        { chunkId: 'a2', score: 0.85 },
        { chunkId: 'a3', score: 0.8 },
      ],
    });

    const config: ContextConfig = { ...DEFAULT_CONTEXT_CONFIG, maxChunksPerFile: 2 };
    const result = await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config,
    });

    const doc1Chunks = result.results.filter((r) => r.documentId === 'doc-1');
    expect(doc1Chunks.length).toBeLessThanOrEqual(2);
  });

  it('writes result to cache when shouldCache is true and no hit', async () => {
    mockCache.shouldCache.mockReturnValue(true);
    mockCache.get.mockResolvedValue(null); // cache miss

    await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    expect(mockCache.set).toHaveBeenCalledOnce();
    const [, storedValue] = mockCache.set.mock.calls[0];
    expect(storedValue).toMatchObject({ cacheHit: false, rerankerTier: 1 });
  });

  it('filters out reranker scores for chunks not in chunkMap', async () => {
    // Reranker returns a phantom chunkId not in the search results
    mockRerankerChain.rerank.mockResolvedValue({
      tier: 1,
      scores: [
        { chunkId: 'phantom', score: 0.99 }, // not in chunkMap
        { chunkId: 'a', score: 0.85 },
      ],
    });

    const result = await pipeline.search({
      collectionId: 'col-1',
      query: 'test',
      config: DEFAULT_CONTEXT_CONFIG,
    });

    // 'phantom' should be silently dropped; only 'a' makes it through
    expect(result.results.every((r) => r.chunkId !== 'phantom')).toBe(true);
  });

  it('calls hydeExpand and passes expanded text to embedQuery when hydeEnabled is true and ollamaClient is non-null', async () => {
    mockHydeExpand.mockResolvedValue('expanded text');

    const mockOllamaClient = {} as any;
    const hydeEnabledPipeline = new RetrievalPipeline({
      embedQuery: mockEmbedQuery,
      rerankerChain: mockRerankerChain as any,
      cache: mockCache as any,
      ollamaClient: mockOllamaClient,
      hydeModel: 'phi4-mini',
      hydeTimeoutMs: 3000,
    });

    const config: ContextConfig = { ...DEFAULT_CONTEXT_CONFIG, hydeEnabled: true };
    await hydeEnabledPipeline.search({
      collectionId: 'col-1',
      query: 'authentication',
      config,
    });

    expect(mockHydeExpand).toHaveBeenCalledOnce();
    expect(mockHydeExpand).toHaveBeenCalledWith(
      'authentication',
      mockOllamaClient,
      expect.objectContaining({ model: 'phi4-mini', timeoutMs: 3000 }),
    );
    // embedQuery must receive the expanded text, not the original query
    expect(mockEmbedQuery).toHaveBeenCalledWith('expanded text');
    // FTS and reranker still use the original query
    expect(mockFtsSearch).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'authentication' }),
    );
    expect(mockRerankerChain.rerank).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'authentication' }),
    );
  });

  it('skips hydeExpand and passes original query to embedQuery when hydeEnabled is false', async () => {
    const mockOllamaClient = {} as any;
    const noHydePipeline = new RetrievalPipeline({
      embedQuery: mockEmbedQuery,
      rerankerChain: mockRerankerChain as any,
      cache: mockCache as any,
      ollamaClient: mockOllamaClient,
      hydeModel: 'phi4-mini',
      hydeTimeoutMs: 3000,
    });

    const config: ContextConfig = { ...DEFAULT_CONTEXT_CONFIG, hydeEnabled: false };
    await noHydePipeline.search({
      collectionId: 'col-1',
      query: 'authentication',
      config,
    });

    expect(mockHydeExpand).not.toHaveBeenCalled();
    expect(mockEmbedQuery).toHaveBeenCalledWith('authentication');
  });

  it('skips hydeExpand and passes original query to embedQuery when ollamaClient is null', async () => {
    // hydeEnabled true but no client — HyDE must be skipped
    const config: ContextConfig = { ...DEFAULT_CONTEXT_CONFIG, hydeEnabled: true };
    await pipeline.search({
      collectionId: 'col-1',
      query: 'authentication',
      config,
    });

    expect(mockHydeExpand).not.toHaveBeenCalled();
    expect(mockEmbedQuery).toHaveBeenCalledWith('authentication');
  });

  it('emits a logger.warn when hydeEnabled is true but ollamaClient is null', async () => {
    // Operator misconfiguration: config says hyde but no client was injected
    const config: ContextConfig = { ...DEFAULT_CONTEXT_CONFIG, hydeEnabled: true };
    await pipeline.search({
      collectionId: 'col-warn',
      query: 'authentication',
      config,
    });

    expect(mockLoggerWarn).toHaveBeenCalledOnce();
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ collectionId: 'col-warn' }),
      expect.stringContaining('HyDE skipped'),
    );
  });
});
