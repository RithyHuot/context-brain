import { eq, sql } from 'drizzle-orm';
import { logger } from '../lib/logger.js';
import { getDb } from './index.js';
import { documentChunks } from './schema.js';

const INSERT_BATCH_SIZE = 100;

export interface DocumentChunkInsert {
  documentId: string;
  collectionId: string;
  content: string;
  chunkIndex: number;
  tokenCount?: number;
  embedding: number[];
  metadata?: Record<string, unknown>;
}

export async function insertDocumentChunks(
  chunks: DocumentChunkInsert[],
): Promise<void> {
  if (chunks.length === 0) return;

  const db = getDb();

  await db.transaction(async (tx) => {
    const documentId = chunks[0].documentId;
    await tx
      .delete(documentChunks)
      .where(eq(documentChunks.documentId, documentId));

    for (let i = 0; i < chunks.length; i += INSERT_BATCH_SIZE) {
      const batch = chunks.slice(i, i + INSERT_BATCH_SIZE);

      const rows = batch.map((chunk) => ({
        documentId: chunk.documentId,
        collectionId: chunk.collectionId,
        content: chunk.content,
        chunkIndex: chunk.chunkIndex,
        tokenCount: chunk.tokenCount ?? null,
        embedding: sql`${JSON.stringify(chunk.embedding)}::vector`,
        metadata: chunk.metadata ?? {},
      }));

      await tx.insert(documentChunks).values(rows);
    }

    logger.debug(
      { documentId, chunkCount: chunks.length },
      'Inserted document chunks with embeddings',
    );
  });
}

export async function deleteDocumentChunks(
  documentId: string,
): Promise<void> {
  const db = getDb();

  await db
    .delete(documentChunks)
    .where(eq(documentChunks.documentId, documentId));

  logger.debug({ documentId }, 'Deleted document chunks');
}

