import { describe, it, expect, vi, beforeAll } from 'vitest';
import { hydeExpand } from '../../src/retrieval/hyde.js';
import type { OllamaClient } from '../../src/embedding/ollama-client.js';

// logger lazy-initializes loadConfig() on first use; provide minimum required vars
// so that error/fallback paths (which call logger.debug) don't throw.
beforeAll(() => {
  process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54320/context_brain_test';
  process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:56379';
});

const defaultOptions = {
  model: 'phi4-mini',
  timeoutMs: 1000,
  maxGeneratedChars: 2000,
  maxQueryChars: 2000,
  promptTemplate: (query: string) => `Write a passage that answers: ${query}`,
};

/** Build a mock OllamaClient that returns the given response text. */
function makeClient(response: string): OllamaClient {
  return {
    generate: vi.fn().mockResolvedValue({ model: 'phi4-mini', response }),
  } as unknown as OllamaClient;
}

describe('hydeExpand', () => {
  it('returns generated text when Ollama responds quickly', async () => {
    const client = makeClient('The authentication system uses JWT tokens with a 24-hour TTL stored in Redis.');

    const result = await hydeExpand('how does auth work?', client, defaultOptions);

    expect(result).toBe('The authentication system uses JWT tokens with a 24-hour TTL stored in Redis.');
    expect((client.generate as ReturnType<typeof vi.fn>)).toHaveBeenCalledOnce();
    expect((client.generate as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith({
      model: 'phi4-mini',
      prompt: 'Write a passage that answers: how does auth work?',
    });
  });

  it('returns original query when Ollama times out', async () => {
    const client = {
      generate: vi.fn().mockImplementation(() => new Promise(() => { /* never resolves */ })),
    } as unknown as OllamaClient;

    const result = await hydeExpand('how does caching work?', client, {
      ...defaultOptions,
      timeoutMs: 50,
    });

    expect(result).toBe('how does caching work?');
  });

  it('returns original query when Ollama throws', async () => {
    const client = {
      generate: vi.fn().mockRejectedValue(new Error('Ollama unavailable')),
    } as unknown as OllamaClient;

    const result = await hydeExpand('how does indexing work?', client, defaultOptions);

    expect(result).toBe('how does indexing work?');
  });

  it('truncates Ollama response to maxGeneratedChars', async () => {
    const longResponse = 'A'.repeat(3000);
    const client = makeClient(longResponse);

    const result = await hydeExpand('describe chunking', client, {
      ...defaultOptions,
      maxGeneratedChars: 500,
    });

    expect(result).toBe('A'.repeat(500));
    expect(result.length).toBe(500);
  });

  it('returns original query unchanged when query is empty', async () => {
    const client = {
      generate: vi.fn().mockResolvedValue({ model: 'phi4-mini', response: 'should not appear' }),
    } as unknown as OllamaClient;

    const result = await hydeExpand('', client, defaultOptions);

    expect(result).toBe('');
    expect((client.generate as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it('returns original query when generated response is blank after trim', async () => {
    const client = makeClient('   \n\t  ');

    const result = await hydeExpand('what is pgvector?', client, defaultOptions);

    expect(result).toBe('what is pgvector?');
  });

  it('truncates query to maxQueryChars before building prompt', async () => {
    const longQuery = 'A'.repeat(3000);
    const client = makeClient('Generated response');

    const result = await hydeExpand(longQuery, client, {
      ...defaultOptions,
      maxQueryChars: 1000,
    });

    expect(result).toBe('Generated response');
    // Verify the prompt passed to generate was truncated
    expect((client.generate as ReturnType<typeof vi.fn>)).toHaveBeenCalledOnce();
    const callArgs = ((client.generate as ReturnType<typeof vi.fn>).mock.calls[0] as Array<unknown>)[0] as { prompt: string };
    expect(callArgs.prompt).toContain('A'.repeat(1000));
    expect(callArgs.prompt).not.toContain('A'.repeat(1001));
  });
});
