import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildHealthReadyResponse } from '../../src/health/health-route.js';
import { checkOllamaHealth } from '../../src/health/ollama-health.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../src/config.js', () => ({
  loadConfig: vi.fn(() => ({
    EMBEDDING_MODEL: 'nomic-embed-text-v2-moe',
    OLLAMA_URL: 'http://localhost:11434',
    DATABASE_URL: 'postgres://postgres:postgres@localhost:54320/context_brain_test',
    REDIS_URL: 'redis://localhost:6379',
    PORT: 1355,
    LOG_LEVEL: 'info' as const,
    RERANKER_URL: 'http://127.0.0.1:18080',
    WORKSPACE_ROOT: '/workspace',
    INDEXES_DIR: '/tmp/test-indexes',
    GRAMMARS_DIR: '/tmp/test-grammars',
  })),
  resetConfig: vi.fn(),
}));

vi.mock('../../src/health/ollama-health.js');

describe('buildHealthReadyResponse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should include ollama model check in ready response', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'ok',
      missingModels: [],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: true,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
    });

    expect(result.checks.ollama).toBe('ok');
    expect(result.status).toBe('ready');
  });

  it('should return missing_models with model list', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'missing_models',
      missingModels: ['phi4-mini:3.8b'],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: true,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
    });

    expect(result.checks.ollama).toBe('missing_models');
    expect(result.missingModels).toEqual(['phi4-mini:3.8b']);
    expect(result.status).toBe('degraded');
  });

  it('should return unavailable when Ollama is down', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'unavailable',
      missingModels: [],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: true,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
    });

    expect(result.checks.ollama).toBe('unavailable');
    expect(result.status).toBe('degraded');
  });

  it('should return 503-worthy status when hard dependencies fail', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'ok',
      missingModels: [],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: false,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
    });

    expect(result.status).toBe('not_ready');
    expect(result.checks.postgres).toBe('unavailable');
  });

  it('includes providers in checks when passed in', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'ok',
      missingModels: [],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: true,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
      providers: { claude: 'missing', ollama: 'resolved', gemini: 'missing' },
    });

    expect(result.checks.providers).toEqual({
      claude: 'missing',
      ollama: 'resolved',
      gemini: 'missing',
    });
    // Missing Claude alone does not degrade the status — chat can still run via Ollama.
    expect(result.status).toBe('ready');
  });

  it('omits providers field when not provided (backwards compat)', async () => {
    vi.mocked(checkOllamaHealth).mockResolvedValue({
      status: 'ok',
      missingModels: [],
    });

    const result = await buildHealthReadyResponse({
      postgresOk: true,
      redisOk: true,
      ollamaBaseUrl: 'http://localhost:11434',
    });

    expect(result.checks.providers).toBeUndefined();
  });
});
