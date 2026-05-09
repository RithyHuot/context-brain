import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the logger so provider-fallback doesn't pull in the config singleton
// (which would demand DATABASE_URL/REDIS_URL in unit tests).
vi.mock('../../src/lib/logger.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  ProviderFallbackChain,
  isTransientError,
  isPermanentError,
} from '../../src/chat/provider-fallback.js';
import type { ProviderId } from '../../src/chat/types.js';

describe('provider-fallback', () => {
  describe('isTransientError', () => {
    it('treats 429 as transient', () => {
      expect(isTransientError('429')).toBe(true);
      expect(isTransientError('rate limit exceeded (429)')).toBe(true);
    });

    it('treats 5xx as transient', () => {
      expect(isTransientError('500 Internal Server Error')).toBe(true);
      expect(isTransientError('503 Service Unavailable')).toBe(true);
      expect(isTransientError('502')).toBe(true);
    });

    it('treats timeout as transient', () => {
      expect(isTransientError('ETIMEDOUT')).toBe(true);
      expect(isTransientError('request timed out')).toBe(true);
    });

    it('does not treat 401 as transient', () => {
      expect(isTransientError('401 Unauthorized')).toBe(false);
    });
  });

  describe('isPermanentError', () => {
    it('treats 401 as permanent', () => {
      expect(isPermanentError('401')).toBe(true);
    });

    it('treats 403 as permanent', () => {
      expect(isPermanentError('403 Forbidden')).toBe(true);
    });

    it('treats ENOENT as permanent', () => {
      expect(isPermanentError('ENOENT')).toBe(true);
    });

    it('does not treat 429 as permanent', () => {
      expect(isPermanentError('429')).toBe(false);
    });
  });

  describe('ProviderFallbackChain', () => {
    let chain: ProviderFallbackChain;
    let executeFn: ReturnType<typeof vi.fn>;
    let resolveBinary: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      executeFn = vi.fn();
      resolveBinary = vi.fn((id: ProviderId) => {
        if (id === 'claude') return '/bin/claude';
        if (id === 'ollama') return '/bin/ollama';
        return null;
      });
      chain = new ProviderFallbackChain({
        providers: [{ id: 'claude' }, { id: 'ollama' }],
        resolveBinary,
        maxRetries: 3,
        baseDelayMs: 10, // fast for tests
        circuitBreakerThreshold: 3,
        circuitBreakerResetMs: 1000,
      });
    });

    it('uses the first healthy provider', async () => {
      executeFn.mockResolvedValueOnce({
        exitCode: 0,
        stdout: 'response',
        stderr: '',
      });

      const result = await chain.execute(executeFn);
      expect(result.exitCode).toBe(0);
      expect(executeFn).toHaveBeenCalledTimes(1);
      expect(executeFn.mock.calls[0][0]).toBe('claude');
    });

    it('falls back to next provider on permanent error', async () => {
      // Claude fails with 401
      executeFn
        .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '401 Unauthorized' })
        // Ollama succeeds
        .mockResolvedValueOnce({ exitCode: 0, stdout: 'ollama response', stderr: '' });

      const result = await chain.execute(executeFn);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('ollama response');
      expect(executeFn).toHaveBeenCalledTimes(2);
    });

    it('retries transient errors before falling back', async () => {
      // chain has maxRetries=3, meaning 4 total attempts (0,1,2,3).
      // Provide 4 transient failures so Claude exhausts all retries and falls back to Ollama.
      executeFn
        .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '429 rate limit' })
        .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '500 server error' })
        .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '502 bad gateway' })
        .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '503 service unavailable' })
        // All retries exhausted — fall back to Ollama
        .mockResolvedValueOnce({ exitCode: 0, stdout: 'ollama ok', stderr: '' });

      const result = await chain.execute(executeFn);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('ollama ok');
      // Verify fallback actually happened: 4 Claude attempts + 1 Ollama attempt = 5
      expect(executeFn).toHaveBeenCalledTimes(5);
      expect(executeFn.mock.calls[4][0]).toBe('ollama');
    });

    it('returns 503-style error when all providers fail', async () => {
      executeFn.mockResolvedValue({ exitCode: 1, stdout: '', stderr: '401 Unauthorized' });

      await expect(chain.execute(executeFn)).rejects.toThrow('NO_LLM_PROVIDER');
    });

    it('opens circuit breaker after threshold failures', async () => {
      // Fail Claude 3 times (threshold) with permanent errors
      for (let i = 0; i < 3; i++) {
        executeFn
          .mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: '401' })
          .mockResolvedValueOnce({ exitCode: 0, stdout: 'ollama', stderr: '' });
        await chain.execute(executeFn);
      }

      // Next call should skip Claude (circuit open), go directly to Ollama
      executeFn.mockResolvedValueOnce({ exitCode: 0, stdout: 'direct ollama', stderr: '' });
      const result = await chain.execute(executeFn);

      // Should only call once (Ollama directly), not twice
      expect(result.stdout).toBe('direct ollama');
    });

    it('skips providers whose binary cannot be resolved', async () => {
      const resolveWithMissing = vi.fn((id: ProviderId) =>
        id === 'ollama' ? '/bin/ollama' : null,
      );
      const chainWithMissing = new ProviderFallbackChain({
        providers: [{ id: 'claude' }, { id: 'ollama' }],
        resolveBinary: resolveWithMissing,
        maxRetries: 3,
        baseDelayMs: 10,
        circuitBreakerThreshold: 3,
        circuitBreakerResetMs: 1000,
      });

      executeFn.mockResolvedValueOnce({ exitCode: 0, stdout: 'ollama', stderr: '' });

      const result = await chainWithMissing.execute(executeFn);
      expect(result.stdout).toBe('ollama');
      expect(executeFn).toHaveBeenCalledTimes(1);
      expect(executeFn.mock.calls[0][0]).toBe('ollama');
    });

    it('re-resolves binaries on each execute call', async () => {
      let claudePath: string | null = null;
      const dynamicResolve = vi.fn((id: ProviderId) => {
        if (id === 'claude') return claudePath;
        if (id === 'ollama') return null;
        return null;
      });
      const dynamicChain = new ProviderFallbackChain({
        providers: [{ id: 'claude' }, { id: 'ollama' }],
        resolveBinary: dynamicResolve,
        maxRetries: 0,
        baseDelayMs: 10,
        circuitBreakerThreshold: 3,
        circuitBreakerResetMs: 1000,
      });

      // First call: claude is not installed yet, ollama also missing → all fail
      await expect(dynamicChain.execute(executeFn)).rejects.toThrow('NO_LLM_PROVIDER');

      // Simulate installing claude after server start — NO restart needed
      claudePath = '/bin/claude';
      executeFn.mockResolvedValueOnce({ exitCode: 0, stdout: 'claude ok', stderr: '' });

      const result = await dynamicChain.execute(executeFn);
      expect(result.stdout).toBe('claude ok');
      expect(executeFn.mock.calls[0][0]).toBe('claude');
    });

    it('includes install hints in the NO_LLM_PROVIDER error message', async () => {
      const noneResolve = vi.fn(() => null);
      const emptyChain = new ProviderFallbackChain({
        providers: [{ id: 'claude' }, { id: 'ollama' }, { id: 'gemini' }],
        resolveBinary: noneResolve,
        maxRetries: 0,
        baseDelayMs: 10,
        circuitBreakerThreshold: 3,
        circuitBreakerResetMs: 1000,
      });

      await expect(emptyChain.execute(executeFn)).rejects.toThrow(
        /NO_LLM_PROVIDER[\s\S]*@anthropic-ai\/claude-code[\s\S]*CLAUDE_CLI_PATH/,
      );
    });
  });
});
