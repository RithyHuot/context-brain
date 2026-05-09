import type { Chunk, ChunkingStrategy } from './types.js';
import { chunkCode } from './code.chunker.js';
import { chunkMarkdown } from './markdown.chunker.js';
import { chunkRecursive } from './recursive.chunker.js';
import { chunkParagraph } from './paragraph.chunker.js';
import { isCodeFile, isMarkdownFile, isProseFile, detectLanguage } from '../language-detect.js';
import { logger } from '../../lib/logger.js';

export { type Chunk, type ChunkingStrategy } from './types.js';

export interface ChunkDocumentOptions {
  strategy: ChunkingStrategy;
  maxChunkSize: number;
  overlap: number;
  language?: string;
  codeMaxChars?: number;
}

/**
 * Route document content to the appropriate chunking strategy.
 */
export async function chunkDocument(
  content: string,
  options: ChunkDocumentOptions,
): Promise<Chunk[]> {
  const { strategy, maxChunkSize, overlap, language, codeMaxChars } = options;

  logger.debug({ strategy, contentLength: content.length, language }, 'Chunking document');

  switch (strategy) {
    case 'code':
      return chunkCode(content, language ?? null, {
        maxChunkSize,
        overlap,
        codeMaxChars,
      });

    case 'markdown':
      return chunkMarkdown(content, { maxChunkSize, overlap });

    case 'recursive':
      return chunkRecursive(content, { maxChunkSize, overlap });

    case 'paragraph':
      return chunkParagraph(content, { maxChunkSize, overlap });

    default:
      logger.warn({ strategy }, 'Unknown chunking strategy — falling back to paragraph');
      return chunkParagraph(content, { maxChunkSize, overlap });
  }
}

/**
 * Select the appropriate chunking strategy for a file based on its path.
 *
 * - Code files (.ts, .py, .go, .rb, etc.) → 'code'
 * - Markdown files (.md, .mdx) → 'markdown'
 * - Plain text/prose (.txt, .log) → 'paragraph'
 * - Everything else (.env, .ini, .yaml, .csv, unknown) → 'recursive'
 */
export function selectStrategy(filepath: string): {
  strategy: ChunkingStrategy;
  language: string | null;
} {
  if (isCodeFile(filepath)) {
    return { strategy: 'code', language: detectLanguage(filepath) };
  }

  if (isMarkdownFile(filepath)) {
    return { strategy: 'markdown', language: null };
  }

  if (isProseFile(filepath)) {
    return { strategy: 'paragraph', language: null };
  }

  // Structured config, data, and unknown files get recursive chunking
  return { strategy: 'recursive', language: null };
}
