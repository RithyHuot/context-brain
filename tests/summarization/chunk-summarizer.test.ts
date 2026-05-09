import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ChunkSummarizer } from '../../src/summarization/chunk-summarizer.js';
import { OllamaClient, OllamaConnectionError } from '../../src/embedding/ollama-client.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../../src/embedding/ollama-client.js');

describe('ChunkSummarizer', () => {
  let summarizer: ChunkSummarizer;
  let mockGenerate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerate = vi.fn();
    vi.mocked(OllamaClient).mockImplementation(
      () => ({ generate: mockGenerate }) as any,
    );
    summarizer = new ChunkSummarizer({
      ollamaBaseUrl: 'http://localhost:11434',
      model: 'phi4-mini:3.8b',
    });
  });

  describe('summarize', () => {
    it('should prepend summary to raw content', async () => {
      mockGenerate.mockResolvedValue({
        response: 'Validates JWT tokens and checks user permissions.',
      });

      const result = await summarizer.summarize('function handleAuth(req, res) { ... }');

      expect(result).toBe(
        '[Summary: Validates JWT tokens and checks user permissions.]\n\nfunction handleAuth(req, res) { ... }',
      );
    });

    it('should strip leading/trailing whitespace from summary', async () => {
      mockGenerate.mockResolvedValue({
        response: '  Parses CSV data into rows.  \n',
      });

      const result = await summarizer.summarize('function parseCSV(data) { ... }');

      expect(result).toBe(
        '[Summary: Parses CSV data into rows.]\n\nfunction parseCSV(data) { ... }',
      );
    });

    it('should return raw content when Ollama is unavailable', async () => {
      mockGenerate.mockRejectedValue(new OllamaConnectionError());

      const raw = 'function foo() { return 42; }';
      const result = await summarizer.summarize(raw);

      expect(result).toBe(raw);
    });

    it('should return raw content when summary is empty', async () => {
      mockGenerate.mockResolvedValue({ response: '' });

      const raw = 'const x = 1;';
      const result = await summarizer.summarize(raw);

      expect(result).toBe(raw);
    });

    it('should call Ollama with correct system prompt', async () => {
      mockGenerate.mockResolvedValue({ response: 'A summary.' });

      await summarizer.summarize('some code');

      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'phi4-mini:3.8b',
          prompt: expect.stringContaining('some code'),
          system: expect.stringContaining('1-2 sentence'),
          stream: false,
        }),
      );
    });
  });

  describe('summarizeBatch', () => {
    it('should summarize multiple chunks in order', async () => {
      mockGenerate
        .mockResolvedValueOnce({ response: 'Summary A.' })
        .mockResolvedValueOnce({ response: 'Summary B.' });

      const results = await summarizer.summarizeBatch(['chunk A', 'chunk B']);

      expect(results).toEqual([
        '[Summary: Summary A.]\n\nchunk A',
        '[Summary: Summary B.]\n\nchunk B',
      ]);
    });

    it('should return empty array for empty input', async () => {
      const results = await summarizer.summarizeBatch([]);
      expect(results).toEqual([]);
    });
  });
});
