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

// Mock the individual chunkers
vi.mock('../../../src/ingestion/chunking/code.chunker.js', () => ({
  chunkCode: vi.fn().mockResolvedValue([
    { text: 'code chunk', startLine: 0, endLine: 5, language: 'typescript' },
  ]),
}));

vi.mock('../../../src/ingestion/chunking/markdown.chunker.js', () => ({
  chunkMarkdown: vi.fn().mockReturnValue([
    { text: 'markdown chunk', startLine: 0, endLine: 3 },
  ]),
}));

vi.mock('../../../src/ingestion/chunking/recursive.chunker.js', () => ({
  chunkRecursive: vi.fn().mockReturnValue([
    { text: 'recursive chunk', startLine: 0, endLine: 2 },
  ]),
}));

vi.mock('../../../src/ingestion/chunking/paragraph.chunker.js', () => ({
  chunkParagraph: vi.fn().mockReturnValue([
    { text: 'paragraph chunk', startLine: 0, endLine: 1 },
  ]),
}));

describe('chunkDocument', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should route "code" strategy to chunkCode', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkCode } = await import('../../../src/ingestion/chunking/code.chunker.js');

    const result = await chunkDocument('const x = 1;', {
      strategy: 'code',
      language: 'typescript',
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkCode).toHaveBeenCalledOnce();
    expect(result[0].text).toBe('code chunk');
  });

  it('passes null (not "typescript") to chunkCode when language is undefined', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkCode } = await import('../../../src/ingestion/chunking/code.chunker.js');

    await chunkDocument('package main', {
      strategy: 'code',
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkCode).toHaveBeenCalledWith(
      'package main',
      null,
      expect.any(Object),
    );
  });

  it('should route "markdown" strategy to chunkMarkdown', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkMarkdown } = await import('../../../src/ingestion/chunking/markdown.chunker.js');

    const result = await chunkDocument('# Title\n\nContent', {
      strategy: 'markdown',
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkMarkdown).toHaveBeenCalledOnce();
    expect(result[0].text).toBe('markdown chunk');
  });

  it('should route "recursive" strategy to chunkRecursive', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkRecursive } = await import('../../../src/ingestion/chunking/recursive.chunker.js');

    const result = await chunkDocument('Some mixed text.', {
      strategy: 'recursive',
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkRecursive).toHaveBeenCalledOnce();
    expect(result[0].text).toBe('recursive chunk');
  });

  it('should route "paragraph" strategy to chunkParagraph', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkParagraph } = await import('../../../src/ingestion/chunking/paragraph.chunker.js');

    const result = await chunkDocument('Plain text content.', {
      strategy: 'paragraph',
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkParagraph).toHaveBeenCalledOnce();
    expect(result[0].text).toBe('paragraph chunk');
  });

  it('should default to paragraph for unknown strategy', async () => {
    const { chunkDocument } = await import('../../../src/ingestion/chunking/index.js');
    const { chunkParagraph } = await import('../../../src/ingestion/chunking/paragraph.chunker.js');

    await chunkDocument('Some text.', {
      strategy: 'unknown' as any,
      maxChunkSize: 1500,
      overlap: 200,
    });

    expect(chunkParagraph).toHaveBeenCalledOnce();
  });
});

describe('selectStrategy', () => {
  it('should select code strategy for code files', async () => {
    const { selectStrategy } = await import('../../../src/ingestion/chunking/index.js');

    expect(selectStrategy('src/index.ts')).toEqual({ strategy: 'code', language: 'typescript' });
    expect(selectStrategy('main.py')).toEqual({ strategy: 'code', language: 'python' });
    expect(selectStrategy('main.go')).toEqual({ strategy: 'code', language: 'go' });
    expect(selectStrategy('app.rb')).toEqual({ strategy: 'code', language: 'ruby' });
  });

  it('should select markdown strategy for markdown files', async () => {
    const { selectStrategy } = await import('../../../src/ingestion/chunking/index.js');

    expect(selectStrategy('README.md')).toEqual({ strategy: 'markdown', language: null });
    expect(selectStrategy('docs/guide.mdx')).toEqual({ strategy: 'markdown', language: null });
  });

  it('should select paragraph strategy for plain text files', async () => {
    const { selectStrategy } = await import('../../../src/ingestion/chunking/index.js');

    expect(selectStrategy('notes.txt')).toEqual({ strategy: 'paragraph', language: null });
    expect(selectStrategy('server.log')).toEqual({ strategy: 'paragraph', language: null });
  });

  it('should select recursive strategy for config and unknown files', async () => {
    const { selectStrategy } = await import('../../../src/ingestion/chunking/index.js');

    expect(selectStrategy('.env')).toEqual({ strategy: 'recursive', language: null });
    expect(selectStrategy('config.yaml')).toEqual({ strategy: 'recursive', language: null });
    expect(selectStrategy('data.csv')).toEqual({ strategy: 'recursive', language: null });
    expect(selectStrategy('Makefile')).toEqual({ strategy: 'recursive', language: null });
  });
});
