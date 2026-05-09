import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import type { RankedResult } from './rrf-merge.js';

export interface VectorSearchParams {
  collectionId: string;
  embedding: number[];
  topK: number;
  similarityThreshold: number;
}

export interface VectorSearchResult extends RankedResult {
  documentId: string;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
  /** Chunk's own embedding vector — present for vector search results, used by MMR. */
  embedding: number[];
}

/**
 * Perform vector similarity search using pgvector cosine distance.
 *
 * Uses the `<=>` cosine distance operator. pgvector returns distance (0 = identical),
 * so we convert to similarity: 1 - distance.
 *
 * Similarity is computed once in a subquery and referenced for both the WHERE
 * filter and the ORDER BY, avoiding repeated evaluation of the `<=>` expression.
 *
 * The HNSW index on document_chunks.embedding handles the approximate nearest
 * neighbor search. MVCC ensures consistent reads during concurrent indexing.
 */
export async function vectorSearch(
  params: VectorSearchParams,
): Promise<VectorSearchResult[]> {
  const { collectionId, embedding, topK, similarityThreshold } = params;

  if (!embedding.every((v) => Number.isFinite(v))) {
    throw AppError.internal('embedding contains non-finite values');
  }

  const db = getDb();

  const embeddingStr = `[${embedding.join(',')}]`;

  // Compute similarity once in a subquery and filter/order in the outer query
  // to avoid re-evaluating the pgvector <=> expression for each clause.
  const result = await db.execute(sql`
    SELECT id, "documentId", content, metadata, "chunkEmbedding", similarity
    FROM (
      SELECT
        id,
        document_id AS "documentId",
        content,
        metadata,
        embedding::text AS "chunkEmbedding",
        1 - (embedding <=> ${embeddingStr}::vector) AS similarity
      FROM document_chunks
      WHERE collection_id = ${collectionId}
        AND embedding IS NOT NULL
    ) AS ranked_chunks
    WHERE similarity >= ${similarityThreshold}
    ORDER BY similarity DESC
    LIMIT ${topK}
  `);

  return (result.rows as Array<{
    id: string;
    documentId: string;
    content: string;
    metadata: Record<string, unknown>;
    chunkEmbedding: string | null;
    similarity: number;
  }>).map((row, index) => ({
    chunkId: row.id,
    documentId: row.documentId,
    content: row.content,
    score: row.similarity,
    metadata: row.metadata ?? {},
    // pgvector returns embeddings as '[0.1,0.2,...]' strings; parse to number[].
    embedding: row.chunkEmbedding
      ? row.chunkEmbedding.slice(1, -1).split(',').map(Number)
      : [],
    rank: index + 1, // 1-indexed for RRF
  }));
}
