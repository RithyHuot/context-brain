import Database from 'better-sqlite3';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/**
 * Per-collection SQLite index for the code import graph.
 *
 * Today this stores only `import_edges`, which powers the `find_references`
 * and `get_dependencies` MCP tools. WAL mode lets those tools open the DB
 * read-only while the indexing worker writes — the indexing worker is the
 * sole writer per collection (enforced by `IndexingLock`).
 *
 * The DB file lives at `<indexesDir>/<repoName>.sqlite`. In practice
 * `<repoName>` is the collection UUID (see `src/worker.ts`), which keeps
 * two collections with the same basename from colliding.
 *
 * Earlier revisions also kept `code_chunks` + `code_chunks_fts` + `file_hashes`
 * here. Those tables were never populated at runtime — the live chunking path
 * stores chunks in Postgres + pgvector, and incremental-indexing hash checks
 * run against `documents.contentHash`. The tables were removed in favor of
 * keeping this surface honest. Existing `.sqlite` files on disk may still
 * carry those orphaned tables — SQLite tolerates them without issue.
 */
export class SqliteIndex {
  public db: Database.Database | null = null;
  private readonly dbPath: string;

  constructor(
    private readonly indexesDir: string,
    private readonly repoName: string,
  ) {
    this.dbPath = join(indexesDir, `${repoName}.sqlite`);
  }

  initialize(): void {
    mkdirSync(this.indexesDir, { recursive: true });

    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');

    this.createTables();

    logger.info({ dbPath: this.dbPath }, 'SQLite index initialized');
  }

  private createTables(): void {
    if (!this.db) throw AppError.internal('Database not initialized');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS import_edges (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        source_file  TEXT    NOT NULL,
        target_file  TEXT    NOT NULL,
        import_names TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_import_source ON import_edges(source_file);
      CREATE INDEX IF NOT EXISTS idx_import_target ON import_edges(target_file);
    `);
  }

  // ── Import Edges ───────────────────────────────────

  insertImportEdge(
    sourceFile: string,
    targetFile: string,
    importNames: string[],
  ): void {
    if (!this.db) throw AppError.internal('Database not initialized');

    this.db
      .prepare(`
        INSERT INTO import_edges (source_file, target_file, import_names)
        VALUES (?, ?, ?)
      `)
      .run(sourceFile, targetFile, JSON.stringify(importNames));
  }

  deleteImportsForFile(sourceFile: string): void {
    if (!this.db) throw AppError.internal('Database not initialized');
    this.db.prepare('DELETE FROM import_edges WHERE source_file = ?').run(sourceFile);
  }

  // ── Lifecycle ──────────────────────────────────────

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
