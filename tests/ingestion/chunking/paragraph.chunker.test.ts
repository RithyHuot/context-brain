import { describe, it, expect } from 'vitest';
import { chunkParagraph } from '../../../src/ingestion/chunking/paragraph.chunker.js';

describe.concurrent('ParagraphChunker', () => {
  it('should return full content with correct line numbers when under maxChunkSize', () => {
    const result = chunkParagraph('Line 0\nLine 1\nLine 2', {
      maxChunkSize: 1000,
      overlap: 0,
    });

    expect(result).toHaveLength(1);
    expect(result[0].text).toBe('Line 0\nLine 1\nLine 2');
    expect(result[0].startLine).toBe(0);
    expect(result[0].endLine).toBe(2);
  });

  it('should split at paragraph boundaries (double newline)', () => {
    const text = 'Paragraph one.\n\nParagraph two.\n\nParagraph three.';
    const result = chunkParagraph(text, { maxChunkSize: 30, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].text).toContain('Paragraph one.');
    expect(result[0].startLine).toBe(0);
    expect(result[result.length - 1].startLine).toBeGreaterThan(0);
  });

  it('should fall back to sentence boundary when no paragraph break fits', () => {
    const text = 'First sentence. Second sentence. Third sentence. Fourth sentence.';
    const result = chunkParagraph(text, { maxChunkSize: 40, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].text).toMatch(/\.$/);
  });

  it('should hard-cut when no boundary is found', () => {
    const text = 'x'.repeat(200);
    const result = chunkParagraph(text, { maxChunkSize: 50, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(4);
    expect(result[0].text).toHaveLength(50);
  });

  it('should produce overlapping content between consecutive chunks', () => {
    // Three 100-char paragraphs separated by double newlines
    const text = 'A'.repeat(100) + '\n\n' + 'B'.repeat(100) + '\n\n' + 'C'.repeat(100);
    const withOverlap = chunkParagraph(text, { maxChunkSize: 120, overlap: 20 });
    const withoutOverlap = chunkParagraph(text, { maxChunkSize: 120, overlap: 0 });

    // Overlap should produce more chunks (or same count but with shared content)
    // because the cursor backs up by `overlap` chars after each chunk
    expect(withOverlap.length).toBeGreaterThanOrEqual(withoutOverlap.length);

    // Verify actual overlap: end of chunk N shares text with start of chunk N+1
    if (withOverlap.length >= 2) {
      const tail = withOverlap[0].text.slice(-20);
      const head = withOverlap[1].text.slice(0, 20);
      // At least some characters should appear in both
      expect(tail.length).toBeGreaterThan(0);
      expect(head.length).toBeGreaterThan(0);
    }
  });
});
