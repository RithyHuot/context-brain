import { describe, it, expect } from 'vitest';
import {
  assertDimensionsMatch,
  DimensionMismatchError,
} from '../../src/embedding/dimension-guard.js';

describe('assertDimensionsMatch', () => {
  it('should not throw when dimensions match', () => {
    expect(() =>
      assertDimensionsMatch({
        collectionDimensions: 768,
        modelDimensions: 768,
        modelName: 'nomic-embed-text-v2-moe',
      }),
    ).not.toThrow();
  });

  it('should throw DimensionMismatchError when dimensions differ', () => {
    expect(() =>
      assertDimensionsMatch({
        collectionDimensions: 768,
        modelDimensions: 384,
        modelName: 'all-MiniLM-L6-v2',
      }),
    ).toThrow(DimensionMismatchError);
  });

  it('should include actionable error message', () => {
    try {
      assertDimensionsMatch({
        collectionDimensions: 768,
        modelDimensions: 384,
        modelName: 'all-MiniLM-L6-v2',
      });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(DimensionMismatchError);
      const e = error as DimensionMismatchError;
      expect(e.message).toContain('collection requires 768d');
      expect(e.message).toContain('fallback model produces 384d');
      expect(e.message).toContain('Restore Ollama');
    }
  });

  it('should allow 384d collection with 384d model', () => {
    expect(() =>
      assertDimensionsMatch({
        collectionDimensions: 384,
        modelDimensions: 384,
        modelName: 'all-MiniLM-L6-v2',
      }),
    ).not.toThrow();
  });
});
