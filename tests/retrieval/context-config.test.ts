import { describe, it, expect } from 'vitest';
import {
  type ContextConfig,
  DEFAULT_CONTEXT_CONFIG,
  validateContextConfig,
  mergeContextConfig,
} from '../../src/retrieval/context-config.js';

describe('ContextConfig', () => {
  it('provides sensible defaults', () => {
    expect(DEFAULT_CONTEXT_CONFIG).toEqual({
      topK: 10,
      similarityThreshold: 0.3,
      maxChunksPerFile: 2,
      tokenBudget: 30_000,
      mmrEnabled: true,
      mmrLambda: 0.7,
      queryExpansionEnabled: false,
      rerankerThreshold: 0.0,
      bypassCache: false,
      keywords: [],
      hydeEnabled: false,
    });
  });

  it('merges partial overrides with defaults', () => {
    const merged = mergeContextConfig({ topK: 20, mmrLambda: 0.5 });
    expect(merged.topK).toBe(20);
    expect(merged.mmrLambda).toBe(0.5);
    expect(merged.similarityThreshold).toBe(0.3); // default preserved
  });

  it('applies serverDefaults on top of DEFAULT_CONTEXT_CONFIG', () => {
    const merged = mergeContextConfig(undefined, { hydeEnabled: true });
    expect(merged.hydeEnabled).toBe(true);
    expect(merged.topK).toBe(10); // other defaults preserved
  });

  it('partial overrides take precedence over serverDefaults', () => {
    const merged = mergeContextConfig({ hydeEnabled: false }, { hydeEnabled: true });
    expect(merged.hydeEnabled).toBe(false);
  });

  it('returns serverDefaults-merged base when no partial provided', () => {
    const merged = mergeContextConfig(undefined, { topK: 50 });
    expect(merged.topK).toBe(50);
    expect(merged.hydeEnabled).toBe(false); // DEFAULT_CONTEXT_CONFIG value
  });

  it('validates topK is a positive integer', () => {
    expect(() => validateContextConfig({ topK: 0 })).toThrow('topK must be a positive integer');
    expect(() => validateContextConfig({ topK: -1 })).toThrow('topK must be a positive integer');
    expect(() => validateContextConfig({ topK: 1.5 })).toThrow('topK must be a positive integer');
  });

  it('validates similarityThreshold is between 0 and 1', () => {
    expect(() => validateContextConfig({ similarityThreshold: -0.1 })).toThrow(
      'similarityThreshold must be between 0 and 1',
    );
    expect(() => validateContextConfig({ similarityThreshold: 1.5 })).toThrow(
      'similarityThreshold must be between 0 and 1',
    );
  });

  it('validates mmrLambda is between 0 and 1', () => {
    expect(() => validateContextConfig({ mmrLambda: -0.1 })).toThrow(
      'mmrLambda must be between 0 and 1',
    );
  });

  it('validates keywords array length is <= 50', () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `kw${i}`);
    expect(() => validateContextConfig({ keywords: tooMany })).toThrow(
      'keywords must have at most 50 items',
    );
  });

  it('validates maxChunksPerFile is a positive integer', () => {
    expect(() => validateContextConfig({ maxChunksPerFile: 0 })).toThrow(
      'maxChunksPerFile must be a positive integer',
    );
  });

  it('accepts valid partial configs without throwing', () => {
    expect(() => validateContextConfig({ topK: 5, keywords: ['foo'] })).not.toThrow();
    expect(() => validateContextConfig({})).not.toThrow();
  });
});
