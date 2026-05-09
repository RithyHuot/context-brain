import { readFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { eq, and } from 'drizzle-orm';
import { walkFiles } from '../ingestion/file-walker.js';
import { hashFileContent } from '../ingestion/hash.js';
import { getCommitCount30d } from '../ingestion/git-stats.js';
import { detectMimeType, detectDocumentType } from '../ingestion/mime-detect.js';
import { detectLanguage } from '../ingestion/language-detect.js';
import { extractImports } from '../ingestion/import-graph.js';
import { collections, documents } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import type { IndexingLock } from '../services/indexing-lock.js';
import type { AppQueues } from './setup.js';

export interface DiscoveryJobPayload {
  collectionId: string;
  sourcePath: string;
}

/**
 * Narrow write surface the discovery job needs from `SqliteIndex`. Kept as a
 * structural type so tests can supply an in-memory fake without booting
 * better-sqlite3.
 */
export interface ImportEdgeWriter {
  deleteImportsForFile(sourceFile: string): void;
  insertImportEdge(sourceFile: string, targetFile: string, importNames: string[]): void;
}

export interface DiscoveryJobDeps {
  db: any;
  queues: Pick<AppQueues, 'addChunkJob'>;
  redis: Redis;
  lock: IndexingLock;
  /**
   * Returns a (per-collection, cached) writer for the import-graph SQLite index.
   * Must be idempotent — the discovery job may call it once per job, but the
   * worker typically caches one instance per collection for its lifetime.
   */
  getSqliteIndex: (collectionId: string) => ImportEdgeWriter;
}

/**
 * Languages whose import syntax is understood by `extractImports`. Running the
 * extractor on anything else wastes work and can produce bogus edges (e.g. a
 * Markdown file containing fenced JS snippets would match ES-import regexes).
 */
const IMPORT_GRAPH_LANGUAGES = new Set(['typescript', 'javascript', 'python', 'go']);

function isImportGraphLanguage(filepath: string): boolean {
  const lang = detectLanguage(filepath);
  return lang !== null && IMPORT_GRAPH_LANGUAGES.has(lang);
}

export async function processDiscoveryJob(
  payload: DiscoveryJobPayload,
  deps: DiscoveryJobDeps,
): Promise<void> {
  const { collectionId, sourcePath } = payload;
  const { db, queues, redis, lock, getSqliteIndex } = deps;
  const workerId = `worker-${randomUUID().slice(0, 8)}`;

  // 1. Acquire lock
  const acquired = await lock.acquire(collectionId, workerId);
  if (!acquired) {
    logger.warn({ collectionId }, 'Indexing already in progress — skipping discovery');
    return;
  }

  const startTime = Date.now();

  try {
    // 2. Walk filesystem
    const files = await walkFiles(sourcePath, undefined);

    // Publish index:started
    await redis.publish(
      `index:progress:${collectionId}`,
      JSON.stringify({
        type: 'index:started',
        collectionId,
        totalFiles: files.length,
      }),
    );

    logger.info({ collectionId, sourcePath, totalFiles: files.length }, 'Discovery started');

    let filesProcessed = 0;

    // 3. Process each file
    for (const file of files) {
      // Check cancellation flag
      const cancelled = await redis.get(`index:cancel:${collectionId}`);
      if (cancelled) {
        logger.info({ collectionId }, 'Discovery cancelled by user');
        await redis.del(`index:cancel:${collectionId}`);
        await redis.publish(
          `index:progress:${collectionId}`,
          JSON.stringify({ type: 'index:failed', collectionId, error: 'Cancelled by user' }),
        );
        return;
      }

      try {
        const content = await readFile(file.absolutePath, 'utf-8');
        const hash = hashFileContent(content);

        // Check existing document with same name in this collection
        const existing = await db
          .select({ id: documents.id, contentHash: documents.contentHash })
          .from(documents)
          .where(and(eq(documents.collectionId, collectionId), eq(documents.name, file.relativePath)))
          .execute();

        // Skip if file unchanged
        if (existing.length > 0 && existing[0].contentHash === hash) {
          continue;
        }

        const fileStat = await stat(file.absolutePath);
        const mimeType = detectMimeType(file.relativePath);
        const documentType = detectDocumentType(file.relativePath);
        const commitCount = await getCommitCount30d(sourcePath, file.relativePath);

        if (existing.length > 0) {
          // Update existing document — hash changed
          await db
            .update(documents)
            .set({ content, contentHash: hash, status: 'unprocessed' })
            .where(eq(documents.id, existing[0].id))
            .execute();
          await queues.addChunkJob(existing[0].id, collectionId);
          updateImportGraph(getSqliteIndex, collectionId, file.relativePath, content);
          filesProcessed++;
          continue;
        }

        // Insert new document row
        const [doc] = await db
          .insert(documents)
          .values({
            collectionId,
            name: file.relativePath,
            mimeType,
            content,
            contentHash: hash,
            documentType,
            status: 'unprocessed',
            metadata: {
              filepath: file.relativePath,
              absolutePath: file.absolutePath,
              commitCount30d: commitCount,
              lastModified: fileStat.mtime.toISOString(),
            },
          })
          .returning();

        if (doc?.id) {
          await queues.addChunkJob(doc.id, collectionId);
        }

        updateImportGraph(getSqliteIndex, collectionId, file.relativePath, content);
        filesProcessed++;
      } catch (err) {
        logger.error(
          { err, file: file.relativePath, collectionId },
          'Failed to process file during discovery',
        );
      }
    }

    const durationMs = Date.now() - startTime;

    await db
      .update(collections)
      .set({ lastSyncedAt: new Date() })
      .where(eq(collections.id, collectionId))
      .execute();

    // Publish index:completed
    await redis.publish(
      `index:progress:${collectionId}`,
      JSON.stringify({
        type: 'index:completed',
        collectionId,
        filesProcessed,
        totalFiles: files.length,
        durationMs,
      }),
    );

    logger.info({ collectionId, filesProcessed, durationMs }, 'Discovery completed');
  } catch (err) {
    logger.error({ err, collectionId }, 'Discovery job failed');

    await redis.publish(
      `index:progress:${collectionId}`,
      JSON.stringify({
        type: 'index:failed',
        collectionId,
        error: err instanceof Error ? err.message : 'Unknown error',
      }),
    );

    throw err;
  } finally {
    await lock.release(collectionId, workerId);
  }
}

/**
 * Refresh the import-graph rows for a single file. Safe to call on every
 * new-or-changed file — delete-then-insert keeps the graph consistent when
 * imports are added/removed. Errors are logged and swallowed so a malformed
 * file can't abort an entire discovery job.
 */
function updateImportGraph(
  getSqliteIndex: (collectionId: string) => ImportEdgeWriter,
  collectionId: string,
  relativePath: string,
  content: string,
): void {
  if (!isImportGraphLanguage(relativePath)) return;

  try {
    const sqliteIndex = getSqliteIndex(collectionId);
    sqliteIndex.deleteImportsForFile(relativePath);
    const edges = extractImports(content, relativePath);
    for (const edge of edges) {
      sqliteIndex.insertImportEdge(edge.sourceFile, edge.targetFile, edge.importNames);
    }
  } catch (err) {
    logger.warn(
      { err, file: relativePath, collectionId },
      'Failed to update import graph for file; continuing',
    );
  }
}
