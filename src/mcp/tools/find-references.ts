import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import type { ImportEdge } from '../types.js';
import { findIndexDb } from './index-db-resolver.js';
import { AppError } from '../../lib/errors.js';

/**
 * Query the import_edges table in the SQLite index for edges matching a symbol name.
 * Returns all files that import the given symbol.
 *
 * Throws (rather than returning []) when the index is missing or the DB query
 * fails — those are setup / system problems, not "no references found", and
 * surfacing them lets the model decide whether to retry or pivot tactics.
 * An empty array therefore unambiguously means "the index was queried and
 * found no callers".
 */
export async function findReferences(
  workspaceRoot: string,
  symbol: string,
  dbPath?: string,
  collectionId?: string | null,
): Promise<ImportEdge[]> {
  if (typeof symbol !== 'string' || symbol.trim() === '') {
    throw AppError.validation(
      'find_references: required arg "symbol" must be a non-empty string.',
    );
  }

  const resolvedDbPath = dbPath ?? findIndexDb(workspaceRoot, collectionId);

  if (!resolvedDbPath || !existsSync(resolvedDbPath)) {
    throw AppError.internal(
      'find_references: no import-graph index found for this collection. ' +
        'The collection may not be indexed yet — try POST /api/collections/:id/index.',
    );
  }

  let db: Database.Database | null = null;
  try {
    db = new Database(resolvedDbPath, { readonly: true });

    const rows = db
      .prepare(
        `SELECT ie.source_file, ie.target_file, ie.import_names
         FROM import_edges ie, json_each(ie.import_names) je
         WHERE je.value = ?`,
      )
      .all(symbol) as Array<{
      source_file: string;
      target_file: string;
      import_names: string;
    }>;

    return rows.map((row) => ({
      file: row.source_file,
      targetFile: row.target_file,
      importNames: JSON.parse(row.import_names) as string[],
    }));
  } catch (err) {
    // Re-throw AppError as-is; wrap raw exceptions with context so the model
    // sees something better than "SqliteError: no such table".
    if (err instanceof AppError) throw err;
    throw AppError.internal(
      `find_references: import-graph query failed (${(err as Error).message}).`,
    );
  } finally {
    db?.close();
  }
}

