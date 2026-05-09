import { describe, it, expect } from 'vitest';
import type { Node } from 'web-tree-sitter';
import {
  extractSemanticChunks,
  splitOversizedChunk,
  isSemanticBoundary,
} from '../../../src/ingestion/tree-sitter/node-splitter.js';

/**
 * Build a minimal stand-in for a tree-sitter Node that satisfies
 * the fields the splitter actually reads.
 */
function makeNode(
  type: string,
  text: string,
  startRow: number,
  endRow: number,
  namedChildren: Node[] = [],
): Node {
  return {
    type,
    text,
    startPosition: { row: startRow, column: 0 },
    endPosition: { row: endRow, column: 0 },
    children: namedChildren,
    namedChildren,
    childCount: namedChildren.length,
  } as unknown as Node;
}

describe('isSemanticBoundary', () => {
  it('treats Go function_declaration as a boundary', () => {
    expect(isSemanticBoundary(makeNode('function_declaration', '', 0, 0))).toBe(true);
  });

  it('treats Go method_declaration as a boundary', () => {
    expect(isSemanticBoundary(makeNode('method_declaration', '', 0, 0))).toBe(true);
  });

  it('treats Rust function_item as a boundary', () => {
    expect(isSemanticBoundary(makeNode('function_item', '', 0, 0))).toBe(true);
  });

  it('treats package_clause as a non-boundary (preamble)', () => {
    expect(isSemanticBoundary(makeNode('package_clause', '', 0, 0))).toBe(false);
  });
});

describe('extractSemanticChunks', () => {
  it('emits preamble and function as separate chunks for Go-style files', () => {
    const pkg = makeNode('package_clause', 'package main', 0, 0);
    const imp = makeNode(
      'import_declaration',
      'import (\n\t"fmt"\n)',
      2,
      4,
    );
    const fn = makeNode(
      'function_declaration',
      'func main() {\n\tfmt.Println("hi")\n}',
      6,
      8,
    );
    const root = makeNode('source_file', '', 0, 8, [pkg, imp, fn]);

    const chunks = extractSemanticChunks(root, '');

    expect(chunks).toHaveLength(2);
    expect(chunks[0].nodeType).toBe('preamble');
    expect(chunks[0].text).toContain('package main');
    expect(chunks[0].text).toContain('import');
    expect(chunks[1].nodeType).toBe('function_declaration');
    expect(chunks[1].text).toContain('func main()');
    expect(chunks[1].node).toBeDefined();
  });

  it('never merges a function into the surrounding preamble', () => {
    // Regression: the old pipeline glued package/imports/const together with
    // the opening of main() into a single oversized chunk.
    const pkg = makeNode('package_clause', 'package main', 0, 0);
    const constDecl = makeNode('const_declaration', 'const perm = 0o600', 2, 2);
    const fn = makeNode(
      'function_declaration',
      'func main() {\n\t// body\n}',
      4,
      6,
    );
    const root = makeNode('source_file', '', 0, 6, [pkg, constDecl, fn]);

    const chunks = extractSemanticChunks(root, '');

    const preamble = chunks.find((c) => c.nodeType === 'preamble');
    expect(preamble?.text).not.toMatch(/func\s+main/);
  });
});

describe('splitOversizedChunk', () => {
  it('returns a single-element array when text fits within maxChars', () => {
    const chunk = {
      text: 'short',
      startRow: 0,
      endRow: 0,
      nodeType: 'function_declaration',
    };
    expect(splitOversizedChunk(chunk, 100)).toEqual([chunk]);
  });

  it('splits an oversized function along its inner statements', () => {
    // Each statement is substantial (> maxChars when combined) so the
    // splitter must group them into multiple partial chunks rather than
    // emit the whole body as one oversized chunk.
    const stmtTexts = [
      '  doStepAlpha(payload)',
      '  doStepBravo(payload)',
      '  doStepCharlie(payload)',
      '  doStepDelta(payload)',
      '  doStepEcho(payload)',
    ];
    const stmtNodes = stmtTexts.map((text, i) =>
      makeNode('expression_statement', text, i + 1, i + 1),
    );

    const bodyText = stmtTexts.join('\n');
    const body = makeNode('block', bodyText, 1, stmtTexts.length, stmtNodes);

    const fullText = `func big() {\n${bodyText}\n}`;
    const fnNode = makeNode(
      'function_declaration',
      fullText,
      0,
      stmtTexts.length + 1,
      [body],
    );

    const chunk = {
      text: fnNode.text,
      startRow: fnNode.startPosition.row,
      endRow: fnNode.endPosition.row,
      nodeType: 'function_declaration',
      node: fnNode,
    };

    // Pick a maxChars large enough to fit ~2 statements but smaller than the
    // full body, forcing the splitter to recurse through body into its
    // statement children.
    const splits = splitOversizedChunk(chunk, 50);

    expect(splits.length).toBeGreaterThan(1);
    for (const s of splits) {
      expect(s.partial).toBe(true);
      expect(s.nodeType).toBe('function_declaration');
    }
  });

  it('falls back to line-splitting when no AST node is available', () => {
    const longText = Array.from({ length: 20 }, (_, i) => `line-${i}`).join('\n');
    const chunk = {
      text: longText,
      startRow: 0,
      endRow: 19,
      nodeType: 'preamble',
    };

    const splits = splitOversizedChunk(chunk, 30);

    expect(splits.length).toBeGreaterThan(1);
    for (const s of splits) {
      expect(s.partial).toBe(true);
      expect(s.nodeType).toBe('preamble');
    }
  });
});
