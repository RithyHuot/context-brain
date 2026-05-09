import type { MapReduceResult } from '../types.js';

// Read OLLAMA_URL directly from process.env rather than via loadConfig().
// This module runs inside the MCP worker *child process*, which strips
// DATABASE_URL and REDIS_URL from its env for security (see pool-slot.ts
// buildMcpWorkerEnv). loadConfig() requires those fields and would throw.
// OLLAMA_URL is explicitly passed through MCP_WORKER_ENV_ALLOWLIST.
const OLLAMA_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434';
const MAX_RESPONSE_LENGTH = 1_000_000; // 1M characters

const DEFAULT_SYSTEM_PROMPT =
  'You are a code summarization assistant. Summarize the following code/text content concisely, focusing on its purpose, key functionality, and important details. Be brief but complete.';

const REDUCE_SYSTEM_PROMPT =
  'You are a synthesis assistant. Combine the following summaries into a single, coherent summary that captures all key points. Be concise.';

export interface MapReduceOptions {
  context: string | string[];
  chunkSize?: number;
  concurrency?: number;
  systemPrompt?: string;
  model?: string;
}

/**
 * Parallel summarization via map-reduce over Ollama.
 */
export async function mapReduceContext(options: MapReduceOptions): Promise<MapReduceResult> {
  const {
    context,
    chunkSize = 8000,
    concurrency = 3,
    systemPrompt,
    model = 'phi4-mini',
  } = options;

  const effectiveChunkSize = Math.max(1, chunkSize);
  const effectiveConcurrency = Math.max(1, concurrency);

  const chunks = Array.isArray(context)
    ? context
    : splitIntoChunks(context, effectiveChunkSize);

  if (chunks.length === 0) {
    return { summary: '', chunkCount: 0 };
  }

  // Map phase: summarize each chunk in parallel batches
  const mapPrompt = systemPrompt ?? DEFAULT_SYSTEM_PROMPT;
  const summaries = await parallelMap(chunks, effectiveConcurrency, async (chunk) => {
    return callOllama(model, mapPrompt, chunk);
  });

  // If only one chunk, return directly (no reduce needed)
  if (summaries.length === 1) {
    return { summary: summaries[0], chunkCount: 1 };
  }

  // Reduce phase: synthesize all summaries into one
  const combinedSummaries = summaries.map((s, i) => `[Chunk ${i + 1}]: ${s}`).join('\n\n');
  const finalSummary = await callOllama(model, REDUCE_SYSTEM_PROMPT, combinedSummaries);

  return {
    summary: finalSummary,
    chunkCount: chunks.length,
  };
}

function splitIntoChunks(text: string, chunkSize: number): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);

    if (end < text.length) {
      const lastNewline = text.lastIndexOf('\n', end);
      if (lastNewline > start) {
        end = lastNewline + 1;
      }
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks;
}

async function parallelMap<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;

  async function worker(): Promise<void> {
    while (index < items.length) {
      const currentIndex = index++;
      results[currentIndex] = await fn(items[currentIndex]);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker(),
  );

  await Promise.all(workers);
  return results;
}

async function callOllama(
  model: string,
  system: string,
  prompt: string,
): Promise<string> {
  const response = await fetch(`${OLLAMA_URL}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      system,
      prompt,
      stream: false,
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Ollama API error: ${response.status} ${response.statusText}`,
    );
  }

  const data = (await response.json()) as { response: string };

  if (data.response.length > MAX_RESPONSE_LENGTH) {
    throw new Error(
      `Ollama response exceeds ${MAX_RESPONSE_LENGTH} character limit (got ${data.response.length})`,
    );
  }

  return data.response;
}
