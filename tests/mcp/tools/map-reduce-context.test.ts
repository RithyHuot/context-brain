import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mapReduceContext } from '../../../src/mcp/tools/map-reduce-context.js';

// Mock fetch for Ollama API calls
const mockFetch = vi.fn();
globalThis.fetch = mockFetch;

describe('map_reduce_context', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should split content into chunks and summarize each', async () => {
    let callCount = 0;
    mockFetch.mockImplementation(async () => {
      callCount++;
      return {
        ok: true,
        json: async () => ({
          response: `Summary chunk ${callCount}`,
        }),
      };
    });

    const result = await mapReduceContext({
      context: 'A'.repeat(20000),
      chunkSize: 8000,
      concurrency: 2,
      model: 'phi4-mini',
    });

    expect(result.summary).toBeTruthy();
    expect(result.chunkCount).toBeGreaterThan(1);
    expect(mockFetch).toHaveBeenCalled();
  });

  it('should handle array input', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ response: 'Summary' }),
    }));

    const result = await mapReduceContext({
      context: ['chunk 1 content', 'chunk 2 content'],
      chunkSize: 8000,
      concurrency: 3,
      model: 'phi4-mini',
    });

    expect(result.summary).toBeTruthy();
    expect(result.chunkCount).toBe(2);
  });

  it('should return single chunk summary without reduce step', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({ response: 'Single summary' }),
    }));

    const result = await mapReduceContext({
      context: 'Short content that fits in one chunk',
      chunkSize: 8000,
      concurrency: 3,
      model: 'phi4-mini',
    });

    expect(result.summary).toBe('Single summary');
    expect(result.chunkCount).toBe(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('should use custom system prompt when provided', async () => {
    mockFetch.mockImplementation(async (_url: string, opts: any) => {
      const body = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          response: body.system?.includes('custom prompt') ? 'Custom summary' : 'Default summary',
        }),
      };
    });

    const result = await mapReduceContext({
      context: 'Some content',
      chunkSize: 8000,
      concurrency: 3,
      model: 'phi4-mini',
      systemPrompt: 'custom prompt: be very brief',
    });

    expect(result.summary).toBe('Custom summary');
  });

  it('should handle Ollama API failure gracefully', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    }));

    await expect(
      mapReduceContext({
        context: 'Some content',
        chunkSize: 8000,
        concurrency: 3,
        model: 'phi4-mini',
      }),
    ).rejects.toThrow(/Ollama/i);
  });

  it('should respect concurrency limit', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;

    mockFetch.mockImplementation(async () => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      await new Promise((r) => setTimeout(r, 10));
      activeCalls--;
      return {
        ok: true,
        json: async () => ({ response: 'Summary' }),
      };
    });

    await mapReduceContext({
      context: Array(6).fill('chunk content that is long enough'),
      chunkSize: 8000,
      concurrency: 2,
      model: 'phi4-mini',
    });

    expect(maxConcurrent).toBeLessThanOrEqual(2);
  });

  it('should guard against excessively large Ollama responses', async () => {
    mockFetch.mockImplementation(async () => ({
      ok: true,
      json: async () => ({
        response: 'x'.repeat(1_100_000),
      }),
    }));

    await expect(
      mapReduceContext({
        context: 'Some content',
        chunkSize: 8000,
        concurrency: 3,
        model: 'phi4-mini',
      }),
    ).rejects.toThrow(/exceeds.*limit/i);
  });
});
