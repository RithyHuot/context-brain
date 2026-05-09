import type { Node } from 'web-tree-sitter';

/**
 * AST node types that represent semantic boundaries for chunking.
 * These are the types we split on — each becomes its own chunk.
 */
const SEMANTIC_BOUNDARY_TYPES = new Set([
  // Functions
  'function_declaration',
  'function_definition',
  'method_definition',
  'arrow_function',
  'function_expression',
  // Classes / Types
  'class_declaration',
  'class_definition',
  'interface_declaration',
  'type_alias_declaration',
  'enum_declaration',
  // Exports
  'export_statement',
  'export_default_declaration',
  // Test blocks
  'call_expression', // describe(), it(), test()
  // Python
  'decorated_definition',
  'class_statement',
  // Go
  'method_declaration',
  // Rust
  'function_item',
  'impl_item',
  'struct_item',
  'trait_item',
  // Java
  'constructor_declaration',
]);

/**
 * Check if a call_expression node is a test-framework call (describe/it/test).
 */
function isTestBlock(node: Node): boolean {
  if (node.type !== 'call_expression') return false;

  const funcNode = node.children[0];
  if (!funcNode) return false;

  const name = funcNode.text;
  return (
    name === 'describe' ||
    name === 'it' ||
    name === 'test' ||
    name === 'beforeEach' ||
    name === 'afterEach' ||
    name === 'beforeAll' ||
    name === 'afterAll'
  );
}

/**
 * Determine whether an AST node represents a semantic boundary.
 */
export function isSemanticBoundary(node: Node): boolean {
  if (SEMANTIC_BOUNDARY_TYPES.has(node.type)) {
    if (node.type === 'call_expression') {
      return isTestBlock(node);
    }
    return true;
  }
  return false;
}

export interface ASTChunk {
  text: string;
  startRow: number;
  endRow: number;
  nodeType: string;
  /** True when the chunk is only part of a larger semantic unit (an oversized function/class). */
  partial?: boolean;
  /** Underlying tree-sitter node, if any — used by the splitter to recurse into inner structure. */
  node?: Node;
}

/**
 * Extract semantic chunks from a parsed AST.
 *
 * Walks the top-level children of the root node. Each child that is
 * a semantic boundary becomes its own chunk. Consecutive non-boundary
 * nodes (imports, variable declarations, etc.) are merged into a single chunk.
 *
 * The underlying tree-sitter node is attached to each semantic-boundary
 * chunk so `splitOversizedChunk` can recurse into inner statements/members
 * for AST-aware splitting instead of blindly cutting by line.
 */
export function extractSemanticChunks(
  rootNode: Node,
  _sourceCode: string,
): ASTChunk[] {
  const chunks: ASTChunk[] = [];
  const children = rootNode.namedChildren;

  let pendingLines: string[] = [];
  let pendingStartRow = 0;

  function flushPending(): void {
    if (pendingLines.length > 0) {
      const text = pendingLines.join('\n').trim();
      if (text) {
        chunks.push({
          text,
          startRow: pendingStartRow,
          endRow: pendingStartRow + pendingLines.length - 1,
          nodeType: 'preamble',
        });
      }
      pendingLines = [];
    }
  }

  for (const child of children) {
    if (!child) continue;
    if (isSemanticBoundary(child)) {
      flushPending();

      const text = child.text.trim();
      if (text) {
        chunks.push({
          text,
          startRow: child.startPosition.row,
          endRow: child.endPosition.row,
          nodeType: child.type,
          node: child,
        });
      }
    } else {
      if (pendingLines.length === 0) {
        pendingStartRow = child.startPosition.row;
      }
      const lines = child.text.split('\n');
      pendingLines.push(...lines);
    }
  }

  flushPending();

  return chunks;
}

/**
 * Split an oversized chunk.
 *
 * Strategy:
 *  1. If the chunk has an underlying AST node, recursively group its named
 *     children into as-large-as-possible sub-chunks bounded by `maxChars`.
 *     Each resulting sub-chunk is flagged `partial: true` so downstream
 *     consumers know it is not a complete semantic unit.
 *  2. If no node is available (e.g., raw preamble) or a single leaf still
 *     exceeds `maxChars`, fall back to line-based splitting for that span.
 */
export function splitOversizedChunk(
  chunk: ASTChunk,
  maxChars: number,
): ASTChunk[] {
  if (chunk.text.length <= maxChars) return [chunk];

  if (chunk.node) {
    const astSplits = splitNodeAst(chunk.node, maxChars, chunk.nodeType);
    if (astSplits.length > 0) return astSplits;
  }

  return lineSplitChunk(chunk, maxChars, /* markPartial */ true);
}

/**
 * Recursively split a node's named children into chunks ≤ maxChars.
 * Each chunk covers a contiguous span and preserves the original source
 * (via node.text) so nothing is reordered or re-serialized.
 */
function splitNodeAst(
  node: Node,
  maxChars: number,
  parentType: string,
): ASTChunk[] {
  const children = node.namedChildren.filter((c): c is Node => c !== null);

  if (children.length === 0) {
    return lineSplitChunk(
      {
        text: node.text,
        startRow: node.startPosition.row,
        endRow: node.endPosition.row,
        nodeType: parentType,
      },
      maxChars,
      /* markPartial */ true,
    );
  }

  const out: ASTChunk[] = [];
  let bufferText = '';
  let bufferStartRow = -1;
  let bufferEndRow = -1;

  const flushBuffer = () => {
    if (!bufferText) return;
    out.push({
      text: bufferText,
      startRow: bufferStartRow,
      endRow: bufferEndRow,
      nodeType: parentType,
      partial: true,
    });
    bufferText = '';
    bufferStartRow = -1;
    bufferEndRow = -1;
  };

  for (const child of children) {
    const childText = child.text;

    if (childText.length > maxChars) {
      flushBuffer();
      if (isSemanticBoundary(child)) {
        out.push(...splitNodeAst(child, maxChars, child.type));
      } else {
        out.push(...splitNodeAst(child, maxChars, parentType));
      }
      continue;
    }

    if (bufferText.length === 0) {
      bufferText = childText;
      bufferStartRow = child.startPosition.row;
      bufferEndRow = child.endPosition.row;
      continue;
    }

    // +1 accounts for the newline that typically separates sibling statements.
    if (bufferText.length + 1 + childText.length > maxChars) {
      flushBuffer();
      bufferText = childText;
      bufferStartRow = child.startPosition.row;
      bufferEndRow = child.endPosition.row;
      continue;
    }

    bufferText += '\n' + childText;
    bufferEndRow = child.endPosition.row;
  }

  flushBuffer();

  return out;
}

/**
 * Line-based splitter used as a last-resort fallback.
 */
function lineSplitChunk(
  chunk: ASTChunk,
  maxChars: number,
  markPartial: boolean,
): ASTChunk[] {
  if (chunk.text.length <= maxChars) return [chunk];

  const lines = chunk.text.split('\n');
  const results: ASTChunk[] = [];
  let currentLines: string[] = [];
  let currentChars = 0;
  let startRow = chunk.startRow;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (currentChars + line.length + 1 > maxChars && currentLines.length > 0) {
      results.push({
        text: currentLines.join('\n'),
        startRow,
        endRow: startRow + currentLines.length - 1,
        nodeType: chunk.nodeType,
        ...(markPartial ? { partial: true } : {}),
      });
      startRow = chunk.startRow + i;
      currentLines = [];
      currentChars = 0;
    }

    currentLines.push(line);
    currentChars += line.length + 1;
  }

  if (currentLines.length > 0) {
    results.push({
      text: currentLines.join('\n'),
      startRow,
      endRow: startRow + currentLines.length - 1,
      nodeType: chunk.nodeType,
      ...(markPartial ? { partial: true } : {}),
    });
  }

  return results;
}
