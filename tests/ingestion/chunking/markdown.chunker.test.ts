import { describe, it, expect } from 'vitest';
import { chunkMarkdown } from '../../../src/ingestion/chunking/markdown.chunker.js';

describe.concurrent('MarkdownChunker', () => {
  it('should return full content when under maxChunkSize', () => {
    const result = chunkMarkdown('# Title\n\nShort text.', {
      maxChunkSize: 1000,
      overlap: 0,
    });

    expect(result).toHaveLength(1);
    expect(result[0].text).toContain('# Title');
    expect(result[0].startLine).toBe(0);
  });

  it('should split on H1 headers with correct line numbers', () => {
    const text = '# Section One\n\nContent A.\n\n# Section Two\n\nContent B.';
    const result = chunkMarkdown(text, { maxChunkSize: 30, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
    expect(result[0].text).toContain('# Section One');
    expect(result[1].text).toContain('# Section Two');
    expect(result[0].startLine).toBe(0);
    expect(result[1].startLine).toBeGreaterThan(0);
  });

  it('should split on nested headers (H2, H3)', () => {
    const text = [
      '# Main',
      '',
      'Intro text.',
      '',
      '## Sub A',
      '',
      'Content A.',
      '',
      '## Sub B',
      '',
      'Content B.',
    ].join('\n');
    const result = chunkMarkdown(text, { maxChunkSize: 40, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
  });

  it('should prepend header to sub-chunks of oversized sections', () => {
    const longContent = 'Word '.repeat(200);
    const text = `# Big Section\n\n${longContent}`;
    const result = chunkMarkdown(text, { maxChunkSize: 100, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(2);
    for (const chunk of result) {
      expect(chunk.text).toMatch(/^# Big Section/);
    }
  });

  it('should ensure every chunk starts with a header', () => {
    const text = [
      '# Guide',
      '',
      '## Installation',
      '',
      'Install via npm.',
      '',
      '## Usage',
      '',
      'Use the API like this.',
    ].join('\n');
    const result = chunkMarkdown(text, { maxChunkSize: 50, overlap: 0 });

    for (const chunk of result) {
      expect(chunk.text).toMatch(/^#+\s/);
    }
  });

  it('should fall back to paragraph chunking when no headers exist', () => {
    const text = 'Just some plain text without any headers at all. '.repeat(50);
    const result = chunkMarkdown(text, { maxChunkSize: 200, overlap: 0 });

    expect(result.length).toBeGreaterThanOrEqual(1);
  });
});
