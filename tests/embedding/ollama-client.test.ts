import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { OllamaClient } from '../../src/embedding/ollama-client.js';

describe('OllamaClient', () => {
  let client: OllamaClient;

  beforeEach(() => {
    client = new OllamaClient({ baseUrl: 'http://localhost:11434' });
  });

  describe('embed', () => {
    it('should return embeddings for a batch of texts', async () => {
      const mockResponse = {
        model: 'nomic-embed-text-v2-moe',
        embeddings: [
          new Array(768).fill(0.1),
          new Array(768).fill(0.2),
        ],
      };
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockResponse),
      });

      const result = await client.embed({
        model: 'nomic-embed-text-v2-moe',
        input: ['hello world', 'test chunk'],
      });

      expect(result.embeddings).toHaveLength(2);
      expect(result.embeddings[0]).toHaveLength(768);
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/embed',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'nomic-embed-text-v2-moe',
            input: ['hello world', 'test chunk'],
          }),
          signal: expect.any(AbortSignal),
        }),
      );
    });

    it('should throw OllamaConnectionError on network failure', async () => {
      global.fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'));

      await expect(
        client.embed({ model: 'nomic-embed-text-v2-moe', input: ['test'] }),
      ).rejects.toThrow('Ollama connection failed');
    });

    it('should throw OllamaModelNotFoundError on 404', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('model not found'),
      });

      await expect(
        client.embed({ model: 'nomic-embed-text-v2-moe', input: ['test'] }),
      ).rejects.toThrow('Ollama model not found: nomic-embed-text-v2-moe');
    });

    it('should throw OllamaError on non-200 non-404 response', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('internal server error'),
      });

      await expect(
        client.embed({ model: 'nomic-embed-text-v2-moe', input: ['test'] }),
      ).rejects.toThrow('Ollama API error (500)');
    });

    it('should abort request after timeout', async () => {
      client = new OllamaClient({
        baseUrl: 'http://localhost:11434',
        embedTimeoutMs: 50,
      });
      global.fetch = vi.fn().mockImplementation(
        (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      );

      await expect(
        client.embed({ model: 'nomic-embed-text-v2-moe', input: ['test'] }),
      ).rejects.toThrow('Ollama request timed out');
    });
  });

  describe('generate', () => {
    it('should return generated text', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            model: 'phi4-mini:3.8b',
            response: 'This function validates JWT tokens.',
          }),
      });

      const result = await client.generate({
        model: 'phi4-mini:3.8b',
        prompt: 'Summarize this code chunk.',
        system: 'You are a code summarizer.',
      });

      expect(result.response).toBe('This function validates JWT tokens.');
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/generate',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            model: 'phi4-mini:3.8b',
            prompt: 'Summarize this code chunk.',
            system: 'You are a code summarizer.',
            stream: false,
          }),
        }),
      );
    });
  });

  describe('listTags', () => {
    it('should return available models', async () => {
      const mockTags = {
        models: [
          { name: 'nomic-embed-text-v2-moe:latest', model: 'nomic-embed-text-v2-moe', size: 500_000_000 },
          { name: 'phi4-mini:3.8b', model: 'phi4-mini', size: 2_000_000_000 },
        ],
      };
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockTags),
      });

      const result = await client.listTags();

      expect(result.models).toHaveLength(2);
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/tags',
        expect.objectContaining({ method: 'GET' }),
      );
    });
  });
});
