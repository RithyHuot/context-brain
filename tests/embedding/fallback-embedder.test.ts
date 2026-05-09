import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FallbackEmbedder } from '../../src/embedding/fallback-embedder.js';

// Mock the logger to avoid config/env dependency
vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

// Hoisted so the mock factory can reference it and tests can read it back
// with proper types (vs. stashing it on the mocked module itself).
const mocks = vi.hoisted(() => ({
  embedder: {
    __call: vi.fn(),
    dispose: vi.fn(),
  },
}));

vi.mock('@huggingface/transformers', () => ({
  pipeline: vi.fn().mockResolvedValue(mocks.embedder),
}));

describe('FallbackEmbedder', () => {
  let embedder: FallbackEmbedder;

  beforeEach(async () => {
    vi.clearAllMocks();
    embedder = new FallbackEmbedder();
  });

  it('should report 384 dimensions', () => {
    expect(FallbackEmbedder.DIMENSIONS).toBe(384);
  });

  it('should report model name', () => {
    expect(FallbackEmbedder.MODEL_NAME).toBe('all-MiniLM-L6-v2');
  });

  it('should lazy-load the pipeline on first embed call', async () => {
    const { pipeline } = await import('@huggingface/transformers');

    // Return mock tensor-like result
    mocks.embedder.__call.mockResolvedValue({
      tolist: () => [new Array(384).fill(0.01)],
    });

    const result = await embedder.embed(['test text']);

    expect(pipeline).toHaveBeenCalledWith(
      'feature-extraction',
      'Xenova/all-MiniLM-L6-v2',
      expect.objectContaining({ dtype: 'fp32' }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveLength(384);
  });

  it('should reuse the pipeline on subsequent calls', async () => {
    const { pipeline } = await import('@huggingface/transformers');

    mocks.embedder.__call.mockResolvedValue({
      tolist: () => [new Array(384).fill(0.01)],
    });

    await embedder.embed(['first']);
    await embedder.embed(['second']);

    // pipeline() should only be called once (lazy init)
    expect(pipeline).toHaveBeenCalledTimes(1);
  });

  it('should handle batch of multiple texts', async () => {
    mocks.embedder.__call.mockResolvedValue({
      tolist: () => [
        new Array(384).fill(0.1),
        new Array(384).fill(0.2),
        new Array(384).fill(0.3),
      ],
    });

    const result = await embedder.embed(['a', 'b', 'c']);

    expect(result).toHaveLength(3);
    expect(result[0][0]).toBeCloseTo(0.1);
    expect(result[1][0]).toBeCloseTo(0.2);
    expect(result[2][0]).toBeCloseTo(0.3);
  });

  it('should dispose the pipeline', async () => {
    mocks.embedder.__call.mockResolvedValue({
      tolist: () => [new Array(384).fill(0.01)],
    });

    await embedder.embed(['init pipeline']);
    await embedder.dispose();

    expect(mocks.embedder.dispose).toHaveBeenCalled();
  });
});
