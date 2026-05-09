import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { findReferences } from '../../../src/mcp/tools/find-references.js';

describe('find_references', () => {
  let tempDir: string;
  let dbPath: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-find-refs-'));
    dbPath = join(tempDir, 'index.sqlite');

    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE IF NOT EXISTS import_edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_file TEXT NOT NULL,
        target_file TEXT NOT NULL,
        import_names TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_import_source ON import_edges(source_file);
      CREATE INDEX IF NOT EXISTS idx_import_target ON import_edges(target_file);
    `);

    const insert = db.prepare(
      'INSERT INTO import_edges (source_file, target_file, import_names) VALUES (?, ?, ?)',
    );

    insert.run('src/routes.ts', 'src/auth.ts', JSON.stringify(['handleAuth', 'validateToken']));
    insert.run('src/middleware.ts', 'src/auth.ts', JSON.stringify(['handleAuth']));
    insert.run('src/index.ts', 'src/routes.ts', JSON.stringify(['setupRoutes']));
    insert.run('src/test/auth.test.ts', 'src/auth.ts', JSON.stringify(['handleAuth', 'createToken']));
    insert.run('src/utils.ts', 'src/helpers.ts', JSON.stringify(['formatDate']));

    db.close();
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should find all import edges referencing a symbol', async () => {
    const results = await findReferences(tempDir, 'handleAuth', dbPath);
    expect(results.length).toBe(3);
    const files = results.map((r) => r.file);
    expect(files).toContain('src/routes.ts');
    expect(files).toContain('src/middleware.ts');
    expect(files).toContain('src/test/auth.test.ts');
  });

  it('should return target file in each result', async () => {
    const results = await findReferences(tempDir, 'handleAuth', dbPath);
    for (const result of results) {
      expect(result.targetFile).toBe('src/auth.ts');
    }
  });

  it('should include import names in results', async () => {
    const results = await findReferences(tempDir, 'handleAuth', dbPath);
    for (const result of results) {
      expect(result.importNames).toContain('handleAuth');
    }
  });

  it('should return empty for non-existent symbol', async () => {
    const results = await findReferences(tempDir, 'nonExistentSymbol', dbPath);
    expect(results).toEqual([]);
  });

  it('should find symbol that appears in only one import', async () => {
    const results = await findReferences(tempDir, 'formatDate', dbPath);
    expect(results).toHaveLength(1);
    expect(results[0].file).toBe('src/utils.ts');
    expect(results[0].targetFile).toBe('src/helpers.ts');
  });

  it('throws with a setup hint when the import-graph DB is missing', async () => {
    // Pre-fix behavior was to swallow this and return [] — indistinguishable
    // from "no callers". The model needs to know "system not ready" vs
    // "queried and got nothing".
    await expect(
      findReferences(tempDir, 'handleAuth', '/nonexistent/db.sqlite'),
    ).rejects.toThrow(/no import-graph index/i);
  });

  it('throws with diagnostic context when the DB query itself fails', async () => {
    // Point at a real but non-DB file to trigger a SQLite open / schema error.
    // Used to silently return [] — we now want a useful error.
    await expect(
      findReferences(tempDir, 'handleAuth', __filename),
    ).rejects.toThrow(/find_references/);
  });

  it('rejects empty/missing symbol arg loudly', async () => {
    await expect(findReferences(tempDir, '', dbPath)).rejects.toThrow(
      /required arg "symbol"/,
    );
  });
});
