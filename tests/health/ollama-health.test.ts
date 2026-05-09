import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkOllamaHealth, type OllamaHealthResult } from '../../src/health/ollama-health.js';
import { OllamaClient, OllamaConnectionError } from '../../src/embedding/ollama-client.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../src/embedding/ollama-client.js');

describe('checkOllamaHealth', () => {
  let mockListTags: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockListTags = vi.fn();
    vi.mocked(OllamaClient).mockImplementation(
      () => ({ listTags: mockListTags }) as any,
    );
  });

  it('should return "ok" when all required models are available', async () => {
    mockListTags.mockResolvedValue({
      models: [
        { name: 'nomic-embed-text-v2-moe:latest', model: 'nomic-embed-text-v2-moe', size: 500_000_000 },
        { name: 'phi4-mini:3.8b', model: 'phi4-mini', size: 2_000_000_000 },
      ],
    });

    const result = await checkOllamaHealth('http://localhost:11434');

    expect(result.status).toBe('ok');
    expect(result.missingModels).toEqual([]);
  });

  it('should return "missing_models" when some models are missing', async () => {
    mockListTags.mockResolvedValue({
      models: [
        { name: 'nomic-embed-text-v2-moe:latest', model: 'nomic-embed-text-v2-moe', size: 500_000_000 },
      ],
    });

    const result = await checkOllamaHealth('http://localhost:11434');

    expect(result.status).toBe('missing_models');
    expect(result.missingModels).toContain('phi4-mini:3.8b');
  });

  it('should return "unavailable" when Ollama is not reachable', async () => {
    mockListTags.mockRejectedValue(new OllamaConnectionError());

    const result = await checkOllamaHealth('http://localhost:11434');

    expect(result.status).toBe('unavailable');
  });

  it('should match model names with tag suffix variations', async () => {
    mockListTags.mockResolvedValue({
      models: [
        { name: 'nomic-embed-text-v2-moe:latest' },
        { name: 'phi4-mini:3.8b' },
      ],
    });

    const result = await checkOllamaHealth('http://localhost:11434');

    expect(result.status).toBe('ok');
    expect(result.missingModels).toEqual([]);
  });

  it('should report all missing models', async () => {
    mockListTags.mockResolvedValue({ models: [] });

    const result = await checkOllamaHealth('http://localhost:11434');

    expect(result.status).toBe('missing_models');
    expect(result.missingModels).toHaveLength(2);
    expect(result.missingModels).toContain('nomic-embed-text-v2-moe');
    expect(result.missingModels).toContain('phi4-mini:3.8b');
  });
});
