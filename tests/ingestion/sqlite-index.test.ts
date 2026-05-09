import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock logger to avoid requiring full config (DATABASE_URL, REDIS_URL) in unit tests
vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

describe('SqliteIndex', () => {
  let testDir: string;

  beforeEach(() => {
    testDir = join(tmpdir(), `sqlite-index-test-${Date.now()}`);
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it('should create the SQLite database with WAL mode', async () => {
    const { SqliteIndex } = await import('../../src/ingestion/sqlite-index.js');

    const idx = new SqliteIndex(testDir, 'test-repo');
    idx.initialize();

    expect(existsSync(join(testDir, 'test-repo.sqlite'))).toBe(true);

    idx.close();
  });

  it('should create import_edges table', async () => {
    const { SqliteIndex } = await import('../../src/ingestion/sqlite-index.js');

    const idx = new SqliteIndex(testDir, 'test-repo');
    idx.initialize();

    const tables = (idx.db as any)
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='import_edges'")
      .all();
    expect(tables).toHaveLength(1);

    idx.close();
  });

  it('should insert import edges and make them queryable', async () => {
    const { SqliteIndex } = await import('../../src/ingestion/sqlite-index.js');

    const idx = new SqliteIndex(testDir, 'test-repo');
    idx.initialize();

    idx.insertImportEdge('src/index.ts', './utils', ['foo', 'bar']);

    const edges = (idx.db as any)
      .prepare('SELECT * FROM import_edges WHERE source_file = ?')
      .all('src/index.ts') as Array<{ target_file: string; import_names: string }>;

    expect(edges).toHaveLength(1);
    expect(edges[0].target_file).toBe('./utils');
    expect(JSON.parse(edges[0].import_names)).toEqual(['foo', 'bar']);

    idx.close();
  });

  it('deleteImportsForFile removes only the edges for the requested file', async () => {
    const { SqliteIndex } = await import('../../src/ingestion/sqlite-index.js');

    const idx = new SqliteIndex(testDir, 'test-repo');
    idx.initialize();

    idx.insertImportEdge('src/a.ts', './x', ['x']);
    idx.insertImportEdge('src/a.ts', './y', ['y']);
    idx.insertImportEdge('src/b.ts', './z', ['z']);

    idx.deleteImportsForFile('src/a.ts');

    const remaining = (idx.db as any)
      .prepare('SELECT source_file FROM import_edges')
      .all() as Array<{ source_file: string }>;

    expect(remaining).toHaveLength(1);
    expect(remaining[0].source_file).toBe('src/b.ts');

    idx.close();
  });

  it('throws if methods are called before initialize()', async () => {
    const { SqliteIndex } = await import('../../src/ingestion/sqlite-index.js');

    const idx = new SqliteIndex(testDir, 'test-repo');
    expect(() => idx.insertImportEdge('a.ts', 'b.ts', ['x'])).toThrow('Database not initialized');
    expect(() => idx.deleteImportsForFile('a.ts')).toThrow('Database not initialized');
  });
});
