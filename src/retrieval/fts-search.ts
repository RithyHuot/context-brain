import { sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { logger } from '../lib/logger.js';
import type { RankedResult } from './rrf-merge.js';

export interface FtsSearchParams {
  collectionId: string;
  query: string;
  topK: number;
}

export interface FtsSearchResult extends RankedResult {
  documentId: string;
  content: string;
  score: number;
  metadata: Record<string, unknown>;
}

/**
 * Split camelCase/PascalCase identifiers into individual words.
 * "handleAuthRequest" -> ["handleauthrequest", "handle", "auth", "request"]
 */
function splitCamelCase(word: string): string[] {
  const parts = word.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/\s+/);
  if (parts.length > 1) {
    return [word.toLowerCase(), ...parts];
  }
  return [word.toLowerCase()];
}

/**
 * Build a PostgreSQL tsquery string from a natural language query.
 *
 * - Splits on non-word characters (e.g. colons, pipes, bangs)
 * - Splits camelCase identifiers into parts
 * - Joins with & (AND) operator
 * - Deduplicates terms
 *
 * Note: underscore is treated as a word character (\w includes _), so
 * snake_case identifiers stay joined. This is intentional for code search —
 * "get_user" is a meaningful token and should not be split at the underscore.
 */
export function buildTsQuery(query: string): string {
  if (!query.trim()) return '';

  const words = query
    .split(/\s+/)
    .flatMap((chunk) => {
      // Split on non-word characters to handle foo:bar -> ['foo', 'bar']
      const tokens = chunk.split(/[^\w]+/).filter(Boolean);
      return tokens.flatMap((token) => splitCamelCase(token));
    });

  // Deduplicate while preserving order
  const seen = new Set<string>();
  const unique = words.filter((w) => {
    if (seen.has(w)) return false;
    seen.add(w);
    return true;
  });

  return unique.join(' & ');
}

/**
 * Return true only for PostgreSQL errors that arise from an all-stop-words
 * tsquery (error code 42601 — syntax_error). Anything else is a real DB error
 * and should propagate to the caller.
 */
function isStopWordError(err: unknown): boolean {
  if (err === null || typeof err !== 'object') return false;
  const pgCode = (err as { code?: string }).code;
  // 42601 = syntax_error (raised by to_tsquery when all terms are stop words)
  if (pgCode === '42601') return true;
  // Fallback: match PostgreSQL message text for older driver versions
  const msg = (err as { message?: string }).message ?? '';
  return msg.includes('syntax error in tsquery') || msg.includes('stop words');
}

/**
 * Full-text search using PostgreSQL tsvector + GIN index.
 *
 * Strategy:
 * 1. Try tsvector search with ts_rank for scoring
 * 2. If tsvector errors due to all-stop-words tsquery, fall back to pg_trgm
 *    trigram similarity for partial symbol matching
 *
 * The search_vector column is kept in sync via a database trigger.
 */
export async function ftsSearch(params: FtsSearchParams): Promise<FtsSearchResult[]> {
  const { collectionId, query, topK } = params;

  const tsQuery = buildTsQuery(query);
  if (!tsQuery) return [];

  const db = getDb();

  // Step 1: tsvector search.
  // Wrapped in try/catch because to_tsquery raises a PostgreSQL syntax error
  // (code 42601) when all terms are stop words (e.g. "the a is"). In that
  // case we fall through to the trigram path. Any other error (connection
  // failure, missing extension, etc.) is re-thrown so it is not silently lost.
  let tsvectorRows: Array<{
    id: string;
    documentId: string;
    content: string;
    metadata: Record<string, unknown>;
    ftsRank: number;
  }> = [];
  try {
    const tsvectorResult = await db.execute(sql`
      SELECT
        id,
        document_id AS "documentId",
        content,
        metadata,
        ts_rank(search_vector, to_tsquery('english', ${tsQuery})) AS "ftsRank"
      FROM document_chunks
      WHERE collection_id = ${collectionId}
        AND search_vector @@ to_tsquery('english', ${tsQuery})
      ORDER BY "ftsRank" DESC
      LIMIT ${topK}
    `);
    tsvectorRows = tsvectorResult.rows as typeof tsvectorRows;
  } catch (err) {
    if (!isStopWordError(err)) {
      throw err;
    }
    // All terms were stop words — fall through to trigram search below.
    logger.debug({ tsQuery }, 'ftsSearch: tsquery contains only stop words, falling back to trigram');
  }

  if (tsvectorRows.length > 0) {
    return tsvectorRows.map((row, index) => ({
      chunkId: row.id,
      documentId: row.documentId,
      content: row.content,
      score: row.ftsRank,
      metadata: row.metadata ?? {},
      rank: index + 1,
    }));
  }

  // Step 2: Trigram fallback for partial symbol names
  const trigramResult = await db.execute(sql`
    SELECT
      id,
      document_id AS "documentId",
      content,
      metadata,
      similarity(content, ${query}) AS "trigramSimilarity"
    FROM document_chunks
    WHERE collection_id = ${collectionId}
      AND similarity(content, ${query}) > 0.1
    ORDER BY "trigramSimilarity" DESC
    LIMIT ${topK}
  `);

  return (trigramResult.rows as Array<{
    id: string;
    documentId: string;
    content: string;
    metadata: Record<string, unknown>;
    trigramSimilarity: number;
  }>).map((row, index) => ({
    chunkId: row.id,
    documentId: row.documentId,
    content: row.content,
    score: row.trigramSimilarity,
    metadata: row.metadata ?? {},
    rank: index + 1,
  }));
}
