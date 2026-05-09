import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { validatePath } from '../validation/path-validator.js';
import { suggestSiblings } from './path-hints.js';
import type { CodeChunk } from '../types.js';
import type { GrammarLoader } from '../../ingestion/tree-sitter/loader.js';
import { detectLanguage, getGrammarName } from '../../ingestion/language-detect.js';
import { extractSemanticChunks, splitOversizedChunk, type ASTChunk } from '../../ingestion/tree-sitter/node-splitter.js';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../lib/errors.js';

// Default line-based chunk size (number of lines per chunk)
const DEFAULT_CHUNK_LINES = 50;

// Overlap lines between chunks for context continuity
const OVERLAP_LINES = 5;

/**
 * Read a file and split it into semantic code chunks.
 *
 * Uses AST-aware splitting when a tree-sitter grammar is available for the
 * file's language, otherwise falls back to line-based splitting.
 */
export async function chunkFile(
  workspaceRoot: string,
  filePath: string,
  grammarLoader?: GrammarLoader | null,
): Promise<CodeChunk[]> {
  const resolvedPath = validatePath(filePath, workspaceRoot);
  const relPath = relative(workspaceRoot, resolvedPath);

  let content: string;
  try {
    content = readFileSync(resolvedPath, 'utf-8');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      // Give the model something to pivot on instead of just "not found".
      // Without a hint it tends to keep guessing similarly-shaped names.
      throw AppError.internal(
        `Cannot read file: ${relPath} (not found).${suggestSiblings(resolvedPath, workspaceRoot)}`,
      );
    }
    throw AppError.internal(`Cannot read file: ${relPath} (${e.message})`);
  }

  if (content.trim() === '') {
    return [];
  }

  const language = detectLanguage(resolvedPath);
  const hasGrammar = language && getGrammarName(language) !== null;

  if (grammarLoader && hasGrammar && language) {
    try {
      return await chunkByAst(grammarLoader, language, relPath, content);
    } catch (err) {
      logger.debug({ relPath, err }, 'chunk_file AST failed, using line fallback');
    }
  }
  return chunkByLines(relPath, content);
}

const MAX_CHARS = DEFAULT_CHUNK_LINES * 120;

/**
 * AST-aware chunking using tree-sitter semantic boundaries.
 * Falls back gracefully: caller catches errors and delegates to chunkByLines.
 */
async function chunkByAst(
  grammarLoader: GrammarLoader,
  language: string,
  filePath: string,
  content: string,
): Promise<CodeChunk[]> {
  const parser = await grammarLoader.createParser(language);
  try {
    const tree = parser.parse(content);
    if (!tree) {
      throw AppError.internal(`tree-sitter returned null tree for language: ${language}`);
    }
    const rawChunks: ASTChunk[] = extractSemanticChunks(tree.rootNode, content);

    const chunks: CodeChunk[] = [];
    for (const raw of rawChunks) {
      const split = splitOversizedChunk(raw, MAX_CHARS);
      for (const c of split) {
        chunks.push({
          filepath: filePath,
          text: c.text,
          startLine: c.startRow + 1,
          endLine: c.endRow + 1,
        });
      }
    }
    return chunks;
  } finally {
    parser.delete();
  }
}

/**
 * Line-based fallback chunking.
 * Splits file into chunks of DEFAULT_CHUNK_LINES with OVERLAP_LINES overlap.
 */
function chunkByLines(filePath: string, content: string): CodeChunk[] {
  const lines = content.split('\n');
  const chunks: CodeChunk[] = [];

  if (lines.length <= DEFAULT_CHUNK_LINES) {
    chunks.push({
      filepath: filePath,
      text: content,
      startLine: 1,
      endLine: lines.length,
    });
    return chunks;
  }

  let start = 0;
  while (start < lines.length) {
    const end = Math.min(start + DEFAULT_CHUNK_LINES, lines.length);
    const chunkLines = lines.slice(start, end);

    chunks.push({
      filepath: filePath,
      text: chunkLines.join('\n'),
      startLine: start + 1, // 1-indexed
      endLine: end,
    });

    // We've consumed through the end of the file — no more chunks needed.
    if (end === lines.length) break;

    // Advance with overlap, but ensure forward progress to prevent infinite loops.
    const nextStart = end - OVERLAP_LINES;
    if (nextStart <= start) break;

    // Avoid creating a tiny trailing chunk — extend the last one instead.
    if (lines.length - nextStart < OVERLAP_LINES && chunks.length > 0) {
      const last = chunks[chunks.length - 1];
      last.text = lines.slice(last.startLine - 1).join('\n');
      last.endLine = lines.length;
      break;
    }

    start = nextStart;
  }

  return chunks;
}
