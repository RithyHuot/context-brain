import { describe, it, expect, vi } from 'vitest';
import { RerankerChain } from '../../../src/retrieval/reranker/reranker-chain.js';
import type { RerankerInput, Reranker, RerankerResult } from '../../../src/retrieval/reranker/types.js';

vi.mock('../../../src/lib/logger.js', () => ({
  logger: { warn: vi.fn() },
}));

function createMockReranker(tier: 1 | 2, shouldFail: boolean): Reranker {
  return {
    rerank: vi.fn().mockImplementation(async (input: RerankerInput): Promise<RerankerResult> => {
      if (shouldFail) throw new Error(`Tier ${tier} failed`);
      return {
        tier,
        scores: input.chunks.map((c, i) => ({
          chunkId: c.chunkId,
          score: 1 - i * 0.1,
        })),
      };
    }),
  };
}

describe('RerankerChain', () => {
  const input: RerankerInput = {
    query: 'authentication',
    chunks: [
      { chunkId: 'a', content: 'handle auth' },
      { chunkId: 'b', content: 'format date' },
    ],
  };

  it('returns Tier 1 result when sidecar succeeds', async () => {
    const chain = new RerankerChain(
      createMockReranker(1, false),
      createMockReranker(2, false),
    );

    const result = await chain.rerank(input);
    expect(result.tier).toBe(1);
    expect(result.scores).toHaveLength(2);
  });

  it('falls to Tier 2 when Tier 1 fails', async () => {
    const tier1 = createMockReranker(1, true);
    const tier2 = createMockReranker(2, false);
    const chain = new RerankerChain(tier1, tier2);

    const result = await chain.rerank(input);
    expect(result.tier).toBe(2);
    expect(tier1.rerank).toHaveBeenCalledOnce();
    expect(tier2.rerank).toHaveBeenCalledOnce();
  });

  it('falls to Tier 3 when both Tier 1 and Tier 2 fail', async () => {
    const chain = new RerankerChain(
      createMockReranker(1, true),
      createMockReranker(2, true),
    );

    const result = await chain.rerank(input);
    expect(result.tier).toBe(3);
    // Tier 3 should have linearly decaying scores
    expect(result.scores[0].score).toBeGreaterThan(result.scores[1].score);
  });

  it('does not call Tier 2 when Tier 1 succeeds', async () => {
    const tier2 = createMockReranker(2, false);
    const chain = new RerankerChain(
      createMockReranker(1, false),
      tier2,
    );

    await chain.rerank(input);
    expect(tier2.rerank).not.toHaveBeenCalled();
  });

  it('logs warnings on tier failures but does not throw', async () => {
    const logSpy = vi.fn();
    const chain = new RerankerChain(
      createMockReranker(1, true),
      createMockReranker(2, true),
      logSpy,
    );

    const result = await chain.rerank(input);
    expect(result.tier).toBe(3);
    expect(logSpy).toHaveBeenCalledTimes(2);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('Tier 1'),
      expect.any(Error),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('Tier 2'),
      expect.any(Error),
    );
  });

  it('skips Tier 1 and goes straight to Tier 2 when tier1 is null', async () => {
    const tier2 = createMockReranker(2, false);
    const logSpy = vi.fn();
    const chain = new RerankerChain(null, tier2, logSpy);

    const result = await chain.rerank(input);
    expect(result.tier).toBe(2);
    expect(tier2.rerank).toHaveBeenCalledOnce();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('falls to Tier 3 when tier1 is null and Tier 2 fails', async () => {
    const chain = new RerankerChain(null, createMockReranker(2, true));

    const result = await chain.rerank(input);
    expect(result.tier).toBe(3);
  });

  it('handles empty chunks input', async () => {
    const chain = new RerankerChain(
      createMockReranker(1, false),
      createMockReranker(2, false),
    );

    const result = await chain.rerank({ query: 'test', chunks: [] });
    expect(result.scores).toEqual([]);
  });
});
