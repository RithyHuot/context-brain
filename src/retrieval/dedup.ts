export interface DedupChunk {
  chunkId: string;
  documentId: string;
  score: number;
  [key: string]: unknown;
}

/**
 * Per-file deduplication.
 *
 * Limits the number of chunks from the same document to maxChunksPerFile (default 2).
 * When a document exceeds the limit, keeps the highest-scoring chunks.
 * Returns remaining chunks sorted by score descending.
 *
 * Deduplication: Limit chunks per file (default 2) to prevent one file from dominating context.
 */
export function deduplicateByFile<T extends DedupChunk>(
  chunks: T[],
  maxChunksPerFile: number = 2,
): T[] {
  if (chunks.length === 0) return [];

  // Sort by score descending so we keep highest-scoring per file
  const sorted = [...chunks].sort((a, b) => b.score - a.score);

  const fileCounts = new Map<string, number>();
  const result: T[] = [];

  for (const chunk of sorted) {
    const count = fileCounts.get(chunk.documentId) ?? 0;
    if (count < maxChunksPerFile) {
      result.push(chunk);
      fileCounts.set(chunk.documentId, count + 1);
    }
  }

  return result;
}
