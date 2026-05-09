import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { DependencyResult, DependencyEdge } from '../types.js';
import { findIndexDb } from './index-db-resolver.js';
import { AppError } from '../../lib/errors.js';

const MAX_DEPTH = 3;
const MAX_EDGES = 500;

/**
 * BFS traversal of the import graph from a root file.
 * Supports inbound, outbound, or both directions.
 *
 * Throws when the index is missing or the BFS hits a DB error so callers can
 * tell those apart from "this file has no dependencies in the graph". An
 * empty `edges` array now unambiguously means "indexed and queried, no
 * dependency edges in the requested direction".
 */
export async function getDependencies(
  workspaceRoot: string,
  file: string,
  depth: number = 1,
  direction: 'inbound' | 'outbound' | 'both' = 'outbound',
  dbPath?: string,
  collectionId?: string | null,
): Promise<DependencyResult> {
  if (typeof file !== 'string' || file.trim() === '') {
    throw AppError.validation(
      'get_dependencies: required arg "file" must be a non-empty string.',
    );
  }

  const clampedDepth = Math.min(Math.max(1, depth), MAX_DEPTH);

  const resolvedDbPath = dbPath ?? findIndexDb(workspaceRoot, collectionId);

  if (!resolvedDbPath || !existsSync(resolvedDbPath)) {
    throw AppError.internal(
      'get_dependencies: no import-graph index found for this collection. ' +
        'The collection may not be indexed yet — try POST /api/collections/:id/index.',
    );
  }

  let db: Database.Database | null = null;
  try {
    db = new Database(resolvedDbPath, { readonly: true });

    const edges: DependencyEdge[] = [];
    const visited = new Set<string>();
    const queue: Array<{ file: string; currentDepth: number }> = [
      { file, currentDepth: 0 },
    ];

    visited.add(file);

    while (queue.length > 0 && edges.length < MAX_EDGES) {
      const current = queue.shift()!;
      if (current.currentDepth >= clampedDepth) continue;

      const nextDepth = current.currentDepth + 1;

      if (direction === 'outbound' || direction === 'both') {
        const outbound = db
          .prepare(
            'SELECT source_file, target_file, import_names FROM import_edges WHERE source_file = ?',
          )
          .all(current.file) as Array<{
          source_file: string;
          target_file: string;
          import_names: string;
        }>;

        for (const row of outbound) {
          if (edges.length >= MAX_EDGES) break;

          edges.push({
            source: row.source_file,
            target: row.target_file,
            importNames: safeParseJson(row.import_names),
            depth: nextDepth,
          });

          if (!visited.has(row.target_file)) {
            visited.add(row.target_file);
            queue.push({ file: row.target_file, currentDepth: nextDepth });
          }
        }
      }

      if (direction === 'inbound' || direction === 'both') {
        const inbound = db
          .prepare(
            'SELECT source_file, target_file, import_names FROM import_edges WHERE target_file = ?',
          )
          .all(current.file) as Array<{
          source_file: string;
          target_file: string;
          import_names: string;
        }>;

        for (const row of inbound) {
          if (edges.length >= MAX_EDGES) break;

          edges.push({
            source: row.source_file,
            target: row.target_file,
            importNames: safeParseJson(row.import_names),
            depth: nextDepth,
          });

          if (!visited.has(row.source_file)) {
            visited.add(row.source_file);
            queue.push({ file: row.source_file, currentDepth: nextDepth });
          }
        }
      }
    }

    return {
      root: file,
      depth: clampedDepth,
      direction,
      edges,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw AppError.internal(
      `get_dependencies: import-graph BFS failed (${(err as Error).message}).`,
    );
  } finally {
    db?.close();
  }
}

function safeParseJson(raw: string): string[] {
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

