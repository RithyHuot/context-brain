import { describe, it, expect, vi, beforeEach } from 'vitest';
import { processEmbedJob } from '../../src/workers/embed-job-processor.js';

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

const DOC_ID = 'a3333333-3333-3333-3333-333333333333';
const COL_ID = 'b4444444-4444-4444-4444-444444444444';

// Heavy mocking of all external deps to test the flow
const mockDocument = {
  id: DOC_ID,
  collectionId: COL_ID,
  name: 'utils.ts',
  content: `
export function add(a: number, b: number): number {
  return a + b;
}

export function multiply(a: number, b: number): number {
  return a * b;
}
`.trim(),
  contentHash: 'sha256-abc',
  status: 'unprocessed',
  mimeType: 'text/x-typescript',
  metadata: { filepath: '/src/utils.ts' },
};

const mockCollection = {
  id: COL_ID,
  embeddingProvider: 'ollama',
  embeddingModel: 'nomic-embed-text-v2-moe',
  embeddingDimensions: 768,
  chunkingConfig: {
    strategy: 'recursive',
    maxChunkSize: 1500,
    overlap: 200,
    summarizeChunks: true,
  },
};

const transitionCalls: Array<{ from: string; to: string }> = [];
const insertedChunks: unknown[] = [];

vi.mock('../../src/db/index.js', () => ({
  getDb: () => ({
    query: {
      documents: {
        findFirst: vi.fn().mockResolvedValue(mockDocument),
      },
      collections: {
        findFirst: vi.fn().mockResolvedValue(mockCollection),
      },
    },
  }),
}));

vi.mock('../../src/documents/document-status.js', () => ({
  transitionDocumentStatus: vi.fn().mockImplementation(async (params: Record<string, string>) => {
    transitionCalls.push({ from: params.from, to: params.to });
  }),
}));

vi.mock('../../src/ingestion/chunking/index.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../src/ingestion/chunking/index.js')
  >('../../src/ingestion/chunking/index.js');
  return {
    ...actual,
    chunkDocument: vi.fn().mockResolvedValue([
      { text: 'function add(a, b) { return a + b; }', startLine: 0, endLine: 2 },
      { text: 'function multiply(a, b) { return a * b; }', startLine: 4, endLine: 6 },
    ]),
  };
});

vi.mock('../../src/summarization/chunk-summarizer.js', () => ({
  ChunkSummarizer: vi.fn().mockImplementation(() => ({
    summarizeBatch: vi.fn().mockResolvedValue([
      '[Summary: Adds two numbers together.]\n\nfunction add(a, b) { return a + b; }',
      '[Summary: Multiplies two numbers.]\n\nfunction multiply(a, b) { return a * b; }',
    ]),
  })),
}));

vi.mock('../../src/embedding/embedding-provider.js', () => ({
  EmbeddingProvider: vi.fn().mockImplementation(() => ({
    embed: vi.fn().mockResolvedValue({
      embeddings: [
        new Array(768).fill(0.1),
        new Array(768).fill(0.2),
      ],
      provider: 'ollama',
      dimensions: 768,
      model: 'nomic-embed-text-v2-moe',
    }),
    dispose: vi.fn(),
  })),
}));

vi.mock('../../src/db/pgvector-operations.js', () => ({
  insertDocumentChunks: vi.fn().mockImplementation(async (chunks: unknown[]) => {
    insertedChunks.push(...chunks);
  }),
}));

vi.mock('../../src/lib/redis.js', () => ({
  getRedis: () => ({
    publish: vi.fn().mockResolvedValue(1),
  }),
}));

vi.mock('../../src/config.js', () => ({
  loadConfig: () => ({
    OLLAMA_URL: 'http://localhost:11434',
  }),
  resetConfig: vi.fn(),
  chunkingConfig: {
    maxChunkSize: 1500,
    overlap: 200,
    codeMaxChars: 1800,
  },
}));

describe('Embed Pipeline Integration', () => {
  beforeEach(() => {
    transitionCalls.length = 0;
    insertedChunks.length = 0;
  });

  it('should process a document through the full pipeline', async () => {
    await processEmbedJob({
      documentId: DOC_ID,
      collectionId: COL_ID,
    });

    // Verify status transitions
    expect(transitionCalls).toEqual([
      { from: 'unprocessed', to: 'processing' },
      { from: 'processing', to: 'indexed' },
    ]);

    // Verify chunks were inserted with embeddings
    expect(insertedChunks).toHaveLength(2);
    expect(insertedChunks[0]).toEqual(
      expect.objectContaining({
        documentId: DOC_ID,
        collectionId: COL_ID,
        chunkIndex: 0,
        content: expect.stringContaining('[Summary:'),
        embedding: expect.any(Array),
      }),
    );
    expect(insertedChunks[1]).toEqual(
      expect.objectContaining({
        chunkIndex: 1,
        content: expect.stringContaining('[Summary:'),
      }),
    );
  });
});
