import { describe, it, expect } from 'vitest';
import { chunkRecursive } from '../../../src/ingestion/chunking/recursive.chunker.js';

describe.concurrent('RecursiveChunker', () => {
  it('should return full content with line numbers when under maxChunkSize', () => {
    const result = chunkRecursive('Short text.', { maxChunkSize: 1000, overlap: 0 });

    expect(result).toHaveLength(1);
    expect(result[0].text).toBe('Short text.');
    expect(result[0].startLine).toBe(0);
    expect(result[0].endLine).toBe(0);
  });

  it('should split on double newline first', () => {
    const text = 'Block A content here.\n\nBlock B content here.\n\nBlock C content here.';
    const result = chunkRecursive(text, { maxChunkSize: 30, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].text).toBe('Block A content here.');
    expect(result[0].startLine).toBe(0);
    expect(result[result.length - 1].startLine).toBeGreaterThan(0);
  });

  it('should fall back to single newline when double newline chunks are too large', () => {
    const text = 'Line one\nLine two\nLine three\nLine four';
    const result = chunkRecursive(text, { maxChunkSize: 20, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
  });

  it('should fall back to space splitting and not break mid-word', () => {
    const text = 'word1 word2 word3 word4 word5 word6 word7 word8 word9 word10';
    const result = chunkRecursive(text, { maxChunkSize: 20, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(3);
    for (const chunk of result) {
      expect(chunk.text).not.toMatch(/^\S+\s$/);
    }
  });

  it('should hard-cut when no separators are found', () => {
    const text = 'x'.repeat(100);
    const result = chunkRecursive(text, { maxChunkSize: 30, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(3);
    expect(result[0].text).toHaveLength(30);
  });
});
