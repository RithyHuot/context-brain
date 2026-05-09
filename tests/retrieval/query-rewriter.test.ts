import { describe, it, expect, vi, beforeAll } from 'vitest';
import { rewriteQuery } from '../../src/retrieval/query-rewriter.js';
import type { OllamaClient } from '../../src/embedding/ollama-client.js';
import type { ConversationMessage } from '../../src/chat/types.js';

// logger lazy-initializes loadConfig() on first use; provide minimum required vars
// so that error/fallback paths (which call logger.warn) don't throw.
beforeAll(() => {
  process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54320/context_brain_test';
  process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:56379';
});

/** Build a fake conversation history from user/assistant pairs. */
function makeHistory(pairs: Array<[string, string]>): ConversationMessage[] {
  const messages: ConversationMessage[] = [];
  let idx = 0;
  for (const [userMsg, assistantMsg] of pairs) {
    messages.push({
      id: `msg-u${idx}`,
      conversationId: 'conv-1',
      role: 'user',
      content: userMsg,
      sources: null,
      metadata: null,
      createdAt: new Date(),
    });
    messages.push({
      id: `msg-a${idx++}`,
      conversationId: 'conv-1',
      role: 'assistant',
      content: assistantMsg,
      sources: null,
      metadata: null,
      createdAt: new Date(),
    });
  }
  return messages;
}

/** Build a mock OllamaClient that returns the given response text. */
function makeClient(response: string): OllamaClient {
  return {
    generate: vi.fn().mockResolvedValue({ model: 'phi4-mini', response }),
  } as unknown as OllamaClient;
}

describe('rewriteQuery', () => {
  it('returns rewritten query when Ollama succeeds and history is present', async () => {
    const history = makeHistory([
      ['how does auth work?', 'Auth uses JWT tokens stored in Redis with a 24h TTL'],
    ]);
    const client = makeClient('auth module JWT Redis token tests');

    const result = await rewriteQuery('what about the tests?', history, client, 'phi4-mini');

    expect(result).toBe('auth module JWT Redis token tests');
    expect((client.generate as ReturnType<typeof vi.fn>)).toHaveBeenCalledOnce();
  });

  it('returns original message unchanged when history is empty', async () => {
    const client = makeClient('should not be called');

    const result = await rewriteQuery('how does auth work?', [], client, 'phi4-mini');

    expect(result).toBe('how does auth work?');
    expect((client.generate as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it('returns original message when generate throws', async () => {
    const history = makeHistory([['first question', 'first answer']]);
    const client = {
      generate: vi.fn().mockRejectedValue(new Error('Ollama unavailable')),
    } as unknown as OllamaClient;

    const result = await rewriteQuery('follow-up question', history, client, 'phi4-mini');

    expect(result).toBe('follow-up question');
  });

  it('returns original message when Ollama returns blank response', async () => {
    const history = makeHistory([['first question', 'first answer']]);
    const client = makeClient('   '); // whitespace-only response

    const result = await rewriteQuery('follow-up question', history, client, 'phi4-mini');

    expect(result).toBe('follow-up question');
  });

  it('returns original message unchanged when OllamaClient never resolves (timeout-like error)', async () => {
    const history = makeHistory([['first question', 'first answer']]);
    const client = {
      generate: vi.fn().mockRejectedValue(new Error('Request timeout')),
    } as unknown as OllamaClient;

    const result = await rewriteQuery('follow-up question', history, client, 'phi4-mini');

    // Must fall back to original message — not throw
    expect(result).toBe('follow-up question');
    // generate was called (history is non-empty, so rewrite was attempted)
    expect((client.generate as ReturnType<typeof vi.fn>)).toHaveBeenCalledOnce();
  });
});
