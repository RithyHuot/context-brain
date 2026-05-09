import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { validatePath } from '../validation/path-validator.js';
import { suggestSiblings } from './path-hints.js';
import type { ExpandedNode } from '../types.js';
import type { GrammarLoader } from '../../ingestion/tree-sitter/loader.js';
import { detectLanguage, getGrammarName } from '../../ingestion/language-detect.js';
import { isSemanticBoundary } from '../../ingestion/tree-sitter/node-splitter.js';
import type { Node } from 'web-tree-sitter';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../lib/errors.js';

// Context lines to include around the target range in fallback mode
const CONTEXT_LINES = 10;

/**
 * AST-based context expansion.
 * Parses the file with tree-sitter and returns structural nodes
 * (functions, classes, methods, interfaces) that overlap the given line range.
 *
 * Falls back to raw line range + context if no grammar or no structural nodes found.
 */
export async function expandGraph(
  workspaceRoot: string,
  filePath: string,
  startLine: number,
  endLine: number,
  grammarLoader?: GrammarLoader | null,
): Promise<ExpandedNode[]> {
  const resolvedPath = validatePath(filePath, workspaceRoot);
  const relPath = relative(workspaceRoot, resolvedPath);

  let content: string;
  try {
    content = readFileSync(resolvedPath, 'utf-8');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      throw AppError.internal(
        `Cannot read file: ${relPath} (not found).${suggestSiblings(resolvedPath, workspaceRoot)}`,
      );
    }
    throw AppError.internal(`Cannot read file: ${relPath} (${e.message})`);
  }

  // Normalize line range
  if (startLine > endLine) {
    [startLine, endLine] = [endLine, startLine];
  }

  const lines = content.split('\n');
  const totalLines = lines.length;

  // Clamp to file bounds
  startLine = Math.max(1, startLine);
  endLine = Math.min(totalLines, endLine);

  const language = detectLanguage(resolvedPath);
  const hasGrammar = language && getGrammarName(language) !== null;

  if (grammarLoader && hasGrammar && language) {
    try {
      return await astExpand(grammarLoader, language, lines, startLine, endLine);
    } catch (err) {
      logger.debug({ relPath, err }, 'expand_graph AST failed, using fallback');
    }
  }

  return fallbackExpand(relPath, lines, startLine, endLine);
}

/**
 * AST-aware expansion: parses the file and returns structural nodes that
 * overlap the given (1-indexed) line range.
 */
async function astExpand(
  grammarLoader: GrammarLoader,
  language: string,
  lines: string[],
  startLine: number,
  endLine: number,
): Promise<ExpandedNode[]> {
  const content = lines.join('\n');
  const parser = await grammarLoader.createParser(language);
  try {
    const tree = parser.parse(content);
    if (!tree) {
      throw AppError.internal(`tree-sitter returned null tree for language: ${language}`);
    }

    // Walk top-level named children for semantic boundary nodes that overlap the range
    const matched: ExpandedNode[] = [];
    for (const child of tree.rootNode.namedChildren) {
      const nodeStart = child.startPosition.row + 1; // convert to 1-indexed
      const nodeEnd = child.endPosition.row + 1;     // convert to 1-indexed

      // Overlap check: [nodeStart, nodeEnd] overlaps [startLine, endLine]
      if (nodeStart <= endLine && nodeEnd >= startLine) {
        if (isSemanticBoundary(child)) {
          const name =
            child.childForFieldName('name')?.text ??
            child.firstNamedChild?.text ??
            '';
          matched.push({
            type: child.type,
            name,
            startLine: nodeStart,
            endLine: nodeEnd,
            text: lines.slice(nodeStart - 1, nodeEnd).join('\n'),
          });
        }
      }
    }

    if (matched.length > 0) {
      return matched;
    }

    // No top-level structural nodes overlap — do a DFS to find the innermost
    // containing node (nodeStart <= startLine && nodeEnd >= endLine)
    const innermost = findInnermostContaining(tree.rootNode, lines, startLine, endLine);
    if (innermost) {
      return [innermost];
    }

    // No structural node found anywhere — throw to trigger the caller's line-range fallback.
    // Note: findInnermostContaining only returns isSemanticBoundary nodes, so a
    // range inside a non-boundary wrapper (e.g. if_statement) will return null here.
    throw AppError.internal('no structural nodes found');
  } finally {
    parser.delete();
  }
}

/**
 * Depth-first search for the smallest (innermost) named node that fully
 * contains [startLine, endLine]. Returns null if none found.
 */
function findInnermostContaining(
  node: Node,
  lines: string[],
  startLine: number,
  endLine: number,
): ExpandedNode | null {
  for (const child of node.namedChildren) {
    const nodeStart = child.startPosition.row + 1;
    const nodeEnd = child.endPosition.row + 1;

    // Only recurse into nodes that fully contain the range
    if (nodeStart <= startLine && nodeEnd >= endLine) {
      // Recurse first to find deeper (smaller) match
      const deeper = findInnermostContaining(child, lines, startLine, endLine);
      if (deeper) return deeper;

      // This node contains the range and no child does — use it if it's a boundary
      if (isSemanticBoundary(child)) {
        const name =
          child.childForFieldName('name')?.text ??
          child.firstNamedChild?.text ??
          '';
        return {
          type: child.type,
          name,
          startLine: nodeStart,
          endLine: nodeEnd,
          text: lines.slice(nodeStart - 1, nodeEnd).join('\n'),
        };
      }
    }
  }
  return null;
}

/**
 * Fallback: return the requested line range plus CONTEXT_LINES of surrounding context.
 */
function fallbackExpand(
  filePath: string,
  lines: string[],
  startLine: number,
  endLine: number,
): ExpandedNode[] {
  const totalLines = lines.length;

  const contextStart = Math.max(1, startLine - CONTEXT_LINES);
  const contextEnd = Math.min(totalLines, endLine + CONTEXT_LINES);

  const text = lines.slice(contextStart - 1, contextEnd).join('\n');

  return [
    {
      type: 'line_range',
      name: `lines ${contextStart}-${contextEnd}`,
      startLine: contextStart,
      endLine: contextEnd,
      text,
    },
  ];
}
