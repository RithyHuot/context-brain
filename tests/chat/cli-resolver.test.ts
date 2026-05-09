import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  resolveBinary,
  resolveAllProviders,
  getProviderStatus,
} from '../../src/chat/cli-resolver.js';

// Mock child_process.spawnSync for `which` lookups
vi.mock('node:child_process', () => ({
  spawnSync: vi.fn(),
}));

import { spawnSync } from 'node:child_process';
const mockSpawnSync = vi.mocked(spawnSync);

// Mock the logger to suppress output and verify calls
vi.mock('../../src/lib/logger.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { logger } from '../../src/lib/logger.js';
const mockLogger = vi.mocked(logger);

describe('cli-resolver', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.clearAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('resolveBinary', () => {
    it('uses env var path if set for claude', () => {
      process.env.CLAUDE_CLI_PATH = '/custom/path/claude';
      const result = resolveBinary('claude');
      expect(result).toBe('/custom/path/claude');
      expect(mockSpawnSync).not.toHaveBeenCalled();
    });

    it('uses env var path if set for ollama', () => {
      process.env.OLLAMA_CLI_PATH = '/opt/ollama';
      const result = resolveBinary('ollama');
      expect(result).toBe('/opt/ollama');
    });

    it('uses env var path if set for gemini', () => {
      process.env.GEMINI_CLI_PATH = '/opt/gemini';
      const result = resolveBinary('gemini');
      expect(result).toBe('/opt/gemini');
    });

    it('falls back to which lookup when env var is not set', () => {
      delete process.env.CLAUDE_CLI_PATH;
      mockSpawnSync.mockReturnValue({
        status: 0,
        stdout: '/usr/local/bin/claude\n',
        stderr: '',
        pid: 1,
        output: [],
        signal: null,
      } as any);

      const result = resolveBinary('claude');
      expect(result).toBe('/usr/local/bin/claude');
      expect(mockSpawnSync).toHaveBeenCalledWith('which', ['claude'], { encoding: 'utf-8' });
    });

    it('returns null when which exits non-zero', () => {
      delete process.env.CLAUDE_CLI_PATH;
      mockSpawnSync.mockReturnValue({
        status: 1,
        stdout: '',
        stderr: '',
        pid: 1,
        output: [],
        signal: null,
      } as any);

      const result = resolveBinary('claude');
      expect(result).toBeNull();
    });

    it('trims whitespace from which output', () => {
      delete process.env.OLLAMA_CLI_PATH;
      mockSpawnSync.mockReturnValue({
        status: 0,
        stdout: '  /usr/bin/ollama  \n',
        stderr: '',
        pid: 1,
        output: [],
        signal: null,
      } as any);

      const result = resolveBinary('ollama');
      expect(result).toBe('/usr/bin/ollama');
    });
  });

  describe('resolveAllProviders', () => {
    it('resolves all three providers', () => {
      process.env.CLAUDE_CLI_PATH = '/bin/claude';
      delete process.env.OLLAMA_CLI_PATH;
      delete process.env.GEMINI_CLI_PATH;

      mockSpawnSync.mockImplementation((_cmd: unknown, args: unknown) => {
        const argArr = args as string[];
        if (argArr[0] === 'ollama') {
          return { status: 0, stdout: '/bin/ollama\n', stderr: '', pid: 1, output: [], signal: null } as any;
        }
        // gemini not found
        return { status: 1, stdout: '', stderr: '', pid: 1, output: [], signal: null } as any;
      });

      const result = resolveAllProviders();

      expect(result.claude).toBe('/bin/claude');
      expect(result.ollama).toBe('/bin/ollama');
      expect(result.gemini).toBeNull();
    });

    it('logs a warning using the project logger for unavailable providers', () => {
      delete process.env.CLAUDE_CLI_PATH;
      delete process.env.OLLAMA_CLI_PATH;
      delete process.env.GEMINI_CLI_PATH;

      mockSpawnSync.mockReturnValue({
        status: 1,
        stdout: '',
        stderr: '',
        pid: 1,
        output: [],
        signal: null,
      } as any);

      const result = resolveAllProviders();
      expect(result.claude).toBeNull();
      expect(result.ollama).toBeNull();
      expect(result.gemini).toBeNull();
      // logger.warn called once per missing provider
      expect(mockLogger.warn).toHaveBeenCalledTimes(3);
    });
  });

  describe('getProviderStatus', () => {
    it('returns resolved/missing per provider without logging', () => {
      process.env.CLAUDE_CLI_PATH = '/bin/claude';
      delete process.env.OLLAMA_CLI_PATH;
      delete process.env.GEMINI_CLI_PATH;

      mockSpawnSync.mockImplementation((_cmd: unknown, args: unknown) => {
        const argArr = args as string[];
        if (argArr[0] === 'ollama') {
          return { status: 0, stdout: '/bin/ollama\n', stderr: '', pid: 1, output: [], signal: null } as any;
        }
        return { status: 1, stdout: '', stderr: '', pid: 1, output: [], signal: null } as any;
      });

      const result = getProviderStatus();

      expect(result).toEqual({
        claude: 'resolved',
        ollama: 'resolved',
        gemini: 'missing',
      });
      // Critical: the health endpoint polls every 30s; warn spam would drown logs.
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('reports all missing when nothing resolves', () => {
      delete process.env.CLAUDE_CLI_PATH;
      delete process.env.OLLAMA_CLI_PATH;
      delete process.env.GEMINI_CLI_PATH;
      mockSpawnSync.mockReturnValue({
        status: 1,
        stdout: '',
        stderr: '',
        pid: 1,
        output: [],
        signal: null,
      } as any);

      const result = getProviderStatus();

      expect(result).toEqual({
        claude: 'missing',
        ollama: 'missing',
        gemini: 'missing',
      });
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });
  });
});
