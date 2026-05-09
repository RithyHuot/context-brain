import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Tier2InProcessReranker } from '../../../src/retrieval/reranker/tier2-in-process.js';
import type { RerankerInput } from '../../../src/retrieval/reranker/types.js';

// Mock @huggingface/transformers. ms-marco-MiniLM-L-6-v2 is a single-logit
// regression cross-encoder, so the mock returns logits of shape [N, 1].
// We emit a high logit (+5) for passages containing 'auth', low (-10) otherwise.
vi.mock('@huggingface/transformers', () => {
  const mockTokenizer = vi.fn().mockImplementation(
    (_queries: string[], options?: { text_pair?: string[] }) => ({
      __passages: options?.text_pair ?? [],
    }),
  );

  const mockModel = vi.fn().mockImplementation(async (inputs: { __passages: string[] }) => {
    const passages = inputs.__passages;
    const data = new Float32Array(passages.length);
    passages.forEach((p, i) => {
      data[i] = p.includes('auth') ? 5 : -10;
    });
    return { logits: { data, dims: [passages.length, 1] as const } };
  });

  return {
    AutoTokenizer: {
      from_pretrained: vi.fn().mockResolvedValue(mockTokenizer),
    },
    AutoModelForSequenceClassification: {
      from_pretrained: vi.fn().mockResolvedValue(mockModel),
    },
    env: {
      cacheDir: '/tmp/hf-cache',
    },
  };
});

describe('Tier2InProcessReranker', () => {
  let reranker: Tier2InProcessReranker;

  beforeEach(() => {
    vi.clearAllMocks();
    reranker = new Tier2InProcessReranker();
  });

  it('returns tier 2 results with sigmoid-normalized scores', async () => {
    const input: RerankerInput = {
      query: 'authentication',
      chunks: [
        { chunkId: 'a', content: 'fn handle_auth() { validate_token() }' },
        { chunkId: 'b', content: 'fn format_date() { return new Date() }' },
      ],
    };

    const result = await reranker.rerank(input);

    expect(result.tier).toBe(2);
    expect(result.scores).toHaveLength(2);
    expect(result.scores[0].chunkId).toBe('a');
    expect(result.scores[1].chunkId).toBe('b');
    // sigmoid(+5) ≈ 0.9933, sigmoid(-10) ≈ 0.0000454
    expect(result.scores[0].score).toBeGreaterThan(0.99);
    expect(result.scores[1].score).toBeLessThan(0.001);
  });

  it('lazy-loads the tokenizer and model on first use', async () => {
    const { AutoTokenizer, AutoModelForSequenceClassification } = await import(
      '@huggingface/transformers'
    );

    await reranker.rerank({
      query: 'test',
      chunks: [{ chunkId: 'a', content: 'test' }],
    });
    expect(AutoTokenizer.from_pretrained).toHaveBeenCalledTimes(1);
    expect(AutoModelForSequenceClassification.from_pretrained).toHaveBeenCalledTimes(1);

    // Second call should reuse cached tokenizer/model
    await reranker.rerank({
      query: 'test2',
      chunks: [{ chunkId: 'b', content: 'test2' }],
    });
    expect(AutoTokenizer.from_pretrained).toHaveBeenCalledTimes(1);
    expect(AutoModelForSequenceClassification.from_pretrained).toHaveBeenCalledTimes(1);
  });

  it('handles empty chunks', async () => {
    const result = await reranker.rerank({
      query: 'test',
      chunks: [],
    });
    expect(result.scores).toEqual([]);
    expect(result.tier).toBe(2);
  });
});
