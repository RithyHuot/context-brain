import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Mock the logger to avoid config validation (no DATABASE_URL/REDIS_URL in unit tests)
vi.mock('../../../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Mock web-tree-sitter Query constructor so tests don't need real WASM grammars
const mockQueryMatches = vi.fn<() => unknown[]>().mockReturnValue([]);
vi.mock('web-tree-sitter', () => ({
  Query: vi.fn().mockImplementation(() => ({
    matches: mockQueryMatches,
    delete: vi.fn(),
  })),
}));

import { goToDefinition } from '../../../src/mcp/tools/go-to-definition.js';
import type { GrammarLoader } from '../../../src/ingestion/tree-sitter/loader.js';

// ---------------------------------------------------------------------------
// Minimal fake tree-sitter types
// ---------------------------------------------------------------------------

type FakeNode = {
  type: string;
  text: string;
  startPosition: { row: number; column: number };
  endPosition: { row: number; column: number };
  parent: FakeNode | null;
  namedChildren: FakeNode[];
};

type FakeCapture = {
  name: string;
  node: FakeNode;
};

type FakeMatch = {
  captures: FakeCapture[];
};

function makeNameNode(text: string, row: number, parent: FakeNode): FakeNode {
  const node: FakeNode = {
    type: 'identifier',
    text,
    startPosition: { row, column: 0 },
    endPosition: { row, column: text.length },
    parent: null, // set after
    namedChildren: [],
  };
  node.parent = parent;
  return node;
}

/**
 * Build a fake GrammarLoader that returns a mock tree and Language.
 * The web-tree-sitter Query constructor is mocked at module level.
 */
function makeMockGrammarLoader(): GrammarLoader {
  const rootNode = {
    type: 'program',
    text: '',
    startPosition: { row: 0, column: 0 },
    endPosition: { row: 100, column: 0 },
    parent: null,
    namedChildren: [],
  };

  const tree = { rootNode };

  const parser = {
    parse: vi.fn().mockReturnValue(tree),
    delete: vi.fn(),
  };

  // Language object — Query constructor is mocked at module level (new Query(lang, str))
  const language = {};

  return {
    createParser: vi.fn().mockResolvedValue(parser),
    loadLanguage: vi.fn().mockResolvedValue(language),
  } as unknown as GrammarLoader;
}

/**
 * Build a fake match for a declaration node.
 *
 * @param declType - Node type of the declaration (e.g. 'function_declaration')
 * @param symbolText - The text of the @name identifier capture
 * @param startRow - 0-indexed start row of the declaration
 * @param endRow - 0-indexed end row of the declaration
 */
function makeDeclarationMatch(
  declType: string,
  symbolText: string,
  startRow: number,
  endRow: number,
): FakeMatch {
  const declNode: FakeNode = {
    type: declType,
    text: symbolText,
    startPosition: { row: startRow, column: 0 },
    endPosition: { row: endRow, column: 1 },
    parent: null,
    namedChildren: [],
  };

  const nameNode = makeNameNode(symbolText, startRow, declNode);

  return {
    captures: [{ name: 'name', node: nameNode }],
  };
}

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

describe('go_to_definition', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-go-to-def-'));
    mkdirSync(join(tempDir, 'src'), { recursive: true });

    writeFileSync(
      join(tempDir, 'src', 'example.ts'),
      [
        'const API_URL = "https://example.com";',
        '',
        'interface User {',
        '  id: string;',
        '  name: string;',
        '}',
        '',
        'function fetchUser(id: string): Promise<User> {',
        '  return fetch(`${API_URL}/users/${id}`)',
        '    .then(r => r.json());',
        '}',
        '',
        'class UserService {',
        '  async getUser(id: string) {',
        '    return fetchUser(id);',
        '  }',
        '}',
        '',
        'export default UserService;',
      ].join('\n'),
    );

    writeFileSync(
      join(tempDir, 'src', 'app.py'),
      [
        'def hello_world():',
        '    return "Hello, World!"',
        '',
        'class MyApp:',
        '    def run(self):',
        '        hello_world()',
        '',
      ].join('\n'),
    );

    // A plain text file — no grammar → regex fallback
    writeFileSync(
      join(tempDir, 'src', 'notes.txt'),
      [
        'function myFunc() {}',
        'class MyClass {}',
      ].join('\n'),
    );

    // A Java file — getGrammarName('java') returns non-null but AST_QUERIES has no
    // 'java' entry, so go_to_definition must fall back to regex for this language.
    writeFileSync(
      join(tempDir, 'src', 'Main.java'),
      [
        'public class Main {',
        '    public static void greet(String name) {',
        '        System.out.println("Hello " + name);',
        '    }',
        '}',
      ].join('\n'),
    );
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // Existing regex-only tests (no grammarLoader passed)
  // -------------------------------------------------------------------------

  it('should find a function definition in TypeScript', async () => {
    const result = await goToDefinition(tempDir, 'fetchUser', 'src/example.ts');
    expect(result.found).toBe(true);
    expect(result.symbol).toBe('fetchUser');
    expect(result.startLine).toBe(8);
    expect(result.text).toContain('function fetchUser');
  });

  it('should find an interface definition', async () => {
    const result = await goToDefinition(tempDir, 'User', 'src/example.ts');
    expect(result.found).toBe(true);
    expect(result.symbol).toBe('User');
    expect(result.text).toContain('interface User');
  });

  it('should find a class definition', async () => {
    const result = await goToDefinition(tempDir, 'UserService', 'src/example.ts');
    expect(result.found).toBe(true);
    expect(result.symbol).toBe('UserService');
    expect(result.text).toContain('class UserService');
  });

  it('should find a const/variable definition', async () => {
    const result = await goToDefinition(tempDir, 'API_URL', 'src/example.ts');
    expect(result.found).toBe(true);
    expect(result.symbol).toBe('API_URL');
    expect(result.startLine).toBe(1);
  });

  it('should find a Python function definition', async () => {
    const result = await goToDefinition(tempDir, 'hello_world', 'src/app.py');
    expect(result.found).toBe(true);
    expect(result.symbol).toBe('hello_world');
    expect(result.text).toContain('def hello_world');
  });

  it('should find a Python class definition', async () => {
    const result = await goToDefinition(tempDir, 'MyApp', 'src/app.py');
    expect(result.found).toBe(true);
    expect(result.text).toContain('class MyApp');
  });

  it('should return found=false for non-existent symbol', async () => {
    const result = await goToDefinition(tempDir, 'nonExistent', 'src/example.ts');
    expect(result.found).toBe(false);
  });

  it('throws with sibling listing when scopeFile does not exist', async () => {
    // Symmetry with chunk_file / expand_graph — the model gets concrete
    // filenames to retry with rather than a bare "not found".
    await expect(
      goToDefinition(tempDir, 'fetchUser', 'src/no-such-file.ts'),
    ).rejects.toThrow(/not found.*Available in src\//s);
  });

  it('should include enclosing boundary when targetLine is provided', async () => {
    const result = await goToDefinition(tempDir, 'fetchUser', 'src/example.ts', 9);
    expect(result.found).toBe(true);
    if (result.boundaryLine !== undefined) {
      expect(result.boundaryLine).toBeGreaterThanOrEqual(result.endLine);
    }
  });

  it('should reject paths outside workspace', async () => {
    await expect(
      goToDefinition(tempDir, 'test', '../../../etc/passwd'),
    ).rejects.toThrow(/traversal/i);
  });

  // -------------------------------------------------------------------------
  // A4.4: AST query path tests (mocked GrammarLoader + mocked Query)
  // -------------------------------------------------------------------------

  describe('AST query path (mocked grammar loader)', () => {
    it('A4.4 — match found for valid symbol via AST', async () => {
      // fetchUser is at lines 8-11 in example.ts (0-indexed rows 7-10)
      const matches = [makeDeclarationMatch('function_declaration', 'fetchUser', 7, 10)];
      mockQueryMatches.mockReturnValue(matches);
      const grammarLoader = makeMockGrammarLoader();

      const result = await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
        undefined,
        grammarLoader,
      );

      expect(result.found).toBe(true);
      expect(result.symbol).toBe('fetchUser');
      expect(result.type).toBe('function_declaration');
      expect(result.startLine).toBe(8);  // row 7 → 1-indexed line 8
      expect(result.endLine).toBe(11);   // row 10 → 1-indexed line 11
      expect(result.text).toContain('function fetchUser');
    });

    it('A4.4 — found:false for unknown symbol when grammar is available', async () => {
      // Return empty matches — symbol not found in AST
      mockQueryMatches.mockReturnValue([]);
      const grammarLoader = makeMockGrammarLoader();

      const result = await goToDefinition(
        tempDir,
        'nonExistentSymbol',
        'src/example.ts',
        undefined,
        grammarLoader,
      );

      expect(result.found).toBe(false);
      expect(result.symbol).toBe('nonExistentSymbol');
      expect(result.startLine).toBe(0);
      expect(result.endLine).toBe(0);
      expect(result.text).toBe('');
    });

    it('A4.4 — AST skips captures whose name node text does not match symbol', async () => {
      // Two matches: first has wrong symbol text, second matches
      const wrongMatch = makeDeclarationMatch('function_declaration', 'wrongName', 0, 3);
      const rightMatch = makeDeclarationMatch('function_declaration', 'fetchUser', 7, 10);
      mockQueryMatches.mockReturnValue([wrongMatch, rightMatch]);
      const grammarLoader = makeMockGrammarLoader();

      const result = await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
        undefined,
        grammarLoader,
      );

      expect(result.found).toBe(true);
      expect(result.startLine).toBe(8);
    });

    it('A4.4 — includes boundaryLine when targetLine is provided (AST path)', async () => {
      const matches = [makeDeclarationMatch('function_declaration', 'fetchUser', 7, 10)];
      mockQueryMatches.mockReturnValue(matches);
      const grammarLoader = makeMockGrammarLoader();

      // targetLine=9 is inside fetchUser body (line 9 = inside the braces)
      const result = await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
        9,
        grammarLoader,
      );

      expect(result.found).toBe(true);
      expect(result.boundaryLine).toBeDefined();
      expect(typeof result.boundaryLine).toBe('number');
    });

    it('A4.4 — calls parser.delete() in finally block', async () => {
      const matches = [makeDeclarationMatch('function_declaration', 'fetchUser', 7, 10)];
      mockQueryMatches.mockReturnValue(matches);
      const grammarLoader = makeMockGrammarLoader();
      const createParserSpy = grammarLoader.createParser as ReturnType<typeof vi.fn>;

      await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
        undefined,
        grammarLoader,
      );

      // Verify createParser was called and the returned parser's delete was called
      expect(createParserSpy).toHaveBeenCalledWith('typescript');
      const fakeParser = await createParserSpy.mock.results[0].value;
      expect(fakeParser.delete).toHaveBeenCalledTimes(1);
    });

    it('A4.4 — query.delete() is called even when query.matches() throws', async () => {
      const matchesError = new Error('tree-sitter matches failed');
      mockQueryMatches.mockImplementationOnce(() => {
        throw matchesError;
      });

      const { Query } = await import('web-tree-sitter');
      const MockQuery = vi.mocked(Query);

      const deleteSpy = vi.fn();
      // Shape-only stub — the real Query type has many members we don't exercise.
      MockQuery.mockImplementationOnce(() => ({
        matches: mockQueryMatches,
        delete: deleteSpy,
      } as unknown as InstanceType<typeof Query>));

      const grammarLoader = makeMockGrammarLoader();

      // After the fix, goToDefinition catches the error and falls back to regex
      const result = await goToDefinition(tempDir, 'fetchUser', 'src/example.ts', undefined, grammarLoader);

      // Falls back to regex and finds the symbol
      expect(result.found).toBe(true);
      expect(result.symbol).toBe('fetchUser');
      expect(result.text).toContain('function fetchUser');

      // query.delete() must still be called via the finally block in astLookup
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });

    it('A4.4 — falls back to regex when createParser throws', async () => {
      const grammarLoader = {
        createParser: vi.fn().mockRejectedValue(new Error('WASM file not found')),
        loadLanguage: vi.fn(),
      } as unknown as GrammarLoader;

      const result = await goToDefinition(tempDir, 'fetchUser', 'src/example.ts', undefined, grammarLoader);

      expect(result.found).toBe(true);
      expect(result.symbol).toBe('fetchUser');
      expect(result.text).toContain('function fetchUser');
    });

    it('A4.4 — falls back to regex when parser.parse() returns null', async () => {
      const fakeParser = {
        parse: vi.fn().mockReturnValue(null),
        delete: vi.fn(),
      };
      const grammarLoader = {
        createParser: vi.fn().mockResolvedValue(fakeParser),
        loadLanguage: vi.fn(),
      } as unknown as GrammarLoader;

      const result = await goToDefinition(tempDir, 'fetchUser', 'src/example.ts', undefined, grammarLoader);

      expect(result.found).toBe(true);
      expect(result.symbol).toBe('fetchUser');
      expect(result.text).toContain('function fetchUser');
      // parser.delete() must be called even when parse() returns null (the finally block in astLookup)
      expect(fakeParser.delete).toHaveBeenCalledTimes(1);
    });

    it('A4.4 — regex fallback when grammarLoader is null', async () => {
      // Pass null explicitly — should use regex path (mockQueryMatches never called)
      mockQueryMatches.mockReturnValue([]);
      const result = await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
        undefined,
        null,
      );

      expect(result.found).toBe(true);
      expect(result.symbol).toBe('fetchUser');
      expect(result.text).toContain('function fetchUser');
    });

    it('A4.4 — regex fallback when grammarLoader is undefined', async () => {
      const result = await goToDefinition(
        tempDir,
        'fetchUser',
        'src/example.ts',
      );

      expect(result.found).toBe(true);
      expect(result.text).toContain('function fetchUser');
    });

    it('A4.4 — regex fallback for no-grammar language (txt file)', async () => {
      // .txt has no grammar, so even with a grammarLoader it falls back to regex
      mockQueryMatches.mockReturnValue([]);
      const grammarLoader = makeMockGrammarLoader();

      const result = await goToDefinition(
        tempDir,
        'myFunc',
        'src/notes.txt',
        undefined,
        grammarLoader,
      );

      // notes.txt has "function myFunc() {}" which matches the regex fallback
      // (typescript patterns are used as default for unknown languages)
      expect(result.found).toBe(true);
      expect(result.symbol).toBe('myFunc');
    });

    it('A4.4 — AST not used when language has no grammar (getGrammarName returns null)', async () => {
      // For a .txt file, getGrammarName('unknown') returns null, so grammarLoader is NOT used
      mockQueryMatches.mockReturnValue([]);
      const grammarLoader = makeMockGrammarLoader();
      const createParserSpy = grammarLoader.createParser as ReturnType<typeof vi.fn>;

      await goToDefinition(
        tempDir,
        'myFunc',
        'src/notes.txt',
        undefined,
        grammarLoader,
      );

      // createParser should NOT have been called
      expect(createParserSpy).not.toHaveBeenCalled();
    });

    it('A4.4 — falls back to regex when grammarLoader is provided but language has no AST_QUERIES entry (e.g. Java)', async () => {
      // Java has a grammar (getGrammarName('java') returns 'java') but AST_QUERIES has no
      // 'java' entry. The old guard (getGrammarName !== null) would have routed Java to
      // astLookup() which immediately throws with AppError.internal; the new guard
      // (AST_QUERIES[language] !== undefined) falls through to regexFallback instead.
      //
      // The critical invariant: createParser must NOT be called, so the error path is never hit.
      // found=false is expected because Java method syntax doesn't match the regex patterns
      // Java maps to language 'java' via EXT_TO_LANGUAGE, but AST_QUERIES has no entry for 'java',
      // so the guard `AST_QUERIES[language] !== undefined` prevents the AST path.
      mockQueryMatches.mockReturnValue([]);
      const grammarLoader = makeMockGrammarLoader();
      const createParserSpy = grammarLoader.createParser as ReturnType<typeof vi.fn>;

      const result = await goToDefinition(
        tempDir,
        'greet',
        'src/Main.java',
        undefined,
        grammarLoader,
      );

      // createParser must NOT have been called — AST path skipped for languages without AST_QUERIES
      expect(createParserSpy).not.toHaveBeenCalled();
      // The call reaches regexFallback safely (no AppError thrown) — result.symbol is always set
      expect(result.symbol).toBe('greet');
      // Java class is in notes per fixture; 'greet' is not found by TS regex patterns but no throw
      expect(result.found).toBe(false); // regex has no Java patterns, graceful not-found
    });
  });
});
