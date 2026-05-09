import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chunkFile } from '../../../src/mcp/tools/chunk-file.js';

// Mock the logger to avoid config validation (no DATABASE_URL/REDIS_URL in unit tests)
vi.mock('../../../src/lib/logger.js', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// Mock the node-splitter module for AST path tests
vi.mock('../../../src/ingestion/tree-sitter/node-splitter.js', () => ({
  extractSemanticChunks: vi.fn(),
  splitOversizedChunk: vi.fn((chunk: { text: string; startRow: number; endRow: number; nodeType: string }, _maxChars: number) => [chunk]),
}));

import {
  extractSemanticChunks,
  splitOversizedChunk,
} from '../../../src/ingestion/tree-sitter/node-splitter.js';

const mockExtractSemanticChunks = vi.mocked(extractSemanticChunks);
const mockSplitOversizedChunk = vi.mocked(splitOversizedChunk);

describe('chunk_file', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-chunk-file-'));
    mkdirSync(join(tempDir, 'src'), { recursive: true });

    writeFileSync(
      join(tempDir, 'src', 'example.ts'),
      [
        'function greet(name: string) {',
        '  return `Hello, ${name}!`;',
        '}',
        '',
        'function farewell(name: string) {',
        '  return `Goodbye, ${name}!`;',
        '}',
        '',
        'class UserService {',
        '  constructor(private db: Database) {}',
        '',
        '  async getUser(id: string) {',
        '    return this.db.query(id);',
        '  }',
        '',
        '  async deleteUser(id: string) {',
        '    return this.db.delete(id);',
        '  }',
        '}',
      ].join('\n'),
    );

    writeFileSync(
      join(tempDir, 'src', 'tiny.ts'),
      'const x = 1;\n',
    );

    writeFileSync(join(tempDir, 'src', 'empty.ts'), '');
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should chunk a TypeScript file', async () => {
    const chunks = await chunkFile(tempDir, 'src/example.ts');
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.filepath).toBe('src/example.ts');
      expect(chunk.startLine).toBeGreaterThanOrEqual(1);
      expect(chunk.endLine).toBeGreaterThanOrEqual(chunk.startLine);
      expect(chunk.text.length).toBeGreaterThan(0);
    }
  });

  it('should return a single chunk for a tiny file', async () => {
    const chunks = await chunkFile(tempDir, 'src/tiny.ts');
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toContain('const x = 1');
  });

  it('should return empty array for empty file', async () => {
    const chunks = await chunkFile(tempDir, 'src/empty.ts');
    expect(chunks).toEqual([]);
  });

  it('should reject paths outside workspace', async () => {
    await expect(chunkFile(tempDir, '../../../etc/passwd')).rejects.toThrow(/traversal/i);
  });

  it('should throw for non-existent file', async () => {
    await expect(chunkFile(tempDir, 'src/nonexistent.ts')).rejects.toThrow();
  });

  it('lists same-extension siblings on ENOENT so the model can self-correct', async () => {
    // The chat-side trigger for this: model guesses pkg/foo/bar.go that
    // doesn't exist. Plain "not found" sends it guessing again; a sibling
    // listing breaks the loop. We assert (a) the hint mentions the failed
    // basename, (b) at least one real sibling is named, (c) only files of
    // the same extension are listed.
    await expect(chunkFile(tempDir, 'src/missing.ts')).rejects.toThrow(
      /Tried name "missing\.ts".*Available in src\/.*example\.ts/s,
    );
    // Cross-extension contamination would surface as e.g. "log.json" in the
    // hint when none was created — assert the hint stays scoped to .ts.
    try {
      await chunkFile(tempDir, 'src/missing.ts');
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toMatch(/\.json/);
      expect(msg).not.toMatch(/\.txt/);
    }
  });

  it('omits the sibling hint when the parent directory itself does not exist', async () => {
    // No readdirSync explosion, no stray "Available in …:" trailer.
    await expect(chunkFile(tempDir, 'no-such-dir/file.ts')).rejects.toThrow(/not found/);
    try {
      await chunkFile(tempDir, 'no-such-dir/file.ts');
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toMatch(/Available in/);
    }
  });

  it('should include correct line numbers covering the full file', async () => {
    const chunks = await chunkFile(tempDir, 'src/example.ts');
    expect(chunks[0].startLine).toBe(1);
    const lastChunk = chunks[chunks.length - 1];
    expect(lastChunk.endLine).toBeGreaterThanOrEqual(18);
  });

  it('should correctly chunk a file larger than DEFAULT_CHUNK_LINES without infinite loop', async () => {
    // Write a 55-line file — crosses the 50-line chunk boundary with remainder ≤ OVERLAP_LINES,
    // which was the exact case that triggered the infinite loop before the fix.
    const lines = Array.from({ length: 55 }, (_, i) => `const line${i + 1} = ${i + 1};`);
    writeFileSync(join(tempDir, 'src', 'large.ts'), lines.join('\n'));

    const chunks = await chunkFile(tempDir, 'src/large.ts');

    // Must produce more than one chunk and not hang
    expect(chunks.length).toBeGreaterThan(1);
    // First chunk starts at line 1
    expect(chunks[0].startLine).toBe(1);
    // Last chunk covers the end of the file
    const lastChunk = chunks[chunks.length - 1];
    expect(lastChunk.endLine).toBe(55);
    // No chunk should have startLine > endLine
    for (const chunk of chunks) {
      expect(chunk.startLine).toBeLessThanOrEqual(chunk.endLine);
    }
  });
});

describe('chunk_file — AST path', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-chunk-file-ast-'));
    mkdirSync(join(tempDir, 'src'), { recursive: true });

    writeFileSync(
      join(tempDir, 'src', 'hello.ts'),
      'function hello() { return 42; }\n',
    );

    writeFileSync(join(tempDir, 'src', 'notes.txt'), 'some prose text\n');
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('should use AST path when grammarLoader is provided and language has grammar', async () => {
    const astChunks = [
      { text: 'function hello() { return 42; }', startRow: 0, endRow: 0, nodeType: 'function_declaration' },
    ];
    mockExtractSemanticChunks.mockReturnValueOnce(astChunks);
    mockSplitOversizedChunk.mockImplementationOnce((chunk) => [chunk]);

    const mockTree = { rootNode: {} };
    const mockParser = {
      parse: vi.fn().mockReturnValue(mockTree),
      delete: vi.fn(),
    };
    const mockGrammarLoader = {
      createParser: vi.fn().mockResolvedValue(mockParser),
    };

    const chunks = await chunkFile(tempDir, 'src/hello.ts', mockGrammarLoader as never);

    expect(mockGrammarLoader.createParser).toHaveBeenCalledWith('typescript');
    expect(mockParser.parse).toHaveBeenCalled();
    expect(mockExtractSemanticChunks).toHaveBeenCalledWith(mockTree.rootNode, 'function hello() { return 42; }\n');
    expect(mockParser.delete).toHaveBeenCalled();

    expect(chunks).toHaveLength(1);
    expect(chunks[0].filepath).toBe('src/hello.ts');
    expect(chunks[0].text).toBe('function hello() { return 42; }');
    // startRow=0 → startLine=1
    expect(chunks[0].startLine).toBe(1);
    // endRow=0 → endLine=1
    expect(chunks[0].endLine).toBe(1);
  });

  it('should use line-based fallback when grammarLoader is null', async () => {
    vi.clearAllMocks();

    const chunks = await chunkFile(tempDir, 'src/hello.ts', null);

    expect(mockExtractSemanticChunks).not.toHaveBeenCalled();
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].filepath).toBe('src/hello.ts');
  });

  it('should use line-based fallback when grammarLoader is undefined', async () => {
    vi.clearAllMocks();

    const chunks = await chunkFile(tempDir, 'src/hello.ts');

    expect(mockExtractSemanticChunks).not.toHaveBeenCalled();
    expect(chunks.length).toBeGreaterThan(0);
  });

  it('should fall back to line-based chunking when createParser throws', async () => {
    vi.clearAllMocks();

    const mockGrammarLoader = {
      createParser: vi.fn().mockRejectedValue(new Error('WASM load failed')),
    };

    const chunks = await chunkFile(tempDir, 'src/hello.ts', mockGrammarLoader as never);

    // AST failed, so extractSemanticChunks should never be called
    expect(mockExtractSemanticChunks).not.toHaveBeenCalled();
    // Line fallback still produces chunks
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].filepath).toBe('src/hello.ts');
  });

  it('should use line-based fallback for files with no grammar (e.g. .txt)', async () => {
    vi.clearAllMocks();

    const mockGrammarLoader = {
      createParser: vi.fn(),
    };

    const chunks = await chunkFile(tempDir, 'src/notes.txt', mockGrammarLoader as never);

    // .txt has no grammar — createParser should never be called
    expect(mockGrammarLoader.createParser).not.toHaveBeenCalled();
    expect(mockExtractSemanticChunks).not.toHaveBeenCalled();
    expect(chunks.length).toBeGreaterThan(0);
  });

  it('should return 1-indexed startLine and endLine from AST chunks', async () => {
    // Simulate AST returning 0-indexed rows 2..4 (3 lines)
    const astChunks = [
      { text: 'class Foo {}', startRow: 2, endRow: 4, nodeType: 'class_declaration' },
    ];
    mockExtractSemanticChunks.mockReturnValueOnce(astChunks);
    mockSplitOversizedChunk.mockImplementationOnce((chunk) => [chunk]);

    const mockTree = { rootNode: {} };
    const mockParser = {
      parse: vi.fn().mockReturnValue(mockTree),
      delete: vi.fn(),
    };
    const mockGrammarLoader = {
      createParser: vi.fn().mockResolvedValue(mockParser),
    };

    const chunks = await chunkFile(tempDir, 'src/hello.ts', mockGrammarLoader as never);

    expect(chunks).toHaveLength(1);
    // startRow=2 → startLine=3
    expect(chunks[0].startLine).toBe(3);
    // endRow=4 → endLine=5
    expect(chunks[0].endLine).toBe(5);
  });

  it('should fall back to line-based chunking when parser.parse() returns null', async () => {
    vi.clearAllMocks();

    // parse() returning null triggers the AppError.internal guard inside chunkByAst,
    // which causes chunkFile to catch and delegate to chunkByLines.
    const mockParser = {
      parse: vi.fn().mockReturnValue(null),
      delete: vi.fn(),
    };
    const mockGrammarLoader = {
      createParser: vi.fn().mockResolvedValue(mockParser),
    };

    const chunks = await chunkFile(tempDir, 'src/hello.ts', mockGrammarLoader as never);

    // AST path threw (null tree), so extractSemanticChunks must never be called
    expect(mockExtractSemanticChunks).not.toHaveBeenCalled();
    // parser.delete() must still have been called (try/finally)
    expect(mockParser.delete).toHaveBeenCalled();
    // Line-based fallback produced chunks — no error thrown
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].filepath).toBe('src/hello.ts');
  });

  it('should call parser.delete() even when extractSemanticChunks throws', async () => {
    vi.clearAllMocks();
    mockExtractSemanticChunks.mockImplementationOnce(() => {
      throw new Error('AST error');
    });

    const mockTree = { rootNode: {} };
    const mockParser = {
      parse: vi.fn().mockReturnValue(mockTree),
      delete: vi.fn(),
    };
    const mockGrammarLoader = {
      createParser: vi.fn().mockResolvedValue(mockParser),
    };

    // chunkByAst throws → caller falls back to line-based
    const chunks = await chunkFile(tempDir, 'src/hello.ts', mockGrammarLoader as never);

    // parser.delete() must have been called (try/finally)
    expect(mockParser.delete).toHaveBeenCalled();
    // Fallback produced chunks
    expect(chunks.length).toBeGreaterThan(0);
  });
});
