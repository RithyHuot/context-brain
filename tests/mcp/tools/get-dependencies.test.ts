import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { getDependencies } from '../../../src/mcp/tools/get-dependencies.js';

describe('get_dependencies', () => {
  let tempDir: string;
  let dbPath: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-get-deps-'));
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

    insert.run('src/index.ts', 'src/routes.ts', JSON.stringify(['setupRoutes']));
    insert.run('src/index.ts', 'src/utils.ts', JSON.stringify(['formatDate']));
    insert.run('src/routes.ts', 'src/auth.ts', JSON.stringify(['handleAuth']));
    insert.run('src/routes.ts', 'src/middleware.ts', JSON.stringify(['cors']));
    insert.run('src/auth.ts', 'src/db.ts', JSON.stringify(['query']));
    insert.run('src/main.ts', 'src/index.ts', JSON.stringify(['start']));

    db.close();
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should find outbound dependencies at depth 1', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 1, 'outbound', dbPath);
    expect(result.root).toBe('src/index.ts');
    expect(result.depth).toBe(1);
    expect(result.direction).toBe('outbound');
    expect(result.edges).toHaveLength(2);
    const targets = result.edges.map((e) => e.target);
    expect(targets).toContain('src/routes.ts');
    expect(targets).toContain('src/utils.ts');
  });

  it('should find outbound dependencies at depth 2', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 2, 'outbound', dbPath);
    expect(result.edges.length).toBeGreaterThan(2);
    const depth2Edges = result.edges.filter((e) => e.depth === 2);
    const depth2Targets = depth2Edges.map((e) => e.target);
    expect(depth2Targets).toContain('src/auth.ts');
    expect(depth2Targets).toContain('src/middleware.ts');
  });

  it('should find outbound dependencies at depth 3', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 3, 'outbound', dbPath);
    const depth3Edges = result.edges.filter((e) => e.depth === 3);
    expect(depth3Edges.some((e) => e.target === 'src/db.ts')).toBe(true);
  });

  it('should find inbound dependencies', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 1, 'inbound', dbPath);
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0].source).toBe('src/main.ts');
    expect(result.edges[0].target).toBe('src/index.ts');
  });

  it('should find both directions', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 1, 'both', dbPath);
    expect(result.edges).toHaveLength(3);
  });

  it('should clamp depth to max 3', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 10, 'outbound', dbPath);
    expect(result.depth).toBe(3);
    for (const edge of result.edges) {
      expect(edge.depth).toBeLessThanOrEqual(3);
    }
  });

  it('should return empty edges for unknown file', async () => {
    const result = await getDependencies(tempDir, 'src/nonexistent.ts', 1, 'outbound', dbPath);
    expect(result.edges).toEqual([]);
  });

  it('should cap at 500 edges', async () => {
    const result = await getDependencies(tempDir, 'src/index.ts', 3, 'outbound', dbPath);
    expect(result.edges.length).toBeLessThanOrEqual(500);
  });

  it('throws with a setup hint when the import-graph DB is missing', async () => {
    await expect(
      getDependencies(tempDir, 'src/index.ts', 1, 'outbound', '/nonexistent/db.sqlite'),
    ).rejects.toThrow(/no import-graph index/i);
  });

  it('throws with diagnostic context when the DB query itself fails', async () => {
    // A non-DB file path triggers a SQLite open / schema error inside the BFS
    // loop. Used to silently return an empty result.
    await expect(
      getDependencies(tempDir, 'src/index.ts', 1, 'outbound', __filename),
    ).rejects.toThrow(/get_dependencies/);
  });

  it('rejects empty/missing file arg loudly', async () => {
    await expect(
      getDependencies(tempDir, '', 1, 'outbound', dbPath),
    ).rejects.toThrow(/required arg "file"/);
  });
});
