import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock logger to avoid loadConfig() needing env vars
vi.mock('../../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}));

// Mock language-detect for grammar name validation
vi.mock('../../../src/ingestion/language-detect.js', () => ({
  getGrammarName: vi.fn((lang: string) => {
    const map: Record<string, string> = {
      typescript: 'typescript',
      javascript: 'javascript',
      python: 'python',
      go: 'go',
      rust: 'rust',
      java: 'java',
      c: 'c',
      cpp: 'cpp',
      c_sharp: 'c_sharp',
      ruby: 'ruby',
      php: 'php',
    };
    return map[lang] ?? null;
  }),
}));

// Mock web-tree-sitter since WASM loading won't work in test env
const mockLanguage = { name: 'mock-language' };
const mockSetLanguage = vi.fn();

vi.mock('web-tree-sitter', () => {
  const MockParser = vi.fn(() => ({
    setLanguage: mockSetLanguage,
    parse: vi.fn().mockReturnValue({
      rootNode: {
        type: 'program',
        text: '',
        startPosition: { row: 0, column: 0 },
        endPosition: { row: 10, column: 0 },
        children: [],
        namedChildren: [],
      },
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

describe('GrammarLoader', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should initialize tree-sitter on first load', async () => {
    const { Parser } = await import('web-tree-sitter');
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    await loader.loadLanguage('typescript');

    expect(Parser.init).toHaveBeenCalledTimes(1);
  });

  it('should cache loaded languages', async () => {
    const { Language } = await import('web-tree-sitter');
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    const lang1 = await loader.loadLanguage('typescript');
    const lang2 = await loader.loadLanguage('typescript');

    expect(lang1).toBe(lang2);
    expect(Language.load).toHaveBeenCalledTimes(1);
  });

  it('should load different languages independently', async () => {
    const { Language } = await import('web-tree-sitter');
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    await loader.loadLanguage('typescript');
    await loader.loadLanguage('python');

    expect(Language.load).toHaveBeenCalledTimes(2);
  });

  it('should create a parser and map language to correct WASM path', async () => {
    const { Language } = await import('web-tree-sitter');
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    const parser = await loader.createParser('typescript');

    expect(parser).toBeDefined();
    expect(mockSetLanguage).toHaveBeenCalled();
    expect(Language.load).toHaveBeenCalledWith(
      '/fake/grammars/tree-sitter-typescript.wasm',
    );
  });

  it('should map c_sharp to tree-sitter-c_sharp.wasm', async () => {
    const { Language } = await import('web-tree-sitter');
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    await loader.loadLanguage('c_sharp');

    expect(Language.load).toHaveBeenCalledWith(
      '/fake/grammars/tree-sitter-c_sharp.wasm',
    );
  });

  it('should reject unknown language names', async () => {
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    await expect(loader.loadLanguage('unknown_lang')).rejects.toThrow(
      'Unknown tree-sitter grammar language: unknown_lang',
    );
  });

  it('should reject path traversal in language names', async () => {
    const { GrammarLoader } = await import('../../../src/ingestion/tree-sitter/loader.js');

    const loader = new GrammarLoader('/fake/grammars');
    await expect(loader.loadLanguage('../etc/passwd')).rejects.toThrow(
      'Unknown tree-sitter grammar language',
    );
  });
});
