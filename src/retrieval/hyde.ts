import type { OllamaClient } from '../embedding/ollama-client.js';
import { logger } from '../lib/logger.js';

/**
 * HyDE (Hypothetical Document Embeddings) query expansion.
 *
 * Generates a hypothetical passage that would answer the query, then returns
 * that passage for embedding instead of the raw query. This improves retrieval
 * because the generated passage is semantically closer to relevant documents
 * than the terse query itself.
 *
 * Returns the original query unchanged when:
 * - query.trim() is empty (avoid sending empty prompts to Ollama)
 * - the Ollama call times out
 * - the Ollama call throws for any reason
 * - the generated response is blank after trim
 *
 * @param query  The user's search query
 * @param ollamaClient  OllamaClient instance (caller configures base URL and its own timeout if desired)
 * @param options  Generation options including model, timeout, output cap, prompt template, and query length cap
 * @returns  Generated expansion text, or the original query on any failure
 */
export async function hydeExpand(
  query: string,
  ollamaClient: OllamaClient,
  options: {
    model: string;
    timeoutMs: number;
    maxGeneratedChars: number;
    maxQueryChars: number;
    promptTemplate: (query: string) => string;
  },
): Promise<string> {
  if (query.trim() === '') {
    return query;
  }

  // Cap query length to limit prompt injection surface
  const cappedQuery = query.length > options.maxQueryChars
    ? query.slice(0, options.maxQueryChars)
    : query;

  const prompt = options.promptTemplate(cappedQuery);

  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => reject(new Error('HyDE timeout')), options.timeoutMs);
  });

  try {
    const result = await Promise.race([
      ollamaClient.generate({ model: options.model, prompt }),
      timeout,
    ]);
    clearTimeout(timerId);

    const generated = result.response.slice(0, options.maxGeneratedChars);
    if (generated.trim() === '') {
      logger.debug({ model: options.model }, 'HyDE expansion returned blank response; using original query');
      return query;
    }

    return generated;
  } catch (err) {
    clearTimeout(timerId);
    logger.debug({ err, model: options.model }, 'HyDE expansion failed; using original query');
    return query;
  }
}
