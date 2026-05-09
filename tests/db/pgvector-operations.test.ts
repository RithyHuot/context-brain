import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  insertDocumentChunks,
  deleteDocumentChunks,
  type DocumentChunkInsert,
} from '../../src/db/pgvector-operations.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const mockInsert = vi.fn();
const mockDelete = vi.fn();
const mockTransaction = vi.fn();

vi.mock('../../src/db/index.js', () => ({
  getDb: () => ({
    insert: mockInsert,
    delete: mockDelete,
    transaction: mockTransaction,
  }),
}));

describe('pgvector operations', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockInsert.mockReturnValue({
      values: vi.fn().mockResolvedValue([{ id: 'chunk-1' }]),
    });

    mockDelete.mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });

    // Transaction executes the callback with a tx object
    mockTransaction.mockImplementation(async (cb: (tx: any) => Promise<void>) => {
      await cb({
        insert: mockInsert,
        delete: mockDelete,
      });
    });
  });

  describe('insertDocumentChunks', () => {
    it('should insert chunks with embeddings', async () => {
      const chunks: DocumentChunkInsert[] = [
        {
          documentId: 'doc-1',
          collectionId: 'col-1',
          content: 'Hello world',
          chunkIndex: 0,
          tokenCount: 5,
          embedding: new Array(768).fill(0.1),
          metadata: { filepath: '/src/index.ts', startLine: 1, endLine: 10 },
        },
      ];

      await insertDocumentChunks(chunks);

      expect(mockTransaction).toHaveBeenCalled();
    });

    it('should skip insert for empty chunks array', async () => {
      await insertDocumentChunks([]);
      expect(mockTransaction).not.toHaveBeenCalled();
    });

    it('should batch insert when chunk count exceeds batch size', async () => {
      const chunks: DocumentChunkInsert[] = Array.from(
        { length: 150 },
        (_, i) => ({
          documentId: 'doc-1',
          collectionId: 'col-1',
          content: `chunk ${i}`,
          chunkIndex: i,
          tokenCount: 3,
          embedding: new Array(768).fill(0.01),
          metadata: {},
        }),
      );

      await insertDocumentChunks(chunks);

      // Should be called in batches (default batch size 100)
      expect(mockInsert).toHaveBeenCalledTimes(2);
    });
  });

  describe('deleteDocumentChunks', () => {
    it('should delete all chunks for a document', async () => {
      await deleteDocumentChunks('doc-1');
      expect(mockDelete).toHaveBeenCalled();
    });
  });
});
