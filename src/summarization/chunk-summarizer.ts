import { logger } from '../lib/logger.js';
import { OllamaClient } from '../embedding/ollama-client.js';

const SUMMARIZE_SYSTEM_PROMPT =
  'You are a code/document summarizer. Given a chunk of code or text, ' +
  'produce a 1-2 sentence summary that captures the semantic intent. ' +
  'Be concise and specific. Do not include code syntax in the summary. ' +
  'Reply with ONLY the summary text, no preamble.';

export const DEFAULT_SUMMARIZATION_MODEL = 'phi4-mini:3.8b';

export interface ChunkSummarizerOptions {
  ollamaBaseUrl: string;
  model?: string;
  generateTimeoutMs?: number;
}

export class ChunkSummarizer {
  private readonly ollama: OllamaClient;
  private readonly model: string;

  constructor(options: ChunkSummarizerOptions) {
    this.ollama = new OllamaClient({
      baseUrl: options.ollamaBaseUrl,
      generateTimeoutMs: options.generateTimeoutMs,
    });
    this.model = options.model ?? DEFAULT_SUMMARIZATION_MODEL;
  }

  async summarize(rawContent: string): Promise<string> {
    try {
      const response = await this.ollama.generate({
        model: this.model,
        prompt: `Summarize this chunk:\n\n${rawContent}`,
        system: SUMMARIZE_SYSTEM_PROMPT,
        stream: false,
      });

      const summary = response.response.trim();
      if (!summary) {
        logger.warn('Ollama returned empty summary, using raw content');
        return rawContent;
      }

      return `[Summary: ${summary}]\n\n${rawContent}`;
    } catch (error) {
      logger.warn(
        { err: error },
        'Chunk summarization failed, using raw content',
      );
      return rawContent;
    }
  }

  async summarizeBatch(chunks: string[]): Promise<string[]> {
    return Promise.all(chunks.map((chunk) => this.summarize(chunk)));
  }
}
