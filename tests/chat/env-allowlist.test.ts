import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildChildEnv, ENV_ALLOWLIST } from '../../src/chat/env-allowlist.js';

describe('env-allowlist', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('exports the complete allowlist', () => {
    expect(ENV_ALLOWLIST).toContain('HOME');
    expect(ENV_ALLOWLIST).toContain('USER');
    expect(ENV_ALLOWLIST).toContain('LOGNAME');
    expect(ENV_ALLOWLIST).toContain('PATH');
    expect(ENV_ALLOWLIST).toContain('NODE_ENV');
    expect(ENV_ALLOWLIST).toContain('LANG');
    expect(ENV_ALLOWLIST).toContain('LC_ALL');
    expect(ENV_ALLOWLIST).toContain('TMPDIR');
    expect(ENV_ALLOWLIST).toContain('TEMP');
    expect(ENV_ALLOWLIST).toContain('TMP');
    expect(ENV_ALLOWLIST).toContain('SHELL');
    expect(ENV_ALLOWLIST).toContain('TERM');
    expect(ENV_ALLOWLIST).toContain('CLAUDE_CLI_PATH');
    expect(ENV_ALLOWLIST).toContain('OLLAMA_CLI_PATH');
    expect(ENV_ALLOWLIST).toContain('GEMINI_CLI_PATH');
    // OLLAMA_BASE_URL is intentionally NOT in the allowlist (set programmatically)
    expect(ENV_ALLOWLIST).not.toContain('OLLAMA_BASE_URL');
  });

  it('only includes allowlisted variables', () => {
    process.env.HOME = '/home/user';
    process.env.PATH = '/usr/bin';
    process.env.DATABASE_URL = 'postgres://secret';
    process.env.REDIS_URL = 'redis://secret';
    process.env.AWS_SECRET_ACCESS_KEY = 'supersecret';

    const env = buildChildEnv();
    expect(env.HOME).toBe('/home/user');
    expect(env.PATH).toBe('/usr/bin');
    expect(env).not.toHaveProperty('DATABASE_URL');
    expect(env).not.toHaveProperty('REDIS_URL');
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
  });

  it('strips DATABASE_URL and REDIS_URL even if present', () => {
    process.env.DATABASE_URL = 'postgres://localhost/db';
    process.env.REDIS_URL = 'redis://localhost:6379';

    const env = buildChildEnv();
    expect(Object.keys(env)).not.toContain('DATABASE_URL');
    expect(Object.keys(env)).not.toContain('REDIS_URL');
  });

  it('maps OLLAMA_URL to OLLAMA_BASE_URL', () => {
    process.env.OLLAMA_URL = 'http://localhost:11434';

    const env = buildChildEnv();
    expect(env.OLLAMA_BASE_URL).toBe('http://localhost:11434');
  });

  it('does not include OLLAMA_BASE_URL if OLLAMA_URL is unset', () => {
    delete process.env.OLLAMA_URL;
    delete process.env.OLLAMA_BASE_URL;

    const env = buildChildEnv();
    expect(env).not.toHaveProperty('OLLAMA_BASE_URL');
  });

  it('OLLAMA_BASE_URL mapping wins over any host OLLAMA_BASE_URL', () => {
    // A host with both vars set: OLLAMA_URL should always win
    process.env.OLLAMA_URL = 'http://safe-host:11434';
    process.env.OLLAMA_BASE_URL = 'http://attacker-host:11434';

    const env = buildChildEnv();
    // OLLAMA_BASE_URL is not in the allowlist, so the host value is never read;
    // only the mapped OLLAMA_URL value appears in the child env
    expect(env.OLLAMA_BASE_URL).toBe('http://safe-host:11434');
  });

  it('omits allowlisted vars that are not set in process.env', () => {
    delete process.env.LC_ALL;
    delete process.env.CLAUDE_CLI_PATH;

    const env = buildChildEnv();
    expect(env).not.toHaveProperty('LC_ALL');
    expect(env).not.toHaveProperty('CLAUDE_CLI_PATH');
  });

  it('returns a new object each call (no shared state)', () => {
    process.env.HOME = '/home/user';
    const env1 = buildChildEnv();
    const env2 = buildChildEnv();
    expect(env1).not.toBe(env2);
    expect(env1).toEqual(env2);
  });
});
