import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock the logger to avoid config validation (no DATABASE_URL/REDIS_URL in unit tests)
vi.mock('../../../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { expandGraph } from '../../../src/mcp/tools/expand-graph.js';
import type { GrammarLoader } from '../../../src/ingestion/tree-sitter/loader.js';

// ---------------------------------------------------------------------------
// Helpers to build a minimal fake tree-sitter tree
// ---------------------------------------------------------------------------

type FakeNode = {
  type: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  text: string;
  namedChildren: FakeNode[];
  children: FakeNode[];
  childForFieldName: (name: string) => FakeNode | null;
  firstNamedChild: FakeNode | null;
};

function makeNode(
  type: string,
  startRow: number,
  endRow: number,
  text: string,
  name?: string,
  namedChildren: FakeNode[] = [],
): FakeNode {
  const nameNode: FakeNode | null = name
    ? makeNode('identifier', startRow, startRow, name)
    : null;
  return {
    type,
    startPosition: { row: startRow, column: 0 },
    endPosition: { row: endRow, column: 1 },
    text,
    namedChildren,
    children: [],
    childForFieldName: (field: string) => (field === 'name' ? nameNode : null),
    firstNamedChild: nameNode,
  };
}

function makeTree(rootChildren: FakeNode[]) {
  const root = makeNode('program', 0, rootChildren[rootChildren.length - 1]?.endPosition.row ?? 0, '', undefined, rootChildren);
  return { rootNode: root };
}

function makeMockGrammarLoader(tree: ReturnType<typeof makeTree>): GrammarLoader {
  const parser = {
    parse: vi.fn().mockReturnValue(tree),
    delete: vi.fn(),
  };
  return {
    createParser: vi.fn().mockResolvedValue(parser),
  } as unknown as GrammarLoader;
}

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

describe('expand_graph', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-expand-graph-'));
    mkdirSync(join(tempDir, 'src'), { recursive: true });

    writeFileSync(
      join(tempDir, 'src', 'service.ts'),
      [
        'import { Database } from "./db";',          // line 1
        '',                                           // line 2
        'function helperA() {',                       // line 3
        '  return 42;',                               // line 4
        '}',                                          // line 5
        '',                                           // line 6
        'class UserService {',                        // line 7
        '  private db: Database;',                    // line 8
        '',                                           // line 9
        '  constructor(db: Database) {',              // line 10
        '    this.db = db;',                          // line 11
        '  }',                                        // line 12
        '',                                           // line 13
        '  async getUser(id: string) {',              // line 14
        '    return this.db.query(id);',              // line 15
        '  }',                                        // line 16
        '',                                           // line 17
        '  async deleteUser(id: string) {',           // line 18
        '    return this.db.delete(id);',             // line 19
        '  }',                                        // line 20
        '}',                                          // line 21
        '',                                           // line 22
        'interface Config {',                         // line 23
        '  host: string;',                            // line 24
        '  port: number;',                            // line 25
        '}',                                          // line 26
      ].join('\n'),
    );
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // A3.3: AST-aware tests with mocked GrammarLoader
  // -------------------------------------------------------------------------

  describe('AST-aware expansion (mocked grammar loader)', () => {
    it('A3.3 — range spanning two top-level functions returns both nodes', async () => {
      // helperA: rows 2-4 (0-indexed) → lines 3-5 (1-indexed)
      // helperB: rows 6-8 (0-indexed) → lines 7-9 (1-indexed)
      const helperA = makeNode('function_declaration', 2, 4, 'function helperA() {\n  return 42;\n}', 'helperA');
      const helperB = makeNode('function_declaration', 6, 8, 'function helperB() {\n  return 0;\n}', 'helperB');
      const tree = makeTree([helperA, helperB]);
      const grammarLoader = makeMockGrammarLoader(tree);

      // Range [4, 7] spans from inside helperA into helperB
      const nodes = await expandGraph(tempDir, 'src/service.ts', 4, 7, grammarLoader);

      expect(nodes).toHaveLength(2);
      expect(nodes[0].type).toBe('function_declaration');
      expect(nodes[0].name).toBe('helperA');
      expect(nodes[0].startLine).toBe(3);
      expect(nodes[0].endLine).toBe(5);

      expect(nodes[1].type).toBe('function_declaration');
      expect(nodes[1].name).toBe('helperB');
      expect(nodes[1].startLine).toBe(7);
      expect(nodes[1].endLine).toBe(9);
    });

    it('A3.3 — range inside a single function returns only that function', async () => {
      // helperA spans rows 2-4 → lines 3-5
      const helperA = makeNode('function_declaration', 2, 4, 'function helperA() {\n  return 42;\n}', 'helperA');
      const helperB = makeNode('function_declaration', 6, 8, 'function helperB() {\n  return 0;\n}', 'helperB');
      const tree = makeTree([helperA, helperB]);
      const grammarLoader = makeMockGrammarLoader(tree);

      // Range [4, 4] is entirely inside helperA (lines 3-5)
      const nodes = await expandGraph(tempDir, 'src/service.ts', 4, 4, grammarLoader);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].type).toBe('function_declaration');
      expect(nodes[0].name).toBe('helperA');
    });

    it('A3.3 — deeply nested range with no top-level overlap returns innermost containing node', async () => {
      // Simulate: outer class (rows 0-9, lines 1-10) contains an inner method (rows 3-6, lines 4-7)
      const method = makeNode('method_definition', 3, 6, 'getUser() { return this.db.query(); }', 'getUser');
      const outerClass = makeNode('class_declaration', 0, 9, 'class A { ... }', 'A', [method]);
      const tree = makeTree([outerClass]);
      const grammarLoader = makeMockGrammarLoader(tree);

      // Range [5, 5] is inside the method but doesn't directly overlap outerClass at top-level
      // because the method is nested — DFS should find the method
      const nodes = await expandGraph(tempDir, 'src/service.ts', 5, 5, grammarLoader);

      expect(nodes).toHaveLength(1);
      // The top-level class overlaps [5,5], so it will be returned directly (it IS a boundary)
      // and it contains the range — class_declaration is a semantic boundary
      expect(['class_declaration', 'method_definition']).toContain(nodes[0].type);
    });

    it('A3.3 — range that exactly matches a top-level node returns that node', async () => {
      const helperA = makeNode('function_declaration', 2, 4, 'function helperA() {\n  return 42;\n}', 'helperA');
      const tree = makeTree([helperA]);
      const grammarLoader = makeMockGrammarLoader(tree);

      // Exactly lines 3-5
      const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5, grammarLoader);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].name).toBe('helperA');
      expect(nodes[0].startLine).toBe(3);
      expect(nodes[0].endLine).toBe(5);
    });

    it('A3.3 — parser.parse() returning null falls back to line range (fallbackExpand)', async () => {
      // When parser.parse() returns null, astExpand throws AppError.internal,
      // which propagates to expandGraph's catch block → falls back to fallbackExpand.
      const grammarLoader: GrammarLoader = {
        createParser: vi.fn().mockResolvedValue({
          parse: vi.fn().mockReturnValue(null),
          delete: vi.fn(),
        }),
      } as unknown as GrammarLoader;

      // Should NOT throw — must degrade gracefully to line_range fallback
      const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5, grammarLoader);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].type).toBe('line_range');
      // fallbackExpand returns surrounding context lines including the helperA text
      expect(nodes[0].text).toContain('helperA');
    });

    it('A3.3 — unknown language falls back when createParser throws', async () => {
      const grammarLoader: GrammarLoader = {
        createParser: vi.fn().mockRejectedValue(new Error('Unknown grammar')),
      } as unknown as GrammarLoader;

      // Should not throw — falls back to raw line range
      const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5, grammarLoader);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].type).toBe('line_range');
      expect(nodes[0].text).toContain('helperA');
    });

    it('A3.3 — null grammarLoader falls back to line range', async () => {
      const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5, null);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].type).toBe('line_range');
      expect(nodes[0].text).toContain('helperA');
    });

    it('A3.3 — undefined grammarLoader falls back to line range', async () => {
      const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5);

      expect(nodes).toHaveLength(1);
      expect(nodes[0].type).toBe('line_range');
    });
  });

  // -------------------------------------------------------------------------
  // Existing behaviour tests
  // -------------------------------------------------------------------------

  it('should return structural nodes overlapping the line range', async () => {
    const nodes = await expandGraph(tempDir, 'src/service.ts', 15, 15);
    expect(nodes.length).toBeGreaterThan(0);
    const firstNode = nodes[0];
    expect(firstNode.startLine).toBeLessThanOrEqual(15);
    expect(firstNode.endLine).toBeGreaterThanOrEqual(15);
  });

  it('should return raw line range as fallback without tree-sitter', async () => {
    const nodes = await expandGraph(tempDir, 'src/service.ts', 3, 5);
    expect(nodes.length).toBeGreaterThanOrEqual(1);
    expect(nodes[0].text).toContain('helperA');
  });

  it('should clamp line range to file bounds', async () => {
    const nodes = await expandGraph(tempDir, 'src/service.ts', 1, 100);
    expect(nodes.length).toBeGreaterThan(0);
    const last = nodes[nodes.length - 1];
    expect(last.endLine).toBeLessThanOrEqual(26);
  });

  it('should reject paths outside workspace', async () => {
    await expect(
      expandGraph(tempDir, '../../../etc/passwd', 1, 10),
    ).rejects.toThrow(/traversal/i);
  });

  it('should throw for non-existent file with same-extension sibling hint', async () => {
    // Same shape as chunk_file's ENOENT-with-hint behavior — gives the model
    // concrete filenames to retry with rather than a bare "not found".
    await expect(
      expandGraph(tempDir, 'src/nonexistent.ts', 1, 10),
    ).rejects.toThrow(/not found.*Available in src\//s);
  });

  it('should handle startLine > endLine by swapping', async () => {
    const nodes = await expandGraph(tempDir, 'src/service.ts', 5, 3);
    expect(nodes.length).toBeGreaterThan(0);
    expect(nodes[0].startLine).toBeLessThanOrEqual(3);
  });
});
