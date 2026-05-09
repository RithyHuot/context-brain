import type { Chunk, CodeChunkingOptions } from './types.js';
import { GrammarLoader } from '../tree-sitter/loader.js';
import {
  extractSemanticChunks,
  splitOversizedChunk,
} from '../tree-sitter/node-splitter.js';
import { getGrammarName } from '../language-detect.js';
import { loadConfig } from '../../config.js';

// Singleton grammar loader — shared across all chunking calls in the worker
let grammarLoader: GrammarLoader | null = null;

export function getGrammarLoader(): GrammarLoader {
  if (!grammarLoader) {
    const config = loadConfig();
    grammarLoader = new GrammarLoader(config.GRAMMARS_DIR);
  }
  return grammarLoader;
}

/**
 * AST-aware code chunking strategy.
 *
 * Uses tree-sitter to parse the file into an AST, then splits on semantic
 * boundaries (function, class, interface, describe/it blocks).
 * Oversized nodes are split by line count with a maxChars limit.
 *
 * Falls back to line-based splitting if parsing fails.
 */
export async function chunkCode(
  code: string,
  language: string | null | undefined,
  options: CodeChunkingOptions,
): Promise<Chunk[]> {
  const { maxChunkSize, codeMaxChars = 1800 } = options;

  if (!code || code.length === 0) return [];

  const languageTag = language ?? 'unknown';

  if (code.length <= maxChunkSize) {
    const lines = code.split('\n');
    return [
      {
        text: code,
        startLine: 0,
        endLine: Math.max(0, lines.length - 1),
        language: languageTag,
      },
    ];
  }

  // Skip tree-sitter when we have no valid grammar — fall straight to line split.
  // Previously this path silently parsed everything as TypeScript, producing
  // garbage chunks for Go/Python/Rust/etc.
  if (!language || !getGrammarName(language)) {
    return fallbackLineSplit(code, languageTag, maxChunkSize);
  }

  try {
    const loader = getGrammarLoader();
    const parser = await loader.createParser(language);

    try {
      const tree = parser.parse(code);
      if (!tree) return fallbackLineSplit(code, languageTag, maxChunkSize);

      const astChunks = extractSemanticChunks(tree.rootNode, code);

      const finalChunks: Chunk[] = [];
      for (const astChunk of astChunks) {
        const splits = splitOversizedChunk(astChunk, codeMaxChars);
        for (const split of splits) {
          finalChunks.push({
            text: split.text,
            startLine: split.startRow,
            endLine: split.endRow,
            language: languageTag,
            metadata: {
              nodeType: split.nodeType,
              ...(split.partial ? { partial: true } : {}),
            },
          });
        }
      }

      return finalChunks.length > 0 ? finalChunks : fallbackLineSplit(code, languageTag, maxChunkSize);
    } finally {
      parser.delete();
    }
  } catch {
    return fallbackLineSplit(code, languageTag, maxChunkSize);
  }
}

/**
 * Fallback: split code by lines when tree-sitter is unavailable or fails.
 */
function fallbackLineSplit(
  code: string,
  language: string,
  maxChunkSize: number,
): Chunk[] {
  const lines = code.split('\n');
  const chunks: Chunk[] = [];
  let currentLines: string[] = [];
  let currentChars = 0;
  let startLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (currentChars + line.length + 1 > maxChunkSize && currentLines.length > 0) {
      chunks.push({
        text: currentLines.join('\n'),
        startLine,
        endLine: startLine + currentLines.length - 1,
        language,
      });
      startLine = i;
      currentLines = [];
      currentChars = 0;
    }
    currentLines.push(line);
    currentChars += line.length + 1;
  }

  if (currentLines.length > 0) {
    chunks.push({
      text: currentLines.join('\n'),
      startLine,
      endLine: startLine + currentLines.length - 1,
      language,
    });
  }

  return chunks;
}

/**
 * Reset the grammar loader (for testing or cleanup).
 */
export function resetGrammarLoader(): void {
  if (grammarLoader) {
    grammarLoader.clear();
    grammarLoader = null;
  }
}
