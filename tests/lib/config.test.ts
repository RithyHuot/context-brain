import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('config – env-driven fields', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    // Ensure required core fields are set so loadConfig() doesn't throw
    process.env.DATABASE_URL = 'postgres://postgres:postgres@localhost:54320/context_brain_test';
    process.env.REDIS_URL = 'redis://localhost:56379';
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('should return default WORKSPACE_ROOT when env var is not set', async () => {
    delete process.env.WORKSPACE_ROOT;

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.WORKSPACE_ROOT).toBe('/workspace');
  });

  it('should read WORKSPACE_ROOT from env', async () => {
    process.env.WORKSPACE_ROOT = '/custom/workspace';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.WORKSPACE_ROOT).toBe('/custom/workspace');
  });

  it('should return default INDEXES_DIR under ~/.context-brain/indexes', async () => {
    delete process.env.INDEXES_DIR;

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.INDEXES_DIR).toMatch(/\.context-brain\/indexes$/);
  });

  it('should read INDEXES_DIR from env', async () => {
    process.env.INDEXES_DIR = '/tmp/custom-indexes';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.INDEXES_DIR).toBe('/tmp/custom-indexes');
  });

  it('expands leading ~ in GRAMMARS_DIR to the home directory', async () => {
    process.env.GRAMMARS_DIR = '~/.context-brain/grammars';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    const { homedir } = await import('node:os');
    resetConfig();
    const config = loadConfig();

    expect(config.GRAMMARS_DIR).toBe(`${homedir()}/.context-brain/grammars`);
    expect(config.GRAMMARS_DIR.startsWith('~')).toBe(false);
  });

  it('expands standalone ~ in INDEXES_DIR to the home directory', async () => {
    process.env.INDEXES_DIR = '~';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    const { homedir } = await import('node:os');
    resetConfig();
    const config = loadConfig();

    expect(config.INDEXES_DIR).toBe(homedir());
  });

  it('leaves absolute paths untouched', async () => {
    process.env.GRAMMARS_DIR = '/opt/grammars';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.GRAMMARS_DIR).toBe('/opt/grammars');
  });
});

describe('config – Claude MCP gateway', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
    process.env.DATABASE_URL = 'postgres://postgres:postgres@localhost:54320/context_brain_test';
    process.env.REDIS_URL = 'redis://localhost:56379';
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('CLAUDE_MCP_ENABLED defaults to false', async () => {
    delete process.env.CLAUDE_MCP_ENABLED;
    delete process.env.MCP_GATEWAY_TOKEN_SECRET;

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.CLAUDE_MCP_ENABLED).toBe(false);
    expect(config.MCP_GATEWAY_TOKEN_TTL_MS).toBe(300_000);
  });

  it('refuses to boot when CLAUDE_MCP_ENABLED=true without MCP_GATEWAY_TOKEN_SECRET', async () => {
    process.env.CLAUDE_MCP_ENABLED = 'true';
    delete process.env.MCP_GATEWAY_TOKEN_SECRET;

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();

    expect(() => loadConfig()).toThrow(/MCP_GATEWAY_TOKEN_SECRET/);
  });

  it('boots when CLAUDE_MCP_ENABLED=true and secret is provided', async () => {
    process.env.CLAUDE_MCP_ENABLED = 'true';
    process.env.MCP_GATEWAY_TOKEN_SECRET = 'test-secret-change-me-in-production-please';

    const { loadConfig, resetConfig } = await import('../../src/config.js');
    resetConfig();
    const config = loadConfig();

    expect(config.CLAUDE_MCP_ENABLED).toBe(true);
    expect(config.MCP_GATEWAY_TOKEN_SECRET).toBe('test-secret-change-me-in-production-please');
  });
});

describe('config – static configs', () => {
  it('should have correct queue configuration defaults', async () => {
    const { queueConfig } = await import('../../src/config.js');

    expect(queueConfig.indexing.concurrency).toBe(2);
    expect(queueConfig.documentEmbedding.concurrency).toBe(4);
    expect(queueConfig.maintenance.concurrency).toBe(1);
  });

  it('should have correct worker defaults', async () => {
    const { workerConfig } = await import('../../src/config.js');

    expect(workerConfig.lockDuration).toBe(600_000);
    expect(workerConfig.maxStalledCount).toBe(2);
    expect(workerConfig.stalledInterval).toBe(30_000);
  });

  it('should have correct chunking defaults', async () => {
    const { chunkingConfig } = await import('../../src/config.js');

    expect(chunkingConfig.maxChunkSize).toBe(1500);
    expect(chunkingConfig.overlap).toBe(200);
    expect(chunkingConfig.codeMaxChars).toBe(1800);
  });

  it('should have correct SSE defaults', async () => {
    const { sseConfig } = await import('../../src/config.js');

    expect(sseConfig.heartbeatIntervalMs).toBe(15_000);
    expect(sseConfig.replayBufferSize).toBe(10);
  });

  it('should have correct maintenance defaults', async () => {
    const { maintenanceConfig } = await import('../../src/config.js');

    expect(maintenanceConfig.orphanSweepIntervalMs).toBe(60_000);
    expect(maintenanceConfig.staleProcessingTimeoutMs).toBe(600_000);
  });
});
