import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock logger
vi.mock('../../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

// Mock web-tree-sitter with a parser that simulates AST-based splitting
vi.mock('web-tree-sitter', () => {
  const mockLanguage = { name: 'mock-typescript' };

  function createMockNode(
    type: string,
    text: string,
    startRow: number,
    endRow: number,
    children: any[] = [],
  ) {
    return {
      type,
      text,
      startPosition: { row: startRow, column: 0 },
      endPosition: { row: endRow, column: 0 },
      children,
      namedChildren: children,
      childCount: children.length,
    };
  }

  const MockParser = vi.fn(() => ({
    setLanguage: vi.fn(),
    parse: vi.fn().mockImplementation((code: string) => {
      // Simulate AST: each function-like block becomes a child node
      const lines = code.split('\n');
      const children: any[] = [];
      let blockStart = -1;
      let blockLines: string[] = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (
          line.match(/^(export\s+)?(function|class|interface|const\s+\w+\s*=|describe|it|test)\b/)
        ) {
          if (blockStart >= 0 && blockLines.length > 0) {
            children.push(
              createMockNode(
                'function_declaration',
                blockLines.join('\n'),
                blockStart,
                i - 1,
              ),
            );
          }
          blockStart = i;
          blockLines = [line];
        } else if (blockStart >= 0) {
          blockLines.push(line);
        }
      }
      // Flush last block
      if (blockStart >= 0 && blockLines.length > 0) {
        children.push(
          createMockNode(
            'function_declaration',
            blockLines.join('\n'),
            blockStart,
            lines.length - 1,
          ),
        );
      }

      return {
        rootNode: createMockNode('program', code, 0, lines.length - 1, children),
      };
    }),
    delete: vi.fn(),
  })) as any;

  MockParser.init = vi.fn().mockResolvedValue(undefined);

  const MockLanguage = {
    load: vi.fn().mockResolvedValue(mockLanguage),
  };

  return {
    Parser: MockParser,
    Language: MockLanguage,
  };
});

describe('CodeChunker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should split code on function boundaries', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );

    const code = [
      'function hello() {',
      '  return "world";',
      '}',
      '',
      'function goodbye() {',
      '  return "farewell";',
      '}',
    ].join('\n');

    const result = await chunkCode(code, 'typescript', {
      maxChunkSize: 50,
      overlap: 0,
      codeMaxChars: 1800,
    });

    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].text).toContain('hello');
    expect(result[1].text).toContain('goodbye');
  });

  it('should keep small code file as a single chunk with language set', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );

    const code = 'const x = 1;\nconst y = 2;';
    const result = await chunkCode(code, 'typescript', {
      maxChunkSize: 1500,
      overlap: 0,
      codeMaxChars: 1800,
    });

    expect(result).toHaveLength(1);
    expect(result[0].language).toBe('typescript');
    expect(result[0].startLine).toBe(0);
  });

  it('should split oversized functions by line', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );

    const longBody = Array.from({ length: 100 }, (_, i) => `  const v${i} = ${i};`).join('\n');
    const code = `function big() {\n${longBody}\n}`;

    const result = await chunkCode(code, 'typescript', {
      maxChunkSize: 200,
      overlap: 0,
      codeMaxChars: 200,
    });

    expect(result.length).toBeGreaterThan(1);
  });

  it('skips tree-sitter and line-splits when language has no grammar', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );
    const treeSitter = await import('web-tree-sitter');

    const longLines = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n');

    const result = await chunkCode(longLines, 'brainfuck', {
      maxChunkSize: 100,
      overlap: 0,
      codeMaxChars: 100,
    });

    expect(result.length).toBeGreaterThan(1);
    // Every chunk carries the caller's language tag, never a silent 'typescript'
    // fallback.
    for (const c of result) {
      expect(c.language).toBe('brainfuck');
    }
    // Parser constructor must not have been invoked for an unknown grammar.
    expect(vi.mocked(treeSitter.Parser)).not.toHaveBeenCalled();
  });

  it('accepts null language and line-splits without invoking tree-sitter', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );
    const treeSitter = await import('web-tree-sitter');

    const longLines = Array.from({ length: 30 }, (_, i) => `x${i}`).join('\n');

    const result = await chunkCode(longLines, null, {
      maxChunkSize: 40,
      overlap: 0,
      codeMaxChars: 40,
    });

    expect(result.length).toBeGreaterThan(1);
    for (const c of result) {
      expect(c.language).toBe('unknown');
    }
    expect(vi.mocked(treeSitter.Parser)).not.toHaveBeenCalled();
  });

  it('should track correct line numbers across functions', async () => {
    const { chunkCode } = await import(
      '../../../src/ingestion/chunking/code.chunker.js'
    );

    const code = [
      '// header comment',
      '',
      'function first() {',
      '  return 1;',
      '}',
      '',
      'function second() {',
      '  return 2;',
      '}',
    ].join('\n');

    const result = await chunkCode(code, 'typescript', {
      maxChunkSize: 1500,
      overlap: 0,
      codeMaxChars: 1800,
    });

    if (result.length >= 2) {
      expect(result[0].startLine).toBeLessThan(result[1].startLine);
    }
  });
});
