import { describe, it, expect } from 'vitest';
import { selectContextBlocks } from '../../src/chat/knapsack.js';
import type { ContextBlock } from '../../src/chat/types.js';

function makeBlock(overrides: Partial<ContextBlock> = {}): ContextBlock {
  return {
    source: 'vector-search',
    content: 'test content',
    tokens: 100,
    score: 0.8,
    compressionRatio: 1.0,
    documentId: 'doc-1',
    documentName: 'test.ts',
    chunkId: 'chunk-1',
    ...overrides,
  };
}

describe('knapsack', () => {
  describe('selectContextBlocks', () => {
    it('returns empty arrays when no blocks provided', () => {
      const result = selectContextBlocks([], 1000);
      expect(result.selected).toEqual([]);
      expect(result.pruned).toEqual([]);
      expect(result.usedTokens).toBe(0);
      expect(result.budgetTokens).toBe(1000);
    });

    it('selects all blocks when they fit within budget', () => {
      const blocks = [
        makeBlock({ tokens: 100, score: 0.9 }),
        makeBlock({ tokens: 200, score: 0.7 }),
      ];
      const result = selectContextBlocks(blocks, 1000);
      expect(result.selected).toHaveLength(2);
      expect(result.pruned).toHaveLength(0);
      expect(result.usedTokens).toBe(300);
    });

    it('selects by value density (score * compressionRatio / tokens)', () => {
      const highDensity = makeBlock({
        tokens: 50,
        score: 0.9,
        compressionRatio: 2.0,
        chunkId: 'high-density',
      });
      // value density = 0.9 * 2.0 / 50 = 0.036

      const lowDensity = makeBlock({
        tokens: 500,
        score: 0.95,
        compressionRatio: 1.0,
        chunkId: 'low-density',
      });
      // value density = 0.95 * 1.0 / 500 = 0.0019

      const result = selectContextBlocks([lowDensity, highDensity], 100);

      expect(result.selected).toHaveLength(1);
      expect(result.selected[0].chunkId).toBe('high-density');
      expect(result.pruned).toHaveLength(1);
      expect(result.pruned[0].chunkId).toBe('low-density');
    });

    it('prefers pre-summarized blocks (higher compressionRatio)', () => {
      const summarized = makeBlock({
        tokens: 50,
        score: 0.8,
        compressionRatio: 3.0,
        chunkId: 'summarized',
      });
      // value density = 0.8 * 3.0 / 50 = 0.048

      const raw = makeBlock({
        tokens: 200,
        score: 0.85,
        compressionRatio: 1.0,
        chunkId: 'raw',
      });
      // value density = 0.85 * 1.0 / 200 = 0.00425

      const result = selectContextBlocks([raw, summarized], 100);
      expect(result.selected[0].chunkId).toBe('summarized');
      expect(result.pruned[0].chunkId).toBe('raw');
    });

    it('packs multiple smaller blocks over one large block', () => {
      const small1 = makeBlock({ tokens: 100, score: 0.7, chunkId: 's1' });
      const small2 = makeBlock({ tokens: 100, score: 0.6, chunkId: 's2' });
      const large = makeBlock({ tokens: 250, score: 0.75, chunkId: 'large' });

      // Budget = 200
      // small1 density: 0.7/100 = 0.007
      // small2 density: 0.6/100 = 0.006
      // large density: 0.75/250 = 0.003
      // Greedy picks small1 (100), then small2 (100), then large doesn't fit
      const result = selectContextBlocks([large, small1, small2], 200);

      expect(result.selected).toHaveLength(2);
      expect(result.selected.map((b) => b.chunkId)).toEqual(['s1', 's2']);
      expect(result.pruned.map((b) => b.chunkId)).toEqual(['large']);
      expect(result.usedTokens).toBe(200);
    });

    it('handles zero budget', () => {
      const blocks = [makeBlock({ tokens: 100 })];
      const result = selectContextBlocks(blocks, 0);
      expect(result.selected).toHaveLength(0);
      expect(result.pruned).toHaveLength(1);
    });

    it('handles block with zero tokens gracefully', () => {
      const block = makeBlock({ tokens: 0, score: 0.5 });
      const result = selectContextBlocks([block], 100);
      // Zero-token blocks are treated as free -- they fit within any budget
      expect(result.selected).toHaveLength(1);
    });

    it('does not mutate the input array', () => {
      const blocks = [
        makeBlock({ tokens: 200, score: 0.5, chunkId: 'a' }),
        makeBlock({ tokens: 100, score: 0.9, chunkId: 'b' }),
      ];
      const original = [...blocks];
      selectContextBlocks(blocks, 500);
      expect(blocks[0].chunkId).toBe(original[0].chunkId);
      expect(blocks[1].chunkId).toBe(original[1].chunkId);
    });
  });
});
