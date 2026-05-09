import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EmbeddingProvider } from '../../src/embedding/embedding-provider.js';
import { OllamaClient, OllamaConnectionError } from '../../src/embedding/ollama-client.js';
import { FallbackEmbedder } from '../../src/embedding/fallback-embedder.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../../src/embedding/ollama-client.js');
vi.mock('../../src/embedding/fallback-embedder.js');

describe('EmbeddingProvider', () => {
  let provider: EmbeddingProvider;
  let mockOllama: { embed: ReturnType<typeof vi.fn> };
  let mockFallback: {
    embed: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockOllama = { embed: vi.fn() };
    mockFallback = { embed: vi.fn(), dispose: vi.fn() };

    vi.mocked(OllamaClient).mockImplementation(() => mockOllama as any);
    vi.mocked(FallbackEmbedder).mockImplementation(() => mockFallback as any);

    provider = new EmbeddingProvider({
      ollamaBaseUrl: 'http://localhost:11434',
      model: 'nomic-embed-text-v2-moe',
      dimensions: 768,
    });
  });

  it('should use Ollama when available', async () => {
    mockOllama.embed.mockResolvedValue({
      embeddings: [new Array(768).fill(0.1)],
    });

    const result = await provider.embed(['test']);

    expect(result.embeddings).toHaveLength(1);
    expect(result.provider).toBe('ollama');
    expect(result.dimensions).toBe(768);
  });

  it('should fall back to in-process model when Ollama connection fails', async () => {
    mockOllama.embed.mockRejectedValue(new OllamaConnectionError());
    mockFallback.embed.mockResolvedValue([new Array(384).fill(0.01)]);

    // Provider configured with 384d to allow fallback
    provider = new EmbeddingProvider({
      ollamaBaseUrl: 'http://localhost:11434',
      model: 'nomic-embed-text-v2-moe',
      dimensions: 384,
    });

    const result = await provider.embed(['test']);

    expect(result.provider).toBe('fallback');
    expect(result.dimensions).toBe(384);
  });

  it('should throw DimensionMismatchError when fallback dimensions do not match collection', async () => {
    mockOllama.embed.mockRejectedValue(new OllamaConnectionError());

    // Collection requires 768d, fallback produces 384d
    await expect(provider.embed(['test'])).rejects.toThrow(
      'Embedding dimension mismatch',
    );
  });

  it('should re-throw non-connection Ollama errors without fallback', async () => {
    const error = new Error('Ollama model not found: bad-model');
    mockOllama.embed.mockRejectedValue(error);

    await expect(provider.embed(['test'])).rejects.toThrow(
      'Ollama model not found: bad-model',
    );
    expect(mockFallback.embed).not.toHaveBeenCalled();
  });
});
