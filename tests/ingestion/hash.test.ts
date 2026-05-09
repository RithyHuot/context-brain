import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';

describe('hashFileContent', () => {
  it('should produce a consistent SHA-256 hex digest', async () => {
    const { hashFileContent } = await import('../../src/ingestion/hash.js');

    const content = 'export function hello() { return "world"; }';
    const result = hashFileContent(content);

    const expected = createHash('sha256').update(content).digest('hex');
    expect(result).toBe(expected);
    expect(result).toHaveLength(64);
  });

  it('should produce different hashes for different content', async () => {
    const { hashFileContent } = await import('../../src/ingestion/hash.js');

    const hash1 = hashFileContent('file content A');
    const hash2 = hashFileContent('file content B');
    expect(hash1).not.toBe(hash2);
  });

  it('should handle empty content', async () => {
    const { hashFileContent } = await import('../../src/ingestion/hash.js');

    const result = hashFileContent('');
    expect(result).toHaveLength(64);
  });
});
