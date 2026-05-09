import type { Chunk, ChunkingOptions } from './types.js';

/**
 * Progressive separator list, from most to least preferred.
 * The chunker tries each separator in order, recursively re-splitting
 * any chunk that exceeds maxChunkSize with the next separator.
 */
const SEPARATORS = ['\n\n', '\n', '. ', ' '] as const;

/**
 * Recursive chunking strategy — the default for non-code, non-markdown files
 * (plain text, logs, config files, CSV, etc).
 *
 * Tries progressively smaller separators: double newline -> single newline ->
 * sentence boundary -> space. Oversized chunks are recursively re-split with
 * the next separator. Falls back to hard character cut if no boundary is found.
 */
export function chunkRecursive(
  text: string,
  options: ChunkingOptions,
): Chunk[] {
  const { maxChunkSize, overlap } = options;

  if (!text || text.length === 0) return [];

  if (text.length <= maxChunkSize) {
    const lines = text.split('\n');
    return [
      {
        text,
        startLine: 0,
        endLine: Math.max(0, lines.length - 1),
      },
    ];
  }

  const rawChunks = recursiveSplit(text, maxChunkSize, 0);

  // Apply overlap between consecutive chunks
  const overlapped: string[] = [];
  for (let i = 0; i < rawChunks.length; i++) {
    let chunk = rawChunks[i];
    if (i > 0 && overlap > 0) {
      const prev = rawChunks[i - 1];
      const overlapText = prev.slice(-overlap);
      chunk = overlapText + chunk;
    }
    overlapped.push(chunk);
  }

  // Assign line numbers by tracking position in original text
  const chunks: Chunk[] = [];
  let searchFrom = 0;

  for (const rawText of overlapped) {
    const trimmed = rawText.trim();
    if (!trimmed) continue;

    const pos = text.indexOf(trimmed, searchFrom);
    const textBefore = pos >= 0 ? text.slice(0, pos) : text.slice(0, searchFrom);
    const startLine = textBefore.split('\n').length - 1;
    const chunkLines = trimmed.split('\n');
    const endLine = startLine + chunkLines.length - 1;

    chunks.push({
      text: trimmed,
      startLine: Math.max(0, startLine),
      endLine,
    });

    if (pos >= 0) {
      searchFrom = pos + trimmed.length;
    }
  }

  return chunks;
}

/**
 * Recursively split text using progressively smaller separators.
 */
function recursiveSplit(
  text: string,
  maxChunkSize: number,
  separatorIndex: number,
): string[] {
  // Base case: no more separators — hard cut
  if (separatorIndex >= SEPARATORS.length) {
    return hardCut(text, maxChunkSize);
  }

  const separator = SEPARATORS[separatorIndex];
  const parts = text.split(separator);

  // If splitting produced no useful result, try next separator
  if (parts.length <= 1) {
    return recursiveSplit(text, maxChunkSize, separatorIndex + 1);
  }

  const results: string[] = [];
  let current = '';

  for (const part of parts) {
    const candidate = current
      ? current + separator + part
      : part;

    if (candidate.length <= maxChunkSize) {
      current = candidate;
    } else {
      if (current) {
        results.push(current);
      }

      // If this part alone exceeds max, recursively split it
      if (part.length > maxChunkSize) {
        const subChunks = recursiveSplit(part, maxChunkSize, separatorIndex + 1);
        results.push(...subChunks);
        current = '';
      } else {
        current = part;
      }
    }
  }

  if (current) {
    results.push(current);
  }

  return results;
}

/**
 * Hard cut: split text into fixed-size chunks with no boundary awareness.
 */
function hardCut(text: string, maxChunkSize: number): string[] {
  const results: string[] = [];
  for (let i = 0; i < text.length; i += maxChunkSize) {
    results.push(text.slice(i, i + maxChunkSize));
  }
  return results;
}
