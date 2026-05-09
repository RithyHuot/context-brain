import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnValue({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    }),
  },
}));

vi.mock('../../src/config.js', () => ({
  loadConfig: vi.fn().mockReturnValue({ OLLAMA_URL: 'http://localhost:11434' }),
  resetConfig: vi.fn(),
  chunkingConfig: {
    maxChunkSize: 1500,
    overlap: 200,
    codeMaxChars: 1800,
  },
}));

vi.mock('../../src/db/index.js', () => ({
  getDb: vi.fn(),
  resetDb: vi.fn(),
}));

vi.mock('../../src/lib/redis.js', () => ({
  getRedis: vi.fn().mockReturnValue({
    publish: vi.fn().mockResolvedValue(1),
  }),
  resetRedis: vi.fn(),
}));

vi.mock('../../src/documents/document-status.js', () => ({
  transitionDocumentStatus: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/workers/incremental-indexing.js', () => ({
  shouldSkipDocument: vi.fn().mockReturnValue(false),
}));

vi.mock('../../src/ingestion/chunking/index.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../src/ingestion/chunking/index.js')
  >('../../src/ingestion/chunking/index.js');
  return {
    ...actual,
    chunkDocument: vi.fn().mockResolvedValue([
      { text: 'chunk 1', startLine: 0, endLine: 10 },
    ]),
  };
});

vi.mock('../../src/summarization/chunk-summarizer.js', () => ({
  ChunkSummarizer: vi.fn().mockImplementation(() => ({
    summarizeBatch: vi.fn().mockResolvedValue(['summarized chunk 1']),
  })),
}));

vi.mock('../../src/embedding/embedding-provider.js', () => ({
  EmbeddingProvider: vi.fn().mockImplementation(() => ({
    embed: vi.fn().mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      provider: 'ollama',
      dimensions: 768,
    }),
    dispose: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock('../../src/db/pgvector-operations.js', () => ({
  insertDocumentChunks: vi.fn().mockResolvedValue(undefined),
}));

import { processEmbedJob } from '../../src/workers/embed-job-processor.js';
import { getDb } from '../../src/db/index.js';
import { transitionDocumentStatus } from '../../src/documents/document-status.js';
import { EmbeddingProvider } from '../../src/embedding/embedding-provider.js';
import { shouldSkipDocument } from '../../src/workers/incremental-indexing.js';

const DOC_ID = '00000000-0000-0000-0000-000000000001';
const COLL_ID = '00000000-0000-0000-0000-000000000002';

const mockDocument = {
  id: DOC_ID,
  collectionId: COLL_ID,
  name: 'test.md',
  content: 'Hello world',
  status: 'unprocessed',
  metadata: null,
};

const mockCollection = {
  id: COLL_ID,
  embeddingModel: 'nomic-embed-text-v2-moe',
  embeddingDimensions: 768,
  chunkingConfig: {
    strategy: 'markdown',
    maxChunkSize: 1500,
    overlap: 200,
    summarizeChunks: false,
  },
};

describe('processEmbedJob', () => {
  let mockDb: any;

  beforeEach(() => {
    vi.clearAllMocks();

    // Reset shouldSkipDocument to false (clearAllMocks preserves mockReturnValue
    // implementations, so tests that set it to true would bleed into later tests)
    vi.mocked(shouldSkipDocument).mockReturnValue(false);

    // Restore default EmbeddingProvider impl; some tests override it to reject,
    // and clearAllMocks does not wipe mockImplementation (only call history).
    vi.mocked(EmbeddingProvider).mockImplementation(() => ({
      embed: vi.fn().mockResolvedValue({
        embeddings: [[0.1, 0.2, 0.3]],
        provider: 'ollama',
        dimensions: 768,
      }),
      dispose: vi.fn().mockResolvedValue(undefined),
    }) as any);

    mockDb = {
      query: {
        documents: {
          findFirst: vi.fn().mockResolvedValue(mockDocument),
        },
        collections: {
          findFirst: vi.fn().mockResolvedValue(mockCollection),
        },
      },
    };

    vi.mocked(getDb).mockReturnValue(mockDb);
  });

  it('transitions document from unprocessed → processing → indexed on success', async () => {
    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    const calls = vi.mocked(transitionDocumentStatus).mock.calls;
    expect(calls[0][0]).toMatchObject({ from: 'unprocessed', to: 'processing' });
    expect(calls[1][0]).toMatchObject({ from: 'processing', to: 'indexed' });
  });

  it('transitions document to error status when embedding fails', async () => {
    vi.mocked(EmbeddingProvider).mockImplementation(() => ({
      embed: vi.fn().mockRejectedValue(new Error('Ollama connection refused')),
      dispose: vi.fn().mockResolvedValue(undefined),
    }) as any);

    await expect(
      processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID }),
    ).rejects.toThrow('Ollama connection refused');

    const calls = vi.mocked(transitionDocumentStatus).mock.calls;
    expect(calls[0][0]).toMatchObject({ from: 'unprocessed', to: 'processing' });
    expect(calls[1][0]).toMatchObject({
      from: 'processing',
      to: 'error',
      errorMessage: 'Ollama connection refused',
    });
  });

  it('skips already-indexed documents without transitioning status', async () => {
    vi.mocked(shouldSkipDocument).mockReturnValue(true);

    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    expect(transitionDocumentStatus).not.toHaveBeenCalled();
  });

  it('rejects invalid job payload with AppError', async () => {
    await expect(
      processEmbedJob({ documentId: 'not-a-uuid', collectionId: COLL_ID }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('throws NOT_FOUND when document does not exist', async () => {
    mockDb.query.documents.findFirst.mockResolvedValue(undefined);

    await expect(
      processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('throws NOT_FOUND when collection does not exist', async () => {
    mockDb.query.collections.findFirst.mockResolvedValue(undefined);

    await expect(
      processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('throws VALIDATION_ERROR when collection has invalid chunkingConfig', async () => {
    mockDb.query.collections.findFirst.mockResolvedValue({
      ...mockCollection,
      chunkingConfig: { strategy: 'unknown', maxChunkSize: -1, overlap: 0, summarizeChunks: false },
    });

    await expect(
      processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('routes per file: .go document is chunked with strategy=code, language=go', async () => {
    const { chunkDocument } = await import('../../src/ingestion/chunking/index.js');
    mockDb.query.documents.findFirst.mockResolvedValue({
      ...mockDocument,
      name: 'api/combiner/combine.go',
    });

    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    expect(chunkDocument).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ strategy: 'code', language: 'go' }),
    );
  });

  it('falls back to collection strategy when file type is unknown', async () => {
    const { chunkDocument } = await import('../../src/ingestion/chunking/index.js');
    mockDb.query.documents.findFirst.mockResolvedValue({
      ...mockDocument,
      name: 'config.weird', // not recognized by selectStrategy
    });

    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    // Collection strategy in the fixture is 'markdown'
    expect(chunkDocument).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ strategy: 'markdown', language: undefined }),
    );
  });

  it('passes codeMaxChars default through to chunkDocument', async () => {
    const { chunkDocument } = await import('../../src/ingestion/chunking/index.js');
    mockDb.query.documents.findFirst.mockResolvedValue({
      ...mockDocument,
      name: 'main.py',
    });

    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    expect(chunkDocument).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ codeMaxChars: expect.any(Number) }),
    );
  });

  it('calls ChunkSummarizer when summarizeChunks is true', async () => {
    const { ChunkSummarizer } = await import('../../src/summarization/chunk-summarizer.js');
    const mockSummarizeBatch = vi.fn().mockResolvedValue(['summarized text']);
    vi.mocked(ChunkSummarizer).mockImplementation(() => ({
      summarizeBatch: mockSummarizeBatch,
    }) as any);

    mockDb.query.collections.findFirst.mockResolvedValue({
      ...mockCollection,
      chunkingConfig: { ...mockCollection.chunkingConfig, summarizeChunks: true },
    });

    const { EmbeddingProvider: EP } = await import('../../src/embedding/embedding-provider.js');
    const mockEmbed = vi.fn().mockResolvedValue({
      embeddings: [[0.1, 0.2, 0.3]],
      provider: 'ollama',
      dimensions: 768,
    });
    vi.mocked(EP).mockImplementation(() => ({
      embed: mockEmbed,
      dispose: vi.fn().mockResolvedValue(undefined),
    }) as any);

    await processEmbedJob({ documentId: DOC_ID, collectionId: COLL_ID });

    expect(mockSummarizeBatch).toHaveBeenCalledWith(['chunk 1']);
    expect(mockEmbed).toHaveBeenCalledWith(['summarized text']);
  });
});
